# ShopFlow v3 — loja com perfis, checkout e recibo

## Perfis
| Usuário | Perfil | Pode |
|---|---|---|
| cliente.01 … cliente.15 | cliente | buscar produtos, comprar (checkout), ver seus pedidos/recibos |
| vendedor.01, vendedor.02 | vendedor | criar/editar anúncios, ver pedidos dos seus produtos |
| supervisor.01 | supervisor | listar/bloquear usuários, ver/cancelar pedidos, gerir anúncios |

Senhas geradas no deploy (`~/.segredos` no CloudShell): `grep SF_PASS ~/.segredos`.

## Checkout
Identificação (nome, e-mail, telefone, CPF), endereço (CEP, rua, número, bairro, cidade, UF) e pagamento
simulado (PIX / cartão / boleto; só os 4 últimos dígitos são guardados). Gera recibo `SF-AAAA-NNNNNN`
com o pod que atendeu. Cartão de teste: 4111 1111 1111 1111.

## Deploy
1. Upload deste pacote no CloudShell e `tar xzf shopflow-v3.tar.gz && cd shopflow-v3`
2. `bash scripts/deploy-v3.sh`
3. Rollback: `bash scripts/deploy-v3.sh rollback`

## Roteiro da dinâmica em aula (HA ao vivo)
1. Projetar a loja `https://<IP>/` e o Grafana (dashboard "HA e Escalabilidade").
2. Professor entra como `vendedor.01` e cria um anúncio (ex.: "Prêmio Misterioso").
3. Colegas entram como `cliente.NN`; o primeiro que achar o produto pela busca e finalizar a compra ganha o prêmio
   (o recibo comprova data/hora e número).
4. Durante a corrida, derrubar um pod:
   `kubectl -n shopflow delete pod -l app=backend --field-selector=status.phase=Running | head -1`
   (ou `kubectl -n shopflow delete pod <nome-do-pod>`). A loja segue respondendo; o rodapé "Atendido por"
   muda de pod.
5. Opcional: gerar carga e ver o HPA escalar (2→5 réplicas).
6. `supervisor.01` mostra a gestão: bloquear um cliente, cancelar pedido (estoque volta).
