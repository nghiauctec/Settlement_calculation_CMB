// So sánh kết quả động cơ với giá trị Excel gốc (trường _excel trong từng tệp dữ liệu)
const fs = require('fs'), path = require('path');
const { runAll } = require('../calc/engine');
const dir = process.argv[2] || path.join(__dirname, '..', 'data');
const keys = [['Sop','khai_thac.S'],['Siop','khai_thac.Si'],['Scop','khai_thac.Sc'],['Ss','khai_thac.Ss'],
  ['Cv1','gia_tai.buoc1.Cv'],['U1','gia_tai.buoc1.U'],['Sis1','gia_tai.buoc1.Si'],['Scs1','gia_tai.buoc1.Sc'],['St1','gia_tai.buoc1.St'],
  ['Cv2','gia_tai.buoc2.Cv'],['U2','gia_tai.buoc2.U'],['Sis2','gia_tai.buoc2.Si'],['Scs2','gia_tai.buoc2.Sc'],['St2','gia_tai.buoc2.St'],
  ['Sts2','gia_tai.Sts'],['Sremain2','gia_tai.Sremain']];
const get = (o, k) => k.split('.').reduce((a, x) => a?.[x], o);
const only = process.argv[3];
const rows = [];
for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
  if (only && !f.includes(only)) continue;
  const p = JSON.parse(fs.readFileSync(path.join(dir, f)));
  if (!p._excel) continue;
  const r = runAll(p); const row = { f: f.replace('.json','') };
  for (const [ek, rk] of keys) {
    const e = p._excel[ek], m = get(r, rk);
    row[ek] = (typeof e === 'number' && e !== 0) ? ((m - e) / Math.abs(e) * 100) : null;
    row[ek + '_x'] = e; row[ek + '_m'] = m;
  }
  rows.push(row);
}
const pad = (s, n) => String(s).padStart(n);
console.log(pad('file', 20) + keys.map(k => pad(k[0], 9)).join(''));
for (const r of rows) console.log(pad(r.f, 20) + keys.map(([k]) => pad(r[k] == null ? '-' : r[k].toFixed(1), 9)).join(''));
if (only) for (const r of rows) for (const [k] of keys) console.log(k, r[k + '_x'], r[k + '_m']);
