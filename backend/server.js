const express = require('express');
const cors = require('cors');
const os = require('os');
const { Pool } = require('pg');
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const client = require('prom-client');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');
const { migrate } = require('./schema');

const app = express();
app.use(cors({ exposedHeaders: ['X-Served-By'] }));
app.use(express.json({ limit: '100kb' }));

const config = {
  port: Number(process.env.PORT) || 3000,
  db: {
    host: process.env.DB_HOST || 'postgres-orders',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'shopflow_user',
    password: process.env.DB_PASSWORD || 'shopflow_password',
    database: process.env.DB_NAME || 'orders_db',
  },
  sqsUrl: process.env.SQS_QUEUE_URL || '',
  region: process.env.AWS_REGION || 'us-west-2',
  jwtSecret: process.env.JWT_SECRET || '',
  jwtTtl: process.env.JWT_TTL || '8h',
  passwords: {
    cliente: process.env.SEED_PASSWORD_CLIENTE || '',
    vendedor: process.env.SEED_PASSWORD_VENDEDOR || '',
    supervisor: process.env.SEED_PASSWORD_SUPERVISOR || '',
  },
  podName: process.env.HOSTNAME || os.hostname(),
};

const pool = new Pool(config.db);
const sqs = config.sqsUrl ? new SQSClient({ region: config.region }) : null;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const log = (level, msg, extra = {}) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, pod: config.podName, ...extra }));

// Sem JWT_SECRET configurado, gera um segredo aleatório por processo. Funciona,
// mas os tokens deixam de valer entre réplicas: em produção o segredo é obrigatório.
const jwtSecret = config.jwtSecret || require('crypto').randomBytes(32).toString('hex');
if (!config.jwtSecret) log('warn', 'JWT_SECRET não definido: tokens não serão válidos entre réplicas');

client.collectDefaultMetrics();
const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds', help: 'Duração das requisições HTTP',
  labelNames: ['method', 'route', 'status'], buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
});
const ordersCreated = new client.Counter({ name: 'orders_created_total', help: 'Pedidos criados com sucesso' });
const eventsPublished = new client.Counter({
  name: 'orders_events_published_total', help: 'Eventos de pedido enviados à fila SQS', labelNames: ['result'],
});
const loginsTotal = new client.Counter({
  name: 'logins_total', help: 'Tentativas de login', labelNames: ['result', 'role'],
});
const productsCreated = new client.Counter({ name: 'products_created_total', help: 'Anúncios criados' });

async function publishEvent(event) {
  if (!sqs) return;
  try {
    const out = await sqs.send(new SendMessageCommand({ QueueUrl: config.sqsUrl, MessageBody: JSON.stringify(event) }));
    eventsPublished.labels('ok').inc();
    log('info', 'evento publicado na SQS', { orderId: event.orderId, messageId: out.MessageId });
  } catch (error) {
    eventsPublished.labels('error').inc();
    log('error', 'falha ao publicar evento na SQS', { orderId: event.orderId, error: error.message });
  }
}

// Em toda resposta: qual pod atendeu. Usado na demonstração de alta disponibilidade.
app.use((req, res, next) => {
  res.set('X-Served-By', config.podName);
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const seconds = Number(process.hrtime.bigint() - start) / 1e9;
    const route = req.route ? req.baseUrl + req.route.path : req.path;
    if (route !== '/metrics' && route !== '/health') {
      httpDuration.labels(req.method, route, String(res.statusCode)).observe(seconds);
      log('info', 'request', { method: req.method, path: req.path, status: res.statusCode, ms: Math.round(seconds * 1000), user: req.user?.username });
    }
  });
  next();
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));
app.get('/ready', async (req, res) => {
  try { await pool.query('SELECT 1'); res.json({ status: 'ready' }); }
  catch (error) { log('error', 'banco indisponível', { error: error.message }); res.status(503).json({ status: 'db_unavailable' }); }
});
app.get('/metrics', async (req, res) => { res.set('Content-Type', client.register.contentType); res.end(await client.register.metrics()); });
app.get('/api/v1/info', (req, res) => res.json({ pod: config.podName, time: new Date().toISOString() }));

// ---------- autenticação ----------
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch((error) => {
  log('error', 'erro não tratado', { path: req.path, error: error.message });
  res.status(500).json({ error: 'Erro interno. Tente novamente.' });
});

const publicUser = (u) => ({ id: u.id, username: u.username, name: u.display_name, role: u.role, active: u.active });

