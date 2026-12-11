// Bike fit analysis, ported from src/check_video.py, stroke_profile.py, compare_saddle.py
// and simulate_setback.py. Pure functions: no DOM, so it also runs in Node for testing.

export const SIDES = {
  left: { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27, heel: 29, toe: 31, ear: 7 },
  right: { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28, heel: 30, toe: 32, ear: 8 },
};

const deg = (r) => (r * 180) / Math.PI;
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))); };
const median = (a) => { const b = [...a].sort((x, y) => x - y); const n = b.length; return n % 2 ? b[(n - 1) / 2] : (b[n / 2 - 1] + b[n / 2]) / 2; };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const norm = (v) => Math.hypot(v[0], v[1]);

export function angle(a, b, c) {
  const v1 = sub(a, b), v2 = sub(c, b);
  const cos = (v1[0] * v2[0] + v1[1] * v2[1]) / (norm(v1) * norm(v2) + 1e-9);
  return deg(Math.acos(Math.max(-1, Math.min(1, cos))));
}

function toHorizontal(a, b) {
  return deg(Math.atan2(Math.abs(b[1] - a[1]), Math.abs(b[0] - a[0])));
}

function footAngle(heel, toe) {
  return deg(Math.atan2(toe[1] - heel[1], Math.abs(toe[0] - heel[0])));
}

export function smooth(x, k) {
  const h = Math.floor(k / 2);
  return x.map((_, i) => {
    let s = 0;
    for (let j = -h; j <= h; j++) s += x[Math.max(0, Math.min(x.length - 1, i + j))];
    return s / k;
  });
}

export function peaks(x, minGap, findMax = true) {
  const y = findMax ? x : x.map((v) => -v);
  const idx = [];
  for (let i = 1; i < y.length - 1; i++) if (y[i] >= y[i - 1] && y[i] > y[i + 1]) idx.push(i);
  idx.sort((a, b) => y[b] - y[a]);
  const out = [];
  for (const i of idx) if (out.every((j) => Math.abs(i - j) >= minGap)) out.push(i);
  return out.sort((a, b) => a - b);
}

// frames: [{t: seconds, lm: [[x, y, visibility] x33]}] with x, y normalised 0..1
// Resample to a uniform time grid so dropped frames don't distort the analysis.
export function resample(frames, W, H) {
  const f = frames.filter((fr) => fr.lm).sort((a, b) => a.t - b.t);
  if (f.length < 30) throw new Error('The rider was detected in too few frames.');
  const dts = [];
  for (let i = 1; i < f.length; i++) if (f[i].t - f[i - 1].t > 1e-4) dts.push(f[i].t - f[i - 1].t);
  const dt = Math.max(median(dts), 1 / 120);
  const n = Math.floor((f[f.length - 1].t - f[0].t) / dt) + 1;
  const pts = [], vis = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const t = f[0].t + k * dt;
    while (j < f.length - 2 && f[j + 1].t < t) j++;
    const a = f[j], b = f[Math.min(j + 1, f.length - 1)];
    const w = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
    pts.push(a.lm.map((p, i) => [(p[0] + (b.lm[i][0] - p[0]) * w) * W, (p[1] + (b.lm[i][1] - p[1]) * w) * H]));
    vis.push(a.lm.map((p) => p[2]));
  }
  return { pts, vis, fps: 1 / dt, coverage: f.length / n };
}

function circleFit(P) {
  // least squares: x^2 + y^2 = 2cx x + 2cy y + c
  let Sxx = 0, Sxy = 0, Sx = 0, Syy = 0, Sy = 0, N = P.length, Sxz = 0, Syz = 0, Sz = 0;
  for (const [x, y] of P) {
    const z = x * x + y * y;
    Sxx += x * x; Sxy += x * y; Sx += x; Syy += y * y; Sy += y; Sxz += x * z; Syz += y * z; Sz += z;
  }
  // normal equations for [2cx, 2cy, c]
  const A = [[Sxx, Sxy, Sx], [Sxy, Syy, Sy], [Sx, Sy, N]], bb = [Sxz, Syz, Sz];
  const s = solve3(A, bb);
  const cx = s[0] / 2, cy = s[1] / 2;
  return { cx, cy, r: Math.sqrt(s[2] + cx * cx + cy * cy) };
}

function solve3(A, b) {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) if (r !== c) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[3] / r[i]);
}

