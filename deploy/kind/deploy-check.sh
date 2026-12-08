#!/usr/bin/env bash
set -euo pipefail

ctx=kind-hector
ns=hector
host=hector.localtest.me
port=8443

fail() {
  echo "deploy-check: $1" >&2
  exit 1
}

retry() {
  local label=$1
  shift
  local _
  for _ in $(seq 90); do
    if "$@"; then return 0; fi
    sleep 1
  done
  fail "$label did not hold within 90s"
}

curl_app() {
  curl -sk --resolve "$host:$port:127.0.0.1" "$@"
}

readyz_body=''
check_readyz() {
  local out
  out=$(curl_app -m 5 -w $'\n%{http_code}' "https://$host:$port/readyz" 2>/dev/null) || {
    readyz_body=${out:-}
    return 1
  }
  readyz_body=$out
  [ "${out##*$'\n'}" = 200 ] && [ "${out%$'\n'*}" = '{"ok":true}' ]
}
retry "/readyz returns 200 {\"ok\":true}" check_readyz
echo "ok: /readyz -> 200 ${readyz_body%$'\n'*}"

healthz_code=''
check_healthz() {
  healthz_code=$(curl_app -m 5 -o /dev/null -w '%{http_code}' "https://$host:$port/healthz" 2>/dev/null || true)
  [ "$healthz_code" = 200 ]
}
retry "/healthz returns 200" check_healthz
echo "ok: /healthz -> 200"

headers=''
check_headers() {
  headers=$(curl_app -m 5 -o /dev/null -D - "https://$host:$port/readyz" 2>/dev/null) || return 1
  printf '%s' "$headers" | grep -qi '^strict-transport-security:' &&
    printf '%s' "$headers" | grep -qi '^x-content-type-options: *nosniff' &&
    printf '%s' "$headers" | grep -qi '^content-security-policy:'
}
retry "security headers present" check_headers
echo "ok: headers include Strict-Transport-Security, X-Content-Type-Options: nosniff, Content-Security-Policy"

tls_secret=$(kubectl --context "$ctx" -n "$ns" get ingress "$ns" -o jsonpath='{.spec.tls[0].secretName}')
want_fp=''
served=''
check_cert() {
  local crt
  crt=$(kubectl --context "$ctx" -n "$ns" get secret "$tls_secret" -o jsonpath='{.data.tls\.crt}' 2>/dev/null |
    base64 -d 2>/dev/null) || return 1
  [ -n "$crt" ] || return 1
  want_fp=$(printf '%s' "$crt" | openssl x509 -noout -fingerprint -sha256 2>/dev/null) || return 1
  served=$(openssl s_client -connect 127.0.0.1:"$port" -servername "$host" </dev/null 2>/dev/null |
    openssl x509 2>/dev/null) || return 1
  [ -n "$served" ] || return 1
  printf '%s' "$served" | openssl x509 -noout -fingerprint -sha256 2>/dev/null | grep -qx "$want_fp" &&
    ! printf '%s' "$served" | openssl x509 -noout -issuer 2>/dev/null | grep -qi 'TRAEFIK DEFAULT CERT'
}
retry "served certificate matches $tls_secret and is not the traefik default" check_cert
echo "ok: served certificate matches secret $tls_secret (issuer: $(printf '%s' "$served" | openssl x509 -noout -issuer))"

pods=''
check_pods_ready() {
  local out
  out=$(kubectl --context "$ctx" -n "$ns" get pods \
    -l "app.kubernetes.io/instance=$ns,app.kubernetes.io/component=api" \
    -o jsonpath='{range .items[*]}{.metadata.name}={.status.conditions[?(@.type=="Ready")].status}{"\n"}{end}') || return 1
  [ "$(printf '%s\n' "$out" | grep -c .)" = 2 ] || return 1
  ! printf '%s\n' "$out" | grep -vq '=True$'
  pods=$(printf '%s\n' "$out" | cut -d= -f1)
}
retry "both api pods Ready" check_pods_ready
echo "ok: api pods Ready: $(printf '%s' "$pods" | paste -sd' ' -)"

for pod in $pods; do
  env_names=$(kubectl --context "$ctx" -n "$ns" get pod "$pod" -o jsonpath='{.spec.containers[*].env[*].name}')
  case " $env_names " in
    *HECTOR_DATABASE_URL_MIGRATE*) fail "pod $pod api container has HECTOR_DATABASE_URL_MIGRATE: $env_names" ;;
  esac
done
echo "ok: no api container has HECTOR_DATABASE_URL_MIGRATE"

