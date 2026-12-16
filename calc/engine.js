'use strict';
// Động cơ tính lún nền đất yếu xử lý bằng bấc thấm (PVD) + gia tải / + hút chân không.
// Tái hiện phương pháp của bảng tính "PVD_2 Step _ Settlement Calculations" (Cảng Liên Chiểu).
// Đơn vị: m, kN/m3, kPa, ngày. Cv nhập theo cm2/s như hồ sơ thí nghiệm.

const LG = Math.log10;
const LEVELS = [25, 50, 100, 200, 400];          // cấp áp lực của Cv (kPa)
const GAMMA_W_SOIL = 10;                          // gamma' = gsat - 10 (như bảng tính)

const r2 = (x, d) => { const f = 10 ** d; return Math.round(x * f) / f; };
const lin = (x0, x1, y0, y1, x) => y0 + (y1 - y0) * (x - x0) / (x1 - x0);

// Cv tại ứng suất trung bình I (cm2/s). Ô trống tính là 0 như hàm TREND của Excel.
function cvAt(cv, I) {
  let r;
  if (I < LEVELS[0]) r = cv[0];
  else if (I >= LEVELS[4]) r = cv[4];
  else {
    let k = 0; while (I >= LEVELS[k + 1]) k++;
    r = lin(LEVELS[k], LEVELS[k + 1], cv[k] || 0, cv[k + 1] || 0, I);
  }
  return r > 0 ? r : 0;
}

// Hệ số beta = Eu/Su theo OCR và PI (bảng Sheet_phụ_3, đa thức theo OCR, làm tròn)
function betaRow(ocr) {
  const o = Math.min(10, Math.max(1, Math.floor(ocr * 10 + 1e-9) / 10));
  return [
    Math.round(2.0439 * o ** 3 - 19.257 * o ** 2 - 137.43 * o + 1710.7),
    Math.round(4.0132 * o ** 2 - 97.426 * o + 721.95),
    Math.round(2.4458 * o ** 2 - 53.533 * o + 355.58),
    Math.round(1.3256 * o ** 2 - 26.261 * o + 159.28)
  ];
}
function beta(ocr, PI) {
  if (!(PI > 0)) return null;
  const v = betaRow(ocr || 1), P = [0, 30, 50, 100];
  if (PI >= 100) return v[3];
  let k = 0; while (PI >= P[k + 1]) k++;
  return lin(P[k], P[k + 1], v[k], v[k + 1], PI);
}

// ---------- chuẩn bị lớp và phân tố ----------
function buildLayers(p) {
  let top = p.thong_so.zBH; const out = [];
  for (const L of p.lop) {
    const h = top - L.z_day;
    if (h > 1e-9) out.push({ ...L, top, bot: L.z_day, h, gdn: Math.max(0, L.gsat - GAMMA_W_SOIL) });
    top = Math.min(top, L.z_day);
  }
  // ứng suất hữu hiệu giữa lớp và độ sâu giữa lớp (cho lún tức thời, thứ cấp)
  let M = 0, O = 0, prev = null;
  for (const L of out) {
    M += (prev ? 0.5 * prev.h * prev.gdn : 0) + 0.5 * L.h * L.gdn;
    O += (prev ? prev.h / 2 : 0) + L.h / 2;
    L.sv = M; L.depth = O; prev = L;
  }
  return out;
}

// Chia phân tố: lát 1 m từ đỉnh lớp, phần dư ≤ 0,25 m gộp vào lát cuối; tách tại mũi PVD.
function slice(layers, zToe, dz = 1) {
  const pieces = [];
  for (const L of layers) {
    const parts = (zToe != null && zToe < L.top - 1e-9 && zToe > L.bot + 1e-9)
      ? [[L.top, zToe], [zToe, L.bot]] : [[L.top, L.bot]];
    for (const [t, b] of parts) {
      const h = t - b, n = Math.max(1, Math.ceil(h / dz - 0.25 - 1e-9));
      let z = t;
      for (let i = 0; i < n; i++) {
        const hi = i < n - 1 ? dz : z - b;
        pieces.push({ L, top: z, bot: z - hi, h: hi, below: zToe != null && (z - hi / 2) < zToe });
        z -= hi;
      }
    }
  }
  return pieces;
}
function stressMid(sl, hKey = 'h') {
  let G = 0, prev = null;
  for (const s of sl) { G += (prev ? prev.L.gdn * prev[hKey] / 2 : 0) + s.L.gdn * s[hKey] / 2; s.sv = G; prev = s; }
}

