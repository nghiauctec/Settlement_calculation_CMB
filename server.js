'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const calc = require('./calc/engine');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const INDEX = fs.readFileSync(path.join(ROOT, 'public', 'index.html'));
const MAX_BODY = 512 * 1024;

// Dự án mẫu: 44 hố khoan lấy từ bảng tính Excel gốc
const PRESETS = {};
for (const f of fs.readdirSync(path.join(ROOT, 'data')).filter(f => f.endsWith('.json')).sort()) {
  const id = f.replace(/\.json$/, '');
  PRESETS[id] = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'));
}
const presetInfo = id => {
  const [gp, tai, bh] = id.split('_');
  return { id, bh: bh.replace('BH', 'FS_BH'), giai_phap: gp === 'Vacuum' ? 'vacuum' : 'surcharge', tai };
};

const SEC = {
  'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow'
};
function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SEC });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}


// ================= Đăng nhập =================
// Tài khoản đặt bằng biến môi trường (không lưu trong mã nguồn):
//   APP_USERS = "ten1:matkhau1,ten2:matkhau2"   hoặc   APP_USER + APP_PASSWORD
//   SESSION_SECRET = chuỗi ngẫu nhiên dài (để phiên không mất khi khởi động lại)
const USERS = new Map();
(process.env.APP_USERS || '').split(',').map(s => s.trim()).filter(Boolean).forEach(p => {
  const i = p.indexOf(':'); if (i > 0) USERS.set(p.slice(0, i).trim(), p.slice(i + 1));
});
if (process.env.APP_PASSWORD) USERS.set(process.env.APP_USER || 'admin', process.env.APP_PASSWORD);
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_HOURS = Number(process.env.SESSION_HOURS) || 12;
const COOKIE = 'lunpvd_s';
if (!USERS.size) console.warn('CẢNH BÁO: chưa đặt APP_USERS hoặc APP_PASSWORD, web sẽ bị khóa.');