check_migrated() {
  local pod code
  for pod in $pods; do
    code=$(kubectl --context "$ctx" -n "$ns" get pod "$pod" \
      -o jsonpath='{.status.initContainerStatuses[?(@.name=="migrate")].state.terminated.exitCode}') || return 1
    [ "$code" = 0 ] || return 1
  done
}
retry "migrate initContainer completed with exit 0 in both pods" check_migrated
echo "ok: migrate initContainer completed successfully in both pods"

check_broker_available() {
  [ "$(kubectl --context "$ctx" -n "$ns" get deployment "$ns-broker" \
    -o jsonpath='{.status.conditions[?(@.type=="Available")].status}' 2>/dev/null)" = True ]
}
retry "broker deployment Available" check_broker_available
echo "ok: broker deployment Available"

check_egress_available() {
  [ "$(kubectl --context "$ctx" -n "$ns" get deployment "$ns-egress" \
    -o jsonpath='{.status.conditions[?(@.type=="Available")].status}' 2>/dev/null)" = True ]
}
retry "egress deployment Available" check_egress_available
echo "ok: egress deployment Available"

runner_ws_code=''
check_runner_ws() {
  runner_ws_code=$(curl_app -m 5 -o /dev/null -w '%{http_code}' "https://$host:$port/runner/ws" 2>/dev/null || true)
  [ "$runner_ws_code" = 401 ]
}
retry "/runner/ws without a token returns 401" check_runner_ws
echo "ok: /runner/ws without a token -> 401 over TLS"

set +e
cli_out=$(kubectl --context "$ctx" -n "$ns" exec "deploy/$ns" -c api -- \
  /app/hector-server admin invite --role admin --name Smoke 2>&1)
cli_code=$?
set -e
if [ "$cli_code" = 2 ] && printf '%s' "$cli_out" | grep -qi 'not implemented'; then
  echo "admin cli not available yet; skipped"
elif [ "$cli_code" != 0 ]; then
  fail "admin invite exited $cli_code: $cli_out"
else
  lines=$(printf '%s\n' "$cli_out" | grep -c . || true)
  [ "$lines" = 1 ] || fail "admin invite printed $lines lines, expected exactly 1: $cli_out"
  printf '%s\n' "$cli_out" | grep -Eq '^https://hector\.localtest\.me:8443/invite#hci_' ||
    fail "admin invite URL has unexpected shape: $cli_out"
  echo "ok: admin invite printed one invite URL matching https://hector.localtest.me:8443/invite#hci_*"
fi

kubectl --context "$ctx" -n default delete pod np-probe --ignore-not-found --wait=true >/dev/null 2>&1 || true
probe=$(kubectl --context "$ctx" -n default run np-probe --rm -i -q --restart=Never \
  --image=postgres:17-alpine --timeout=180s --command -- sh -c \
  'if pg_isready -h hector-db-rw.hector.svc -p 5432 -t 5 >/dev/null 2>&1; then echo db-reachable; else echo db-blocked; fi
if wget -qO- -T 5 http://hector.hector.svc/healthz >/dev/null 2>&1; then echo api-reachable; else echo api-blocked; fi
if wget -qO- -T 5 http://hector-broker.hector.svc:8081/healthz >/dev/null 2>&1; then echo broker-reachable; else echo broker-blocked; fi
if wget -qO- -T 5 http://hector-egress.hector.svc:8090/healthz >/dev/null 2>&1; then echo egress-reachable; else echo egress-blocked; fi') ||
  fail "networkpolicy probe pod did not complete"
db_state=$(printf '%s\n' "$probe" | grep -oE 'db-(reachable|blocked)' | tail -1)
api_state=$(printf '%s\n' "$probe" | grep -oE 'api-(reachable|blocked)' | tail -1)
broker_state=$(printf '%s\n' "$probe" | grep -oE 'broker-(reachable|blocked)' | tail -1)
egress_state=$(printf '%s\n' "$probe" | grep -oE 'egress-(reachable|blocked)' | tail -1)
if [ "$db_state" = db-reachable ] && [ "$api_state" = api-reachable ]; then
  echo "networkpolicy NOT enforced by CNI"
  echo "  $(kind version)"
  echo "  kindnet: $(kubectl --context "$ctx" -n kube-system get pods -l app=kindnet \
    -o jsonpath='{.items[0].spec.containers[0].image}' 2>/dev/null || echo unknown)"
  exit 1
fi
[ "$db_state" = db-blocked ] || fail "a default-namespace pod reached the db ($db_state)"
[ "$api_state" = api-blocked ] || fail "a default-namespace pod reached api port 8080 ($api_state)"
[ "$broker_state" = broker-blocked ] || fail "a default-namespace pod reached broker port 8081 ($broker_state)"
[ "$egress_state" = egress-blocked ] || fail "a default-namespace pod reached egress port 8090 ($egress_state)"
echo "ok: networkpolicy enforced: db, api, broker and egress unreachable from the default namespace"

echo "deploy-check passed on context $ctx"