async function auth(req, res, next) {
  const h = req.get('Authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) return res.status(401).json({ error: 'Faça login para continuar.' });
  try {
    const payload = jwt.verify(token, jwtSecret);
    const r = await pool.query('SELECT id, username, display_name, role, active FROM users WHERE id = $1', [payload.sub]);
    if (!r.rowCount || !r.rows[0].active) return res.status(401).json({ error: 'Usuário bloqueado ou inexistente.' });
    req.user = r.rows[0];
    next();
  } catch {
    res.status(401).json({ error: 'Sessão expirada. Faça login novamente.' });
  }
}
const requireRole = (...roles) => (req, res, next) =>
  roles.includes(req.user.role) ? next() : res.status(403).json({ error: 'Seu perfil não tem permissão para esta ação.' });

// Bloqueio simples contra tentativas repetidas de login (por pod).
const failures = new Map();
const lockedFor = (key) => {
  const f = failures.get(key);
  return f && f.count >= 5 && Date.now() - f.last < 60000 ? Math.ceil((60000 - (Date.now() - f.last)) / 1000) : 0;
};

app.post('/api/v1/auth/login', wrap(async (req, res) => {
  const { username = '', password = '' } = req.body || {};
  const key = `${req.ip}|${String(username).toLowerCase()}`;
  const wait = lockedFor(key);
  if (wait) return res.status(429).json({ error: `Muitas tentativas. Aguarde ${wait}s.` });
  const r = await pool.query('SELECT * FROM users WHERE username = $1', [String(username).trim().toLowerCase()]);
  const u = r.rows[0];
  const ok = u && u.active && (await bcrypt.compare(String(password), u.password_hash));
  if (!ok) {
    const f = failures.get(key) || { count: 0, last: 0 };
    failures.set(key, { count: Date.now() - f.last > 60000 ? 1 : f.count + 1, last: Date.now() });
    loginsTotal.labels('fail', u?.role || 'desconhecido').inc();
    log('warn', 'login recusado', { username: String(username).slice(0, 40) });
    return res.status(401).json({ error: u && !u.active ? 'Usuário bloqueado pelo supervisor.' : 'Usuário ou senha inválidos.' });
  }
  failures.delete(key);
  loginsTotal.labels('ok', u.role).inc();
  const token = jwt.sign({ sub: u.id, role: u.role }, jwtSecret, { expiresIn: config.jwtTtl });
  log('info', 'login ok', { username: u.username, role: u.role });
  res.json({ token, user: publicUser(u) });
}));

app.get('/api/v1/auth/me', auth, (req, res) => res.json({ user: publicUser(req.user) }));

// ---------- produtos / anúncios ----------
const productOut = (p) => ({
  id: p.id, name: p.name, description: p.description, category: p.category,
  price: Number(p.price), stock: p.stock, active: p.active, sellerId: p.seller_id,
  sellerName: p.seller_name, createdAt: p.created_at,
});
const PRODUCT_SQL = `SELECT p.*, u.display_name AS seller_name FROM products p LEFT JOIN users u ON u.id = p.seller_id`;

// Catálogo público: busca por nome, descrição ou categoria; mais novos primeiro.
app.get('/api/v1/products', wrap(async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  const params = [];
  let where = 'WHERE p.active = TRUE';
  if (q) {
    params.push(`%${q.replace(/[%_]/g, '')}%`);
    where += ' AND (p.name ILIKE $1 OR p.description ILIKE $1 OR p.category ILIKE $1)';
  }
  const r = await pool.query(`${PRODUCT_SQL} ${where} ORDER BY p.created_at DESC LIMIT 200`, params);
  res.json(r.rows.map(productOut));
}));

function validateProduct(b) {
  const name = String(b.name || '').trim();
  const price = Number(b.price);
  const stock = Number.parseInt(b.stock, 10);
  if (name.length < 3 || name.length > 120) return { error: 'Informe um nome de 3 a 120 caracteres.' };
  if (!Number.isFinite(price) || price <= 0 || price > 1000000) return { error: 'Informe um preço válido.' };
  if (!Number.isInteger(stock) || stock < 0 || stock > 100000) return { error: 'Informe um estoque válido.' };
  return {
    value: {
      name, price: Math.round(price * 100) / 100, stock,
      description: String(b.description || '').trim().slice(0, 1000),
      category: String(b.category || 'Geral').trim().slice(0, 40) || 'Geral',
    },
  };
}

