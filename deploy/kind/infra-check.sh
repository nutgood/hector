#!/usr/bin/env bash
set -euo pipefail

ctx=kind-hector
ns=infra-check

cleanup() {
  kubectl --context "$ctx" delete namespace "$ns" --ignore-not-found --timeout=180s >/dev/null 2>&1 || true
}
trap cleanup EXIT

kubectl --context "$ctx" apply -f - <<'EOF'
apiVersion: v1
kind: Namespace
metadata:
  name: infra-check
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: whoami
  namespace: infra-check
spec:
  replicas: 1
  selector:
    matchLabels:
      app: whoami
  template:
    metadata:
      labels:
        app: whoami
    spec:
      containers:
        - name: whoami
          image: traefik/whoami:v1.11.0
          ports:
            - containerPort: 80
---
apiVersion: v1
kind: Service
metadata:
  name: whoami
  namespace: infra-check
spec:
  selector:
    app: whoami
  ports:
    - port: 80
      targetPort: 80
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: whoami
  namespace: infra-check
  annotations:
    cert-manager.io/cluster-issuer: hector-selfsigned
spec:
  ingressClassName: traefik
  tls:
    - hosts:
        - whoami.localtest.me
      secretName: whoami-tls
  rules:
    - host: whoami.localtest.me
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: whoami
                port:
                  number: 80
EOF

kubectl --context "$ctx" -n "$ns" wait --for=condition=Available deployment/whoami --timeout=120s
kubectl --context "$ctx" -n "$ns" wait --for=condition=Ready certificate/whoami-tls --timeout=120s

ok=0
for _ in $(seq 1 60); do
  if body=$(curl -sk --resolve whoami.localtest.me:8443:127.0.0.1 -w $'\n%{http_code}' https://whoami.localtest.me:8443/ 2>/dev/null) &&
    [ "${body##*$'\n'}" = 200 ] && printf '%s' "$body" | grep -q 'Hostname:'; then
    ok=1
    break
  fi
  sleep 1
done
if [ "$ok" != 1 ]; then
  echo "https://whoami.localtest.me:8443/ never returned 200 containing Hostname:" >&2
  exit 1
fi

want=$(kubectl --context "$ctx" -n "$ns" get secret whoami-tls -o jsonpath='{.data.tls\.crt}' |
  base64 -d | openssl x509 -noout -fingerprint -sha256)

# the selfsigned issuer leaves the leaf's subject and issuer DNs empty, so it is
# identified by matching its fingerprint against the whoami-tls secret
served=""
ok=0
for _ in $(seq 1 60); do
  served=$(openssl s_client -connect 127.0.0.1:8443 -servername whoami.localtest.me </dev/null 2>/dev/null |
    openssl x509 2>/dev/null || true)
  fp=""
  if [ -n "$served" ]; then
    fp=$(printf '%s' "$served" | openssl x509 -noout -fingerprint -sha256 2>/dev/null || true)
  fi
  if [ "$fp" = "$want" ] &&
    printf '%s' "$served" | openssl x509 -noout -ext subjectAltName 2>/dev/null | grep -q 'DNS:whoami.localtest.me' &&
    ! printf '%s' "$served" | openssl x509 -noout -issuer 2>/dev/null | grep -qi 'TRAEFIK DEFAULT CERT'; then
    ok=1
    break
  fi
  sleep 1
done
if [ "$ok" != 1 ]; then
  echo "served certificate is not cert-manager's whoami-tls (got: ${served:-none})" >&2
  exit 1
fi
echo "certificate issuer: $(printf '%s' "$served" | openssl x509 -noout -issuer) (fingerprint matches whoami-tls)"

kubectl --context "$ctx" apply -f - <<'EOF'
apiVersion: postgresql.cnpg.io/v1
kind: Cluster
metadata:
  name: check-db
  namespace: infra-check
spec:
  instances: 1
  storage:
    size: 1Gi
EOF

kubectl --context "$ctx" -n "$ns" wait --for=condition=Ready cluster/check-db --timeout=5m

out=$(kubectl --context "$ctx" -n "$ns" exec check-db-1 -- psql -U postgres -tAc 'select 1')
if [ "$(printf '%s' "$out" | tr -d '[:space:]')" != 1 ]; then
  echo "expected psql select 1 to return 1, got: $out" >&2
  exit 1
fi

echo "infra-check passed: traefik, cert-manager and cnpg work on context $ctx"