function solveJoint(p, q, l1, l2, near) {
  let d = norm(sub(q, p));
  const u = [(q[0] - p[0]) / d, (q[1] - p[1]) / d];
  d = Math.min(d, l1 + l2 - 1e-6);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
  const m = [p[0] + a * u[0], p[1] + a * u[1]], n = [-u[1], u[0]];
  const c1 = [m[0] + h * n[0], m[1] + h * n[1]], c2 = [m[0] - h * n[0], m[1] - h * n[1]];
  return norm(sub(c1, near)) < norm(sub(c2, near)) ? c1 : c2;
}

const stat = (arr) => ({ mean: mean(arr), sd: sd(arr), ci: (1.96 * sd(arr)) / Math.sqrt(arr.length), n: arr.length });

export function analyze(frames, W, H, crankMm = 172.5) {
  const { pts, vis, fps, coverage } = resample(frames, W, H);
  const N = pts.length;
  const sideScore = (s) => mean(vis.map((v) => v[SIDES[s].knee] + v[SIDES[s].ankle] + v[SIDES[s].hip]));
  const side = sideScore('left') >= sideScore('right') ? 'left' : 'right';
  const S = SIDES[side];
  const P = (i, n) => pts[i][S[n]];
  const idx = [...Array(N).keys()];
  const knee = idx.map((i) => angle(P(i, 'hip'), P(i, 'knee'), P(i, 'ankle')));
  const hip = idx.map((i) => angle(P(i, 'shoulder'), P(i, 'hip'), P(i, 'knee')));
  const torso = idx.map((i) => toHorizontal(P(i, 'hip'), P(i, 'shoulder')));
  const elbow = idx.map((i) => angle(P(i, 'shoulder'), P(i, 'elbow'), P(i, 'wrist')));
  const shoulder = idx.map((i) => angle(P(i, 'elbow'), P(i, 'shoulder'), P(i, 'hip')));
  const ankle = idx.map((i) => angle(P(i, 'knee'), P(i, 'ankle'), P(i, 'toe')));
  const foot = idx.map((i) => footAngle(P(i, 'heel'), P(i, 'toe')));

  const sk = Math.max(3, Math.round(fps / 24) | 1);
  const ks = smooth(knee, sk);
  const m = mean(ks), k0 = ks.map((v) => v - m);
  const lo = Math.floor((fps * 60) / 140), hi = Math.floor((fps * 60) / 40);
  let best = lo, bestV = -Infinity;
  for (let lag = lo; lag < Math.min(hi, N - 1); lag++) {
    let s = 0;
    for (let i = 0; i + lag < N; i++) s += k0[i] * k0[i + lag];
    if (s > bestV) { bestV = s; best = lag; }
  }
  const period = best;
  const gap = Math.floor(period * 0.6);
  const bots = peaks(ks, gap, true), tops = peaks(ks, gap, false);
  if (bots.length < 5) throw new Error('Not enough pedal strokes found. Record at least 20 seconds.');
  const w = Math.max(1, Math.round(fps / 30));
  const win = (v, i, fn) => fn(v.slice(Math.max(0, i - w), i + w + 1));
  const max = (a) => Math.max(...a), min = (a) => Math.min(...a);

  const res = {
    side, fps, coverage, frames: N, seconds: N / fps, strokes: bots.length, rpm: (60 * fps) / period,
    kneeBottom: stat(bots.map((i) => win(knee, i, max))),
    kneeTop: stat(tops.map((i) => win(knee, i, min))),
    hipClosed: stat(tops.map((i) => win(hip, i, min))),
    hipOpen: stat(bots.map((i) => win(hip, i, max))),
    ankleBottom: stat(bots.map((i) => win(ankle, i, mean))),
    footBottom: stat(bots.map((i) => win(foot, i, mean))),
    torso: stat(torso), elbow: stat(elbow), shoulder: stat(shoulder),
  };

  // scale from the ankle's circular path (= crank length)
  const circ = circleFit(idx.map((i) => P(i, 'ankle')));
  const mmPerPx = crankMm / circ.r;
  res.mmPerPx = mmPerPx;
  res.thighMm = median(idx.map((i) => norm(sub(P(i, 'hip'), P(i, 'knee'))))) * mmPerPx;
  res.shankMm = median(idx.map((i) => norm(sub(P(i, 'knee'), P(i, 'ankle'))))) * mmPerPx;
  res.mmPerDegree = mmPerDegree(res.thighMm, res.shankMm, res.kneeBottom.mean);

  // average stroke profile (0..100% of the cycle, 0 = bottom)
  const G = 100;
  const prof = (v) => {
    const acc = new Array(G).fill(0); let c = 0;
    for (let s = 0; s + 1 < bots.length; s++) {
      const a = bots[s], b = bots[s + 1], L = b - a;
      for (let g = 0; g < G; g++) {
        const x = (g / G) * L, i0 = Math.floor(x), fr = x - i0;
        acc[g] += v[a + i0] + (v[Math.min(a + i0 + 1, b)] - v[a + i0]) * fr;
      }
      c++;
    }
    return acc.map((x) => x / c);
  };
  res.profile = { knee: prof(knee), ankle: prof(ankle), foot: prof(foot) };

  // representative poses for the skeleton drawing
  const pick = (list, target, v) => list.slice(2, -2).reduce((b, i) => (Math.abs(v[i] - target) < Math.abs(v[b] - target) ? i : b), list[2] ?? list[0]);
  const pose = (i) => Object.fromEntries(Object.entries(S).map(([n, id]) => [n, pts[i][id]]));
  res.poseBottom = pose(pick(bots, res.kneeBottom.mean, knee));
  res.poseTop = pose(pick(tops, res.kneeTop.mean, knee));
  res.pedal = circ;
  res.width = W; res.height = H;

  // setback simulation: hip and torso move horizontally, hands and feet stay
  const fwd = Math.sign(median(idx.map((i) => P(i, 'shoulder')[0] - P(i, 'hip')[0]))) || -1;
  const simulate = (dmm) => {
    const dx = (fwd * dmm) / mmPerPx;
    const k = [], h = [], e = [], s = [], kx = [];
    for (const i of idx) {
      const Hh = [P(i, 'hip')[0] + dx, P(i, 'hip')[1]], Sh = [P(i, 'shoulder')[0] + dx, P(i, 'shoulder')[1]];
      const A = P(i, 'ankle'), Wr = P(i, 'wrist');
      const K = solveJoint(Hh, A, norm(sub(P(i, 'hip'), P(i, 'knee'))), norm(sub(P(i, 'knee'), A)), P(i, 'knee'));
      const E = solveJoint(Sh, Wr, norm(sub(P(i, 'shoulder'), P(i, 'elbow'))), norm(sub(P(i, 'elbow'), Wr)), P(i, 'elbow'));
      k.push(angle(Hh, K, A)); h.push(angle(Sh, Hh, K)); e.push(angle(Sh, E, Wr)); s.push(angle(E, Sh, Hh)); kx.push(fwd * (K[0] - A[0]));
    }
    return {
      kneeBottom: mean(bots.map((i) => win(k, i, max))), hipClosed: mean(tops.map((i) => win(h, i, min))),
      elbow: mean(e), shoulder: mean(s), kneeX: mean(kx),
    };
  };
  const s0 = simulate(0), s5 = simulate(5);
  res.setback5 = {
    kneeBottom: s5.kneeBottom - s0.kneeBottom, hipClosed: s5.hipClosed - s0.hipClosed,
    elbow: s5.elbow - s0.elbow, shoulder: s5.shoulder - s0.shoulder, kneeForwardMm: (s5.kneeX - s0.kneeX) * mmPerPx,
  };

  // x,y paths in mm; origin = pedal centre (crank axle), x = forward, y = up
  const toMm = (p) => [fwd * (p[0] - circ.cx) * mmPerPx, -(p[1] - circ.cy) * mmPerPx];
  res.trajectories = strokePaths(bots, (i, n) => toMm(P(i, n)), ['knee', 'ankle', 'toe', 'heel']);
  res.trajUnit = 'mm';
  res.plane = 'side';
  return res;
}

