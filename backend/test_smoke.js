// Teste de fumaça da API. Uso: API=http://localhost:3300 node test_smoke.js
const API = (process.env.API || 'http://localhost:3300') + '/api/v1';
const pw = { cliente: process.env.T_CLI, vendedor: process.env.T_VEN, supervisor: process.env.T_SUP };
let falhas = 0;
const ok = (c, m) => { console.log(c ? 'OK   ' : 'FALHA', m); if (!c) falhas += 1; };
async function call(method, path, token, body) {
  const r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data, pod: r.headers.get('x-served-by') };
}
const login = async (u, p) => (await call('POST', '/auth/login', null, { username: u, password: p }));
const checkout = (items, method = 'CARTAO') => ({
  items,
  customer: { fullName: 'Maria da Silva', email: 'maria@exemplo.com', cpf: '123.456.789-09', phone: '(51) 99999-0000' },
  address: { zip: '90010-000', street: 'Rua das Flores', number: '100', complement: 'Ap 2', district: 'Centro', city: 'Porto Alegre', state: 'rs' },
  payment: method === 'CARTAO' ? { method, cardNumber: '4111 1111 1111 1111', expiry: '12/30', cvv: '123', holder: 'MARIA SILVA', installments: 3 } : { method },
});
(async () => {
  ok((await login('cliente.01', 'errada')).status === 401, 'senha errada é recusada');
  const c1 = await login('cliente.01', pw.cliente); ok(c1.status === 200 && c1.data.user.role === 'cliente', 'cliente.01 entra');
  const c15 = await login('cliente.15', pw.cliente); ok(c15.status === 200, 'cliente.15 entra (15 clientes)');
  const v = await login('vendedor.01', pw.vendedor); ok(v.status === 200 && v.data.user.role === 'vendedor', 'vendedor entra');
  const s = await login('supervisor.01', pw.supervisor); ok(s.status === 200 && s.data.user.role === 'supervisor', 'supervisor entra');
  const [tc, tv, ts] = [c1.data.token, v.data.token, s.data.token];

  const lista = await call('GET', '/products'); ok(lista.status === 200 && lista.data.length >= 6, `catálogo público lista ${lista.data.length} produtos`);
  ok(lista.pod, 'resposta traz X-Served-By');
  ok((await call('GET', '/products?q=notebook')).data.length >= 1, 'busca por "notebook" encontra');

  ok((await call('POST', '/products', tc, { name: 'Hack', price: 1, stock: 1 })).status === 403, 'cliente NÃO cria anúncio');
  ok((await call('POST', '/products', null, { name: 'Hack', price: 1, stock: 1 })).status === 401, 'anônimo NÃO cria anúncio');
  const unico = `Produto-Premio-${Date.now()}`;
  const novo = await call('POST', '/products', tv, { name: unico, description: 'Prêmio da aula', category: 'Aula', price: 99.9, stock: 2 });
  ok(novo.status === 201, 'vendedor cria anúncio');
  ok((await call('GET', `/products?q=${unico}`)).data.length === 1, 'anúncio novo aparece na busca');
  ok((await call('POST', '/products', tv, { name: 'x', price: -1, stock: 1 })).status === 400, 'anúncio inválido é recusado');
  const pid = novo.data.id;

  ok((await call('POST', '/orders', tv, checkout([{ productId: pid, quantity: 1 }]))).status === 403, 'vendedor NÃO compra');
  ok((await call('POST', '/orders', tc, { ...checkout([{ productId: pid, quantity: 1 }]), customer: { fullName: 'Maria' } })).status === 400, 'checkout sem dados é recusado');
  const bad = checkout([{ productId: pid, quantity: 1 }]); bad.payment.cardNumber = '4111 1111 1111 1112';
  ok((await call('POST', '/orders', tc, bad)).status === 400, 'cartão inválido é recusado');
  const compra = await call('POST', '/orders', tc, checkout([{ productId: pid, quantity: 2 }]));
  ok(compra.status === 201 && /^SF-\d{4}-\d{6}$/.test(compra.data.receiptNo), `compra concluída, recibo ${compra.data.receiptNo}`);
  ok(compra.data.totalAmount === 199.8, 'total calculado no servidor (199,80)');
  ok(compra.data.payment.last4 === '1111' && !JSON.stringify(compra.data).includes('4111111111111111'), 'só os 4 últimos dígitos do cartão');
  ok(compra.data.customer.cpf.startsWith('***'), 'CPF mascarado no recibo');
  ok((await call('POST', '/orders', tc, checkout([{ productId: pid, quantity: 1 }]))).status === 409, 'estoque esgotado é recusado');
  const oid = compra.data.id;

  ok((await call('GET', `/orders/${oid}`, tc)).status === 200, 'cliente vê o próprio recibo');
  ok((await call('GET', `/orders/${oid}`, c15.data.token)).status === 403, 'outro cliente NÃO vê o recibo');
  ok((await call('GET', `/orders/${oid}`, tv)).status === 200, 'vendedor vê pedido do seu produto');
  ok((await call('GET', '/orders', tc)).data.every((o) => o.buyerUsername === 'cliente.01'), 'cliente lista só os seus pedidos');
  ok((await call('GET', '/admin/users', tc)).status === 403, 'cliente NÃO acessa gestão');
  ok((await call('GET', '/admin/users', tv)).status === 403, 'vendedor NÃO acessa gestão');
  const us = await call('GET', '/admin/users', ts); ok(us.status === 200 && us.data.filter((u) => u.role === 'cliente').length === 15, 'supervisor lista 15 clientes');
  ok((await call('GET', '/orders', ts)).data.some((o) => o.id === oid), 'supervisor vê todos os pedidos');

  const alvo = us.data.find((u) => u.username === 'cliente.15');
  ok((await call('PATCH', `/admin/users/${alvo.id}`, ts, { active: false })).status === 200, 'supervisor bloqueia cliente.15');
  ok((await login('cliente.15', pw.cliente)).status === 401, 'cliente bloqueado não entra');
  ok((await call('GET', '/auth/me', c15.data.token)).status === 401, 'token de cliente bloqueado deixa de valer');
  await call('PATCH', `/admin/users/${alvo.id}`, ts, { active: true });
  ok((await login('cliente.15', pw.cliente)).status === 200, 'cliente desbloqueado volta a entrar');

  ok((await call('POST', `/admin/orders/${oid}/cancel`, tc)).status === 403, 'cliente NÃO cancela pedido');
  ok((await call('POST', `/admin/orders/${oid}/cancel`, ts)).status === 200, 'supervisor cancela pedido');
  const reab = (await call('GET', `/products?q=${unico}`)).data[0];
  ok(reab && reab.stock === 2, 'cancelamento devolve o estoque');
  const boleto = await call('POST', '/orders', tc, checkout([{ productId: pid, quantity: 1 }], 'BOLETO'));
  ok(boleto.status === 201 && boleto.data.status === 'PENDING_PAYMENT', 'boleto fica aguardando pagamento');
  const st = await call('GET', '/admin/stats', ts); ok(st.status === 200 && st.data.orders >= 1, 'supervisor vê resumo');
  console.log(falhas ? `\n${falhas} FALHA(S)` : '\nTODOS OS TESTES PASSARAM');
  process.exit(falhas ? 1 : 0);
})();
