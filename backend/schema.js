// Migração idempotente: cria/ajusta as tabelas e semeia usuários e produtos.
// Roda no início de cada pod, protegida por um lock do PostgreSQL para que as
// réplicas não executem ao mesmo tempo.
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

const DDL = [
  `CREATE EXTENSION IF NOT EXISTS pgcrypto`,
  `CREATE TABLE IF NOT EXISTS users (
     id UUID PRIMARY KEY,
     username TEXT UNIQUE NOT NULL,
     display_name TEXT NOT NULL,
     email TEXT,
     role TEXT NOT NULL CHECK (role IN ('cliente','vendedor','supervisor')),
     password_hash TEXT NOT NULL,
     active BOOLEAN NOT NULL DEFAULT TRUE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS products (
     id UUID PRIMARY KEY,
     name TEXT NOT NULL,
     description TEXT NOT NULL DEFAULT '',
     category TEXT NOT NULL DEFAULT 'Geral',
     price NUMERIC(12,2) NOT NULL CHECK (price >= 0),
     stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
     seller_id UUID REFERENCES users(id),
     active BOOLEAN NOT NULL DEFAULT TRUE,
     created_at TIMESTAMPTZ NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS products_search_idx ON products (lower(name))`,
  `CREATE SEQUENCE IF NOT EXISTS receipt_seq START 1`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS receipt_no TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_name TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_email TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_phone TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_doc TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_zip TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_street TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_number TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_complement TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_district TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_city TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS ship_state TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_method TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_last4 TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS installments INTEGER`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS served_by TEXT`,
  `ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ`,
];

const DEMO_PRODUCTS = [
  ['Smartphone ShopFlow', 'Celulares', 1200.0, 'Tela de 6,5 polegadas, 128 GB.'],
  ['Notebook Pro 14"', 'Computadores', 4500.0, 'Processador de 8 núcleos, 16 GB de RAM, SSD de 512 GB.'],
  ['Fone Bluetooth', 'Áudio', 350.0, 'Cancelamento de ruído e 30 horas de bateria.'],
  ['Smartwatch Fit', 'Wearables', 899.9, 'Monitor de batimentos e GPS.'],
  ['Teclado Mecânico', 'Periféricos', 420.0, 'Switches vermelhos, layout ABNT2.'],
  ['Mouse Sem Fio', 'Periféricos', 150.0, 'Sensor óptico de 1600 DPI.'],
];

async function migrate(pool, log, passwords) {
  const db = await pool.connect();
  try {
    await db.query('SELECT pg_advisory_lock(424242)');
    for (const sql of DDL) await db.query(sql);

    const seeds = [];
    if (passwords.cliente) {
      for (let i = 1; i <= 15; i += 1) {
        const n = String(i).padStart(2, '0');
        seeds.push({ username: `cliente.${n}`, display: `Cliente ${n}`, role: 'cliente', pass: passwords.cliente });
      }
    }
    if (passwords.vendedor) {
      for (let i = 1; i <= 2; i += 1) {
        const n = String(i).padStart(2, '0');
        seeds.push({ username: `vendedor.${n}`, display: `Vendedor ${n}`, role: 'vendedor', pass: passwords.vendedor });
      }
    }
    if (passwords.supervisor) {
      seeds.push({ username: 'supervisor.01', display: 'Supervisor 01', role: 'supervisor', pass: passwords.supervisor });
    }
    let created = 0;
    for (const s of seeds) {
      const exists = await db.query('SELECT 1 FROM users WHERE username = $1', [s.username]);
      if (exists.rowCount) continue;
      const hash = await bcrypt.hash(s.pass, 10);
      await db.query(
        'INSERT INTO users (id, username, display_name, email, role, password_hash) VALUES ($1,$2,$3,$4,$5,$6)',
        [uuidv4(), s.username, s.display, `${s.username}@shopflow.local`, s.role, hash]
      );
      created += 1;
    }
    if (!seeds.length) log('warn', 'senhas iniciais não definidas: usuários não semeados');

    const hasProducts = await db.query('SELECT 1 FROM products LIMIT 1');
    if (!hasProducts.rowCount) {
      const seller = await db.query(`SELECT id FROM users WHERE username = 'vendedor.01'`);
      if (seller.rowCount) {
        for (const [name, category, price, description] of DEMO_PRODUCTS) {
          await db.query(
            'INSERT INTO products (id, name, description, category, price, stock, seller_id) VALUES ($1,$2,$3,$4,$5,$6,$7)',
            [uuidv4(), name, description, category, price, 50, seller.rows[0].id]
          );
        }
      }
    }
    log('info', 'migração concluída', { usuariosCriados: created });
  } finally {
    await db.query('SELECT pg_advisory_unlock(424242)').catch(() => {});
    db.release();
  }
}

module.exports = { migrate };