// ---------- các thành phần lún ----------
function consolSlice(s, dsz, sv) {
  const L = s.L; if (!(L.Cc > 0) || !(L.e0 > 0)) return { S: 0, ct: '' };
  const ocr = L.OCR || 1, sp = ocr * sv, f = s.h / (1 + L.e0);
  if (ocr > 1) {
    if (!(L.Cr > 0)) return { S: 0, ct: '' };
    if (dsz - sp + sv > 0) return { S: f * (L.Cr * LG(sp / sv) + L.Cc * LG((dsz + sv) / sp)), ct: 'A', sp };
    return { S: f * L.Cr * LG((dsz + sv) / sv), ct: 'C', sp };
  }
  return { S: f * L.Cc * LG((dsz + sv) / sv), ct: 'B', sp };
}
function consolidation(sl, dsz) {
  let within = 0, below = 0; const rows = [];
  for (const s of sl) {
    const c = consolSlice(s, dsz, s.sv);
    rows.push({ lop: s.L.ten, z: s.bot, h: s.h, sv: s.sv, sp: c.sp || s.sv * (s.L.OCR || 1), dsz, ct: c.ct, S: c.S, below: s.below });
    if (s.below) below += c.S; else within += c.S;
  }
  return { within, below, total: within + below, rows };
}
// Cv trung bình tương đương theo chiều dày (cm2/s) và đổi ra m2/ngày
function cvAvg(sl, dsz, below, hKey = 'h') {
  let D = 0, K = 0;
  for (const s of sl) {
    if (!!s.below !== below) continue;
    D += s[hKey];
    const cv = cvAt(s.L.Cv || [], s.sv + dsz / 2);
    if (cv > 0) K += s[hKey] * 100 / Math.sqrt(cv);
  }
  if (!(K > 0)) return { cm2s: 0, m2d: 0 };
  const cm2s = (D * 100) ** 2 / K ** 2;
  return { cm2s, m2d: cm2s / 1e4 * 86400 };
}

function immediateOp(layers, dsz, Pop) {
  const rows = []; let S = 0;
  for (const L of layers) {
    const b = L.loai === 'dinh' ? beta(L.OCR, L.PI) : null;
    const Su0 = L.loai === 'dinh' ? L.Su_a * L.depth + L.Su_b : 0;
    const N60 = (L.SPT || 0) * 0.5 * Math.sqrt(95.76 / L.sv);
    let Eu0 = 0, Eu95 = 0, Su95 = null, Si = 0;
    if (L.loai === 'dinh') {
      if (b && Su0 > 0) {
        Su95 = Su0 + 0.22 * (L.sv - (L.OCR || 1) * L.sv + dsz - Pop) * 0.95;
        Eu0 = b * Su0; Eu95 = b * Su95;
        Si = (dsz - Pop) * L.h / Eu0 + Pop * L.h / Eu95;
      }
    } else {
      Eu0 = 1000 * N60; if (Eu0 > 0) Si = 0.8 * dsz * L.h / Eu0;
    }
    L.Eu0 = Eu0;
    rows.push({ lop: L.ten, loai: L.loai, h: L.h, depth: L.depth, sv: L.sv, Su0, Su95, beta: b, N60, Eu0, Eu95, Si });
    S += Si;
  }
  return { S, rows };
}
function immediateFill(layers, sigma) {
  let S = 0; const per = {};
  for (const L of layers) {
    const Si = L.Eu0 > 0 ? (L.loai === 'dinh' ? 1 : 0.8) * sigma * L.h / L.Eu0 : 0;
    per[L.ten] = Si; S += Si;
  }
  return { S, per };
}
function secondary(layers, dsz, t1, years) {
  const t2 = t1 + years * 365; let S = 0; const rows = [];
  for (const L of layers) {
    let ep = null, cap = 0;
    if (L.e0 > 0 && L.Cc > 0) {
      const o = L.OCR || 1;
      ep = L.e0 - (L.Cr || 0) * LG(o) - L.Cc * LG((L.sv + dsz) / (L.sv * o));
      if (!(ep > 0)) ep = null;
    }
    if (L.Ca_p != null && L.Ca_p !== '') cap = +L.Ca_p;
    else if (L.Ca > 0 && ep) cap = L.Ca / (1 + ep);
    const Ss = cap * L.h * LG(t2 / t1);
    rows.push({ lop: L.ten, ep, Ca: L.Ca, Cap: cap, h: L.h, Ss }); S += Ss;
  }
  return { S, rows, t1, t2 };
}

