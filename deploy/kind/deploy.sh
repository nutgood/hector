#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

ctx=kind-hector
cluster=hector
ns=hector
image=hector-server:dev

existed=0
if helm --kube-context "$ctx" status "$ns" -n "$ns" >/dev/null 2>&1; then
  existed=1
fi

mise run image:build
kind load docker-image "$image" --name "$cluster"

helm upgrade --install "$ns" deploy/helm/hector \
  --kube-context "$ctx" -n "$ns" --create-namespace \
  -f deploy/kind/values.yaml --wait --timeout 10m

kubectl --context "$ctx" -n "$ns" wait --for=condition=Available "deployment/$ns" --timeout=10m

# tag dev is reused and pullPolicy is Never, so only a restart re-pulls the just-loaded image
if [ "$existed" = 1 ]; then
  kubectl --context "$ctx" -n "$ns" rollout restart "deployment/$ns"
  kubectl --context "$ctx" -n "$ns" rollout status "deployment/$ns" --timeout=10m
fi

echo "deployed release $ns from $image on context $ctx"