app.get('/api/v1/products/mine', auth, requireRole('vendedor', 'supervisor'), wrap(async (req, res) => {
  const r = req.user.role === 'supervisor'
    ? await pool.query(`${PRODUCT_SQL} ORDER BY p.created_at DESC LIMIT 300`)
    : await pool.query(`${PRODUCT_SQL} WHERE p.seller_id = $1 ORDER BY p.created_at DESC`, [req.user.id]);
  res.json(r.rows.map(productOut));
}));

app.post('/api/v1/products', auth, requireRole('vendedor'), wrap(async (req, res) => {
  const v = validateProduct(req.body || {});
  if (v.error) return res.status(400).json({ error: v.error });
  const id = uuidv4();
  await pool.query(
    'INSERT INTO products (id, name, description, category, price, stock, seller_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
    [id, v.value.name, v.value.description, v.value.category, v.value.price, v.value.stock, req.user.id]
  );
  productsCreated.inc();
  log('info', 'anúncio criado', { productId: id, seller: req.user.username, name: v.value.name });
  const r = await pool.query(`${PRODUCT_SQL} WHERE p.id = $1`, [id]);
  res.status(201).json(productOut(r.rows[0]));
}));

async function loadOwned(req, res) {
  if (!UUID_RE.test(req.params.id)) { res.status(400).json({ error: 'Identificador inválido.' }); return null; }
  const r = await pool.query('SELECT * FROM products WHERE id = $1', [req.params.id]);
  const p = r.rows[0];
  if (!p) { res.status(404).json({ error: 'Anúncio não encontrado.' }); return null; }
  if (req.user.role !== 'supervisor' && p.seller_id !== req.user.id) {
    res.status(403).json({ error: 'Este anúncio pertence a outro vendedor.' }); return null;
  }
  return p;
}

app.put('/api/v1/products/:id', auth, requireRole('vendedor', 'supervisor'), wrap(async (req, res) => {
  const p = await loadOwned(req, res); if (!p) return;
  const v = validateProduct({ ...p, ...req.body });
  if (v.error) return res.status(400).json({ error: v.error });
  const active = typeof req.body.active === 'boolean' ? req.body.active : p.active;
  await pool.query(
    'UPDATE products SET name=$1, description=$2, category=$3, price=$4, stock=$5, active=$6 WHERE id=$7',
    [v.value.name, v.value.description, v.value.category, v.value.price, v.value.stock, active, p.id]
  );
  const r = await pool.query(`${PRODUCT_SQL} WHERE p.id = $1`, [p.id]);
  res.json(productOut(r.rows[0]));
}));

app.delete('/api/v1/products/:id', auth, requireRole('vendedor', 'supervisor'), wrap(async (req, res) => {
  const p = await loadOwned(req, res); if (!p) return;
  await pool.query('UPDATE products SET active = FALSE WHERE id = $1', [p.id]);
  log('info', 'anúncio desativado', { productId: p.id, by: req.user.username });
  res.json({ id: p.id, active: false });
}));

// ---------- pedidos / checkout ----------
const digits = (s) => String(s || '').replace(/\D/g, '');
const luhn = (num) => {
  let sum = 0; let alt = false;
  for (let i = num.length - 1; i >= 0; i -= 1) {
    let d = Number(num[i]);
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d; alt = !alt;
  }
  return sum % 10 === 0;
};

