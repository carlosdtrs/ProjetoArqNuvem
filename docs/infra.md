# Documentação da Infraestrutura (Itens 8, 9 e 10)

Projeto final da disciplina Arquiteturas de Computação em Nuvem (RD5N26-2). Este documento registra o que foi construído até aqui na camada de infraestrutura: Terraform (item 8), Kubernetes (item 9) e monitoramento/observabilidade (item 10).

Responsável: Javyer Mendes. Data do registro: 16/11/2026.

---

## 1. Visão geral

A infraestrutura roda no AWS Academy Learner Lab (região `us-west-2`) e é criada por Terraform. O cluster Kubernetes é um k3s em duas instâncias EC2, em zonas de disponibilidade diferentes. O monitoramento (Prometheus, Grafana e Loki) roda dentro do cluster, instalado por Helm.

```
VM de trabalho (Ubuntu)  --Terraform-->  AWS (us-west-2)
                                         ├─ VPC 10.10.0.0/16
                                         │   ├─ subnet pública A (AZ 1) ── EC2 k3s server
                                         │   └─ subnet pública B (AZ 2) ── EC2 k3s agent
                                         ├─ Security group do cluster
                                         └─ SQS: fila de eventos + DLQ
Cluster k3s: namespace "monitoring"
   ├─ Prometheus (métricas) + kube-state-metrics + node-exporter
   ├─ Loki + Promtail (logs)
   └─ Grafana (NodePort 30300)
```

## 2. Ambiente de trabalho

| Item | Valor |
|---|---|
| VM de trabalho | Ubuntu 26.04, 2 vCPU, ~1 GB de RAM, acesso por PuTTY |
| Papel da VM | Somente ferramentas (Terraform, AWS CLI, kubectl, Git). Não roda o cluster |
| Cluster | 2 EC2 `t3.medium` (Ubuntu 24.04, 30 GB gp3 cada) com k3s |
| Região | `us-west-2` |
| Versões usadas | Terraform 1.17.2, AWS CLI 2.40.4, k3s v1.37.2, Docker 29.1.3 |

A VM de 1 GB é pequena demais para hospedar o cluster. Por isso o cluster foi criado em instâncias próprias pelo Terraform.

## 3. Preparação da VM de trabalho

Instalação das ferramentas (binários oficiais, porque o Ubuntu 26.04 é recente):

```bash
sudo apt update && sudo apt install -y unzip curl git

# AWS CLI v2
curl -s "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o /tmp/awscliv2.zip
unzip -q /tmp/awscliv2.zip -d /tmp && sudo /tmp/aws/install

# Terraform
TF_VER=$(curl -s https://checkpoint-api.hashicorp.com/v1/check/terraform | grep -o '"current_version":"[^"]*"' | cut -d'"' -f4)
curl -s -o /tmp/tf.zip "https://releases.hashicorp.com/terraform/${TF_VER}/terraform_${TF_VER}_linux_amd64.zip"
sudo unzip -o /tmp/tf.zip -d /usr/local/bin terraform

# kubectl
KV=$(curl -sL https://dl.k8s.io/release/stable.txt)
curl -sLo /tmp/kubectl "https://dl.k8s.io/release/${KV}/bin/linux/amd64/kubectl"
sudo install -m 0755 /tmp/kubectl /usr/local/bin/kubectl
```

### Credenciais do Learner Lab

1. No painel do lab, abra *AWS Details > AWS CLI* e copie o bloco `[default]`.
2. Cole em `~/.aws/credentials` e proteja o arquivo:

```bash
mkdir -p ~/.aws
nano ~/.aws/credentials
chmod 600 ~/.aws/credentials
printf "[default]\nregion = us-west-2\n" > ~/.aws/config
aws sts get-caller-identity
```

As credenciais são temporárias e expiram quando a sessão do lab termina. Nunca devem ir para o Git, para prints ou para chats.

## 4. Infraestrutura como código (item 8)

Arquivo: `infra/terraform/main.tf`.

### Recursos criados (14)