// ---------- PVD ----------
function pvdFactors(pv) {
  const D = (pv.luoi === 'vuong' ? 1.128 : 1.05) * pv.S;
  const dw = r2((pv.a + pv.b) / 2, 3), dm = r2(2 * Math.sqrt(pv.ap * pv.bp / Math.PI), 3), ds = pv.Rd * dm;
  const Fn = r2(Math.log(D / dw) - 0.75, 2), Fs = r2((pv.Rs - 1) * Math.log(ds / dw), 2);
  const Fr = 2 * Math.PI / 3 * pv.L ** 2 * pv.kh / pv.qw;
  return { D, dw, dm, ds, Fn, Fs, Fr, F: Fn + Fs + Fr };
}
const uvSeries = Tv => Tv <= 0 ? 0 : Math.max(0, 1 - 8 / Math.PI ** 2 * Math.exp(-(Math.PI ** 2) * Tv / 4));
function degree(cvm2d, t, pv, pf) {
  const Ch = pv.ChCv * cvm2d, Th = Ch * t / pf.D ** 2, Uh = 1 - Math.exp(-8 * Th / pf.F);
  const Tv = cvm2d * t / pv.Hdr ** 2;
  const Uv = Math.min(1, pv.Uv_cong_thuc === 'chuoi' ? uvSeries(Tv) : 2 * Math.sqrt(Tv / Math.PI));
  return { Ch, Th, Uh, Tv, Uv, U: 1 - (1 - Uv) * (1 - Uh) };
}

// ---------- kiểm tra số liệu ----------
function validate(p) {
  const e = [], n = (v) => typeof v === 'number' && isFinite(v);
  const t = p && p.thong_so, pv = p && p.pvd, g = p && p.gia_tai;
  if (!t || !pv || !g || !Array.isArray(p.lop)) return [{ k: '', msg: 'Thiếu cấu trúc dự án' }];
  for (const k of ['z_bai', 'hp', 'zFL', 'zBH', 'zw', 'gp', 'g', 'g_dn', 'Pop', 'Sa'])
    if (!n(t[k])) e.push({ k: 'thong_so.' + k, msg: 'Thiếu hoặc sai: ' + k });
  for (const k of ['S', 'zPVD', 'a', 'b', 'qw', 'bp', 'ap', 'Rs', 'kh', 'Rd', 'ChCv'])
    if (!(n(pv[k]) && pv[k] > 0) && !(k === 'zPVD' && n(pv[k]))) e.push({ k: 'pvd.' + k, msg: 'Thông số PVD không hợp lệ: ' + k });
  for (const k of ['z1', 't_dap1', 'tc1', 'tc2', 'toc_do_dap'])
    if (!n(g[k])) e.push({ k: 'gia_tai.' + k, msg: 'Thiếu thông số gia tải: ' + k });
  if (!p.lop.length) e.push({ k: 'lop', msg: 'Chưa có lớp đất' });
  let top = t.zBH;
  p.lop.forEach((L, i) => {
    if (!n(L.z_day)) e.push({ k: `lop.${i}.z_day`, msg: `Lớp ${L.ten || i + 1}: thiếu cao độ đáy` });
    else if (L.z_day > top + 1e-9) e.push({ k: `lop.${i}.z_day`, msg: `Lớp ${L.ten || i + 1}: cao độ đáy cao hơn đỉnh lớp` });
    if (!(L.gsat > 10)) e.push({ k: `lop.${i}.gsat`, msg: `Lớp ${L.ten || i + 1}: γsat phải > 10` });
    if (n(L.z_day)) top = Math.min(top, L.z_day);
  });
  if (p.lop.length > 40) e.push({ k: 'lop', msg: 'Tối đa 40 lớp' });
  return e;
}