function validateCheckout(b) {
  const c = b.customer || {}; const a = b.address || {}; const p = b.payment || {};
  const fullName = String(c.fullName || '').trim();
  const email = String(c.email || '').trim();
  const doc = digits(c.cpf);
  const phone = digits(c.phone);
  if (fullName.split(/\s+/).length < 2 || fullName.length > 120) return { error: 'Informe o nome completo.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: 'Informe um e-mail válido.' };
  if (doc.length !== 11) return { error: 'O CPF deve ter 11 dígitos.' };
  if (phone.length < 10 || phone.length > 11) return { error: 'Informe o telefone com DDD.' };
  const zip = digits(a.zip);
  if (zip.length !== 8) return { error: 'O CEP deve ter 8 dígitos.' };
  const street = String(a.street || '').trim(); const number = String(a.number || '').trim();
  const district = String(a.district || '').trim(); const city = String(a.city || '').trim();
  const state = String(a.state || '').trim().toUpperCase();
  if (!street || !number || !district || !city) return { error: 'Preencha rua, número, bairro e cidade.' };
  if (!/^[A-Z]{2}$/.test(state)) return { error: 'Informe a UF com 2 letras.' };
  const method = String(p.method || '').toUpperCase();
  let last4 = null; let installments = 1;
  if (!['CARTAO', 'PIX', 'BOLETO'].includes(method)) return { error: 'Escolha a forma de pagamento.' };
  if (method === 'CARTAO') {
    const num = digits(p.cardNumber);
    if (num.length < 13 || num.length > 19 || !luhn(num)) return { error: 'Número de cartão inválido.' };
    if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(String(p.expiry || ''))) return { error: 'Validade no formato MM/AA.' };
    if (!/^\d{3,4}$/.test(String(p.cvv || ''))) return { error: 'CVV inválido.' };
    if (String(p.holder || '').trim().length < 3) return { error: 'Informe o nome impresso no cartão.' };
    installments = Math.min(Math.max(Number.parseInt(p.installments, 10) || 1, 1), 12);
    last4 = num.slice(-4); // somente os 4 últimos dígitos são guardados; o restante é descartado
  }
  return {
    value: {
      fullName, email, doc, phone, zip, street, number, complement: String(a.complement || '').trim().slice(0, 60),
      district, city, state, method, last4, installments,
    },
  };
}

async function receiptFor(orderId) {
  const o = (await pool.query('SELECT o.*, u.username AS buyer_username FROM orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.id = $1', [orderId])).rows[0];
  if (!o) return null;
  const items = (await pool.query(
    `SELECT oi.product_id, oi.product_name, oi.unit_price, oi.quantity, p.seller_id, s.display_name AS seller_name
       FROM order_items oi LEFT JOIN products p ON p.id::text = oi.product_id LEFT JOIN users s ON s.id = p.seller_id
      WHERE oi.order_id = $1`, [orderId])).rows;
  return {
    id: o.id, receiptNo: o.receipt_no, status: o.status, createdAt: o.created_at, totalAmount: Number(o.total_amount),
    servedBy: o.served_by, buyerUsername: o.buyer_username, sellerIds: [...new Set(items.map((i) => i.seller_id).filter(Boolean))],
    customer: { name: o.buyer_name, email: o.buyer_email, phone: o.buyer_phone, cpf: o.buyer_doc ? `***.***.${o.buyer_doc.slice(6, 9)}-${o.buyer_doc.slice(9)}` : null },
    address: { zip: o.ship_zip, street: o.ship_street, number: o.ship_number, complement: o.ship_complement, district: o.ship_district, city: o.ship_city, state: o.ship_state },
    payment: { method: o.payment_method, last4: o.payment_last4, installments: o.installments },
    items: items.map((i) => ({ productId: i.product_id, name: i.product_name, unitPrice: Number(i.unit_price), quantity: i.quantity, sellerName: i.seller_name })),
  };
}

