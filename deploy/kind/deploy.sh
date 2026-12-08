#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

ctx=kind-hector
cluster=hector
ns=hector
image=hector-server:dev
sandbox_image=hector-sandbox:dev

existed=0
if helm --kube-context "$ctx" status "$ns" -n "$ns" >/dev/null 2>&1; then
  existed=1
fi

mise run image:build
kind load docker-image "$image" --name "$cluster"
mise run image:build:sandbox
kind load docker-image "$sandbox_image" --name "$cluster"

if [ "$existed" = 1 ]; then
  kubectl --context "$ctx" -n "$ns" exec "$ns-db-1" -c postgres -- psql -U postgres -d hector -c 'create extension if not exists vector'
fi

kubectl --context "$ctx" create namespace "$ns" --dry-run=client -o yaml | kubectl --context "$ctx" apply -f -

# the api startup providers-config sync probes the mock provider, so it must be running before the api pods start
mock_image=oven/bun:1.4.5
docker pull -q "$mock_image" >/dev/null
# kind load fails on multi-arch registry images whose other-platform layers are not stored locally
if ! kind load docker-image "$mock_image" --name "$cluster" 2>/dev/null; then
  docker save "$mock_image" | docker exec -i "${cluster}-control-plane" ctr --namespace=k8s.io images import - >/dev/null
fi
kubectl --context "$ctx" -n "$ns" apply -f deploy/kind/mock-provider.yaml
# the script is read once at start, so a changed ConfigMap needs a restart
kubectl --context "$ctx" -n "$ns" rollout restart deployment/mock-provider
kubectl --context "$ctx" -n "$ns" rollout status deployment/mock-provider --timeout=5m

helm upgrade --install "$ns" deploy/helm/hector \
  --kube-context "$ctx" -n "$ns" --create-namespace \
  -f deploy/kind/values.yaml --wait --timeout 10m

kubectl --context "$ctx" -n "$ns" wait --for=condition=Available "deployment/$ns" "deployment/$ns-broker" "deployment/$ns-egress" --timeout=10m

# tag dev is reused and pullPolicy is Never, so only a restart re-pulls the just-loaded image
if [ "$existed" = 1 ]; then
  kubectl --context "$ctx" -n "$ns" rollout restart "deployment/$ns" "deployment/$ns-broker" "deployment/$ns-egress"
  kubectl --context "$ctx" -n "$ns" rollout status "deployment/$ns" --timeout=10m
  kubectl --context "$ctx" -n "$ns" rollout status "deployment/$ns-broker" --timeout=10m
  kubectl --context "$ctx" -n "$ns" rollout status "deployment/$ns-egress" --timeout=10m
fi

smoke_ns=hector-smoke
kubectl --context "$ctx" create namespace "$smoke_ns" --dry-run=client -o yaml | kubectl --context "$ctx" apply -f -
kubectl --context "$ctx" -n "$smoke_ns" create configmap fake-caldav --from-file=fake-caldav.ts=scripts/fake-caldav.ts \
  --dry-run=client -o yaml | kubectl --context "$ctx" apply -f -
kubectl --context "$ctx" apply -f deploy/kind/fake-caldav.yaml
kubectl --context "$ctx" -n "$smoke_ns" rollout restart deployment/fake-caldav
kubectl --context "$ctx" -n "$smoke_ns" rollout status deployment/fake-caldav --timeout=5m

echo "deployed release $ns from $image on context $ctx"
