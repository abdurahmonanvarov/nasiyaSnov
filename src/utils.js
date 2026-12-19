const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const fmt = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

// Telefon: 9 ta raqamga keltiriladi (901234567)
function normPhone(input) {
  let d = String(input).replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('998')) d = d.slice(3);
  return d.length === 9 ? d : null;
}
const fmtPhone = p => `+998 ${p.slice(0, 2)} ${p.slice(2, 5)} ${p.slice(5, 7)} ${p.slice(7)}`;

// "300000", "300 000", "300min", "300ming", "300k", "1.5mln", "2m"
function parseAmount(input) {
  let s = String(input).toLowerCase().replace(/so['’`ʻ]?m|sum/g, '').replace(/\s+/g, '').replace(',', '.');
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const m = s.match(/^(\d+(?:\.\d+)?)(k|ming|min|mln|million|m)?$/);
  if (!m) return null;
  let n = parseFloat(m[1]);
  const u = m[2];
  if (u === 'k' || u === 'ming' || u === 'min') n *= 1e3;
  else if (u) n *= 1e6;
  n = Math.round(n);
  return n > 0 && n <= 1e12 ? n : null;
}

// Toshkent vaqti (UTC+5)
const today = () => new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
const addDays = (d, n) => {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
const diffDays = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
const fmtDate = d => d.split('-').reverse().join('.');
const pad = n => String(n).padStart(2, '0');

// "bugun", "ertaga", "indinga", "25.12", "25.12.2026", "25/12/26"
function parseDate(input) {
  const s = input.trim().toLowerCase();
  const t = today();
  if (s === 'bugun') return t;
  if (s === 'ertaga') return addDays(t, 1);
  if (s === 'indinga' || s === 'indin') return addDays(t, 2);
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?$/);
  if (!m) return null;
  const d = +m[1], mo = +m[2];
  let year = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : +t.slice(0, 4);
  const build = y => `${y}-${pad(mo)}-${pad(d)}`;
  let iso = build(year);
  if (!m[3] && iso < t) iso = build(++year);
  const dt = new Date(iso + 'T00:00:00Z');
  if (isNaN(dt) || dt.getUTCDate() !== d || dt.getUTCMonth() + 1 !== mo) return null;
  return iso;
}

module.exports = { esc, fmt, cut, normPhone, fmtPhone, parseAmount, today, addDays, diffDays, fmtDate, parseDate };