app.post('/api/v1/orders', auth, requireRole('cliente'), wrap(async (req, res) => {
  const body = req.body || {};
  const v = validateCheckout(body);
  if (v.error) return res.status(400).json({ error: v.error });
  const wanted = Array.isArray(body.items) ? body.items : [];
  if (!wanted.length || wanted.length > 30) return res.status(400).json({ error: 'O carrinho está vazio.' });
  const qtyById = new Map();
  for (const it of wanted) {
    const q = Number.parseInt(it.quantity, 10);
    if (!UUID_RE.test(String(it.productId || '')) || !Number.isInteger(q) || q < 1 || q > 99) {
      return res.status(400).json({ error: 'Item inválido no carrinho.' });
    }
    qtyById.set(it.productId, (qtyById.get(it.productId) || 0) + q);
  }

  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    // FOR UPDATE: dois clientes comprando o último item ao mesmo tempo não vendem acima do estoque.
    const ids = [...qtyById.keys()];
    const rows = (await db.query('SELECT * FROM products WHERE id = ANY($1::uuid[]) ORDER BY id FOR UPDATE', [ids])).rows;
    if (rows.length !== ids.length) { await db.query('ROLLBACK'); return res.status(409).json({ error: 'Um dos produtos não existe mais.' }); }
    let total = 0;
    for (const p of rows) {
      const q = qtyById.get(p.id);
      if (!p.active) { await db.query('ROLLBACK'); return res.status(409).json({ error: `"${p.name}" não está mais disponível.` }); }
      if (p.stock < q) { await db.query('ROLLBACK'); return res.status(409).json({ error: `Estoque insuficiente para "${p.name}" (restam ${p.stock}).` }); }
      total += Number(p.price) * q;
    }
    total = Math.round(total * 100) / 100;
    const orderId = uuidv4();
    const seq = (await db.query(`SELECT nextval('receipt_seq') AS n`)).rows[0].n;
    const receiptNo = `SF-${new Date().getFullYear()}-${String(seq).padStart(6, '0')}`;
    const status = v.value.method === 'BOLETO' ? 'PENDING_PAYMENT' : 'PAID';
    await db.query(
      `INSERT INTO orders (id, user_id, total_amount, status, receipt_no, buyer_name, buyer_email, buyer_phone, buyer_doc,
         ship_zip, ship_street, ship_number, ship_complement, ship_district, ship_city, ship_state,
         payment_method, payment_last4, installments, served_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)`,
      [orderId, req.user.id, total, status, receiptNo, v.value.fullName, v.value.email, v.value.phone, v.value.doc,
        v.value.zip, v.value.street, v.value.number, v.value.complement, v.value.district, v.value.city, v.value.state,
        v.value.method, v.value.last4, v.value.installments, config.podName]
    );
    for (const p of rows) {
      const q = qtyById.get(p.id);
      await db.query(
        'INSERT INTO order_items (id, order_id, product_id, product_name, unit_price, quantity) VALUES ($1,$2,$3,$4,$5,$6)',
        [uuidv4(), orderId, p.id, p.name, p.price, q]
      );
      await db.query('UPDATE products SET stock = stock - $1 WHERE id = $2', [q, p.id]);
    }
    await db.query('COMMIT');
    ordersCreated.inc();
    log('info', 'pedido criado', { orderId, receiptNo, buyer: req.user.username, items: rows.length, total });
    publishEvent({
      type: 'ORDER_CREATED', orderId, receiptNo, userId: req.user.id, buyer: req.user.username,
      totalAmount: total, items: rows.length, paymentMethod: v.value.method, servedBy: config.podName, createdAt: new Date().toISOString(),
    });
    res.status(201).json(await receiptFor(orderId));
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    log('error', 'falha ao criar pedido', { error: error.message });
    res.status(500).json({ error: 'Não foi possível concluir a compra. Tente novamente.' });
  } finally {
    db.release();
  }
}));

const orderRowOut = (o) => ({
  id: o.id, receiptNo: o.receipt_no, status: o.status, createdAt: o.created_at, totalAmount: Number(o.total_amount),
  buyerName: o.buyer_name, buyerUsername: o.buyer_username, paymentMethod: o.payment_method,
});

// Cliente: os próprios pedidos. Vendedor: pedidos com produtos dele. Supervisor: todos.
app.get('/api/v1/orders', auth, wrap(async (req, res) => {
  let r;
  if (req.user.role === 'cliente') {
    r = await pool.query('SELECT o.*, u.username AS buyer_username FROM orders o LEFT JOIN users u ON u.id = o.user_id WHERE o.user_id = $1 ORDER BY o.created_at DESC LIMIT 100', [req.user.id]);
  } else if (req.user.role === 'vendedor') {
    r = await pool.query(
      `SELECT DISTINCT o.*, u.username AS buyer_username FROM orders o
         JOIN order_items oi ON oi.order_id = o.id JOIN products p ON p.id::text = oi.product_id
         LEFT JOIN users u ON u.id = o.user_id WHERE p.seller_id = $1 ORDER BY o.created_at DESC LIMIT 100`, [req.user.id]);
  } else {
    r = await pool.query('SELECT o.*, u.username AS buyer_username FROM orders o LEFT JOIN users u ON u.id = o.user_id ORDER BY o.created_at DESC LIMIT 200');
  }
  res.json(r.rows.map(orderRowOut));
}));

app.get('/api/v1/orders/:id', auth, wrap(async (req, res) => {
  if (!UUID_RE.test(req.params.id)) return res.status(400).json({ error: 'Identificador inválido.' });
  const rc = await receiptFor(req.params.id);
  if (!rc) return res.status(404).json({ error: 'Pedido não encontrado.' });
  const mine = rc.buyerUsername === req.user.username;
  const sells = rc.sellerIds.includes(req.user.id);
  if (!(req.user.role === 'supervisor' || (req.user.role === 'cliente' && mine) || (req.user.role === 'vendedor' && sells))) {
    return res.status(403).json({ error: 'Você não tem acesso a este pedido.' });
  }
  res.json(rc);
}));