const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
function makeToken(user) {
  const payload = Buffer.from(JSON.stringify({ u: user, e: Date.now() + SESSION_HOURS * 3600e3 })).toString('base64url');
  return payload + '.' + sign(payload);
}
function readUser(req) {
  const m = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='));
  if (!m) return null;
  const [payload, sig] = m.slice(COOKIE.length + 1).split('.');
  if (!payload || !sig || !safeEq(sig, sign(payload))) return null;
  try { const d = JSON.parse(Buffer.from(payload, 'base64url').toString()); return d.e > Date.now() && USERS.has(d.u) ? d.u : null; }
  catch { return null; }
}
function checkPassword(user, pass) {
  const real = USERS.get(user);
  // so sánh trên băm để thời gian không phụ thuộc độ dài
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  return real != null && crypto.timingSafeEqual(h(real), h(pass));
}
// chặn dò mật khẩu: tối đa 8 lần sai / 15 phút / địa chỉ IP
const FAILS = new Map();
const ipOf = req => (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
function tooMany(ip) {
  const f = FAILS.get(ip); if (!f) return false;
  if (Date.now() - f.t > 15 * 60e3) { FAILS.delete(ip); return false; }
  return f.n >= 8;
}
function noteFail(ip) { const f = FAILS.get(ip) || { n: 0, t: Date.now() }; f.n++; FAILS.set(ip, f); }
const secureCookie = req => (req.headers['x-forwarded-proto'] || '').includes('https') ? '; Secure' : '';

function loginPage(msg = '') {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Đăng nhập · LÚN-PVD</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#eef1f4;font:14px "Segoe UI",system-ui,sans-serif;color:#15212c}
form{background:#fff;border:1px solid #d6dde4;border-radius:10px;padding:26px 28px;width:min(340px,92vw);box-shadow:0 4px 18px rgba(0,0,0,.06)}
h1{font-size:18px;margin:0 0 4px}p{color:#5d6c7b;margin:0 0 16px}label{display:block;margin:10px 0 4px;font-size:13px}
input{width:100%;box-sizing:border-box;padding:8px 10px;border:1px solid #d6dde4;border-radius:6px;font:inherit}
button{margin-top:16px;width:100%;padding:9px;border:0;border-radius:6px;background:#1f5fae;color:#fff;font-weight:600;font:inherit;cursor:pointer}
.err{background:#fbeae8;color:#b9382b;border-radius:6px;padding:7px 10px;margin-bottom:8px}</style></head>
<body><form method="post" action="/login"><h1>LÚN-PVD</h1><p>Tính lún xử lý nền bằng bấc thấm</p>${msg ? `<div class="err">${msg}</div>` : ''}
<label for="u">Tên đăng nhập</label><input id="u" name="u" autocomplete="username" required autofocus>
<label for="p">Mật khẩu</label><input id="p" name="p" type="password" autocomplete="current-password" required>
<button type="submit">Đăng nhập</button></form></body></html>`;
}
const LOGIN_SEC = { ...SEC, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" };
function sendLogin(res, code, msg, extra = {}) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...LOGIN_SEC, ...extra });
  res.end(loginPage(msg));
}
function redirect(res, to, extra = {}) { res.writeHead(303, { Location: to, 'Cache-Control': 'no-store', ...SEC, ...extra }); res.end(); }

const OPS = {
  validate: b => ({ errs: calc.validate(calc.sanitize(b.p)) }),
  run: b => {
    const p = calc.sanitize(b.p), errs = calc.validate(p);
    return errs.length ? { errs } : { result: calc.runAll(p) };
  },
  sens: b => {
    const p = calc.sanitize(b.p), errs = calc.validate(p);
    if (errs.length) return { errs };
    const vals = (Array.isArray(b.values) ? b.values : []).slice(0, 40).map(Number).filter(Number.isFinite);
    const allowed = ['pvd.S', 'gia_tai.tc1', 'gia_tai.tc2', 'gia_tai.z1', 'gia_tai.h_them', 'gia_tai.Pvac', 'thong_so.Pop', 'pvd.ChCv'];
    if (!allowed.includes(b.key)) throw new Error('Tham số không hỗ trợ');
    return { rows: calc.sens(p, b.key, vals) };
  },
  presets: () => ({ list: Object.keys(PRESETS).map(presetInfo) }),
  preset: b => {
    if (!PRESETS[b.id]) throw new Error('Không có dự án mẫu này');
    return { p: PRESETS[b.id] };
  },
  // Bảng tổng hợp toàn bộ hố khoan theo giải pháp và cấp tải
  tonghop: b => {
    const rows = [];
    for (const id of Object.keys(PRESETS)) {
      const info = presetInfo(id);
      if (b.giai_phap && info.giai_phap !== b.giai_phap) continue;
      if (b.tai && info.tai !== b.tai) continue;
      const p = PRESETS[id];
      try {
        const r = calc.runAll(calc.sanitize(p));
        rows.push({ ...info, r: {
          zBH: p.thong_so.zBH, L: r.hinh_hoc.L, z2: r.hinh_hoc.z2, Pop: p.thong_so.Pop,
          Siop: r.khai_thac.Si, Scop: r.khai_thac.Sc, Ss: r.khai_thac.Ss, Sop: r.khai_thac.S,
          Sis: r.gia_tai.buoc1.Si + r.gia_tai.buoc2.Si, St: r.gia_tai.buoc1.St + r.gia_tai.buoc2.St,
          Sts: r.gia_tai.Sts, Sr: r.gia_tai.Sremain, t: r.gia_tai.t_tong, z_sau: r.gia_tai.z_sau_gia_tai },
          excel: p._excel ? { Sop: p._excel.Sop, Sts: p._excel.Sts2, Sr: p._excel.Sremain2 } : null });
      } catch (e) { rows.push({ ...info, err: e.message }); }
    }
    return { rows };
  }
};

http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (req.method === 'GET' && url === '/health') return send(res, 200, { ok: true });
  if (url === '/login' && req.method === 'GET') return readUser(req) ? redirect(res, '/') : sendLogin(res, 200, USERS.size ? '' : 'Web chưa được đặt mật khẩu (biến APP_USERS / APP_PASSWORD).');
  if (url === '/login' && req.method === 'POST') {
    const ip = ipOf(req);
    if (tooMany(ip)) return sendLogin(res, 429, 'Sai quá nhiều lần. Thử lại sau 15 phút.');
    const chunks = []; let size = 0;
    req.on('data', c => { size += c.length; if (size > 4096) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      const f = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
      const u = (f.get('u') || '').trim(), p = f.get('p') || '';
      if (!checkPassword(u, p)) { noteFail(ip); return sendLogin(res, 401, 'Tên đăng nhập hoặc mật khẩu không đúng.'); }
      FAILS.delete(ip);
      redirect(res, '/', { 'Set-Cookie': `${COOKIE}=${makeToken(u)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}${secureCookie(req)}` });
    });
    return;
  }
  if (url === '/logout') return redirect(res, '/login', { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureCookie(req)}` });
  // mọi trang và API khác đều cần đăng nhập
  if (!readUser(req)) {
    if (url.startsWith('/api/')) return send(res, 401, { error: 'Phiên đăng nhập đã hết, hãy tải lại trang để đăng nhập.' });
    return redirect(res, '/login');
  }
  if (req.method === 'GET' && (url === '/' || url === '/index.html')) return send(res, 200, INDEX, 'text/html; charset=utf-8');
  const m = url.match(/^\/api\/([a-z]+)$/);
  if (req.method !== 'POST' || !m || !Object.prototype.hasOwnProperty.call(OPS, m[1]))
    return send(res, 404, 'Không tìm thấy', 'text/plain; charset=utf-8');
  const chunks = []; let size = 0, aborted = false;
  req.on('data', c => {
    size += c.length;
    if (size > MAX_BODY) { aborted = true; send(res, 413, { error: 'Dữ liệu quá lớn' }); req.destroy(); }
    else chunks.push(c);
  });
  req.on('end', () => {
    if (aborted) return;
    let body;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
    catch { return send(res, 400, { error: 'JSON không hợp lệ' }); }
    try { send(res, 200, OPS[m[1]](body || {})); }
    catch (e) { send(res, 400, { error: 'Lỗi tính toán: ' + e.message }); }
  });
}).listen(PORT, () => console.log('LUN-PVD đang chạy ở cổng', PORT));
