#!/bin/bash
# Instala Prometheus, Grafana e Loki no cluster k3s.
# Uso (no servidor do cluster): GRAFANA_ADMIN_PASSWORD='senha-forte' bash install-monitoring.sh
set -e
: "${GRAFANA_ADMIN_PASSWORD:?Defina GRAFANA_ADMIN_PASSWORD}"
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml

command -v helm >/dev/null || curl -s https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash

helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo add grafana https://grafana.github.io/helm-charts
helm repo update

helm upgrade --install monitoring prometheus-community/kube-prometheus-stack \
  -n monitoring --create-namespace \
  -f "$(dirname "$0")/monitoring-values.yaml" \
  --set grafana.adminPassword="$GRAFANA_ADMIN_PASSWORD"

helm upgrade --install loki grafana/loki-stack -n monitoring \
  --set grafana.enabled=false,prometheus.enabled=false,promtail.enabled=true,loki.isDefault=false

kubectl get pods -n monitoring