// Average path per point over all strokes (G samples, 0 = bottom of stroke), plus a few raw strokes.
function strokePaths(bots, get, names, G = 60, maxRaw = 8, rawG = 30) {
  const avg = {}, raw = {};
  for (const n of names) {
    const acc = Array.from({ length: G }, () => [0, 0]);
    let c = 0;
    raw[n] = [];
    for (let s = 0; s + 1 < bots.length; s++) {
      const a = bots[s], b = bots[s + 1], L = b - a;
      const at = (g, GG) => {
        const x = (g / GG) * L, i0 = Math.floor(x), fr = x - i0;
        const p0 = get(a + i0, n), p1 = get(Math.min(a + i0 + 1, b), n);
        return [p0[0] + (p1[0] - p0[0]) * fr, p0[1] + (p1[1] - p0[1]) * fr];
      };
      for (let g = 0; g < G; g++) { const p = at(g, G); acc[g][0] += p[0]; acc[g][1] += p[1]; }
      if (raw[n].length < maxRaw) raw[n].push(Array.from({ length: rawG + 1 }, (_, g) => at(g % rawG, rawG)).map((p) => p.map((v) => +v.toFixed(1))));
      c++;
    }
    avg[n] = acc.map(([x, y]) => [+(x / c).toFixed(1), +(y / c).toFixed(1)]);
    avg[n].push(avg[n][0]);
  }
  return { avg, raw };
}

