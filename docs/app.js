import { analyze, analyzeFront, detectPlane, predictedKneeChange, simulatePose, RANGES, status } from './analysis.js';

const $app = document.getElementById('app');
const C = { in: '#34D399', edge: '#FBBF24', out: '#F87171', eval: '#93C5FD' };
const LABEL = { in: 'In range', edge: 'At the limit', out: 'Out of range', eval: 'To assess' };
const PT = { knee: '#60A5FA', ankle: '#F59E0B', toe: '#F472B6', heel: '#A78BFA' };
const VIEW_NAME = { left: 'Left side', right: 'Right side', front: 'Front' };
const KEY = 'bikefit.sessions.v2';
const SETTINGS = 'bikefit.settings.v1';

// ---------- storage ----------
function loadSessions() {
  try {
    const v2 = JSON.parse(localStorage.getItem(KEY));
    if (v2) return v2;
    const v1 = JSON.parse(localStorage.getItem('bikefit.sessions.v1')) || [];
    const migrated = v1.map(({ result, ...s }) => ({ ...s, videos: { [result.side]: { ...result, plane: 'side' } }, warnings: [] }));
    if (migrated.length) localStorage.setItem(KEY, JSON.stringify(migrated));
    return migrated;
  } catch { return []; }
}
function saveSessions(s) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); }
  catch { alert('Storage is full. Export and delete some older sessions.'); throw new Error('Storage full'); }
}
const settings = () => ({ crank: 172.5, ...(JSON.parse(localStorage.getItem(SETTINGS) || '{}')) });
const saveSettings = (s) => localStorage.setItem(SETTINGS, JSON.stringify(s));
const getSession = (id) => loadSessions().find((s) => s.id === id);

// ---------- helpers ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n1 = (v) => v.toFixed(1);
const sgn = (v, d = 1) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d);
const fmtDate = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const icon = {
  back: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>',
  bang: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M12 7v6"/><path d="M12 17h.01"/></svg>',
  q: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><path d="M12 18h.01"/></svg>',
  rec: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>',
  gallery: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>',
  x: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  down: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5 5-5"/><path d="M5 20h14"/></svg>',
  shield: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#34D399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/></svg>',
};
const chip = (st, text) => `<div class="chip" style="color:${C[st]};background:${C[st]}1F">${st === 'in' ? icon.check : st === 'eval' ? icon.q : icon.bang}${text}</div>`;
const pill = (st, text = LABEL[st]) => `<span class="pill" style="color:${C[st]};background:${C[st]}1F">${text}</span>`;
const go = (hash) => { location.hash = hash; };
const changeText = (c) => {
  if (!c || c.type === 'none') return 'no changes';
  if (c.type === 'height') return `saddle height ${sgn(c.mm, 0)} mm`;
  return `saddle ${Math.abs(c.mm)} mm ${c.mm >= 0 ? 'forward' : 'back'}`;
};
const isPoor = (r) => r?.quality?.grade === 'poor';
const FILM_TIPS = 'Film again: phone on a tripod (not handheld), level and square to the bike, 2–3 m away, the whole rider and both pedals in frame, light on the legs, 60 fps, 30 seconds.';
const QG = { good: ['in', 'Good recording'], fair: ['edge', 'Usable, with caveats'], poor: ['out', 'Unreliable'] };
function qualityCard(r) {
  if (!r.quality) return '<p class="hint" style="margin:12px 20px 0">Analysed with an older version of the app, without the quality check. Analyse the video again to check it.</p>';
  const q = r.quality, [st, label] = QG[q.grade];
  return `<div class="card" style="margin-top:12px"><div class="todo-top"><div class="todo-title">Recording quality</div>${pill(st, label)}</div>
    <p class="hint" style="margin-top:6px">${q.strokesKept} of ${q.strokesTotal} pedal strokes used · ${Math.round(q.validFrac * 100)}% of frames tracked cleanly</p>
    ${q.issues.length ? `<ul class="issues">${q.issues.map((i) => `<li class="${i.level}">${esc(i.text)}</li>`).join('')}</ul>` : ''}
    ${q.grade === 'poor' ? `<p class="hint warn" style="margin-top:8px">Don't change your bike based on this recording. ${FILM_TIPS}</p>` : ''}</div>`;
}
const viewsOf = (s) => ['left', 'right', 'front'].filter((v) => s.videos[v]);
const sideViews = (s) => ['left', 'right'].filter((v) => s.videos[v]);

// ---------- pose detection ----------
let landmarker = null;
let tsBase = 0;
async function getLandmarker(setStatus) {
  if (landmarker) return landmarker;
  setStatus('Loading the pose model (first time only, ~25 MB)…');
  const { FilesetResolver, PoseLandmarker } = await import('./vendor/vision_bundle.mjs');
  const fileset = await FilesetResolver.forVisionTasks(new URL('./vendor/wasm', location.href).href);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: new URL('./models/pose_landmarker_full.task', location.href).href, delegate },
    runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  try { landmarker = await PoseLandmarker.createFromOptions(fileset, opts('GPU')); }
  catch (e) { console.warn('GPU unavailable, using CPU', e); landmarker = await PoseLandmarker.createFromOptions(fileset, opts('CPU')); }
  return landmarker;
}

const SKEL = [[11, 13], [13, 15], [12, 14], [14, 16], [11, 12], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [27, 29], [29, 31], [27, 31], [24, 26], [26, 28], [28, 30], [30, 32], [28, 32]];
function drawOverlay(canvas, video, lm) {
  const ctx = canvas.getContext('2d');
  if (canvas.width !== video.videoWidth) { canvas.width = video.videoWidth; canvas.height = video.videoHeight; }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!lm) return;
  ctx.lineWidth = Math.max(3, canvas.width / 220); ctx.strokeStyle = '#34D399'; ctx.lineCap = 'round';
  for (const [a, b] of SKEL) {
    ctx.beginPath(); ctx.moveTo(lm[a][0] * canvas.width, lm[a][1] * canvas.height); ctx.lineTo(lm[b][0] * canvas.width, lm[b][1] * canvas.height); ctx.stroke();
  }
}

async function extractFrames(file, video, canvas, onProgress, setStatus, isCancelled) {
  const lmk = await getLandmarker(setStatus);
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  if (video.src) URL.revokeObjectURL(video.src);
  video.src = URL.createObjectURL(file);
  await new Promise((res, rej) => { video.onloadedmetadata = res; video.onerror = () => rej(new Error(`Could not open the video “${file.name}”.`)); });
  const dur = video.duration;
  const frames = [];
  let lastTs = tsBase;
  const detect = (t) => {
    let ts = tsBase + Math.round(t * 1000);
    if (ts <= lastTs) ts = lastTs + 1;
    lastTs = ts;
    const r = lmk.detectForVideo(video, ts);
    const lm = r.landmarks && r.landmarks[0] ? r.landmarks[0].map((p) => [p.x, p.y, p.visibility ?? 1]) : null;
    frames.push({ t, lm });
    drawOverlay(canvas, video, lm);
  };
  setStatus('Analysing… keep the screen on.');
  if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
    // Play slowly and pause on every presented frame while it is analysed, so no frame is skipped.
    await new Promise((resolve, reject) => {
      let lastT = -1, done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      const cb = async (_now, meta) => {
        if (done) return;
        if (isCancelled()) { video.pause(); done = true; reject(new Error('cancelled')); return; }
        video.pause();
        const t = meta.mediaTime;
        if (t > lastT + 1e-4) { detect(t); lastT = t; onProgress(t / dur); }
        if (video.ended || t >= dur - 0.02) { finish(); return; }
        video.requestVideoFrameCallback(cb);
        try { await video.play(); } catch (e) { reject(e); }
      };
      video.addEventListener('ended', finish, { once: true });
      video.requestVideoFrameCallback(cb);
      video.playbackRate = 0.25;
      video.play().catch(reject);
    });
  } else {
    for (let t = 0; t < dur; t += 1 / 60) {
      if (isCancelled()) throw new Error('cancelled');
      video.currentTime = t;
      await new Promise((r) => { video.onseeked = r; });
      detect(t);
      onProgress(t / dur);
    }
  }
  tsBase = lastTs + 1000;
  return { frames, W: video.videoWidth, H: video.videoHeight };
}