// ---------- tính toàn bộ ----------
function runAll(p0) {
  const p = JSON.parse(JSON.stringify(p0));
  const t = p.thong_so, pv = p.pvd, g = p.gia_tai, vac = p.giai_phap === 'vacuum';
  const layers = buildLayers(p);
  const zBot = layers.length ? layers[layers.length - 1].bot : t.zBH;
  const hTot = t.zBH - zBot;
  const zBT = t.z_bai - t.hp;
  // mũi PVD
  let zToe = pv.z_mui;
  if (zToe == null || zToe === '' || !isFinite(zToe)) zToe = vac ? zBot + 1 : zBot;
  zToe = Math.max(zBot, Math.min(t.zBH, zToe));
  if (!(pv.L > 0) || pv.L_auto) pv.L = pv.zPVD - zToe;
  if (!(pv.Hdr > 0) || pv.Hdr_auto) pv.Hdr = vac ? pv.L : pv.L / 2;
  const hasBelow = zToe > zBot + 1e-6;
  const hBelow = zToe - zBot;

  const sl = slice(layers, hasBelow ? zToe : null); stressMid(sl);
  const pf = pvdFactors(pv);

  // --- tải khai thác (lặp chiều dày lún giả thiết nếu chọn tự động)
  const dszOp = Ses => t.Pop + t.hp * t.gp + (Ses + t.zw - t.zBH) * t.g_dn + (zBT - t.zw) * t.g;
  let Ses = t.Ses_op || 0, op;
  for (let it = 0; it < (t.Ses_auto ? 50 : 1); it++) {
    const dsz = dszOp(Ses);
    const Si = immediateOp(layers, dsz, t.Pop);
    const Sc = consolidation(sl, dsz);
    const Ss = secondary(layers, dsz, (p.thu_cap && p.thu_cap.t1) || 450, t.T_nam || 25);
    op = { Ses, dsz, Si, Sc, Ss, S: Si.S + Sc.total + Ss.S };
    if (!t.Ses_auto || Math.abs(op.S - Ses) < 1e-6) break;
    Ses = op.S;
  }
  // tính lại lún tức thời với dsz cuối (Eu0 dùng cho gia tải)
  const Sop = op.S, Sreq = Sop - t.Sa;

  // --- cao độ gia tải
  const z1 = g.z1;
  const z2 = g.z2_auto || !(g.z2 > 0) ? zBT + Sreq + (g.h_them || 0) : g.z2;
  const Psur = z => (z - t.zw) * t.g + (t.zw - t.zBH) * t.g_dn;
  const sigFill = z => t.g_dn * (t.zw - t.zBH) + t.g * (z - t.zw);
  const Pvac = vac ? (g.Pvac || 0) : 0;
  const dsz1 = Pvac + Psur(z1), dsz2 = Pvac + Psur(z2);

  const Si1 = immediateFill(layers, sigFill(z1)), Si2tot = immediateFill(layers, sigFill(z2));

  const stage = (dsz, tc, Sc) => {
    const cv = cvAvg(sl, dsz, false), U = degree(cv.m2d, tc, pv, pf);
    let cvb = { cm2s: 0, m2d: 0 }, Ub = null;
    if (hasBelow) { cvb = cvAvg(sl, dsz, true); const Tv = cvb.m2d * tc / hBelow ** 2; Ub = { Tv, Uv: uvSeries(Tv) }; }
    const St = U.U * Sc.within + (Ub ? Ub.Uv : 0) * Sc.below;
    return { dsz, tc, cv, cvb, U, Ub, Sc, St };
  };

  // một bước (đắp một lần tới z2)
  const one = stage(dsz2, g.tc0 || (g.tc1 + g.tc2), consolidation(sl, dsz2));
  one.Si = Si2tot.S; one.Sts = one.St + one.Si;

  // bước 1
  const s1 = stage(dsz1, g.tc1, consolidation(sl, dsz1));
  s1.Si = Si1.S; s1.Sts = s1.St + s1.Si;

  // bước 2: chiều dày phân tố giảm theo lún bước 1, ứng suất tăng U1*dsz1
  const U1w = s1.U.U, U1b = s1.Ub ? s1.Ub.Uv : 0;
  s1.Sc.rows.forEach((r, i) => {
    const s = sl[i], L = s.L;
    const dSc = r.S * (s.below ? U1b : U1w);
    const dSi = (Si1.per[L.ten] || 0) / L.h * s.h;
    s.h2 = Math.max(0, s.h - dSc - dSi);
  });
  const sl2 = sl.map(s => ({ ...s, h: s.h2 })); stressMid(sl2);
  let w2 = 0, b2 = 0; const rows2 = [];
  for (const s of sl2) {
    const sv1 = s.sv + (s.below ? U1b : U1w) * dsz1;
    let S = 0;
    if (s.L.Cc > 0 && s.L.e0 > 0) S = s.h / (1 + s.L.e0) * s.L.Cc * LG((dsz2 + sv1) / sv1);
    rows2.push({ lop: s.L.ten, h: s.h, sv: s.sv, sv1, dsz: dsz2, S, below: s.below });
    if (s.below) b2 += S; else w2 += S;
  }
  const Sc2 = { within: w2, below: b2, total: w2 + b2, rows: rows2 };
  const cv2 = cvAvg(sl2, dsz2, false), U2 = degree(cv2.m2d, g.tc2, pv, pf);
  let cv2b = { cm2s: 0, m2d: 0 }, U2b = null;
  if (hasBelow) {
    cv2b = cvAvg(sl2, dsz2, true);
    const Tv = cv2b.m2d * g.tc2 / hBelow ** 2;      // chiều dài thoát nước = chiều dày vùng dưới mũi PVD
    U2b = { Tv, Uv: uvSeries(Tv) };
  }
  const s2 = { dsz: dsz2, tc: g.tc2, cv: cv2, cvb: cv2b, U: U2, Ub: U2b, Sc: Sc2 };
  s2.St = U2.U * w2 + (U2b ? U2b.Uv : 0) * b2;
  s2.Si = Si2tot.S - Si1.S;
  s2.Sts = s1.Sts + s2.St + s2.Si;

  // thời gian
  const tDap2 = Math.max(0, (z2 - z1)) / g.toc_do_dap * 30;
  const tTong = g.t_dap1 + g.tc1 + tDap2 + g.tc2;

  const Sremain = Sop - s2.Sts, Sremain1 = Sop - one.Sts;
  const ketLuan = [
    { dat: Sremain < t.Sa, text: `Gia tải 2 bước: lún dư ${(Sremain * 100).toFixed(1)} cm (cho phép ${(t.Sa * 100).toFixed(0)} cm)` },
    { dat: Sremain1 < t.Sa, text: `Gia tải 1 bước: lún dư ${(Sremain1 * 100).toFixed(1)} cm (cho phép ${(t.Sa * 100).toFixed(0)} cm)` },
    { info: true, dat: true, text: `Độ cố kết U* = Sts/(Sop − Ss) = ${(s2.Sts / (Sop - op.Ss.S) * 100).toFixed(1)} %` }
  ];
  if (t.Ses_auto === false && Math.abs(op.Ses - Sop) > 0.05)
    ketLuan.push({ dat: false, warn: true, text: `Chiều dày lún giả thiết Ses_op = ${op.Ses.toFixed(2)} m khác lún tính được ${Sop.toFixed(2)} m: nên bật "tự lặp"` });

  return {
    phien_ban: '1.0', giai_phap: p.giai_phap,
    hinh_hoc: { zBT, zBot, hTot, zToe, L: pv.L, Hdr: pv.Hdr, hBelow: hasBelow ? hBelow : 0, z1, z2, Pvac },
    lop: layers.map(L => ({ ten: L.ten, mo_ta: L.mo_ta, loai: L.loai, top: L.top, bot: L.bot, h: L.h, sv: L.sv, depth: L.depth, Eu0: L.Eu0 })),
    pvd: pf,
    khai_thac: { Ses: op.Ses, dsz: op.dsz, Si: op.Si.S, Sc: op.Sc.total, Ss: op.Ss.S, S: Sop, Sa: t.Sa, Sreq,
      bang_Si: op.Si.rows, bang_Sc: op.Sc.rows, bang_Ss: op.Ss.rows, t1: op.Ss.t1, t2: op.Ss.t2 },
    gia_tai: {
      mot_buoc: pick(one), buoc1: pick(s1), buoc2: pick(s2),
      bang_Sc1: s1.Sc.rows, bang_Sc2: rows2,
      Si_lop_buoc1: Si1.per, Si_lop_tong: Si2tot.per,
      t_dap1: g.t_dap1, t_dap2: tDap2, tc1: g.tc1, tc2: g.tc2, t_tong: tTong,
      Sts: s2.Sts, Sremain, Sremain1, h_do_tai: z2 - s2.Sts - zBT, z_sau_gia_tai: z2 - s2.Sts,
      U_sao: s2.Sts / (Sop - op.Ss.S)
    },
    duong_lun: settlementCurve(g, s1, s2, tDap2, pv.Uv_cong_thuc),
    ket_luan: ketLuan
  };
}
function pick(s) {
  return { dsz: s.dsz, tc: s.tc, Cv: s.cv.m2d, Cv_cm2s: s.cv.cm2s, Cv_duoi: s.cvb ? s.cvb.m2d : 0,
    Uh: s.U.Uh, Uv: s.U.Uv, U: s.U.U, Th: s.U.Th, Tv: s.U.Tv, Uv_duoi: s.Ub ? s.Ub.Uv : null,
    Sc: s.Sc.total, Sc_trong: s.Sc.within, Sc_duoi: s.Sc.below, St: s.St, Si: s.Si, Sts: s.Sts };
}
// Đường lún theo thời gian (minh họa): lún tức thời xảy ra trong thời gian đắp, cố kết trong thời gian chờ.
function stAt(st, tt, form) {
  if (!(st.tc > 0)) return st.St;
  const r = Math.max(0, Math.min(1, tt / st.tc));
  const Uh = 1 - Math.pow(1 - st.U.Uh, r);
  const Uv = Math.min(1, form === 'chuoi' ? uvSeries(st.U.Tv * r) : st.U.Uv * Math.sqrt(r));
  const U = 1 - (1 - Uv) * (1 - Uh);
  const Ub = st.Ub ? uvSeries(st.Ub.Tv * r) : 0;
  return U * st.Sc.within + Ub * st.Sc.below;
}
function settlementCurve(g, s1, s2, tDap2, form) {
  const pts = [[0, 0], [g.t_dap1, s1.Si]], n = 30;
  for (let i = 1; i <= n; i++) { const tt = g.tc1 * i / n; pts.push([g.t_dap1 + tt, s1.Si + stAt(s1, tt, form)]); }
  const t0 = g.t_dap1 + g.tc1 + tDap2;
  pts.push([t0, s1.Sts + s2.Si]);
  for (let i = 1; i <= n; i++) { const tt = g.tc2 * i / n; pts.push([t0 + tt, s1.Sts + s2.Si + stAt(s2, tt, form)]); }
  return pts;
}

function sanitize(raw) {
  const p = JSON.parse(JSON.stringify(raw || {}));
  delete p._excel;
  return p;
}
function sens(p, key, values) {
  const set = (o, k, v) => { const ks = k.split('.'), l = ks.pop(); ks.reduce((a, x) => a[x], o)[l] = v; };
  return values.map(v => {
    const q = JSON.parse(JSON.stringify(p)); set(q, key, v);
    if (key === 'pvd.S' || key === 'pvd.zPVD') { q.pvd.L_auto = true; }
    try { const r = runAll(q); return { v, Sremain: r.gia_tai.Sremain, Sts: r.gia_tai.Sts, U1: r.gia_tai.buoc1.U, U2: r.gia_tai.buoc2.U, t: r.gia_tai.t_tong }; }
    catch (e) { return { v, err: e.message }; }
  });
}

module.exports = { runAll, validate, sanitize, sens, cvAt, beta, pvdFactors };
