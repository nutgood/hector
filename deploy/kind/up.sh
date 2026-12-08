#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

ctx=kind-hector

if ! kind get clusters 2>/dev/null | grep -qx hector; then
  kind create cluster --config deploy/kind/cluster.yaml
fi

# helm 4 has no repo add --force-update, so an existing repo is just left alone
add_repo() { helm repo add "$1" "$2" >/dev/null 2>&1 || true; }
add_repo jetstack https://charts.jetstack.io
add_repo cnpg https://cloudnative-pg.github.io/charts
add_repo traefik https://traefik.github.io/charts
helm repo update jetstack cnpg traefik

helm upgrade --install cert-manager jetstack/cert-manager \
  --kube-context "$ctx" --version v1.21.3 -n cert-manager --create-namespace \
  --set crds.enabled=true --wait --timeout 5m

helm upgrade --install cnpg cnpg/cloudnative-pg \
  --kube-context "$ctx" --version 0.29.2 -n cnpg-system --create-namespace \
  --wait --timeout 5m

helm upgrade --install traefik traefik/traefik \
  --kube-context "$ctx" --version 43.1.0 -n traefik --create-namespace \
  -f deploy/kind/traefik-values.yaml --wait --timeout 5m

kubectl --context "$ctx" apply -f deploy/kind/selfsigned-issuer.yaml
kubectl --context "$ctx" wait --for=condition=Ready clusterissuer/hector-selfsigned --timeout=2m

# the api pods mount this Secret through providers.existingSecret in deploy/kind/values.yaml
kubectl --context "$ctx" create namespace hector --dry-run=client -o yaml | kubectl --context "$ctx" apply -f -
kubectl --context "$ctx" apply -f deploy/kind/providers-secret.yaml

echo "kind cluster hector is ready (context $ctx)"