// ---------- drawings ----------
function skeletonSVG(pose, pedal, arcs, size = [326, 300]) {
  const names = ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle', 'heel', 'toe', 'ear'];
  // frame the body only, so a badly measured pedal circle can't push the rider off-centre
  const pts = names.map((n) => pose[n]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const lo = [Math.min(...xs) - span * 0.12, Math.min(...ys) - span * 0.1], hi = [Math.max(...xs) + span * 0.12, Math.max(...ys) + span * 0.06];
  const [VW, VH] = size;
  const sc = Math.min(VW / (hi[0] - lo[0]), VH / (hi[1] - lo[1]));
  const off = [(VW - (hi[0] - lo[0]) * sc) / 2, (VH - (hi[1] - lo[1]) * sc) / 2];
  const T = (p) => [(p[0] - lo[0]) * sc + off[0], (p[1] - lo[1]) * sc + off[1]];
  const q = Object.fromEntries(names.map((n) => [n, T(pose[n])]));
  const Cc = T([pedal.cx, pedal.cy]);
  const fwd = Math.sign(q.shoulder[0] - q.hip[0]) || -1;
  const f = (v) => v.toFixed(1);
  const o = [`<svg viewBox="0 0 ${VW} ${VH}" width="100%" style="max-width:${VW}px;display:block;margin:0 auto;overflow:hidden" role="img" aria-label="Rider skeleton with the measured angles">`];
  o.push(`<circle cx="${f(Cc[0])}" cy="${f(Cc[1])}" r="${f(pedal.r * sc)}" fill="none" stroke="#323B4A" stroke-width="2" stroke-dasharray="4 6"/><circle cx="${f(Cc[0])}" cy="${f(Cc[1])}" r="4" fill="#323B4A"/>`);
  o.push(`<line x1="${f(q.hip[0])}" y1="${f(q.hip[1])}" x2="${f(q.hip[0] + fwd * 95)}" y2="${f(q.hip[1])}" stroke="#4A5568" stroke-width="1.5" stroke-dasharray="3 4"/>`);
  const labels = [];
  for (const a of arcs) {
    const B = q[a.at];
    const A = a.from === 'horiz' ? [B[0] + fwd * 60, B[1]] : q[a.from];
    const Cp = q[a.to];
    const u = [A[0] - B[0], A[1] - B[1]], v = [Cp[0] - B[0], Cp[1] - B[1]];
    const nu = Math.hypot(...u), nv = Math.hypot(...v);
    u[0] /= nu; u[1] /= nu; v[0] /= nv; v[1] /= nv;
    const p1 = [B[0] + u[0] * a.r, B[1] + u[1] * a.r], p2 = [B[0] + v[0] * a.r, B[1] + v[1] * a.r];
    const sw = u[0] * v[1] - u[1] * v[0] > 0 ? 1 : 0;
    o.push(`<path d="M${f(B[0])} ${f(B[1])} L${f(p1[0])} ${f(p1[1])} A${a.r} ${a.r} 0 0 ${sw} ${f(p2[0])} ${f(p2[1])} Z" fill="${a.color}" fill-opacity="0.16"/>`);
    o.push(`<path d="M${f(p1[0])} ${f(p1[1])} A${a.r} ${a.r} 0 0 ${sw} ${f(p2[0])} ${f(p2[1])}" fill="none" stroke="${a.color}" stroke-width="3" stroke-linecap="round"/>`);
    let L;
    if (Array.isArray(a.d)) L = [B[0] + a.d[0] * fwd, B[1] + a.d[1]];
    else { const bis = [u[0] + v[0], u[1] + v[1]]; const nb = Math.hypot(...bis) || 1; L = [B[0] + (bis[0] / nb) * a.d, B[1] + (bis[1] / nb) * a.d]; }
    labels.push(`<text x="${f(L[0])}" y="${f(L[1] + 5)}" text-anchor="middle" font-family="Space Grotesk, sans-serif" font-size="15" font-weight="600" fill="${a.color}" stroke="#151A22" stroke-width="5" paint-order="stroke">${a.label}</text>`);
  }
  for (const [a, b] of [['ear', 'shoulder'], ['shoulder', 'elbow'], ['elbow', 'wrist'], ['shoulder', 'hip'], ['hip', 'knee'], ['knee', 'ankle'], ['ankle', 'heel'], ['heel', 'toe'], ['ankle', 'toe']]) {
    o.push(`<line x1="${f(q[a][0])}" y1="${f(q[a][1])}" x2="${f(q[b][0])}" y2="${f(q[b][1])}" stroke="#E8ECF2" stroke-width="4" stroke-linecap="round"/>`);
  }
  o.push(`<circle cx="${f(q.ear[0])}" cy="${f(q.ear[1])}" r="12" fill="#151A22" stroke="#E8ECF2" stroke-width="3"/>`);
  for (const n of ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle', 'toe', 'heel']) o.push(`<circle cx="${f(q[n][0])}" cy="${f(q[n][1])}" r="4.5" fill="#151A22" stroke="#E8ECF2" stroke-width="2.5"/>`);
  return o.concat(labels, ['</svg>']).join('');
}

function frontSVG(pose, size = [326, 300]) {
  const pts = Object.values(pose);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const lo = [Math.min(...xs), Math.min(...ys)], hi = [Math.max(...xs), Math.max(...ys)];
  const [VW, VH] = size, pad = 24;
  const sc = Math.min((VW - 2 * pad) / (hi[0] - lo[0] || 1), (VH - 2 * pad) / (hi[1] - lo[1] || 1));
  const T = (p) => [VW / 2 + (p[0] - (lo[0] + hi[0]) / 2) * sc, VH / 2 - (p[1] - (lo[1] + hi[1]) / 2) * sc];
  const f = (v) => v.toFixed(1);
  const line = (a, b, col, w = 4) => { const p = T(pose[a]), q = T(pose[b]); return `<line x1="${f(p[0])}" y1="${f(p[1])}" x2="${f(q[0])}" y2="${f(q[1])}" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`; };
  const o = [`<svg viewBox="0 0 ${VW} ${VH}" width="100%" style="max-width:${VW}px;display:block;margin:0 auto" role="img" aria-label="Rider seen from the front, with hip-to-ankle reference lines">`];
  for (const s of ['L', 'R']) o.push(line(`hip${s}`, `ankle${s}`, '#4A5568', 1.5).replace('/>', ' stroke-dasharray="3 4"/>'));
  for (const [a, b] of [['shoulderL', 'shoulderR'], ['hipL', 'hipR'], ['shoulderL', 'hipL'], ['shoulderR', 'hipR'], ['shoulderL', 'elbowL'], ['elbowL', 'wristL'], ['shoulderR', 'elbowR'], ['elbowR', 'wristR']]) o.push(line(a, b, '#E8ECF2'));
  for (const s of ['L', 'R']) { o.push(line(`hip${s}`, `knee${s}`, PT.knee)); o.push(line(`knee${s}`, `ankle${s}`, PT.ankle)); o.push(line(`ankle${s}`, `toe${s}`, PT.toe)); }
  for (const n of ['kneeL', 'kneeR', 'ankleL', 'ankleR', 'hipL', 'hipR']) { const p = T(pose[n]); o.push(`<circle cx="${f(p[0])}" cy="${f(p[1])}" r="4.5" fill="#151A22" stroke="#E8ECF2" stroke-width="2.5"/>`); }
  const hL = T(pose.hipL), hR = T(pose.hipR);
  o.push(`<text x="${f(hL[0])}" y="${f(hL[1] - 14)}" text-anchor="middle" font-size="13" font-weight="600" fill="#9AA4B2">L</text><text x="${f(hR[0])}" y="${f(hR[1] - 14)}" text-anchor="middle" font-size="13" font-weight="600" fill="#9AA4B2">R</text>`);
  return o.concat(['</svg>']).join('');
}

// (x, y) plot with equal axes. series: [{name, color, pts:[[x,y]], dash, raw:[[[x,y]]]}]
function plotXY(series, { unit, xLabel, yLabel, circle = null, showRaw = false }) {
  const all = series.flatMap((s) => s.pts.concat(showRaw ? s.raw.flat() : []));
  if (circle) all.push([circle.cx - circle.r, circle.cy - circle.r], [circle.cx + circle.r, circle.cy + circle.r]);
  if (!all.length) return '<p class="meta" style="text-align:center">Choose at least one point to plot.</p>';
  let [x0, x1, y0, y1] = [Math.min(...all.map((p) => p[0])), Math.max(...all.map((p) => p[0])), Math.min(...all.map((p) => p[1])), Math.max(...all.map((p) => p[1]))];
  const span = Math.max(x1 - x0, y1 - y0, 1);
  const padU = span * 0.08; x0 -= padU; x1 += padU; y0 -= padU; y1 += padU;
  const W = 326, M = { l: 40, r: 10, t: 10, b: 34 };
  const sc = (W - M.l - M.r) / (x1 - x0);
  const H = Math.min(520, Math.max(200, (y1 - y0) * sc + M.t + M.b));
  const scY = Math.min(sc, (H - M.t - M.b) / (y1 - y0));
  const s = Math.min(sc, scY);
  const ox = M.l + ((W - M.l - M.r) - (x1 - x0) * s) / 2, oy = M.t + ((H - M.t - M.b) - (y1 - y0) * s) / 2;
  const X = (x) => ox + (x - x0) * s, Y = (y) => oy + (y1 - y) * s;
  const raw = (x1 - x0) / 6, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * mag).find((v) => v >= raw) || 10 * mag;
  const f = (v) => v.toFixed(1);
  const o = [`<svg viewBox="0 0 ${W} ${f(H)}" width="100%" style="max-width:${W}px;display:block;margin:0 auto" role="img" aria-label="Path of the selected points, ${esc(xLabel)} against ${esc(yLabel)}">`];
  for (let v = Math.ceil(x0 / step) * step; v <= x1; v += step) o.push(`<line x1="${f(X(v))}" y1="${f(oy)}" x2="${f(X(v))}" y2="${f(H - M.b)}" stroke="#232A36"/><text x="${f(X(v))}" y="${f(H - M.b + 14)}" text-anchor="middle" font-size="10" fill="#9AA4B2">${+v.toFixed(2)}</text>`);
  for (let v = Math.ceil(y0 / step) * step; v <= y1; v += step) o.push(`<line x1="${f(ox)}" y1="${f(Y(v))}" x2="${f(W - M.r)}" y2="${f(Y(v))}" stroke="#232A36"/><text x="${f(ox - 4)}" y="${f(Y(v) + 3)}" text-anchor="end" font-size="10" fill="#9AA4B2">${+v.toFixed(2)}</text>`);
  if (x0 < 0 && x1 > 0) o.push(`<line x1="${f(X(0))}" y1="${f(oy)}" x2="${f(X(0))}" y2="${f(H - M.b)}" stroke="#3A4352"/>`);
  if (y0 < 0 && y1 > 0) o.push(`<line x1="${f(ox)}" y1="${f(Y(0))}" x2="${f(W - M.r)}" y2="${f(Y(0))}" stroke="#3A4352"/>`);
  if (circle) o.push(`<circle cx="${f(X(circle.cx))}" cy="${f(Y(circle.cy))}" r="${f(circle.r * s)}" fill="none" stroke="#4A5568" stroke-dasharray="4 5"/><circle cx="${f(X(circle.cx))}" cy="${f(Y(circle.cy))}" r="3" fill="#4A5568"/>`);
  for (const sr of series) {
    if (showRaw) for (const r of sr.raw) o.push(`<polyline points="${r.map((p) => `${f(X(p[0]))},${f(Y(p[1]))}`).join(' ')}" fill="none" stroke="${sr.color}" stroke-opacity="0.22" stroke-width="1"/>`);
    o.push(`<polyline points="${sr.pts.map((p) => `${f(X(p[0]))},${f(Y(p[1]))}`).join(' ')}" fill="none" stroke="${sr.color}" stroke-width="2.5" ${sr.dash ? 'stroke-dasharray="6 4"' : ''} stroke-linejoin="round"/>`);
    const b = sr.pts[0];
    o.push(`<circle cx="${f(X(b[0]))}" cy="${f(Y(b[1]))}" r="4" fill="${sr.color}"/>`);
  }
  o.push(`<text x="${f((ox + W - M.r) / 2)}" y="${f(H - 4)}" text-anchor="middle" font-size="11" fill="#C5CCD6">${esc(xLabel)} (${esc(unit)})</text>`);
  o.push(`<text x="12" y="${f(H / 2)}" text-anchor="middle" font-size="11" fill="#C5CCD6" transform="rotate(-90 12 ${f(H / 2)})">${esc(yLabel)} (${esc(unit)})</text>`);
  return o.concat(['</svg>']).join('');
}

// ---------- export ----------
function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const csvCell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
function metricsCSV(sessions) {
  const rows = [['session', 'date', 'change', 'view', 'metric', 'mean', 'sd', 'ci95', 'unit']];
  for (const s of sessions) for (const v of viewsOf(s)) {
    const r = s.videos[v];
    const push = (metric, st, unit) => rows.push([s.label, s.date, changeText(s.change), VIEW_NAME[v], metric, st.mean.toFixed(2), st.sd.toFixed(2), st.ci.toFixed(2), unit]);
    if (r.quality) rows.push([s.label, s.date, changeText(s.change), VIEW_NAME[v], 'quality', r.quality.grade, '', '', `${r.quality.strokesKept}/${r.quality.strokesTotal} strokes`]);
    if (r.plane === 'side') {
      for (const k of ['kneeBottom', 'kneeTop', 'hipClosed', 'hipOpen', 'torso', 'elbow', 'shoulder', 'ankleBottom', 'footBottom']) push(k, r[k], 'deg');
      rows.push([s.label, s.date, changeText(s.change), VIEW_NAME[v], 'cadence', r.rpm.toFixed(1), '', '', 'rpm']);
    } else {
      for (const leg of ['left', 'right']) for (const [k, st] of Object.entries(r.legs[leg])) push(`${leg}_${k}`, st, k === 'fppaMax' ? 'deg' : r.unit);
      push('pelvisRock', r.pelvisRock, 'deg'); push('pelvisTilt', r.pelvisTilt, 'deg'); push('shoulderTilt', r.shoulderTilt, 'deg');
    }
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}
function pathsCSV(s) {
  const rows = [['session', 'view', 'point', 'percent_of_stroke', 'x', 'y', 'unit']];
  for (const v of viewsOf(s)) {
    const r = s.videos[v];
    for (const [pt, path] of Object.entries(r.trajectories.avg)) path.slice(0, -1).forEach((p, i) => rows.push([s.label, VIEW_NAME[v], pt, (i * 100 / (path.length - 1)).toFixed(1), p[0], p[1], r.trajUnit]));
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}
const fileSafe = (s) => s.replace(/[^\w-]+/g, '_').slice(0, 40);

// ---------- screens ----------
function viewHome() {
  const sessions = loadSessions().slice().reverse();
  $app.innerHTML = `
  <div class="head" style="padding-top:20px">
    <div class="eyebrow">BikeFitter</div>
    <h1>Your sessions</h1>
    <p class="meta">Film from the side, the front, or both. Everything is analysed on this device: your videos never leave it.</p>
  </div>
  <div class="stack" style="margin-top:20px"><a class="btn primary" href="#new">${icon.rec}New analysis</a></div>
  <details ${sessions.length ? '' : 'open'}>
    <summary>How to film</summary>
    <ul>
      <li><strong>Side (left or right):</strong> phone on a tripod at hip height, level, 2–3 m away, square to the bike.</li>
      <li><strong>Front:</strong> phone in front of the bike at knee height, centred on the bike, 2–3 m away.</li>
      <li>60 fps (iPhone: Settings › Camera › Record Video › 1080p at 60 fps).</li>
      <li>Lots of light on the legs and feet. 30 seconds at your normal cadence, looking ahead.</li>
      <li>One video is enough. Adding the other side and the front gives left/right and knee-tracking results.</li>
    </ul>
  </details>
  <h2>History</h2>
  <div class="list">
    ${sessions.length ? sessions.map((s) => {
      const sv = sideViews(s);
      const kb = sv.length ? s.videos[sv[0]].kneeBottom.mean : null;
      const poor = viewsOf(s).some((v) => isPoor(s.videos[v]));
      return `<a class="session" href="#s/${s.id}"><div><div style="font-weight:600">${esc(s.label)}</div><div class="s-sub">${fmtDate(s.date)} · ${viewsOf(s).map((v) => VIEW_NAME[v]).join(' + ')} · ${changeText(s.change)}</div></div>
        ${kb !== null ? `<div style="text-align:right"><div class="num" style="font-size:20px;font-weight:700">${n1(kb)}°</div>${poor ? pill('out', 'unreliable') : pill(status('kneeBottom', kb), 'knee')}</div>` : poor ? pill('out', 'unreliable') : ''}</a>`;
    }).join('') : '<p class="meta" style="margin:0 4px">No sessions yet.</p>'}
  </div>
  ${sessions.length ? `<div class="stack"><button class="btn ghost" id="exportAll">${icon.down}Export all results (CSV)</button></div>` : ''}
  <p class="note">BikeFitter · prototype. General reference ranges; not a substitute for a professional bike fitter.</p>`;
  document.getElementById('exportAll')?.addEventListener('click', () => download('bikefitter_all_sessions.csv', metricsCSV(loadSessions())));
}

let draftVideos = [];
function viewNew() {
  const sessions = loadSessions();
  const last = sessions[sessions.length - 1];
  const s = settings();
  draftVideos = [];
  $app.innerHTML = `
  <div class="bar"><a class="icon-btn" href="#" aria-label="Back">${icon.back}</a><div class="title">New analysis</div><div style="width:44px"></div></div>
  <form id="f" onsubmit="return false">
    <div class="field"><label for="label">Session name</label><input id="label" value="Session ${sessions.length + 1}" maxlength="40"></div>
    <fieldset class="field"><legend>What did you change since the session you compare with?</legend>
      <div class="radios">
        <label><input type="radio" name="type" value="none" checked><span>Nothing</span></label>
        <label><input type="radio" name="type" value="height"><span>Saddle height</span></label>
        <label><input type="radio" name="type" value="setback"><span>Saddle fore-aft</span></label>
      </div>
    </fieldset>
    <div class="field" id="mmField" hidden><label for="mm" id="mmLabel">Millimetres</label><input id="mm" type="number" inputmode="decimal" step="1" value="0"><div class="hint" id="mmHint"></div></div>
    <div class="field"><label for="cmp">Compare with</label><select id="cmp"><option value="">None</option>${sessions.slice().reverse().map((x) => `<option value="${x.id}" ${last && x.id === last.id ? 'selected' : ''}>${esc(x.label)} · ${fmtDate(x.date)}</option>`).join('')}</select></div>
    <div class="field"><label for="crank">Crank length (mm)</label><input id="crank" type="number" inputmode="decimal" step="0.5" value="${s.crank}"><div class="hint">Printed on the crank arm. Used as the scale to turn degrees into millimetres.</div></div>
    <h2 style="margin-bottom:4px">Videos</h2>
    <p class="hint" style="margin:0 20px">One video from one side is enough. Add the other side and the front for left/right and knee-tracking results.</p>
    <div class="list" id="vids" style="margin-top:12px"></div>
    <div class="stack" style="margin-top:12px">
      <label class="btn ghost file-btn">${icon.rec}Record video<input id="fileRec" type="file" accept="video/*" capture="environment"></label>
      <label class="btn ghost file-btn">${icon.gallery}Choose from library<input id="fileLib" type="file" accept="video/*" multiple></label>
    </div>
    <p class="hint warn" id="err" role="alert" style="margin:12px 20px 0" hidden></p>
    <div class="stack"><button class="btn primary" id="go" disabled>Analyse</button></div>
    <p class="note">Record at 60 fps: on iPhone, Settings › Camera › Record Video › 1080p at 60 fps.</p>
  </form>`;
  const mmField = document.getElementById('mmField'), mmInput = document.getElementById('mm'), err = document.getElementById('err');
  const update = () => {
    const t = document.querySelector('input[name=type]:checked').value;
    mmField.hidden = t === 'none';
    if (t === 'none') mmInput.value = '0';
    err.hidden = true;
    document.getElementById('mmLabel').textContent = t === 'height' ? 'How much did you change the height? (mm)' : 'How far did you move the saddle? (mm)';
    document.getElementById('mmHint').textContent = t === 'height' ? 'Positive = raised. Negative = lowered.' : 'Positive = forward. Negative = back.';
  };
  document.querySelectorAll('input[name=type]').forEach((r) => r.addEventListener('change', update));
  const renderVids = () => {
    document.getElementById('vids').innerHTML = draftVideos.map((v, i) => `
      <div class="row" style="flex-direction:row;align-items:center;gap:10px">
        <div style="flex:1;min-width:0"><div class="row-name" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(v.file.name)}</div><div class="row-when">${(v.file.size / 1e6).toFixed(0)} MB</div></div>
        <label class="sr-only" for="pl${i}">View for ${esc(v.file.name)}</label>
        <select id="pl${i}" data-i="${i}" class="plane" style="height:44px;border-radius:10px;border:1px solid #323B4A;background:#0E1116;color:#E8ECF2;padding:0 8px;font:14px Inter,sans-serif">
          ${[['auto', 'Detect view'], ['left', 'Left side'], ['right', 'Right side'], ['front', 'Front']].map(([k, n]) => `<option value="${k}" ${v.plane === k ? 'selected' : ''}>${n}</option>`).join('')}
        </select>
        <button type="button" class="icon-btn rm" data-i="${i}" aria-label="Remove ${esc(v.file.name)}">${icon.x}</button>
      </div>`).join('');
    document.querySelectorAll('.plane').forEach((el) => el.addEventListener('change', () => { draftVideos[+el.dataset.i].plane = el.value; }));
    document.querySelectorAll('.rm').forEach((el) => el.addEventListener('click', () => { draftVideos.splice(+el.dataset.i, 1); renderVids(); }));
    const goBtn = document.getElementById('go');
    goBtn.disabled = !draftVideos.length;
    goBtn.textContent = draftVideos.length ? `Analyse ${draftVideos.length} video${draftVideos.length > 1 ? 's' : ''}` : 'Add a video to start';
  };
  const add = (e) => {
    for (const file of e.target.files) if (draftVideos.length < 4) draftVideos.push({ file, plane: 'auto' });
    e.target.value = '';
    renderVids();
  };
  document.getElementById('fileRec').addEventListener('change', add);
  document.getElementById('fileLib').addEventListener('change', add);
  renderVids();
  document.getElementById('go').addEventListener('click', () => {
    const type = document.querySelector('input[name=type]:checked').value;
    const mm = type === 'none' ? 0 : parseFloat(mmInput.value) || 0;
    if (type !== 'none' && mm === 0) { err.textContent = 'Enter how many millimetres you moved the saddle (or choose “Nothing”).'; err.hidden = false; mmInput.focus(); return; }
    const crank = parseFloat(document.getElementById('crank').value) || 172.5;
    saveSettings({ ...settings(), crank });
    pending = {
      videos: draftVideos.slice(), crank,
      label: document.getElementById('label').value.trim() || `Session ${sessions.length + 1}`,
      change: { type, mm }, compareTo: document.getElementById('cmp').value || null,
    };
    go('#proc');
  });
}

let pending = null;
let cancelled = false;
async function viewProcessing() {
  if (!pending) { go('#'); return; }
  const job = pending; pending = null; cancelled = false;
  $app.innerHTML = `
  <div class="bar"><div style="width:44px"></div><div class="title">Analysing</div><div style="width:44px"></div></div>
  <p class="status" id="which" style="margin-top:0"></p>
  <div class="proc"><video id="v" muted playsinline></video><canvas id="c"></canvas></div>
  <div class="progress"><div id="pb"></div></div>
  <p class="status" id="st">Preparing…</p>
  <div class="stack"><button class="btn ghost" id="cancel">Cancel</button></div>
  <p class="note">Everything is processed on this device. A 30-second video can take a few minutes. Don't lock the screen or switch apps.</p>`;
  const pb = document.getElementById('pb'), st = document.getElementById('st'), which = document.getElementById('which');
  document.getElementById('cancel').onclick = () => { cancelled = true; go('#'); };
  let wake = null;
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  try {
    const t0 = performance.now();
    const extracted = [];
    for (let i = 0; i < job.videos.length; i++) {
      const v = job.videos[i];
      which.textContent = `Video ${i + 1} of ${job.videos.length} · ${esc(v.file.name)}`;
      pb.style.width = '0%';
      const ex = await extractFrames(v.file, document.getElementById('v'), document.getElementById('c'),
        (p) => { pb.style.width = `${Math.round(p * 100)}%`; st.textContent = `Analysing… ${Math.round(p * 100)}%`; },
        (msg) => { st.textContent = msg; }, () => cancelled);
      extracted.push({ ...ex, name: v.file.name, chosen: v.plane });
    }
    st.textContent = 'Calculating angles…';
    await new Promise((r) => setTimeout(r, 30));
    const videos = {}, warnings = [];
    const planned = extracted.map((e) => {
      const det = detectPlane(e.frames, e.W, e.H);
      const detView = det.plane === 'front' ? 'front' : det.side;
      const view = e.chosen === 'auto' ? detView : e.chosen;
      if (e.chosen !== 'auto' && detView && detView !== e.chosen) warnings.push(`“${e.name}” was set as ${VIEW_NAME[e.chosen]} but looks like ${VIEW_NAME[detView]}. Used ${VIEW_NAME[e.chosen]}.`);
      return { ...e, view };
    });
    for (const e of planned.filter((x) => x.view !== 'front')) {
      if (videos[e.view]) warnings.push(`Two videos for ${VIEW_NAME[e.view]}: kept “${e.name}”.`);
      videos[e.view] = { ...analyze(e.frames, e.W, e.H, job.crank), side: e.view, file: e.name };
    }
    const shanks = Object.values(videos).map((r) => r.shankMm);
    const shankMm = shanks.length ? shanks.reduce((a, b) => a + b, 0) / shanks.length : null;
    for (const e of planned.filter((x) => x.view === 'front')) {
      if (videos.front) warnings.push(`Two front videos: kept “${e.name}”.`);
      videos.front = { ...analyzeFront(e.frames, e.W, e.H, shankMm), file: e.name };
    }
    const session = {
      id: Date.now().toString(36), date: new Date().toISOString(), label: job.label, change: job.change, compareTo: job.compareTo,
      crank: job.crank, videos, warnings, processingSeconds: (performance.now() - t0) / 1000,
    };
    const all = loadSessions(); all.push(session); saveSessions(all);
    tab = 'summary';
    go(`#s/${session.id}`);
  } catch (e) {
    if (e.message === 'cancelled') return;
    console.error(e);
    $app.innerHTML = `<div class="head" style="padding-top:24px"><h1>Could not analyse</h1><p class="meta">${esc(e.message || e)}</p></div>
      <div class="stack"><a class="btn primary" href="#new">Try again</a><a class="btn ghost" href="#">Home</a></div>`;
  } finally {
    try { await wake?.release(); } catch { /* ignore */ }
  }
}

// ---------- results ----------
let tab = 'summary';
let poseView = 'bottom';
const plotState = { knee: true, ankle: true, toe: true, heel: false, raw: false };
const ANGLE_ROWS = [
  ['kneeBottom', 'Knee', 'Bottom of the stroke · max extension'],
  ['kneeTop', 'Knee', 'Top of the stroke · max flexion'],
  ['hipClosed', 'Hip', 'Most closed · top of the stroke'],
  ['hipOpen', 'Hip', 'Most open · bottom of the stroke'],
  ['torso', 'Torso', 'Angle to horizontal'],
  ['elbow', 'Elbow', 'Average over the stroke'],
  ['shoulder', 'Shoulder', 'Upper arm to torso'],
];

function viewSession(id) {
  const s = getSession(id);
  if (!s) { go('#'); return; }
  const views = viewsOf(s);
  if (tab !== 'summary' && !views.includes(tab)) tab = 'summary';
  const base = s.compareTo ? getSession(s.compareTo) : null;
  const tabs = [['summary', 'Summary'], ...views.map((v) => [v, VIEW_NAME[v]])];
  let body = '';
  if (tab === 'summary') body = summaryHTML(s, base);
  else if (tab === 'front') body = frontHTML(s, base);
  else body = sideHTML(s, tab, base);
  $app.innerHTML = `
  <div class="bar"><a class="icon-btn" href="#" aria-label="Back">${icon.back}</a><div class="title">Results</div><div style="width:44px"></div></div>
  <div class="head">
    <div class="eyebrow">${fmtDate(s.date)} · ${changeText(s.change)}</div>
    <h1>${esc(s.label)}</h1>
  </div>
  <div class="tabs" role="tablist">${tabs.map(([k, n]) => `<button role="tab" aria-selected="${tab === k}" data-tab="${k}">${n}</button>`).join('')}</div>
  ${body}
  <p class="note">General reference ranges. Not a substitute for a professional bike fitter or medical advice.</p>`;
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { tab = b.dataset.tab; viewSession(id); }));
  document.getElementById('vb')?.addEventListener('click', () => { poseView = 'bottom'; viewSession(id); });
  document.getElementById('vt')?.addEventListener('click', () => { poseView = 'top'; viewSession(id); });
  document.querySelectorAll('[data-pt]').forEach((c) => c.addEventListener('change', () => { plotState[c.dataset.pt] = c.checked; drawPlot(s); }));
  document.getElementById('del')?.addEventListener('click', () => {
    if (!confirm('Delete this session?')) return;
    saveSessions(loadSessions().filter((x) => x.id !== id));
    go('#');
  });
  document.getElementById('expM')?.addEventListener('click', () => download(`bikefitter_${fileSafe(s.label)}_results.csv`, metricsCSV([s])));
  document.getElementById('expP')?.addEventListener('click', () => download(`bikefitter_${fileSafe(s.label)}_paths.csv`, pathsCSV(s)));
  drawPlot(s);
  if (tab === 'left' || tab === 'right') setupSim(s.videos[tab], s.crank);
}

function drawPlot(s) {
  const el = document.getElementById('plot');
  if (!el) return;
  const r = s.videos[tab];
  if (tab === 'front') {
    const series = [];
    for (const p of ['knee', 'ankle', 'toe']) if (plotState[p]) for (const [leg, dash] of [['L', false], ['R', true]]) series.push({ color: PT[p], pts: r.trajectories.avg[`${p}${leg}`], raw: r.trajectories.raw[`${p}${leg}`], dash });
    el.innerHTML = plotXY(series, { unit: r.trajUnit, xLabel: 'Side to side', yLabel: 'Up', showRaw: plotState.raw });
  } else {
    const series = ['knee', 'ankle', 'toe', 'heel'].filter((p) => plotState[p]).map((p) => ({ color: PT[p], pts: r.trajectories.avg[p], raw: r.trajectories.raw[p] }));
    el.innerHTML = plotXY(series, { unit: 'mm', xLabel: 'Forward', yLabel: 'Up', circle: { cx: 0, cy: 0, r: s.crank }, showRaw: plotState.raw });
  }
}

function plotCard(points, note) {
  return `<h2>Paths (x, y)</h2>
  <div class="card" style="margin-top:0">
    <div class="checks">${points.map((p) => `<label><input type="checkbox" data-pt="${p}" ${plotState[p] ? 'checked' : ''}><i class="dot" style="background:${PT[p]}"></i>${p[0].toUpperCase() + p.slice(1)}</label>`).join('')}
      <label><input type="checkbox" data-pt="raw" ${plotState.raw ? 'checked' : ''}>Single strokes</label></div>
    <div id="plot"></div>
    <p class="hint">${note}</p>
  </div>`;
}

function angleRows(r) {
  return `<div class="list">${ANGLE_ROWS.map(([k, name, when]) => {
    const st = status(k, r[k].mean), R = RANGES[k], v = r[k].mean, [a0, a1] = R.axis;
    const pct = (x) => `${Math.max(0, Math.min(100, ((x - a0) / (a1 - a0)) * 100)).toFixed(1)}%`;
    return `<div class="row"><div class="row-top"><div><div class="row-name">${name}</div><div class="row-when">${when}</div></div>
      <div class="row-val"><div class="num">${n1(v)}°</div>${pill(st)}</div></div>
      <div class="track">${R.lo !== null ? `<div class="band" style="left:${pct(R.lo)};width:${(((R.hi - R.lo) / (a1 - a0)) * 100).toFixed(1)}%"></div>` : ''}<div class="mark" style="left:${pct(v)};background:${C[st]}"></div></div>
      <div class="scale"><span>${a0}°</span><span>${R.lo !== null ? `target ${R.lo}–${R.hi}°` : 'depends on flexibility'}</span><span>${a1}°</span></div></div>`;
  }).join('')}</div>`;
}

const todo = (title, [st, tag, text]) => `<div class="todo"><div class="todo-top"><div class="todo-title">${title}</div>${pill(st, tag)}</div><p>${text}</p></div>`;

function measuredSensitivity() {
  const all = loadSessions();
  for (let i = all.length - 1; i >= 0; i--) {
    const s = all[i];
    if (s.change?.type !== 'height' || !s.compareTo || !s.change.mm) continue;
    const b = all.find((x) => x.id === s.compareTo);
    if (!b) continue;
    for (const v of sideViews(s)) {
      if (!b.videos[v] || isPoor(b.videos[v]) || isPoor(s.videos[v])) continue;
      const dk = s.videos[v].kneeBottom.mean - b.videos[v].kneeBottom.mean;
      if (Math.abs(dk) > 1) return Math.abs(s.change.mm / dk);
    }
  }
  return null;
}

function sideAdvice(r) {
  const measured = measuredSensitivity();
  const mmdeg = measured ?? r.mmPerDegree;
  const src = measured ? 'measured by you' : 'estimated';
  const kb = r.kneeBottom.mean;
  let saddle;
  if (kb < RANGES.kneeBottom.lo) saddle = ['edge', 'Raise', `The knee only extends to ${n1(kb)}°, below 140°. Raise the saddle about ${Math.min(10, Math.max(2, Math.round((142.5 - kb) * mmdeg)))} mm (${n1(mmdeg)} mm per degree, ${src}) and record again.`];
  else if (kb > RANGES.kneeBottom.hi) saddle = ['edge', 'Lower', `The knee extends to ${n1(kb)}°, above 150°. Lower the saddle about ${Math.min(10, Math.max(2, Math.round((kb - 147.5) * mmdeg)))} mm (${n1(mmdeg)} mm per degree, ${src}) and record again.`];
  else saddle = ['in', 'Keep', `The knee extends to ${n1(kb)}°, inside 140–150°. Each mm of saddle height changes it by about ${n1(1 / mmdeg)}°.`];
  const el = r.elbow.mean, sh = r.shoulder.mean, sb = r.setback5;
  let reach;
  if (el > RANGES.elbow.hi - 0.5 || sh < RANGES.shoulder.lo + 0.5) reach = ['edge', 'Check', `Arms nearly straight (${n1(el)}°) and shoulder at ${n1(sh)}°: the reach may be long. Simulation: saddle 5 mm forward → elbow ${sgn(sb.elbow)}°, shoulder ${sgn(sb.shoulder)}°, knee ${sgn(sb.kneeBottom)}°.`];
  else if (el < RANGES.elbow.lo + 0.5 || sh > RANGES.shoulder.hi - 0.5) reach = ['edge', 'Check', `Elbow ${n1(el)}° and shoulder ${n1(sh)}°: the reach may be short. Simulation: saddle 5 mm back → elbow ${sgn(-sb.elbow)}°, shoulder ${sgn(-sb.shoulder)}°.`];
  else reach = ['in', 'Good', `Elbow ${n1(el)}° and shoulder ${n1(sh)}°, both inside their ranges.`];
  return { saddle, reach };
}

function frontAdvice(f) {
  const L = f.legs.left, R = f.legs.right, u = f.unit === 'mm' ? 'mm' : '% of hip width';
  const diff = Math.abs(L.kneeTravel.mean - R.kneeTravel.mean);
  const big = f.unit === 'mm' ? diff > 10 : diff > 4;
  const knees = [big ? 'edge' : 'eval', big ? 'Uneven' : 'Info',
    `Side-to-side knee travel per stroke: left ${n1(L.kneeTravel.mean)} ${u}, right ${n1(R.kneeTravel.mean)} ${u}. Furthest inside the hip–ankle line: left ${n1(L.kneeInwardMax.mean)}, right ${n1(R.kneeInwardMax.mean)} ${u}.${big ? ' One knee moves much more than the other: check cleat position and float, or wedges.' : ''}`];
  const rock = f.pelvisRock.mean;
  const hips = [rock > 4 ? 'edge' : 'in', rock > 4 ? 'Check' : 'Stable',
    `The pelvis rocks ${n1(rock)}° side to side per stroke.${rock > 4 ? ' Noticeable hip rocking can be a sign of a saddle that is too high.' : ''}`];
  return { knees, hips };
}

function summaryHTML(s, base) {
  const allSide = sideViews(s), sv = allSide.filter((v) => !isPoor(s.videos[v])), f = s.videos.front;
  const counts = { in: 0, edge: 0, out: 0, eval: 0 };
  for (const v of sv) for (const [k] of ANGLE_ROWS) counts[status(k, s.videos[v][k].mean)]++;
  const cards = [];
  for (const v of viewsOf(s).filter((x) => isPoor(s.videos[x]))) {
    cards.push(todo(`Film again · ${VIEW_NAME[v].toLowerCase()}`, ['out', 'Unreliable', `This recording didn't track well enough to give advice: ${s.videos[v].quality.issues.filter((i) => i.level !== 'info').map((i) => i.text.replace(/\.$/, '').toLowerCase()).join('; ')}. ${FILM_TIPS}`]));
  }
  for (const v of sv) {
    const a = sideAdvice(s.videos[v]);
    cards.push(todo(`Saddle height · ${VIEW_NAME[v].toLowerCase()}`, a.saddle));
    if (v === sv[0]) cards.push(todo('Reach to the bars', a.reach));
  }
  let lr = '';
  if (sv.length === 2) {
    const [l, r] = [s.videos.left, s.videos.right];
    const keys = [['kneeBottom', 'Knee, bottom'], ['kneeTop', 'Knee, top'], ['hipClosed', 'Hip, closed'], ['hipOpen', 'Hip, open'], ['ankleBottom', 'Ankle, bottom'], ['footBottom', 'Foot angle, bottom']];
    const dk = l.kneeBottom.mean - r.kneeBottom.mean;
    cards.push(todo('Left vs right', Math.abs(dk) > 3
      ? ['edge', 'Check', `The ${dk > 0 ? 'left' : 'right'} knee extends ${n1(Math.abs(dk))}° more than the other. This can come from a leg-length difference, cleat position or sitting off-centre. Fix this before changing saddle height.`]
      : ['in', 'Even', `Both knees extend within ${n1(Math.abs(dk))}° of each other.`]));
    lr = `<h2>Left vs right</h2><div class="card" style="margin-top:0"><table class="cmp"><thead><tr><th>Angle</th><th>Left</th><th>Right</th><th>Diff.</th></tr></thead><tbody>
      ${keys.map(([k, n]) => `<tr><td>${n}</td><td>${n1(l[k].mean)}°</td><td>${n1(r[k].mean)}°</td><td>${sgn(l[k].mean - r[k].mean)}°</td></tr>`).join('')}</tbody></table>
      <p class="hint">Measured from two separate videos, filmed one after the other.</p></div>`;
  }
  if (f && !isPoor(f)) { const a = frontAdvice(f); cards.push(todo('Knee tracking (front)', a.knees)); cards.push(todo('Hips (front)', a.hips)); }
  if (sv.length) cards.push(todo('Flexibility', ['eval', 'To do', `The hip closes to ${n1(s.videos[sv[0]].hipClosed.mean)}° at the top of the stroke. Flexibility tests (coming soon) will show whether that suits your body.`]));
  const missing = ['left', 'right', 'front'].filter((v) => !s.videos[v]);
  return `
  <div class="chips">${viewsOf(s).map((v) => `<div class="chip" style="color:#E8ECF2;background:#2A3240">${VIEW_NAME[v]}</div>`).join('')}</div>
  ${sv.length ? `<div class="chips" style="padding-top:8px">${counts.in ? chip('in', `${counts.in} in range`) : ''}${counts.edge ? chip('edge', `${counts.edge} at the limit`) : ''}${counts.out ? chip('out', `${counts.out} out of range`) : ''}${counts.eval ? chip('eval', `${counts.eval} to assess`) : ''}</div>` : ''}
  ${(s.warnings || []).map((w) => `<p class="hint warn" style="margin:12px 20px 0">${esc(w)}</p>`).join('')}
  <h2>What to do</h2>
  <div class="list" style="gap:10px">${cards.join('')}</div>
  ${lr}
  ${viewsOf(s).some((v) => s.videos[v].quality?.grade === 'fair') ? `<p class="hint" style="margin:12px 20px 0">Some recordings have caveats: see the quality card in each view's tab.</p>` : ''}
  ${missing.length ? `<p class="hint" style="margin:16px 20px 0">Not filmed in this session: ${missing.map((v) => VIEW_NAME[v].toLowerCase()).join(', ')}. ${missing.includes('front') ? 'A front video adds knee tracking and hip rocking.' : 'A video of the other side adds a left vs right comparison.'}</p>` : ''}
  ${base ? `<p class="hint" style="margin:12px 20px 0">Compared with “${esc(base.label)}”: open each view's tab to see the differences.</p>` : ''}
  <div class="stack">
    <button class="btn ghost" id="expM">${icon.down}Export results (CSV)</button>
    <button class="btn ghost" id="expP">${icon.down}Export paths (CSV)</button>
    <a class="btn primary" href="#new">${icon.rec}New analysis</a>
    <button class="btn danger" id="del">Delete session</button>
  </div>`;
}

function sideHTML(s, v, base) {
  const r = s.videos[v];
  const stOf = (k) => status(k, r[k].mean);
  const common = [
    { at: 'hip', from: 'horiz', to: 'shoulder', color: C[stOf('torso')], r: 46, label: `${n1(r.torso.mean)}°`, d: 70 },
    { at: 'elbow', from: 'shoulder', to: 'wrist', color: C[stOf('elbow')], r: 20, label: `${n1(r.elbow.mean)}°`, d: 36 },
    { at: 'shoulder', from: 'elbow', to: 'hip', color: C[stOf('shoulder')], r: 22, label: `${n1(r.shoulder.mean)}°`, d: [-44, -10] },
  ];
  const svg = poseView === 'bottom'
    ? skeletonSVG(r.poseBottom, r.pedal, [{ at: 'knee', from: 'hip', to: 'ankle', color: C[stOf('kneeBottom')], r: 28, label: `${n1(r.kneeBottom.mean)}°`, d: 52 }, { at: 'hip', from: 'shoulder', to: 'knee', color: C.eval, r: 28, label: `${n1(r.hipOpen.mean)}°`, d: -40 }, ...common])
    : skeletonSVG(r.poseTop, r.pedal, [{ at: 'knee', from: 'hip', to: 'ankle', color: C[stOf('kneeTop')], r: 28, label: `${n1(r.kneeTop.mean)}°`, d: 50 }, { at: 'hip', from: 'shoulder', to: 'knee', color: C.eval, r: 28, label: `${n1(r.hipClosed.mean)}°`, d: -40 }, ...common]);
  let cmp = '';
  const b = base?.videos?.[v];
  if (b) {
    const d = (k) => r[k].mean - b[k].mean;
    let verdict;
    if (s.change.type === 'none') verdict = `Same position: the knee at the bottom differs by <strong>${n1(Math.abs(d('kneeBottom')))}°</strong>. ${Math.abs(d('kneeBottom')) <= 1 ? 'The measurement repeats well.' : 'That is a large difference for the same position: check the camera and the light.'}`;
    else if (s.change.type === 'height') {
      const pred = predictedKneeChange(b.thighMm, b.shankMm, b.kneeBottom.mean, s.change.mm), meas = d('kneeBottom');
      const mmdeg = Math.abs(meas) > 0.2 ? Math.abs(s.change.mm / meas) : null;
      verdict = `Saddle ${sgn(s.change.mm, 0)} mm: the knee changed <strong>${sgn(meas)}°</strong> (predicted ${sgn(pred)}°)${mmdeg ? `, which is <strong>${n1(mmdeg)} mm per degree</strong>` : ''}. The ankle changed ${sgn(d('ankleBottom'))}°.`;
    } else {
      const k = s.change.mm / 5, p = b.setback5;
      verdict = `Saddle ${Math.abs(s.change.mm)} mm ${s.change.mm >= 0 ? 'forward' : 'back'}: elbow <strong>${sgn(d('elbow'))}°</strong> (predicted ${sgn(p.elbow * k)}°), shoulder ${sgn(d('shoulder'))}° (predicted ${sgn(p.shoulder * k)}°), knee at the bottom ${sgn(d('kneeBottom'))}° (predicted ${sgn(p.kneeBottom * k)}°).`;
    }
    cmp = `<h2>Comparison</h2><div class="card" style="margin-top:0">
      <div class="row-when">With “${esc(base.label)}” · ${fmtDate(base.date)} · ${changeText(s.change)}</div>
      <p style="font-size:14px;line-height:1.45;color:var(--soft)">${verdict}</p>
      <table class="cmp"><thead><tr><th>Angle</th><th>Before</th><th>Now</th><th>Diff.</th></tr></thead><tbody>
      ${[['kneeBottom', 'Knee, bottom'], ['kneeTop', 'Knee, top'], ['hipClosed', 'Hip, closed'], ['torso', 'Torso'], ['elbow', 'Elbow'], ['shoulder', 'Shoulder'], ['ankleBottom', 'Ankle, bottom']].map(([k, n]) => `<tr><td>${n}</td><td>${n1(b[k].mean)}°</td><td>${n1(r[k].mean)}°</td><td>${sgn(d(k))}°</td></tr>`).join('')}
      </tbody></table></div>`;
  }
  const a = sideAdvice(r), poor = isPoor(r);
  if (cmp && (poor || isPoor(b))) cmp = cmp.replace('<div class="row-when">', '<p class="hint warn">One of these recordings is unreliable, so this comparison is too.</p><div class="row-when">');
  return `
  ${qualityCard(r)}
  <p class="meta" style="margin:10px 20px 0">${r.strokes} strokes · ${Math.round(r.rpm)} rpm · ${Math.round(r.fps)} fps${r.fps < 50 ? ' <span class="warn">· record at 60 fps for better precision</span>' : ''}</p>
  <div class="card">
    <div class="seg"><button id="vb" aria-pressed="${poseView === 'bottom'}">Bottom of stroke</button><button id="vt" aria-pressed="${poseView === 'top'}">Top of stroke</button></div>
    ${svg}
    <div class="legend"><span><i class="dot" style="background:${C.in}"></i>In range</span><span><i class="dot" style="background:${C.edge}"></i>At the limit</span><span><i class="dot" style="background:${C.out}"></i>Out</span><span><i class="dot" style="background:${C.eval}"></i>To assess</span></div>
  </div>
  ${cmp}
  <h2>Angles</h2>
  <p class="meta" style="margin:0 20px 10px;font-size:13px">Average of ${r.strokes} strokes. The shaded band is the reference range.</p>
  ${angleRows(r)}
  ${plotCard(['knee', 'ankle', 'toe', 'heel'], `Average path over ${r.strokes} strokes, in mm from the crank axle (0, 0). Dashed circle: crank length. The dot marks the bottom of the stroke.`)}
  ${simCard(r)}
  <h2>What to do</h2>
  <div class="list" style="gap:10px">${poor ? todo('Film again', ['out', 'Unreliable', FILM_TIPS]) : todo('Saddle height', a.saddle) + todo('Reach to the bars', a.reach)}</div>
  <div class="card flat">${icon.shield}<p style="font-size:13px;line-height:1.4;color:var(--soft)">Knee at the bottom ±${n1(r.kneeBottom.ci)}° (95%) · ankle ±${n1(r.ankleBottom.ci)}° · thigh ${Math.round(r.thighMm)} mm, shin ${Math.round(r.shankMm)} mm (scaled by the ${s.crank} mm crank) · ${Math.min(100, Math.round(r.coverage * 100))}% of frames analysed.</p></div>`;
}

function frontHTML(s, base) {
  const f = s.videos.front, u = f.unit === 'mm' ? 'mm' : '%';
  const rows = [['kneeTravel', 'Knee side-to-side travel', u], ['kneeInwardMax', 'Knee furthest inside hip–ankle line', u], ['kneeOffsetMean', 'Knee vs hip–ankle line (average)', u], ['kneeVsAnkle', 'Knee inside the ankle (average)', u], ['fppaMax', 'Max knee angle in front view', '°']];
  const b = base?.videos?.front;
  const a = frontAdvice(f);
  return `
  ${qualityCard(f)}
  <p class="meta" style="margin:10px 20px 0">${f.strokes} strokes · ${Math.round(f.rpm)} rpm · ${Math.round(f.fps)} fps${f.scaled ? '' : ' · <span class="warn">no side video: distances in % of hip width</span>'}</p>
  <div class="card">${frontSVG(f.pose)}<p class="hint" style="text-align:center">Middle of the recording. Dashed lines: hip to ankle. Positive values = knee towards the bike's centre line.</p></div>
  <h2>Knees</h2>
  <div class="card" style="margin-top:0"><table class="cmp"><thead><tr><th></th><th>Left</th><th>Right</th>${b ? '<th>Before (L / R)</th>' : ''}</tr></thead><tbody>
    ${rows.map(([k, n, unit]) => `<tr><td style="text-align:left">${n}</td><td style="white-space:nowrap">${n1(f.legs.left[k].mean)}${unit === '°' ? '' : '&nbsp;'}${unit}</td><td style="white-space:nowrap">${n1(f.legs.right[k].mean)}${unit === '°' ? '' : '&nbsp;'}${unit}</td>${b ? `<td>${n1(b.legs.left[k].mean)} / ${n1(b.legs.right[k].mean)}</td>` : ''}</tr>`).join('')}
  </tbody></table></div>
  <h2>Pelvis and shoulders</h2>
  <div class="card" style="margin-top:0"><table class="cmp"><tbody>
    <tr><td>Pelvis rocking per stroke</td><td>${n1(f.pelvisRock.mean)}°</td>${b ? `<td>before ${n1(b.pelvisRock.mean)}°</td>` : ''}</tr>
    <tr><td>Pelvis tilt (+ = right hip lower in the image)</td><td>${sgn(f.pelvisTilt.mean)}°</td>${b ? `<td>before ${sgn(b.pelvisTilt.mean)}°</td>` : ''}</tr>
    <tr><td>Shoulder tilt (+ = right lower in the image)</td><td>${sgn(f.shoulderTilt.mean)}°</td>${b ? `<td>before ${sgn(b.shoulderTilt.mean)}°</td>` : ''}</tr>
  </tbody></table></div>
  ${plotCard(['knee', 'ankle', 'toe'], `Average path over ${f.strokes} strokes, in ${f.unit} from the body's centre line (x = 0) and the lowest ankle point (y = 0). Solid = left leg, dashed = right leg.`)}
  <h2>What to do</h2>
  <div class="list" style="gap:10px">${isPoor(f) ? todo('Film again', ['out', 'Unreliable', FILM_TIPS]) : todo('Knee tracking', a.knees) + todo('Hips', a.hips)}</div>`;
}

// ---------- simulation ----------
const SIM_ROWS = [['kneeBottom', 'Knee, bottom'], ['kneeTop', 'Knee, top'], ['hipClosed', 'Hip, closed'], ['hipOpen', 'Hip, open'], ['elbow', 'Elbow'], ['shoulder', 'Shoulder'], ['ankleBottom', 'Ankle, bottom']];
function simCard(r) {
  if (!r.anim) return '<h2>Simulation</h2><p class="hint" style="margin:0 20px">Analyse this video again to see the simulation (this session was saved by an older version).</p>';
  if (isPoor(r)) return '<h2>Simulation</h2><p class="hint" style="margin:0 20px">The simulation needs a good recording. Film again to use it.</p>';
  return `<h2>Simulation</h2>
  <div class="card" style="margin-top:0">
    <div id="simSvg"></div>
    <div class="sim-ctl"><button type="button" class="btn ghost" id="simPlay">Pause</button><button type="button" class="btn ghost" id="simReset">Reset</button></div>
    <label class="slider"><span>Saddle height</span><b id="hVal">0 mm</b><input type="range" id="simH" min="-20" max="20" step="1" value="0"></label>
    <label class="slider"><span>Saddle fore-aft</span><b id="sVal">0 mm</b><input type="range" id="simS" min="-20" max="20" step="1" value="0"></label>
    <p class="hint warn" id="simWarn" hidden></p>
    <table class="cmp" style="margin-top:8px"><thead><tr><th>Angle</th><th>Now</th><th>Simulated</th><th>Change</th></tr></thead><tbody id="simRows"></tbody></table>
    <p class="hint">Your average pedal stroke, replayed at half speed. Grey: your position now. White: the simulated position.
    Raising the saddle moves your hip and torso up and back along the seat tube (73°); fore-aft moves them horizontally.
    Hands and feet stay where they are and your torso keeps its angle. The model assumes you keep your current ankle movement, so real changes at the knee are usually a little smaller.</p>
  </div>`;
}

let simRaf = null;
function setupSim(r, crank) {
  if (simRaf) cancelAnimationFrame(simRaf);
  simRaf = null;
  const box = document.getElementById('simSvg');
  if (!box || !r.anim) return;
  const base = simulatePose(r.anim, 0, 0);
  let cur = base, playing = !matchMedia('(prefers-reduced-motion: reduce)').matches, phase = 0, last = performance.now();
  const G = base.poses.length;
  const pts = base.poses.flatMap((p) => Object.values(p)).concat([[-crank, -crank], [crank, crank]]);
  const x0 = Math.min(...pts.map((p) => p[0])) - 45, x1 = Math.max(...pts.map((p) => p[0])) + 45;
  const y0 = Math.min(...pts.map((p) => p[1])) - 30, y1 = Math.max(...pts.map((p) => p[1])) + 110;
  const VW = 326, sc = VW / (x1 - x0), VH = (y1 - y0) * sc;
  const T = (p) => [((p[0] - x0) * sc).toFixed(1), ((y1 - p[1]) * sc).toFixed(1)];
  const BONES = [['ear', 'shoulder'], ['shoulder', 'elbow'], ['elbow', 'wrist'], ['shoulder', 'hip'], ['hip', 'knee'], ['knee', 'ankle'], ['ankle', 'heel'], ['heel', 'toe'], ['ankle', 'toe']];
  const ankleRing = r.anim.ankle.map((p) => T(p).join(',')).join(' ');
  const [cx, cy] = T([0, 0]);
  const body = (q, ghost) => BONES.map(([a, b]) => {
    const A = T(q[a]), B = T(q[b]);
    const leg = !ghost && (a === 'hip' || a === 'knee') && (b === 'knee' || b === 'ankle');
    return `<line x1="${A[0]}" y1="${A[1]}" x2="${B[0]}" y2="${B[1]}" stroke="${ghost ? '#6B7585' : leg ? PT.knee : '#E8ECF2'}" stroke-width="${ghost ? 3 : 4}" stroke-linecap="round" ${ghost ? 'stroke-opacity="0.55"' : ''}/>`;
  }).join('') + (() => { const e = T(q.ear); return `<circle cx="${e[0]}" cy="${e[1]}" r="${(70 * sc).toFixed(1)}" fill="none" stroke="${ghost ? '#6B7585' : '#E8ECF2'}" stroke-width="${ghost ? 2 : 3}" ${ghost ? 'stroke-opacity="0.55"' : ''}/>`; })();
  const draw = () => {
    const g = Math.floor(phase * G) % G;
    const q = cur.poses[g], q0 = base.poses[g];
    const kneeNow = q.knee, kAng = Math.round(angleOf(q.hip, q.knee, q.ankle));
    const K = T(kneeNow);
    const changed = cur !== base;
    box.innerHTML = `<svg viewBox="0 0 ${VW} ${VH.toFixed(1)}" width="100%" style="max-width:${VW}px;display:block;margin:0 auto" role="img" aria-label="Animated stick figure of your average pedal stroke with the simulated saddle position">
      <circle cx="${cx}" cy="${cy}" r="${(crank * sc).toFixed(1)}" fill="none" stroke="#323B4A" stroke-width="2" stroke-dasharray="4 6"/>
      <polyline points="${ankleRing}" fill="none" stroke="${PT.ankle}" stroke-opacity="0.35" stroke-width="1.5"/>
      ${changed ? body(q0, true) : ''}${body(q, false)}
      <text x="${(+K[0] + 14).toFixed(1)}" y="${(+K[1] + 5).toFixed(1)}" font-size="14" font-weight="600" fill="${PT.knee}" stroke="#151A22" stroke-width="4" paint-order="stroke">${kAng}°</text>
    </svg>`;
  };
  const angleOf = (a, b, c) => { const v1 = [a[0] - b[0], a[1] - b[1]], v2 = [c[0] - b[0], c[1] - b[1]]; return Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / (Math.hypot(...v1) * Math.hypot(...v2))))) * 180 / Math.PI; };
  const hEl = document.getElementById('simH'), sEl = document.getElementById('simS');
  const update = () => {
    const dh = +hEl.value, ds = +sEl.value;
    cur = dh || ds ? simulatePose(r.anim, dh, ds) : base;
    document.getElementById('hVal').textContent = dh ? `${sgn(dh, 0)} mm (${dh > 0 ? 'up' : 'down'})` : '0 mm';
    document.getElementById('sVal').textContent = ds ? `${Math.abs(ds)} mm ${ds > 0 ? 'forward' : 'back'}` : '0 mm';
    document.getElementById('simRows').innerHTML = SIM_ROWS.map(([k, n]) => {
      const now = r[k].mean, sim = Math.min(180, now + (cur.metrics[k] - base.metrics[k])), st = RANGES[k] ? status(k, sim) : null;
      return `<tr><td>${n}</td><td>${n1(now)}°</td><td style="${st && st !== 'eval' ? `color:${C[st]}` : ''}">${n1(sim)}°</td><td>${sgn(sim - now)}°</td></tr>`;
    }).join('');
    const warn = document.getElementById('simWarn');
    const msgs = [];
    if (cur.overReach) msgs.push('Your leg would not reach the bottom of the stroke with your current ankle movement: you would have to point your toes more or rock your hips. The saddle would be too high.');
    if (cur.armReach) msgs.push('Your arms would be fully straight and still not reach the bars: in reality you would lean further forward. The reach would be too long.');
    warn.hidden = !msgs.length;
    warn.textContent = msgs.join(' ');
    if (!playing) draw();
  };
  hEl.addEventListener('input', update); sEl.addEventListener('input', update);
  const playBtn = document.getElementById('simPlay');
  playBtn.textContent = playing ? 'Pause' : 'Play';
  playBtn.addEventListener('click', () => { playing = !playing; playBtn.textContent = playing ? 'Pause' : 'Play'; last = performance.now(); if (playing) loop(); });
  document.getElementById('simReset').addEventListener('click', () => { hEl.value = 0; sEl.value = 0; update(); });
  const cps = Math.max(0.4, (r.rpm || 80) / 60 / 2);
  const loop = () => {
    if (!document.body.contains(box)) { simRaf = null; return; }
    const now = performance.now();
    phase = (phase + ((now - last) / 1000) * cps) % 1;
    last = now;
    draw();
    if (playing) simRaf = requestAnimationFrame(loop);
  };
  update(); draw();
  if (playing) simRaf = requestAnimationFrame(loop);
}

// ---------- router ----------
function route() {
  const h = location.hash.slice(1);
  window.scrollTo(0, 0);
  if (h === 'new') viewNew();
  else if (h === 'proc') viewProcessing();
  else if (h.startsWith('s/')) viewSession(h.slice(2));
  else { if (h !== '') cancelled = true; viewHome(); }
}
window.addEventListener('hashchange', route);
route();
