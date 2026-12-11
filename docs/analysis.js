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
const mad = (a) => { const m = median(a); return median(a.map((x) => Math.abs(x - m))); };
// true for values within z robust standard deviations of the median (sd never taken below `floor`)
function robustKeep(vals, floor = 1, z = 3.5) {
  const m = median(vals), s = Math.max(1.4826 * mad(vals), floor);
  return vals.map((v) => Math.abs(v - m) / s <= z);
}
// fill frames where ok[i] is false by linear interpolation between good frames
function interp(v, ok) {
  const out = [...v], N = v.length;
  let last = -1;
  for (let i = 0; i < N; i++) {
    if (!ok[i]) continue;
    if (last < 0) for (let j = 0; j < i; j++) out[j] = v[i];
    else for (let j = last + 1; j < i; j++) out[j] = v[last] + ((v[i] - v[last]) * (j - last)) / (i - last);
    last = i;
  }
  for (let j = last + 1; j < N; j++) out[j] = v[last];
  return out;
}
const grow = (ok, r = 1) => ok.map((_, i) => { for (let j = Math.max(0, i - r); j <= Math.min(ok.length - 1, i + r); j++) if (!ok[j]) return false; return true; });
function cyclePeriod(sig, fps) {
  const N = sig.length, m = mean(sig), x = sig.map((v) => v - m);
  const lo = Math.floor((fps * 60) / 140), hi = Math.floor((fps * 60) / 40);
  let best = lo, bestV = -Infinity;
  for (let lag = lo; lag < Math.min(hi, N - 1); lag++) {
    let s = 0;
    for (let i = 0; i + lag < N; i++) s += x[i] * x[i + lag];
    if (s > bestV) { bestV = s; best = lag; }
  }
  return best;
}
function robustCircle(P) {
  let c = circleFit(P), Q = P;
  for (let k = 0; k < 2; k++) {
    const r = Q.map(([x, y]) => Math.abs(Math.hypot(x - c.cx, y - c.cy) - c.r));
    const lim = Math.max(2.5 * median(r), 1);
    const Q2 = Q.filter((_, i) => r[i] <= lim);
    if (Q2.length < 20) break;
    Q = Q2; c = circleFit(Q);
  }
  return c;
}

// In a side view MediaPipe sometimes swaps the near and far leg for a few frames.
// Swap them back when the other labelling is much closer to the previous frame.
const LEG = ['hip', 'knee', 'ankle', 'heel', 'toe'];
function fixLegSwaps(pts, vis) {
  const L = SIDES.left, R = SIDES.right;
  let swaps = 0, prev = null;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (prev) {
      let keep = 0, swap = 0;
      for (const n of ['knee', 'ankle', 'heel', 'toe']) {
        keep += norm(sub(p[L[n]], prev[L[n]])) + norm(sub(p[R[n]], prev[R[n]]));
        swap += norm(sub(p[R[n]], prev[L[n]])) + norm(sub(p[L[n]], prev[R[n]]));
      }
      if (swap < 0.6 * keep) {
        for (const n of LEG) {
          [p[L[n]], p[R[n]]] = [p[R[n]], p[L[n]]];
          [vis[i][L[n]], vis[i][R[n]]] = [vis[i][R[n]], vis[i][L[n]]];
        }
        swaps++;
      }
    }
    prev = p;
  }
  return swaps;
}

function grade(issues) {
  if (issues.some((x) => x.level === 'bad')) return 'poor';
  if (issues.some((x) => x.level === 'warn')) return 'fair';
  return 'good';
}