// ---------- plane detection ----------
// Side view: the two hips overlap. Front/back view: hips are well apart compared with torso height.
export function detectPlane(frames, W, H) {
  const f = frames.filter((x) => x.lm);
  if (!f.length) return { plane: 'unknown', side: null };
  const ratios = f.map(({ lm }) => {
    const hx = Math.abs(lm[23][0] - lm[24][0]) * W;
    const mh = [(lm[23][0] + lm[24][0]) / 2 * W, (lm[23][1] + lm[24][1]) / 2 * H];
    const ms = [(lm[11][0] + lm[12][0]) / 2 * W, (lm[11][1] + lm[12][1]) / 2 * H];
    return hx / (Math.hypot(ms[0] - mh[0], ms[1] - mh[1]) + 1e-6);
  });
  const ratio = median(ratios);
  if (ratio > 0.3) return { plane: 'front', side: null, ratio };
  const v = (ids) => mean(f.map(({ lm }) => ids.reduce((s, i) => s + lm[i][2], 0)));
  return { plane: 'side', side: v([23, 25, 27]) >= v([24, 26, 28]) ? 'left' : 'right', ratio };
}

// ---------- front (or rear) view ----------
// shankMm (optional, from a side video of the same session) gives a mm scale; otherwise values are in % of hip width.
export function analyzeFront(frames, W, H, shankMm = null) {
  const { pts, fps, coverage } = resample(frames, W, H);
  const N = pts.length, idx = [...Array(N).keys()];
  const L = SIDES.left, R = SIDES.right;
  const hipW = median(idx.map((i) => norm(sub(pts[i][L.hip], pts[i][R.hip]))));
  const midX = idx.map((i) => (pts[i][L.hip][0] + pts[i][R.hip][0]) / 2);
  // cycle from the left ankle's vertical movement (image y grows downwards: bottom of stroke = max y)
  const ay = smooth(idx.map((i) => pts[i][L.ankle][1]), Math.max(3, Math.round(fps / 24) | 1));
  const m = mean(ay), a0 = ay.map((v) => v - m);
  const lo = Math.floor((fps * 60) / 140), hi = Math.floor((fps * 60) / 40);
  let period = lo, bestV = -Infinity;
  for (let lag = lo; lag < Math.min(hi, N - 1); lag++) {
    let s = 0;
    for (let i = 0; i + lag < N; i++) s += a0[i] * a0[i + lag];
    if (s > bestV) { bestV = s; period = lag; }
  }
  const bots = peaks(ay, Math.floor(period * 0.6), true);
  if (bots.length < 5) throw new Error('Not enough pedal strokes found. Record at least 20 seconds.');

  // scale
  const shankPx = (S) => idx.map((i) => norm(sub(pts[i][S.knee], pts[i][S.ankle])));
  const allShank = [...shankPx(L), ...shankPx(R)].sort((a, b) => a - b);
  const p95 = allShank[Math.floor(allShank.length * 0.95)];
  const unit = shankMm ? 'mm' : '% hip width';
  const k = shankMm ? shankMm / p95 : 100 / hipW;

  const legs = {};
  for (const [name, S] of [['left', L], ['right', R]]) {
    const inSign = (i) => Math.sign(midX[i] - pts[i][S.hip][0]) || 1; // + = towards the body's midline
    const offset = idx.map((i) => {
      const h = pts[i][S.hip], kn = pts[i][S.knee], a = pts[i][S.ankle];
      const t = (kn[1] - h[1]) / ((a[1] - h[1]) || 1e-6);
      const lineX = h[0] + (a[0] - h[0]) * t;
      return (kn[0] - lineX) * inSign(i) * k; // knee inside (+) / outside (-) the hip-ankle line
    });
    const kneeVsAnkle = idx.map((i) => (pts[i][S.knee][0] - pts[i][S.ankle][0]) * inSign(i) * k);
    const dev = idx.map((i) => {
      const a = angle(pts[i][S.hip], pts[i][S.knee], pts[i][S.ankle]);
      return (180 - a) * Math.sign(offset[i] || 1); // frontal-plane knee angle deviation, + = inward
    });
    const kneeX = idx.map((i) => pts[i][S.knee][0] * k);
    const per = (v, fn) => {
      const out = [];
      for (let s = 0; s + 1 < bots.length; s++) out.push(fn(v.slice(bots[s], bots[s + 1])));
      return out;
    };
    legs[name] = {
      kneeTravel: stat(per(kneeX, (a) => Math.max(...a) - Math.min(...a))),
      kneeInwardMax: stat(per(offset, (a) => Math.max(...a))),
      kneeOffsetMean: stat(per(offset, mean)),
      kneeVsAnkle: stat(per(kneeVsAnkle, mean)),
      fppaMax: stat(per(dev, (a) => Math.max(...a))),
    };
  }
  const tilt = idx.map((i) => deg(Math.atan2(pts[i][R.hip][1] - pts[i][L.hip][1], Math.abs(pts[i][R.hip][0] - pts[i][L.hip][0]))));
  const shoulderTilt = idx.map((i) => deg(Math.atan2(pts[i][R.shoulder][1] - pts[i][L.shoulder][1], Math.abs(pts[i][R.shoulder][0] - pts[i][L.shoulder][0]))));
  const perStroke = (v, fn) => { const o = []; for (let s = 0; s + 1 < bots.length; s++) o.push(fn(v.slice(bots[s], bots[s + 1]))); return o; };

  const oy = mean(bots.map((i) => (pts[i][L.ankle][1] + pts[i][R.ankle][1]) / 2));
  const mx = mean(midX);
  const toU = (p) => [+((p[0] - mx) * k).toFixed(2), +(-(p[1] - oy) * k).toFixed(2)];
  const ids = { kneeL: L.knee, kneeR: R.knee, ankleL: L.ankle, ankleR: R.ankle, toeL: L.toe, toeR: R.toe };
  const trajectories = strokePaths(bots, (i, n) => toU(pts[i][ids[n]]), Object.keys(ids));
  const mid = bots[Math.floor(bots.length / 2)];
  const pose = Object.fromEntries(Object.entries({ ...Object.fromEntries(Object.entries(L).map(([n, id]) => [`${n}L`, id])), ...Object.fromEntries(Object.entries(R).map(([n, id]) => [`${n}R`, id])), nose: 0 }).map(([n, id]) => [n, toU(pts[mid][id])]));
  return {
    plane: 'front', fps, coverage, frames: N, seconds: N / fps, strokes: bots.length, rpm: (60 * fps) / period,
    unit, scaled: !!shankMm, legs,
    pelvisRock: stat(perStroke(tilt, (a) => Math.max(...a) - Math.min(...a))),
    pelvisTilt: stat(tilt), shoulderTilt: stat(shoulderTilt),
    trajectories, trajUnit: unit, pose,
  };
}

