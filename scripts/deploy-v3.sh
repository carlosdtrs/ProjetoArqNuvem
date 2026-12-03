#!/usr/bin/env bash
# ShopFlow v3 - deploy no k3s (rodar no CloudShell, dentro da pasta shopflow-v3)
# Uso:  bash scripts/deploy-v3.sh            -> implanta
#       bash scripts/deploy-v3.sh rollback   -> volta backend v2 / frontend v1
# Segredos ficam em ~/.segredos (chmod 600) e NUNCA sao impressos.
set -euo pipefail
NS=shopflow
SERVER=${SERVER:-54.190.248.209}
AGENT=${AGENT:-$(aws ec2 describe-instances --instance-ids i-0a7d0e3cdae0ae1c2 --query "Reservations[0].Instances[0].PublicIpAddress" --output text)}
SSHO="-o StrictHostKeyChecking=no"
K() { ssh $SSHO ubuntu@$SERVER "sudo kubectl $*"; }
cd "$(dirname "$0")/.."

if [ "${1:-}" = "rollback" ]; then
  K -n $NS set image deploy/backend backend=ghcr.io/javymendes/shopflow-backend:v2
  K -n $NS set image deploy/frontend frontend=ghcr.io/javymendes/shopflow-frontend:v1
  K -n $NS rollout status deploy/backend --timeout=180s
  K -n $NS rollout status deploy/frontend --timeout=180s
  echo "Rollback concluido (v2/v1)."; exit 0
fi

rnd() { openssl rand -base64 18 | tr -d '/+=' | cut -c1-14; }
touch ~/.segredos; chmod 600 ~/.segredos
grep -q '^JWT_SECRET=' ~/.segredos || echo "JWT_SECRET=$(openssl rand -hex 32)" >> ~/.segredos
grep -q '^SF_PASS_CLIENTE=' ~/.segredos || echo "SF_PASS_CLIENTE=$(rnd)" >> ~/.segredos
grep -q '^SF_PASS_VENDEDOR=' ~/.segredos || echo "SF_PASS_VENDEDOR=$(rnd)" >> ~/.segredos
grep -q '^SF_PASS_SUPERVISOR=' ~/.segredos || echo "SF_PASS_SUPERVISOR=$(rnd)" >> ~/.segredos
get() { grep "^$1=" ~/.segredos | cut -d= -f2-; }

echo "[1/5] Secret shopflow-auth"
cat <<YAML | ssh $SSHO ubuntu@$SERVER "sudo kubectl apply -f -" >/dev/null
apiVersion: v1
kind: Secret
metadata: {name: shopflow-auth, namespace: $NS}
type: Opaque
stringData:
  JWT_SECRET: "$(get JWT_SECRET)"
  SEED_PASSWORD_CLIENTE: "$(get SF_PASS_CLIENTE)"
  SEED_PASSWORD_VENDEDOR: "$(get SF_PASS_VENDEDOR)"
  SEED_PASSWORD_SUPERVISOR: "$(get SF_PASS_SUPERVISOR)"
YAML

echo "[2/5] Build das imagens v3"
docker build -q -t ghcr.io/javymendes/shopflow-backend:v3 backend
docker build -q -t ghcr.io/javymendes/shopflow-frontend:v3 frontend

echo "[3/5] Importando nos 2 nodes"
for H in $SERVER $AGENT; do
  for I in backend frontend; do
    docker save ghcr.io/javymendes/shopflow-$I:v3 | gzip | \
      ssh $SSHO ubuntu@$H "gunzip | sudo k3s ctr images import - >/dev/null"
  done
  echo "   node $H ok"
done

echo "[4/5] Atualizando deployments"
K -n $NS set env deploy/backend --from=secret/shopflow-auth >/dev/null
K -n $NS set image deploy/backend backend=ghcr.io/javymendes/shopflow-backend:v3
K -n $NS set image deploy/frontend frontend=ghcr.io/javymendes/shopflow-frontend:v3
K -n $NS rollout status deploy/backend --timeout=240s
K -n $NS rollout status deploy/frontend --timeout=240s

echo "[5/5] Verificacao"
sleep 3
K -n $NS get pods -o wide
curl -sk https://$SERVER/api/v1/products | head -c 300; echo
echo
echo "Senhas (ler com: grep SF_PASS ~/.segredos):  cliente.01..15 / vendedor.01-02 / supervisor.01"
echo "Se algo falhar:  bash scripts/deploy-v3.sh rollback"