| Recurso | Função |
|---|---|
| VPC `10.10.0.0/16` | Rede do projeto |
| Internet Gateway, tabela de rotas e 2 associações | Saída para a internet |
| 2 subnets públicas (`10.10.0.0/24` e `10.10.1.0/24`) | Uma em cada zona de disponibilidade |
| Security group do cluster | Regras de acesso (ver abaixo) |
| Fila SQS `eventos` e DLQ | Mensageria, com reenvio para a DLQ após 5 falhas |
| Key pair | Chave SSH para as instâncias |
| `random_password` | Token do cluster k3s |
| EC2 `k3s-server` e `k3s-agent` | Nós do cluster, instalados via `user_data` |

### Regras do security group

| Porta | Origem | Uso |
|---|---|---|
| Todas | O próprio security group | Tráfego interno do cluster |
| 22 | IP da VM de trabalho | SSH |
| 6443 | IP da VM de trabalho | API do Kubernetes |
| 80 | Qualquer origem | HTTP |
| 30300 | IP do operador (`/32`) | Grafana (NodePort) |

### Como executar

```bash
cd infra/terraform
export TF_VAR_ssh_cidr="$(curl -s https://ifconfig.me)/32"   # IP da VM de trabalho
terraform init
terraform plan      # esperado: 14 to add
terraform apply
```

Saídas: `server_public_ip`, `agent_public_ip` e `sqs_url`.

Conferência do cluster (cerca de 3 minutos após o `apply`):

```bash
ssh ubuntu@$(terraform output -raw server_public_ip) "sudo kubectl get nodes -o wide"
```

Resultado obtido: 2 nós `Ready`, um control-plane e um agente, em zonas diferentes.

### Encerrar o ambiente

```bash
terraform destroy
```

Deve ser feito ao fim de cada sessão de trabalho para poupar o orçamento do lab. O monitoramento (item 5 abaixo) precisa ser reinstalado depois de um novo `apply`.

## 5. Kubernetes (item 9)

Estado atual: cluster k3s com 2 nós `Ready`. Os manifests da aplicação (Deployments, Services, Ingress, HPA) ainda não foram criados, porque dependem das imagens do frontend e do backend.

Pendências deste item:

- manifests dos serviços com variáveis de ambiente (endereço do banco, URL da fila)
- HPA para escalabilidade
- Ingress ou ALB para acesso externo
- teste de alta disponibilidade (derrubar um pod e um nó e mostrar que a aplicação continua)

## 6. Monitoramento e observabilidade (item 10)

Instalação feita no servidor do cluster, com Helm.

### Repositórios e arquivo de valores

```bash
export KUBECONFIG=/etc/rancher/k3s/k3s.yaml
curl -s https://raw.githubusercontent.com/helm/helm/main/scripts/get-helm-3 | bash
helm repo add prometheus-community https://prometheus-community.github.io/helm-charts
helm repo add grafana https://grafana.github.io/helm-charts
helm repo update
```

Arquivo `monitoring-values.yaml` (a senha real não deve ser versionada):

```yaml
grafana:
  adminPassword: "DEFINIR-SENHA-FORTE"
  service:
    type: NodePort
    nodePort: 30300
prometheus:
  prometheusSpec:
    retention: 2d
    resources:
      requests:
        memory: 400Mi
        cpu: 100m
alertmanager:
  enabled: false
```

### Instalação

```bash
helm install monitoring prometheus-community/kube-prometheus-stack \
  -n monitoring --create-namespace -f ~/monitoring-values.yaml

helm install loki grafana/loki-stack -n monitoring \
  --set grafana.enabled=false,prometheus.enabled=false,promtail.enabled=true,loki.isDefault=false

kubectl get pods -n monitoring
```

O parâmetro `loki.isDefault=false` é obrigatório (ver problemas encontrados). O chart `loki-stack` é marcado como obsoleto, mas funciona para o escopo do projeto.

### Acesso ao Grafana

- URL: `http://<server_public_ip>:30300`
- Usuário: `admin`
- Senha: a definida em `adminPassword`. Para recuperar a senha em uso:

```bash
sudo kubectl get secret monitoring-grafana -n monitoring -o jsonpath='{.data.admin-password}' | base64 -d; echo
```

