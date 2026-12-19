const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const dir = path.join(__dirname, '..', 'data');
fs.mkdirSync(dir, { recursive: true });
const db = new Database(process.env.DB_FILE || path.join(dir, 'nasiya.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS shops (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  code TEXT UNIQUE NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS admins (
  tg_id INTEGER PRIMARY KEY,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  name TEXT
);
CREATE TABLE IF NOT EXISTS customers (
  tg_id INTEGER PRIMARY KEY,
  phone TEXT NOT NULL,
  name TEXT
);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE TABLE IF NOT EXISTS debts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id INTEGER NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  debtor_name TEXT NOT NULL,
  name_lc TEXT NOT NULL,
  phone TEXT NOT NULL,
  amount INTEGER NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0,
  due_date TEXT NOT NULL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_by INTEGER,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT,
  last_reminded TEXT
);
CREATE INDEX IF NOT EXISTS idx_debts_shop ON debts(shop_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_debts_phone ON debts(phone, status);
`);

const genCode = () => crypto.randomBytes(3).toString('hex').toUpperCase();

module.exports = {
  // ---- do'kon va adminlar
  getAdmin: id =>
    db.prepare(`SELECT a.tg_id, a.shop_id, s.name AS shop_name, s.code AS shop_code
                FROM admins a JOIN shops s ON s.id = a.shop_id WHERE a.tg_id = ?`).get(id),
  getShop: id => db.prepare('SELECT * FROM shops WHERE id = ?').get(id),
  createShop(name, tgId, adminName) {
    return db.transaction(() => {
      let code;
      do { code = genCode(); } while (db.prepare('SELECT 1 FROM shops WHERE code = ?').get(code));
      const r = db.prepare('INSERT INTO shops(name, code) VALUES(?, ?)').run(name, code);
      db.prepare('INSERT OR REPLACE INTO admins(tg_id, shop_id, name) VALUES(?, ?, ?)').run(tgId, r.lastInsertRowid, adminName);
      return r.lastInsertRowid;
    })();
  },
  joinShop(code, tgId, adminName) {
    const s = db.prepare('SELECT * FROM shops WHERE code = ?').get(String(code).trim().toUpperCase());
    if (!s) return null;
    db.prepare('INSERT OR REPLACE INTO admins(tg_id, shop_id, name) VALUES(?, ?, ?)').run(tgId, s.id, adminName);
    return s;
  },
  renameShop: (id, name) => db.prepare('UPDATE shops SET name = ? WHERE id = ?').run(name, id),
  leaveShop: tgId => db.prepare('DELETE FROM admins WHERE tg_id = ?').run(tgId),
  adminsOfShop: shopId => db.prepare('SELECT * FROM admins WHERE shop_id = ?').all(shopId),

  // ---- mijozlar (qarzdorlar) - botga ulangan
  saveCustomer: (tgId, phone, name) =>
    db.prepare(`INSERT INTO customers(tg_id, phone, name) VALUES(?, ?, ?)
                ON CONFLICT(tg_id) DO UPDATE SET phone = excluded.phone, name = excluded.name`).run(tgId, phone, name),
  getCustomer: tgId => db.prepare('SELECT * FROM customers WHERE tg_id = ?').get(tgId),
  customerByPhone: phone => db.prepare('SELECT * FROM customers WHERE phone = ? LIMIT 1').get(phone),

  // ---- nasiyalar
  addDebt: d =>
    db.prepare(`INSERT INTO debts(shop_id, debtor_name, name_lc, phone, amount, due_date, note, created_by)
                VALUES(?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(d.shop_id, d.name, d.name.toLowerCase(), d.phone, d.amount, d.due, d.note || null, d.created_by).lastInsertRowid,
  getDebt: (id, shopId) => db.prepare('SELECT * FROM debts WHERE id = ? AND shop_id = ?').get(id, shopId),
  listOpen: (shopId, offset, limit) =>
    db.prepare(`SELECT * FROM debts WHERE shop_id = ? AND status = 'open'
                ORDER BY due_date ASC, id ASC LIMIT ? OFFSET ?`).all(shopId, limit, offset),
  countOpen: shopId => db.prepare(`SELECT COUNT(*) c FROM debts WHERE shop_id = ? AND status = 'open'`).get(shopId).c,
  sumOpen: shopId =>
    db.prepare(`SELECT COALESCE(SUM(amount - paid), 0) s FROM debts WHERE shop_id = ? AND status = 'open'`).get(shopId).s,
  search(shopId, q) {
    const like = `%${q.toLowerCase()}%`;
    const digits = q.replace(/\D/g, '');
    return db.prepare(`SELECT * FROM debts WHERE shop_id = ? AND status = 'open'
                       AND (name_lc LIKE ? OR (? != '' AND phone LIKE ?))
                       ORDER BY due_date ASC LIMIT 8`).all(shopId, like, digits, `%${digits}%`);
  },
  dueForShop: (shopId, date, limit = 30) =>
    db.prepare(`SELECT * FROM debts WHERE shop_id = ? AND status = 'open' AND due_date <= ?
                ORDER BY due_date ASC LIMIT ?`).all(shopId, date, limit),
  dueUntil: date => db.prepare(`SELECT * FROM debts WHERE status = 'open' AND due_date <= ? ORDER BY shop_id, due_date`).all(date),
  markPaid(id) {
    db.prepare(`UPDATE debts SET paid = amount, status = 'paid', paid_at = CURRENT_TIMESTAMP WHERE id = ?`).run(id);
  },
  addPayment(id, amount) {
    db.prepare('UPDATE debts SET paid = MIN(amount, paid + ?) WHERE id = ?').run(amount, id);
    db.prepare(`UPDATE debts SET status = 'paid', paid_at = CURRENT_TIMESTAMP WHERE id = ? AND paid >= amount`).run(id);
    return db.prepare('SELECT * FROM debts WHERE id = ?').get(id);
  },
  setDue: (id, date) => db.prepare('UPDATE debts SET due_date = ?, last_reminded = NULL WHERE id = ?').run(date, id),
  deleteDebt: id => db.prepare('DELETE FROM debts WHERE id = ?').run(id),
  setReminded: (id, date) => db.prepare('UPDATE debts SET last_reminded = ? WHERE id = ?').run(date, id),
  debtsByPhone: phone =>
    db.prepare(`SELECT d.*, s.name AS shop_name FROM debts d JOIN shops s ON s.id = d.shop_id
                WHERE d.phone = ? AND d.status = 'open' ORDER BY d.due_date`).all(phone),
  allForExport: shopId => db.prepare('SELECT * FROM debts WHERE shop_id = ? ORDER BY id').all(shopId),
  stats(shopId, today) {
    const one = (sql, ...p) => db.prepare(sql).get(shopId, ...p);
    return {
      open: one(`SELECT COUNT(*) c, COALESCE(SUM(amount-paid),0) s FROM debts WHERE shop_id=? AND status='open'`),
      overdue: one(`SELECT COUNT(*) c, COALESCE(SUM(amount-paid),0) s FROM debts WHERE shop_id=? AND status='open' AND due_date < ?`, today),
      today: one(`SELECT COUNT(*) c, COALESCE(SUM(amount-paid),0) s FROM debts WHERE shop_id=? AND status='open' AND due_date = ?`, today),
      collected: one(`SELECT COALESCE(SUM(paid),0) s FROM debts WHERE shop_id=?`).s,
      closed: one(`SELECT COUNT(*) c FROM debts WHERE shop_id=? AND status='paid'`).c,
    };
  },
};