export function analyze(frames, W, H, crankMm = 172.5) {
  const { pts, vis, fps, coverage } = resample(frames, W, H);
  const N = pts.length;
  const swaps = fixLegSwaps(pts, vis);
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

  // ---- frame quality: leg visible, segment lengths stable, no sudden jumps
  const thighPx = idx.map((i) => norm(sub(P(i, 'hip'), P(i, 'knee'))));
  const shankPx = idx.map((i) => norm(sub(P(i, 'knee'), P(i, 'ankle'))));
  const mT = median(thighPx), mS = median(shankPx);
  const okRaw = idx.map((i) => vis[i][S.hip] >= 0.5 && vis[i][S.knee] >= 0.5 && vis[i][S.ankle] >= 0.5
    && Math.abs(thighPx[i] / mT - 1) < 0.15 && Math.abs(shankPx[i] / mS - 1) < 0.15
    && !(i > 0 && Math.abs(knee[i] - knee[i - 1]) * fps > 900));
  const ok = grow(okRaw, 1);
  const validFrac = ok.filter(Boolean).length / N;
  if (validFrac < 0.2) throw new Error('The leg could not be tracked in this video. Film again: phone on a tripod, square to the bike, good light on the legs.');

  // ---- pedal strokes
  const sk = Math.max(3, Math.round(fps / 24) | 1);
  const ks = smooth(interp(knee, ok), sk);
  const period = cyclePeriod(ks, fps);
  const bots = peaks(ks, Math.floor(period * 0.6), true);
  if (bots.length < 5) throw new Error('Not enough pedal strokes found. Record at least 20 seconds.');
  const w = Math.max(1, Math.round(fps / 30));
  const max = (a) => Math.max(...a), min = (a) => Math.min(...a);
  const win = (v, i, fn) => {
    const s = [];
    for (let j = Math.max(0, i - w); j <= Math.min(N - 1, i + w); j++) if (ok[j]) s.push(v[j]);
    return s.length ? fn(s) : NaN;
  };
  const all = [];
  for (let s = 0; s + 1 < bots.length; s++) {
    const a = bots[s], b = bots[s + 1], L = b - a;
    let t = a;
    for (let i = a; i < b; i++) if (ks[i] < ks[t]) t = i;
    const bad = ok.slice(a, b).filter((x) => !x).length / L;
    const st = { a, b, t, bad, durOk: L >= 0.75 * period && L <= 1.33 * period,
      kneeBottom: win(knee, a, max), kneeTop: win(knee, t, min), hipClosed: win(hip, t, min), hipOpen: win(hip, a, max),
      ankleBottom: win(ankle, a, mean), footBottom: win(foot, a, mean) };
    st.cand = st.bad < 0.15 && st.durOk && [st.kneeBottom, st.kneeTop, st.hipClosed, st.hipOpen, st.ankleBottom, st.footBottom].every(Number.isFinite);
    all.push(st);
  }
  let cand = all.filter((x) => x.cand);
  if (cand.length >= 3) {
    const k1 = robustKeep(cand.map((x) => x.kneeBottom)), k2 = robustKeep(cand.map((x) => x.kneeTop)), k3 = robustKeep(cand.map((x) => x.hipClosed));
    cand = cand.filter((_, i) => k1[i] && k2[i] && k3[i]);
  }
  const kept = cand;
  if (kept.length < 3) throw new Error('Too few clean pedal strokes. Film again: phone on a tripod at hip height, square to the bike, good light, 60 fps.');
  const sv = (k) => stat(kept.map((x) => x[k]));
  // upper body: per frame, only where the arm is visible, outliers removed
  const upOk = idx.filter((i) => ok[i] && vis[i][S.shoulder] >= 0.5 && vis[i][S.elbow] >= 0.5 && vis[i][S.wrist] >= 0.5);
  const upIdx = upOk.length > N * 0.2 ? upOk : idx;
  const frameStat = (v) => { const vals = upIdx.map((i) => v[i]); const k = robustKeep(vals); return stat(vals.filter((_, i) => k[i])); };

  const res = {
    side, fps, coverage: Math.min(1, coverage), frames: N, seconds: N / fps, strokes: kept.length, rpm: (60 * fps) / period,
    kneeBottom: sv('kneeBottom'), kneeTop: sv('kneeTop'), hipClosed: sv('hipClosed'), hipOpen: sv('hipOpen'),
    ankleBottom: sv('ankleBottom'), footBottom: sv('footBottom'),
    torso: frameStat(torso), elbow: frameStat(elbow), shoulder: frameStat(shoulder),
  };

  // ---- scale from the ankle's circular path (= crank length)
  const okIdx = idx.filter((i) => ok[i]);
  const circ = robustCircle(okIdx.map((i) => P(i, 'ankle')));
  const mmPerPx = crankMm / circ.r;
  res.mmPerPx = mmPerPx;
  res.thighMm = median(okIdx.map((i) => thighPx[i])) * mmPerPx;
  res.shankMm = median(okIdx.map((i) => shankPx[i])) * mmPerPx;
  res.mmPerDegree = mmPerDegree(res.thighMm, res.shankMm, res.kneeBottom.mean);

  // ---- quality report
  const issues = [];
  if (fps < 50) issues.push({ level: 'warn', text: `Recorded at ${Math.round(fps)} fps. 60 fps gives more precise angles.` });
  if (validFrac < 0.5) issues.push({ level: 'bad', text: `The leg was tracked cleanly in only ${Math.round(validFrac * 100)}% of the frames.` });
  else if (validFrac < 0.85) issues.push({ level: 'warn', text: `The leg was tracked cleanly in ${Math.round(validFrac * 100)}% of the frames.` });
  if (swaps > N * 0.02) issues.push({ level: 'info', text: `The left and right legs were mixed up in ${swaps} frames. Those frames were corrected or left out.` });
  const keptFrac = kept.length / all.length;
  if (kept.length < 8 || keptFrac < 0.35) issues.push({ level: 'bad', text: `Only ${kept.length} of ${all.length} pedal strokes were clean enough to use.` });
  else if (keptFrac < 0.8) issues.push({ level: 'warn', text: `${all.length - kept.length} of ${all.length} pedal strokes were left out as unreliable.` });
  const kSd = res.kneeBottom.sd;
  if (kSd > 4) issues.push({ level: 'bad', text: `The knee angle varies ±${kSd.toFixed(1)}° from stroke to stroke (a good recording: under 1.5°).` });
  else if (kSd > 2) issues.push({ level: 'warn', text: `The knee angle varies ±${kSd.toFixed(1)}° from stroke to stroke (a good recording: under 1.5°).` });
  const ratio = circ.r / median(okIdx.map((i) => shankPx[i]));
  if (ratio < 0.28 || ratio > 0.6) issues.push({ level: 'warn', text: 'The pedal circle could not be measured well, so millimetre values are rough.' });
  const tall = median(okIdx.map((i) => Math.max(P(i, 'toe')[1], P(i, 'heel')[1]) - Math.min(P(i, 'ear')[1], P(i, 'shoulder')[1]))) / H;
  if (tall < 0.35) issues.push({ level: 'warn', text: 'The rider is small in the frame. Move the phone closer.' });
  res.quality = { grade: grade(issues), issues, validFrac, strokesTotal: all.length, strokesKept: kept.length, swaps };

  // ---- representative poses: median position over the clean strokes
  const medPose = (frameIdx) => Object.fromEntries(Object.keys(S).map((n) => [n, [median(frameIdx.map((i) => P(i, n)[0])), median(frameIdx.map((i) => P(i, n)[1]))]]));
  res.poseBottom = medPose(kept.map((x) => x.a));
  res.poseTop = medPose(kept.map((x) => x.t));
  res.pedal = circ;
  res.width = W; res.height = H;

  // ---- setback simulation: hip and torso move horizontally, hands and feet stay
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
      kneeBottom: mean(kept.map((x) => win(k, x.a, max))), hipClosed: mean(kept.map((x) => win(h, x.t, min))),
      elbow: mean(upIdx.map((i) => e[i])), shoulder: mean(upIdx.map((i) => s[i])), kneeX: mean(okIdx.map((i) => kx[i])),
    };
  };
  const s0 = simulate(0), s5 = simulate(5);
  res.setback5 = {
    kneeBottom: s5.kneeBottom - s0.kneeBottom, hipClosed: s5.hipClosed - s0.hipClosed,
    elbow: s5.elbow - s0.elbow, shoulder: s5.shoulder - s0.shoulder, kneeForwardMm: (s5.kneeX - s0.kneeX) * mmPerPx,
  };

  // ---- x,y paths in mm; origin = pedal centre (crank axle), x = forward, y = up
  const toMm = (p) => [fwd * (p[0] - circ.cx) * mmPerPx, -(p[1] - circ.cy) * mmPerPx];
  const segs = kept.map((x) => [x.a, x.b]);
  res.trajectories = strokePaths(segs, (i, n) => toMm(P(i, n)), ['knee', 'ankle', 'toe', 'heel']);
  res.anim = strokePaths(segs, (i, n) => toMm(P(i, n)), Object.keys(S), 48, 0).avg;
  res.trajUnit = 'mm';
  res.plane = 'side';
  return res;
}