A porta 30300 só é acessível pelo IP liberado no security group. Em redes que bloqueiam HTTP puro (como a da faculdade), usar túnel SSH a partir de uma máquina com SSH liberado:

```bash
ssh -L 3000:localhost:30300 ubuntu@<server_public_ip>
# depois abrir http://localhost:3000
```

### Evidências

- Dashboard: em *Dashboards*, "Kubernetes / Compute Resources / Cluster" (item 5 do enunciado).
- Logs: em *Explore*, fonte Loki, consulta `{namespace="monitoring"}` (item 4 do enunciado).

## 7. Problemas encontrados e soluções

| Problema | Causa | Solução |
|---|---|---|
| `NoCredentials` no AWS CLI | Arquivo `~/.aws/credentials` inexistente | Criar o arquivo com as credenciais do painel do lab e definir a região |
| `ssh ubuntu@<server_public_ip>` falhou | O texto entre `< >` foi interpretado como redirecionamento do shell | Usar o IP real ou `terraform output -raw server_public_ip` |
| Comandos YAML executados como comando do shell | Blocos grandes colados direto no terminal | Criar arquivos com `nano` ou `cat <<'EOF'` e colar em blocos pequenos |
| `helm install` com "cannot re-use a name that is still in use" | Instalação anterior já existia | `helm uninstall` das duas releases e `kubectl delete pvc --all -n monitoring`, depois reinstalar |
| Grafana em `CrashLoopBackOff` | "Only one datasource per organization can be marked as default": Prometheus e Loki marcados como padrão | Remover `additionalDataSources` dos valores, instalar o Loki com `loki.isDefault=false`, `helm upgrade` e `kubectl rollout restart deploy/monitoring-grafana -n monitoring` |
| Grafana inacessível pela rede da faculdade | A rede bloqueia sites sem HTTPS | Acessar de uma rede liberada, usar túnel SSH ou gravar a demo |

## 8. Status e dependências

| Item | Status | Pronto | Aguardando |
|---|---|---|---|
| 8. Terraform | Parcial | Rede em 2 AZs, security group, SQS com DLQ, 2 EC2 com k3s | Desenho (1), banco (5), Lambda (7), repositório (2); falta ALB |
| 9. Kubernetes | Parcial | Cluster k3s com 2 nós | Imagens do frontend (3) e backend (4), fila (6), banco (5) e ALB |
| 10. Observabilidade | Parcial | Prometheus, Loki, Promtail e Grafana funcionando | App no cluster (9), `/metrics` e logs JSON do backend (4), logs da Lambda (7) |

### Combinados necessários com o grupo

- Lista final de serviços e portas (desenho da arquitetura).
- Imagens Docker publicadas em Docker Hub ou GHCR, com nome e porta.
- Rota `/health`, rota `/metrics` e logs em JSON em cada serviço.
- Variáveis de ambiente de cada serviço (endereço do banco, URL da fila).
- Runtime da Lambda e definição do banco (RDS ou container).

## 9. Segurança e custos

- Nunca versionar credenciais do Learner Lab, `terraform.tfstate` (contém o token do k3s), `*.tfvars` ou senhas. O `.gitignore` da pasta do Terraform já exclui `*.tfstate*`, `.terraform/` e `*.tfvars`.
- A senha do Grafana deve ser trocada na primeira entrada (*Profile > Change password*).
- As regras de entrada usam IPs `/32`. Se o IP mudar, ajustar o `main.tf` e rodar `terraform apply`.
- O orçamento do lab é consumido pela conta cujas credenciais foram usadas. Rodar `terraform destroy` ao encerrar a sessão.
- Recursos de alta disponibilidade como RDS Multi-AZ costumam ser bloqueados no lab; descrever no README principal como seriam em produção.

## 10. Próximos passos

1. Versionar o Terraform e o script de instalação do monitoramento no repositório.
2. Tirar os prints do dashboard e dos logs.
3. Receber as imagens e criar os manifests, HPA e Ingress.
4. Adicionar ALB e, conforme definição do grupo, banco e Lambda ao Terraform.
5. Conectar `/metrics` do backend ao Prometheus e criar o dashboard da aplicação.
6. Executar o teste de alta disponibilidade e registrar a evidência.
