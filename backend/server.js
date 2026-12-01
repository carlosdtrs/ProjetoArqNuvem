const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const { v4: uuidv4 } = require('uuid');
const client = require('prom-client');

const app = express();
app.use(cors());
app.use(express.json());

// Configuração por variáveis de ambiente. Os padrões são os mesmos valores que
// o código tinha fixos, então o docker-compose continua funcionando sem ajustes.
const config = {
  port: Number(process.env.PORT) || 3000,
  db: {
    host: process.env.DB_HOST || 'postgres-orders',
    port: Number(process.env.DB_PORT) || 5432,
    user: process.env.DB_USER || 'shopflow_user',
    password: process.env.DB_PASSWORD || 'shopflow_password',
    database: process.env.DB_NAME || 'orders_db',
  },
};

const pool = new Pool(config.db);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Logs em JSON, uma linha por evento, para o Promtail/Loki indexar.
const log = (level, msg, extra = {}) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), level, msg, ...extra }));

// Métricas Prometheus em /metrics
client.collectDefaultMetrics();
const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duração das requisições HTTP',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
});
const ordersCreated = new client.Counter({
  name: 'orders_created_total',
  help: 'Pedidos criados com sucesso',
});

app.use((req, res, next) => {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const seconds = Number(process.hrtime.bigint() - start) / 1e9;
    const route = req.route ? req.baseUrl + req.route.path : req.path;
    if (route !== '/metrics' && route !== '/health') {
      httpDuration.labels(req.method, route, String(res.statusCode)).observe(seconds);
      log('info', 'request', {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        ms: Math.round(seconds * 1000),
      });
    }
  });
  next();
});

// Liveness: o processo está de pé (não depende do banco).
app.get('/health', (req, res) => res.json({ status: 'ok' }));

// Readiness: o banco responde.
app.get('/ready', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ready' });
  } catch (error) {
    log('error', 'banco indisponível', { error: error.message });
    res.status(503).json({ status: 'db_unavailable' });
  }
});

app.get('/metrics', async (req, res) => {
  res.set('Content-Type', client.register.contentType);
  res.end(await client.register.metrics());
});

app.get('/api/v1/orders', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM orders ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (error) {
    log('error', 'falha ao listar pedidos', { error: error.message });
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/v1/orders', async (req, res) => {
  const order = req.body || {};
  if (!UUID_RE.test(order.userId || '') || !Array.isArray(order.items) || order.items.length === 0) {
    return res.status(400).json({ error: 'userId (UUID) e ao menos um item são obrigatórios' });
  }

  const db = await pool.connect();
  try {
    const orderId = uuidv4();
    await db.query('BEGIN');
    await db.query(
      'INSERT INTO orders (id, user_id, total_amount, status) VALUES ($1, $2, $3, $4)',
      [orderId, order.userId, order.totalAmount, 'CREATED']
    );
    for (const item of order.items) {
      await db.query(
        `INSERT INTO order_items (id, order_id, product_id, product_name, unit_price, quantity)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [uuidv4(), orderId, item.productId, item.productName, item.unitPrice, item.quantity]
      );
    }
    await db.query('COMMIT');
    ordersCreated.inc();
    log('info', 'pedido criado', { orderId, items: order.items.length });
    res.status(201).json({ id: orderId, status: 'CREATED' });
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    log('error', 'falha ao criar pedido', { error: error.message });
    res.status(500).json({ error: error.message });
  } finally {
    db.release();
  }
});

const server = app.listen(config.port, () => {
  log('info', 'API ShopFlow iniciada', { port: config.port, dbHost: config.db.host });
});

// Encerramento limpo: o Kubernetes envia SIGTERM antes de parar o pod.
process.on('SIGTERM', () => {
  log('info', 'SIGTERM recebido, encerrando');
  server.close(() => pool.end().then(() => process.exit(0)));
});