export function mmPerDegree(thigh, shank, kneeDeg) {
  const d = (th) => Math.sqrt(thigh ** 2 + shank ** 2 - 2 * thigh * shank * Math.cos((th * Math.PI) / 180));
  return (d(kneeDeg + 1) - d(kneeDeg - 1)) / 2;
}

export function predictedKneeChange(thigh, shank, kneeDeg, deltaMm) {
  const d = Math.sqrt(thigh ** 2 + shank ** 2 - 2 * thigh * shank * Math.cos((kneeDeg * Math.PI) / 180)) + deltaMm;
  const c = (thigh ** 2 + shank ** 2 - d ** 2) / (2 * thigh * shank);
  return deg(Math.acos(Math.max(-1, Math.min(1, c)))) - kneeDeg;
}

// Reference ranges: common rules of thumb, not validated.
export const RANGES = {
  kneeBottom: { lo: 140, hi: 150, axis: [130, 160] },
  kneeTop: { lo: 65, hi: 75, axis: [55, 85] },
  hipClosed: { lo: null, hi: null, axis: [35, 75] },
  hipOpen: { lo: null, hi: null, axis: [85, 125] },
  torso: { lo: 30, hi: 40, axis: [20, 55] },
  elbow: { lo: 150, hi: 160, axis: [135, 175] },
  shoulder: { lo: 80, hi: 90, axis: [65, 105] },
};

export function status(key, v) {
  const r = RANGES[key];
  if (r.lo === null) return 'eval';
  if (v < r.lo - 0.5 || v > r.hi + 0.5) return 'out';
  if (v < r.lo + 0.5 || v > r.hi - 0.5) return 'edge';
  return 'in';
}
