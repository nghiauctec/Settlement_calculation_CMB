'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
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
  if (req.method === 'GET' && (url === '/' || url === '/index.html')) return send(res, 200, INDEX, 'text/html; charset=utf-8');
  if (req.method === 'GET' && url === '/health') return send(res, 200, { ok: true });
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
