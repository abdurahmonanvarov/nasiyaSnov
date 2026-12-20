const { Pool, types } = require('pg');
const crypto = require('crypto');

// BIGINT (20) va NUMERIC (1700) ni matn emas, son sifatida qaytaramiz
types.setTypeParser(20, v => parseInt(v, 10));
types.setTypeParser(1700, v => parseFloat(v));

if (!process.env.DATABASE_URL) {
  console.error('❌ DATABASE_URL topilmadi. PostgreSQL (masalan Neon) ulanish manzilini .env / Render Environment ga yozing.');
  process.exit(1);
}
const local = /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL);
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: local ? false : { rejectUnauthorized: false },
  max: 5,
});
pool.on('error', e => console.error('PG pool xato:', e.message));

const q = (text, params) => pool.query(text, params);
const one = async (text, params) => (await q(text, params)).rows[0];
const all = async (text, params) => (await q(text, params)).rows;
const genCode = () => crypto.randomBytes(3).toString('hex').toUpperCase();

module.exports = {
  pool,
  async init() {
    await q(`
CREATE TABLE IF NOT EXISTS shops (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  code TEXT UNIQUE NOT NULL,
  created_at TIMESTAMPTZ DEFAULT now()
);
CREATE TABLE IF NOT EXISTS admins (
  tg_id BIGINT PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  name TEXT
);
CREATE TABLE IF NOT EXISTS customers (
  tg_id BIGINT PRIMARY KEY,
  phone TEXT NOT NULL,
  name TEXT
);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE TABLE IF NOT EXISTS debts (
  id SERIAL PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  debtor_name TEXT NOT NULL,
  name_lc TEXT NOT NULL,
  phone TEXT NOT NULL,
  amount BIGINT NOT NULL,
  paid BIGINT NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_by BIGINT,
  created_at TIMESTAMPTZ DEFAULT now(),
  paid_at TIMESTAMPTZ,
  last_reminded TEXT
);
CREATE INDEX IF NOT EXISTS idx_debts_shop ON debts(shop_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_debts_phone ON debts(phone, status);
`);
  },

  // ---- do'kon va adminlar
  getAdmin: id =>
    one(`SELECT a.tg_id, a.shop_id, s.name AS shop_name, s.code AS shop_code
         FROM admins a JOIN shops s ON s.id = a.shop_id WHERE a.tg_id = $1`, [id]),
  getShop: id => one('SELECT * FROM shops WHERE id = $1', [id]),
  async createShop(name, tgId, adminName) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      let code;
      do { code = genCode(); } while ((await c.query('SELECT 1 FROM shops WHERE code = $1', [code])).rowCount);
      const r = await c.query('INSERT INTO shops(name, code) VALUES($1, $2) RETURNING id', [name, code]);
      await c.query(
        `INSERT INTO admins(tg_id, shop_id, name) VALUES($1, $2, $3)
         ON CONFLICT (tg_id) DO UPDATE SET shop_id = EXCLUDED.shop_id, name = EXCLUDED.name`,
        [tgId, r.rows[0].id, adminName]);
      await c.query('COMMIT');
      return r.rows[0].id;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      throw e;
    } finally {
      c.release();
    }
  },
  async joinShop(code, tgId, adminName) {
    const s = await one('SELECT * FROM shops WHERE code = $1', [String(code).trim().toUpperCase()]);
    if (!s) return null;
    await q(`INSERT INTO admins(tg_id, shop_id, name) VALUES($1, $2, $3)
             ON CONFLICT (tg_id) DO UPDATE SET shop_id = EXCLUDED.shop_id, name = EXCLUDED.name`, [tgId, s.id, adminName]);
    return s;
  },
  renameShop: (id, name) => q('UPDATE shops SET name = $1 WHERE id = $2', [name, id]),
  leaveShop: tgId => q('DELETE FROM admins WHERE tg_id = $1', [tgId]),
  adminsOfShop: shopId => all('SELECT * FROM admins WHERE shop_id = $1', [shopId]),

  // ---- mijozlar (qarzdorlar) - botga ulangan
  saveCustomer: (tgId, phone, name) =>
    q(`INSERT INTO customers(tg_id, phone, name) VALUES($1, $2, $3)
       ON CONFLICT (tg_id) DO UPDATE SET phone = EXCLUDED.phone, name = EXCLUDED.name`, [tgId, phone, name]),
  getCustomer: tgId => one('SELECT * FROM customers WHERE tg_id = $1', [tgId]),
  customerByPhone: phone => one('SELECT * FROM customers WHERE phone = $1 LIMIT 1', [phone]),

  // ---- nasiyalar
  async addDebt(d) {
    const r = await one(
      `INSERT INTO debts(shop_id, debtor_name, name_lc, phone, amount, due_date, note, created_by)
       VALUES($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [d.shop_id, d.name, d.name.toLowerCase(), d.phone, d.amount, d.due, d.note || null, d.created_by]);
    return r.id;
  },
  getDebt: (id, shopId) => one('SELECT * FROM debts WHERE id = $1 AND shop_id = $2', [id, shopId]),
  listOpen: (shopId, offset, limit) =>
    all(`SELECT * FROM debts WHERE shop_id = $1 AND status = 'open'
         ORDER BY due_date ASC, id ASC LIMIT $2 OFFSET $3`, [shopId, limit, offset]),
  async countOpen(shopId) {
    return (await one(`SELECT COUNT(*) AS c FROM debts WHERE shop_id = $1 AND status = 'open'`, [shopId])).c;
  },
  async sumOpen(shopId) {
    return (await one(`SELECT COALESCE(SUM(amount - paid), 0) AS s FROM debts WHERE shop_id = $1 AND status = 'open'`, [shopId])).s;
  },
  search(shopId, text) {
    const like = `%${text.toLowerCase().replace(/[%_\\]/g, m => '\\' + m)}%`;
    const digits = text.replace(/\D/g, '');
    return all(`SELECT * FROM debts WHERE shop_id = $1 AND status = 'open'
                AND (name_lc LIKE $2 OR ($3::text <> '' AND phone LIKE $4))
                ORDER BY due_date ASC LIMIT 8`, [shopId, like, digits, `%${digits}%`]);
  },
  dueForShop: (shopId, date, limit = 30) =>
    all(`SELECT * FROM debts WHERE shop_id = $1 AND status = 'open' AND due_date <= $2
         ORDER BY due_date ASC LIMIT $3`, [shopId, date, limit]),
  dueUntil: date => all(`SELECT * FROM debts WHERE status = 'open' AND due_date <= $1 ORDER BY shop_id, due_date`, [date]),
  markPaid: id => q(`UPDATE debts SET paid = amount, status = 'paid', paid_at = now() WHERE id = $1`, [id]),
  async addPayment(id, amount) {
    return one(
      `UPDATE debts SET
         paid = LEAST(amount, paid + $1),
         status = CASE WHEN LEAST(amount, paid + $1) >= amount THEN 'paid' ELSE status END,
         paid_at = CASE WHEN LEAST(amount, paid + $1) >= amount THEN now() ELSE paid_at END
       WHERE id = $2 RETURNING *`, [amount, id]);
  },
  setDue: (id, date) => q('UPDATE debts SET due_date = $1, last_reminded = NULL WHERE id = $2', [date, id]),
  deleteDebt: id => q('DELETE FROM debts WHERE id = $1', [id]),
  setReminded: (id, date) => q('UPDATE debts SET last_reminded = $1 WHERE id = $2', [date, id]),
  debtsByPhone: phone =>
    all(`SELECT d.*, s.name AS shop_name FROM debts d JOIN shops s ON s.id = d.shop_id
         WHERE d.phone = $1 AND d.status = 'open' ORDER BY d.due_date`, [phone]),
  allForExport: shopId => all('SELECT * FROM debts WHERE shop_id = $1 ORDER BY id', [shopId]),
  async stats(shopId, today) {
    const agg = (cond, p = []) =>
      one(`SELECT COUNT(*) AS c, COALESCE(SUM(amount - paid), 0) AS s FROM debts
           WHERE shop_id = $1 AND status = 'open' ${cond}`, [shopId, ...p]);
    const [open, overdue, due, collected, closed] = await Promise.all([
      agg(''),
      agg('AND due_date < $2', [today]),
      agg('AND due_date = $2', [today]),
      one('SELECT COALESCE(SUM(paid), 0) AS s FROM debts WHERE shop_id = $1', [shopId]),
      one(`SELECT COUNT(*) AS c FROM debts WHERE shop_id = $1 AND status = 'paid'`, [shopId]),
    ]);
    return { open, overdue, today: due, collected: collected.s, closed: closed.c };
  },
};