// Average path per point over the given strokes ([start, end] frame pairs; G samples, 0 = bottom of stroke),
// plus a few raw strokes.
function strokePaths(segs, get, names, G = 60, maxRaw = 8, rawG = 30) {
  const avg = {}, raw = {};
  for (const n of names) {
    const acc = Array.from({ length: G }, () => [0, 0]);
    let c = 0;
    raw[n] = [];
    for (const [a, b] of segs) {
      const L = b - a;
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

// ---------- saddle simulation on the average pedal stroke ----------
// anim: average stroke in mm (x forward, y up, origin = crank axle), from analyze().anim.
// Raising the saddle moves the hip and torso up and back along the seat tube; fore-aft moves them horizontally.
// Hands and feet stay where they are; knee and elbow are re-solved with the rider's own segment lengths.
export function simulatePose(anim, dHeight = 0, dSetback = 0, seatAngle = 73) {
  const a = (seatAngle * Math.PI) / 180;
  const dx = dSetback - dHeight * Math.cos(a), dy = dHeight * Math.sin(a);
  const G = anim.hip.length - 1;
  const poses = [];
  let overReach = 0, armReach = 0;
  for (let g = 0; g < G; g++) {
    const p = (n) => anim[n][g];
    const mv = (q) => [q[0] + dx, q[1] + dy];
    const hip = mv(p('hip')), sh = mv(p('shoulder'));
    const thigh = norm(sub(p('hip'), p('knee'))), shank = norm(sub(p('knee'), p('ankle')));
    if (norm(sub(hip, p('ankle'))) > (thigh + shank) * 0.995) overReach++;
    const knee = solveJoint(hip, p('ankle'), thigh, shank, p('knee'));
    const ua = norm(sub(p('shoulder'), p('elbow'))), fa = norm(sub(p('elbow'), p('wrist')));
    if (norm(sub(sh, p('wrist'))) > (ua + fa) * 0.995) armReach++;
    const elbow = solveJoint(sh, p('wrist'), ua, fa, p('elbow'));
    poses.push({ ear: mv(p('ear')), shoulder: sh, elbow, wrist: p('wrist'), hip, knee, ankle: p('ankle'), heel: p('heel'), toe: p('toe') });
  }
  const k = poses.map((q) => angle(q.hip, q.knee, q.ankle)), h = poses.map((q) => angle(q.shoulder, q.hip, q.knee));
  const bi = k.indexOf(Math.max(...k));
  return {
    poses, overReach: overReach > 0, armReach: armReach > 0,
    metrics: {
      kneeBottom: Math.max(...k), kneeTop: Math.min(...k), hipClosed: Math.min(...h), hipOpen: Math.max(...h),
      elbow: mean(poses.map((q) => angle(q.shoulder, q.elbow, q.wrist))), shoulder: mean(poses.map((q) => angle(q.elbow, q.shoulder, q.hip))),
      ankleBottom: angle(poses[bi].knee, poses[bi].ankle, poses[bi].toe),
    },
  };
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
  const { pts, vis, fps, coverage } = resample(frames, W, H);
  const N = pts.length, idx = [...Array(N).keys()];
  const L = SIDES.left, R = SIDES.right;
  const hipWs = idx.map((i) => norm(sub(pts[i][L.hip], pts[i][R.hip])));
  const hipW = median(hipWs);
  const midX = idx.map((i) => (pts[i][L.hip][0] + pts[i][R.hip][0]) / 2);
  const ids6 = [L.hip, R.hip, L.knee, R.knee, L.ankle, R.ankle];
  const ok = grow(idx.map((i) => ids6.every((id) => vis[i][id] >= 0.5) && Math.abs(hipWs[i] / hipW - 1) < 0.25), 1);
  const validFrac = ok.filter(Boolean).length / N;
  if (validFrac < 0.2) throw new Error('The legs could not be tracked in this front video. Film again with more light, centred on the bike.');
  // cycle from the left ankle's vertical movement (image y grows downwards: bottom of stroke = max y)
  const ay = smooth(interp(idx.map((i) => pts[i][L.ankle][1]), ok), Math.max(3, Math.round(fps / 24) | 1));
  const period = cyclePeriod(ay, fps);
  const bots = peaks(ay, Math.floor(period * 0.6), true);
  if (bots.length < 5) throw new Error('Not enough pedal strokes found. Record at least 20 seconds.');

  // scale
  const okIdx = idx.filter((i) => ok[i]);
  const shankPx = (S) => okIdx.map((i) => norm(sub(pts[i][S.knee], pts[i][S.ankle])));
  const allShank = [...shankPx(L), ...shankPx(R)].sort((a, b) => a - b);
  const p95 = allShank[Math.floor(allShank.length * 0.95)];
  const unit = shankMm ? 'mm' : '% hip width';
  const k = shankMm ? shankMm / p95 : 100 / hipW;

  let segs = [];
  for (let s = 0; s + 1 < bots.length; s++) {
    const a = bots[s], b = bots[s + 1], len = b - a;
    const bad = ok.slice(a, b).filter((x) => !x).length / len;
    if (bad < 0.15 && len >= 0.75 * period && len <= 1.33 * period) segs.push([a, b]);
  }
  const total = bots.length - 1;
  const travel = (S) => segs.map(([a, b]) => { const x = []; for (let i = a; i < b; i++) if (ok[i]) x.push(pts[i][S.knee][0] * k); return Math.max(...x) - Math.min(...x); });
  if (segs.length >= 3) {
    const floor = 0.02 * hipW * k;
    const kL = robustKeep(travel(L), floor), kR = robustKeep(travel(R), floor);
    segs = segs.filter((_, i) => kL[i] && kR[i]);
  }
  if (segs.length < 3) throw new Error('Too few clean pedal strokes in the front video. Film again: phone centred on the bike at knee height, good light.');
  const per = (v, fn) => segs.map(([a, b]) => { const x = []; for (let i = a; i < b; i++) if (ok[i]) x.push(v[i]); return fn(x); });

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

  const issues = [];
  if (fps < 50) issues.push({ level: 'warn', text: `Recorded at ${Math.round(fps)} fps. 60 fps gives more precise results.` });
  if (validFrac < 0.5) issues.push({ level: 'bad', text: `Both legs were tracked cleanly in only ${Math.round(validFrac * 100)}% of the frames.` });
  else if (validFrac < 0.85) issues.push({ level: 'warn', text: `Both legs were tracked cleanly in ${Math.round(validFrac * 100)}% of the frames.` });
  const keptFrac = segs.length / total;
  if (segs.length < 8 || keptFrac < 0.35) issues.push({ level: 'bad', text: `Only ${segs.length} of ${total} pedal strokes were clean enough to use.` });
  else if (keptFrac < 0.8) issues.push({ level: 'warn', text: `${total - segs.length} of ${total} pedal strokes were left out as unreliable.` });
  const cv = Math.max(...['left', 'right'].map((s) => legs[s].kneeTravel.sd / (legs[s].kneeTravel.mean || 1)));
  if (cv > 0.6) issues.push({ level: 'bad', text: 'Knee movement changes a lot from stroke to stroke: the tracking is unstable.' });
  else if (cv > 0.35) issues.push({ level: 'warn', text: 'Knee movement varies quite a lot from stroke to stroke.' });
  if (!shankMm) issues.push({ level: 'info', text: 'No side video in this session, so distances are in % of hip width instead of mm.' });

  const oy = mean(segs.map(([a]) => (pts[a][L.ankle][1] + pts[a][R.ankle][1]) / 2));
  const mx = mean(okIdx.map((i) => midX[i]));
  const toU = (p) => [+((p[0] - mx) * k).toFixed(2), +(-(p[1] - oy) * k).toFixed(2)];
  const ids = { kneeL: L.knee, kneeR: R.knee, ankleL: L.ankle, ankleR: R.ankle, toeL: L.toe, toeR: R.toe };
  const trajectories = strokePaths(segs, (i, n) => toU(pts[i][ids[n]]), Object.keys(ids));
  const named = { ...Object.fromEntries(Object.entries(L).map(([n, id]) => [`${n}L`, id])), ...Object.fromEntries(Object.entries(R).map(([n, id]) => [`${n}R`, id])), nose: 0 };
  const mids = segs.map(([a, b]) => Math.round((a + b) / 2));
  const pose = Object.fromEntries(Object.entries(named).map(([n, id]) => [n, toU([median(mids.map((i) => pts[i][id][0])), median(mids.map((i) => pts[i][id][1]))])]));
  return {
    plane: 'front', fps, coverage: Math.min(1, coverage), frames: N, seconds: N / fps, strokes: segs.length, rpm: (60 * fps) / period,
    unit, scaled: !!shankMm, legs,
    pelvisRock: stat(per(tilt, (a) => Math.max(...a) - Math.min(...a))),
    pelvisTilt: stat(okIdx.map((i) => tilt[i])), shoulderTilt: stat(okIdx.map((i) => shoulderTilt[i])),
    trajectories, trajUnit: unit, pose,
    quality: { grade: grade(issues), issues, validFrac, strokesTotal: total, strokesKept: segs.length },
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