// ---------- supervisor ----------
app.get('/api/v1/admin/users', auth, requireRole('supervisor'), wrap(async (req, res) => {
  const r = await pool.query(
    `SELECT u.id, u.username, u.display_name, u.role, u.active, u.created_at,
            (SELECT count(*) FROM orders o WHERE o.user_id = u.id) AS orders,
            (SELECT count(*) FROM products p WHERE p.seller_id = u.id AND p.active) AS listings
       FROM users u ORDER BY u.role, u.username`);
  res.json(r.rows.map((u) => ({ id: u.id, username: u.username, name: u.display_name, role: u.role, active: u.active, orders: Number(u.orders), listings: Number(u.listings) })));
}));

app.patch('/api/v1/admin/users/:id', auth, requireRole('supervisor'), wrap(async (req, res) => {
  if (!UUID_RE.test(req.params.id) || typeof req.body?.active !== 'boolean') return res.status(400).json({ error: 'Requisição inválida.' });
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'Você não pode bloquear a si mesmo.' });
  const r = await pool.query('UPDATE users SET active = $1 WHERE id = $2 RETURNING id, username, active', [req.body.active, req.params.id]);
  if (!r.rowCount) return res.status(404).json({ error: 'Usuário não encontrado.' });
  log('info', req.body.active ? 'usuário desbloqueado' : 'usuário bloqueado', { target: r.rows[0].username, by: req.user.username });
  res.json(r.rows[0]);
}));

app.post('/api/v1/admin/orders/:id/cancel', auth, requireRole('supervisor'), wrap(async (req, res) => {
  if (!UUID_RE.test(req.params.id)) return res.status(400).json({ error: 'Identificador inválido.' });
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const o = (await db.query('SELECT status FROM orders WHERE id = $1 FOR UPDATE', [req.params.id])).rows[0];
    if (!o) { await db.query('ROLLBACK'); return res.status(404).json({ error: 'Pedido não encontrado.' }); }
    if (o.status === 'CANCELLED') { await db.query('ROLLBACK'); return res.status(409).json({ error: 'O pedido já está cancelado.' }); }
    await db.query(`UPDATE orders SET status = 'CANCELLED', cancelled_at = now() WHERE id = $1`, [req.params.id]);
    await db.query(
      `UPDATE products p SET stock = p.stock + oi.quantity FROM order_items oi
        WHERE oi.order_id = $1 AND p.id::text = oi.product_id`, [req.params.id]);
    await db.query('COMMIT');
    log('info', 'pedido cancelado', { orderId: req.params.id, by: req.user.username });
    publishEvent({ type: 'ORDER_CANCELLED', orderId: req.params.id, by: req.user.username, createdAt: new Date().toISOString() });
    res.json({ id: req.params.id, status: 'CANCELLED' });
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    log('error', 'falha ao cancelar pedido', { error: error.message });
    res.status(500).json({ error: 'Não foi possível cancelar o pedido.' });
  } finally { db.release(); }
}));

app.get('/api/v1/admin/stats', auth, requireRole('supervisor'), wrap(async (req, res) => {
  const r = await pool.query(`
    SELECT (SELECT count(*) FROM orders WHERE status <> 'CANCELLED') AS orders,
           (SELECT coalesce(sum(total_amount),0) FROM orders WHERE status <> 'CANCELLED') AS revenue,
           (SELECT count(*) FROM users WHERE role = 'cliente' AND active) AS clients,
           (SELECT count(*) FROM products WHERE active) AS listings`);
  const s = r.rows[0];
  res.json({ orders: Number(s.orders), revenue: Number(s.revenue), clients: Number(s.clients), listings: Number(s.listings), servedBy: config.podName });
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

async function start() {
  for (let attempt = 1; ; attempt += 1) {
    try { await migrate(pool, log, config.passwords); break; }
    catch (error) {
      log('error', 'migração falhou', { attempt, error: error.message });
      if (attempt >= 30) process.exit(1);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  const server = app.listen(config.port, () => log('info', 'API ShopFlow iniciada', { port: config.port, dbHost: config.db.host }));
  process.on('SIGTERM', () => {
    log('info', 'SIGTERM recebido, encerrando');
    server.close(() => pool.end().then(() => process.exit(0)));
  });
}

if (require.main === module) start();
module.exports = { app, pool, migrate, config };
