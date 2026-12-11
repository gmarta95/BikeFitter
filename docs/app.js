import { analyze, predictedKneeChange, RANGES, status } from './analysis.js';

const $app = document.getElementById('app');
const C = { in: '#34D399', edge: '#FBBF24', out: '#F87171', eval: '#93C5FD' };
const LABEL = { in: 'Dentro', edge: 'No limite', out: 'Fora', eval: 'A avaliar' };
const KEY = 'bikefit.sessions.v1';
const SETTINGS = 'bikefit.settings.v1';

// ---------- storage ----------
const loadSessions = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const saveSessions = (s) => localStorage.setItem(KEY, JSON.stringify(s));
const settings = () => ({ crank: 172.5, ...(JSON.parse(localStorage.getItem(SETTINGS) || '{}')) });
const saveSettings = (s) => localStorage.setItem(SETTINGS, JSON.stringify(s));
const getSession = (id) => loadSessions().find((s) => s.id === id);

// ---------- helpers ----------
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n1 = (v) => v.toFixed(1).replace('.', ',');
const sgn = (v, d = 1) => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(d).replace('.', ',');
const fmtDate = (iso) => new Date(iso).toLocaleString('pt-PT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const sideName = (s) => (s === 'left' ? 'Perna esquerda' : 'Perna direita');
const icon = {
  back: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>',
  check: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>',
  bang: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M12 7v6"/><path d="M12 17h.01"/></svg>',
  q: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" aria-hidden="true"><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><path d="M12 18h.01"/></svg>',
  rec: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>',
  gallery: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/></svg>',
  shield: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#34D399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z"/><path d="M9 12l2 2 4-4"/></svg>',
};
const chip = (st, text) => `<div class="chip" style="color:${C[st]};background:${C[st]}1F">${st === 'in' ? icon.check : st === 'eval' ? icon.q : icon.bang}${text}</div>`;
const pill = (st, text = LABEL[st]) => `<span class="pill" style="color:${C[st]};background:${C[st]}1F">${text}</span>`;
const go = (hash) => { location.hash = hash; };

// ---------- pose detection ----------
let landmarker = null;
let tsBase = 0;
async function getLandmarker(setStatus) {
  if (landmarker) return landmarker;
  setStatus('A carregar o modelo (só da primeira vez, ~25 MB)…');
  const { FilesetResolver, PoseLandmarker } = await import('./vendor/vision_bundle.mjs');
  const fileset = await FilesetResolver.forVisionTasks(new URL('./vendor/wasm', location.href).href);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: new URL('./models/pose_landmarker_full.task', location.href).href, delegate },
    runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: 0.5, minTrackingConfidence: 0.5,
  });
  try { landmarker = await PoseLandmarker.createFromOptions(fileset, opts('GPU')); }
  catch (e) { console.warn('GPU indisponível, a usar CPU', e); landmarker = await PoseLandmarker.createFromOptions(fileset, opts('CPU')); }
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
  video.src = URL.createObjectURL(file);
  await new Promise((res, rej) => { video.onloadedmetadata = res; video.onerror = () => rej(new Error('Não foi possível abrir este vídeo.')); });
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
  setStatus('A analisar… mantém o ecrã ligado.');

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
    // fallback: step through the video by seeking
    const step = 1 / 60;
    for (let t = 0; t < dur; t += step) {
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

// ---------- skeleton drawing ----------
function skeletonSVG(pose, pedal, arcs, size = [326, 300]) {
  const names = ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle', 'heel', 'toe', 'ear'];
  const pts = names.map((n) => pose[n]).concat([[pedal.cx - pedal.r, pedal.cy - pedal.r], [pedal.cx + pedal.r, pedal.cy + pedal.r]]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = [60, 56], lo = [Math.min(...xs) - pad[0], Math.min(...ys) - pad[1]], hi = [Math.max(...xs) + 60, Math.max(...ys) + 24];
  const [VW, VH] = size;
  const sc = Math.min(VW / (hi[0] - lo[0]), VH / (hi[1] - lo[1]));
  const off = [(VW - (hi[0] - lo[0]) * sc) / 2, (VH - (hi[1] - lo[1]) * sc) / 2];
  const T = (p) => [(p[0] - lo[0]) * sc + off[0], (p[1] - lo[1]) * sc + off[1]];
  const q = Object.fromEntries(names.map((n) => [n, T(pose[n])]));
  const Cc = T([pedal.cx, pedal.cy]);
  const fwd = Math.sign(q.shoulder[0] - q.hip[0]) || -1;
  const f = (v) => v.toFixed(1);
  const o = [`<svg viewBox="0 0 ${VW} ${VH}" width="100%" style="max-width:${VW}px;display:block;margin:0 auto" role="img" aria-label="Esqueleto do ciclista com os ângulos medidos">`];
  o.push(`<circle cx="${f(Cc[0])}" cy="${f(Cc[1])}" r="${f(pedal.r * sc)}" fill="none" stroke="#323B4A" stroke-width="2" stroke-dasharray="4 6"/><circle cx="${f(Cc[0])}" cy="${f(Cc[1])}" r="4" fill="#323B4A"/>`);
  o.push(`<line x1="${f(q.hip[0])}" y1="${f(q.hip[1])}" x2="${f(q.hip[0] + fwd * 95)}" y2="${f(q.hip[1])}" stroke="#4A5568" stroke-width="1.5" stroke-dasharray="3 4"/>`);
  const labels = [];
  for (const a of arcs) {
    const B = q[a.at];
    const A = a.from === 'horiz' ? [B[0] + fwd * 60, B[1]] : q[a.from];
    const Cp = q[a.to];
    const u = [(A[0] - B[0]), (A[1] - B[1])], v = [(Cp[0] - B[0]), (Cp[1] - B[1])];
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

// ---------- screens ----------
function viewHome() {
  const sessions = loadSessions().slice().reverse();
  $app.innerHTML = `
  <div class="head" style="padding-top:20px">
    <div class="eyebrow">BikeFitter</div>
    <h1>As tuas sessões</h1>
    <p class="meta">Grava 30 segundos de lado no rolo. A análise é feita no telemóvel: o vídeo não sai daqui.</p>
  </div>
  <div class="stack" style="margin-top:20px"><a class="btn primary" href="#new">${icon.rec}Nova análise</a></div>
  <details ${sessions.length ? '' : 'open'}>
    <summary>Como filmar</summary>
    <ul>
      <li>Telemóvel num tripé, de lado, à altura da anca, nivelado, a 2–3 m.</li>
      <li>Câmara a 60 fps (Definições › Câmara › Gravar vídeo › 1080p a 60 fps).</li>
      <li>Muita luz nas pernas e nos pés, para evitar desfocagem.</li>
      <li>30 segundos a pedalar na tua cadência normal, a olhar em frente.</li>
    </ul>
  </details>
  <h2>Histórico</h2>
  <div class="list">
    ${sessions.length ? sessions.map((s) => {
      const st = status('kneeBottom', s.result.kneeBottom.mean);
      return `<a class="session" href="#s/${s.id}"><div><div style="font-weight:600">${esc(s.label)}</div><div class="s-sub">${fmtDate(s.date)} · ${changeText(s.change)}</div></div>
        <div style="text-align:right"><div class="num" style="font-size:20px;font-weight:700">${n1(s.result.kneeBottom.mean)}°</div>${pill(st, 'joelho')}</div></a>`;
    }).join('') : '<p class="meta" style="margin:0 4px">Ainda não há sessões.</p>'}
  </div>
  <p class="note">BikeFitter · protótipo. Intervalos de referência gerais; não substitui um bike fitter.</p>`;
}

function changeText(c) {
  if (!c || c.type === 'none') return 'sem alterações';
  if (c.type === 'height') return `selim ${c.mm >= 0 ? '+' : '−'}${Math.abs(c.mm)} mm altura`;
  return `selim ${Math.abs(c.mm)} mm ${c.mm >= 0 ? 'para a frente' : 'para trás'}`;
}

function viewNew() {
  const sessions = loadSessions();
  const last = sessions[sessions.length - 1];
  const s = settings();
  $app.innerHTML = `
  <div class="bar"><a class="icon-btn" href="#" aria-label="Voltar">${icon.back}</a><div class="title">Nova análise</div><div style="width:44px"></div></div>
  <form id="f">
    <div class="field"><label for="label">Nome da sessão</label><input id="label" value="Sessão ${sessions.length + 1}" maxlength="40"></div>
    <fieldset class="field"><legend>O que mudaste desde a sessão de comparação?</legend>
      <div class="radios">
        <label><input type="radio" name="type" value="none" checked><span>Nada</span></label>
        <label><input type="radio" name="type" value="height"><span>Altura do selim</span></label>
        <label><input type="radio" name="type" value="setback"><span>Recuo do selim</span></label>
      </div>
    </fieldset>
    <div class="field" id="mmField" hidden><label for="mm" id="mmLabel">Milímetros</label><input id="mm" type="number" inputmode="decimal" step="1" value="0"><div class="hint" id="mmHint"></div></div>
    <div class="field"><label for="cmp">Comparar com</label><select id="cmp"><option value="">Nenhuma</option>${sessions.slice().reverse().map((x) => `<option value="${x.id}" ${last && x.id === last.id ? 'selected' : ''}>${esc(x.label)} · ${fmtDate(x.date)}</option>`).join('')}</select></div>
    <div class="field"><label for="crank">Comprimento do pedaleiro (mm)</label><input id="crank" type="number" inputmode="decimal" step="0.5" value="${s.crank}"><div class="hint">Está gravado no braço do pedaleiro. Serve de escala para converter graus em milímetros.</div></div>
    <p class="hint warn" id="err" role="alert" style="margin:12px 20px 0" hidden></p>
    <div class="stack">
      <label class="btn primary file-btn">${icon.rec}Gravar vídeo<input id="fileRec" type="file" accept="video/*" capture="environment"></label>
      <label class="btn ghost file-btn">${icon.gallery}Escolher da galeria<input id="fileLib" type="file" accept="video/*"></label>
    </div>
    <p class="note">Grava a 60 fps: no iPhone, Definições › Câmara › Gravar vídeo › 1080p a 60 fps.</p>
  </form>`;
  const mmField = document.getElementById('mmField');
  const mmInput = document.getElementById('mm');
  const err = document.getElementById('err');
  const update = () => {
    const t = document.querySelector('input[name=type]:checked').value;
    mmField.hidden = t === 'none';
    if (t === 'none') mmInput.value = '0';
    err.hidden = true;
    document.getElementById('mmLabel').textContent = t === 'height' ? 'Quanto mudaste a altura (mm)' : 'Quanto moveste o selim (mm)';
    document.getElementById('mmHint').textContent = t === 'height' ? 'Positivo = subiste o selim. Negativo = baixaste.' : 'Positivo = para a frente. Negativo = para trás.';
  };
  document.querySelectorAll('input[name=type]').forEach((r) => r.addEventListener('change', update));
  const onFile = (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const type = document.querySelector('input[name=type]:checked').value;
    const mm = type === 'none' ? 0 : parseFloat(mmInput.value) || 0;
    if (type !== 'none' && mm === 0) {
      err.textContent = 'Indica quantos milímetros mudaste o selim (ou escolhe “Nada”).';
      err.hidden = false;
      mmInput.focus();
      return;
    }
    const crank = parseFloat(document.getElementById('crank').value) || 172.5;
    saveSettings({ ...settings(), crank });
    pending = {
      file, crank,
      label: document.getElementById('label').value.trim() || `Sessão ${sessions.length + 1}`,
      change: { type, mm },
      compareTo: document.getElementById('cmp').value || null,
    };
    go('#proc');
  };
  document.getElementById('fileRec').addEventListener('change', onFile);
  document.getElementById('fileLib').addEventListener('change', onFile);
}

let pending = null;
let cancelled = false;
async function viewProcessing() {
  if (!pending) { go('#'); return; }
  const job = pending; pending = null; cancelled = false;
  $app.innerHTML = `
  <div class="bar"><div style="width:44px"></div><div class="title">A analisar</div><div style="width:44px"></div></div>
  <div class="proc"><video id="v" muted playsinline></video><canvas id="c"></canvas></div>
  <div class="progress"><div id="pb"></div></div>
  <p class="status" id="st">A preparar…</p>
  <div class="stack"><button class="btn ghost" id="cancel">Cancelar</button></div>
  <p class="note">Tudo é processado neste telemóvel. Um vídeo de 30 s pode demorar alguns minutos. Não bloqueies o ecrã nem mudes de app.</p>`;
  const pb = document.getElementById('pb'), st = document.getElementById('st');
  document.getElementById('cancel').onclick = () => { cancelled = true; go('#'); };
  let wake = null;
  try { wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  try {
    const t0 = performance.now();
    const { frames, W, H } = await extractFrames(job.file, document.getElementById('v'), document.getElementById('c'),
      (p) => { pb.style.width = `${Math.round(p * 100)}%`; st.textContent = `A analisar… ${Math.round(p * 100)}%`; },
      (msg) => { st.textContent = msg; }, () => cancelled);
    st.textContent = 'A calcular os ângulos…';
    await new Promise((r) => setTimeout(r, 30));
    const result = analyze(frames, W, H, job.crank);
    result.processingSeconds = (performance.now() - t0) / 1000;
    const session = { id: Date.now().toString(36), date: new Date().toISOString(), label: job.label, change: job.change, compareTo: job.compareTo, crank: job.crank, result };
    const all = loadSessions(); all.push(session); saveSessions(all);
    go(`#s/${session.id}`);
  } catch (e) {
    if (e.message === 'cancelled') return;
    console.error(e);
    $app.innerHTML = `<div class="head" style="padding-top:24px"><h1>Não foi possível analisar</h1><p class="meta">${esc(e.message || e)}</p></div>
      <div class="stack"><a class="btn primary" href="#new">Tentar outra vez</a><a class="btn ghost" href="#">Início</a></div>`;
  } finally {
    try { await wake?.release(); } catch { /* ignore */ }
  }
}

let poseView = 'bottom';
function viewSession(id) {
  const s = getSession(id);
  if (!s) { go('#'); return; }
  const r = s.result;
  const base = s.compareTo ? getSession(s.compareTo) : null;
  const rows = [
    ['kneeBottom', 'Joelho', 'Fundo do pedal · extensão máxima'],
    ['kneeTop', 'Joelho', 'Topo do pedal · flexão máxima'],
    ['hipClosed', 'Anca', 'Mais fechada · topo do pedal'],
    ['hipOpen', 'Anca', 'Mais aberta · fundo do pedal'],
    ['torso', 'Tronco', 'Inclinação face à horizontal'],
    ['elbow', 'Cotovelo', 'Média da pedalada'],
    ['shoulder', 'Ombro', 'Braço face ao tronco'],
  ];
  const stOf = (k) => status(k, r[k].mean);
  const counts = { in: 0, edge: 0, out: 0, eval: 0 };
  rows.forEach(([k]) => counts[stOf(k)]++);

  const common = [
    { at: 'hip', from: 'horiz', to: 'shoulder', color: C[stOf('torso')], r: 46, label: `${n1(r.torso.mean)}°`, d: 70 },
    { at: 'elbow', from: 'shoulder', to: 'wrist', color: C[stOf('elbow')], r: 20, label: `${n1(r.elbow.mean)}°`, d: 36 },
    { at: 'shoulder', from: 'elbow', to: 'hip', color: C[stOf('shoulder')], r: 22, label: `${n1(r.shoulder.mean)}°`, d: [-44, -10] },
  ];
  const svgB = skeletonSVG(r.poseBottom, r.pedal, [
    { at: 'knee', from: 'hip', to: 'ankle', color: C[stOf('kneeBottom')], r: 28, label: `${n1(r.kneeBottom.mean)}°`, d: 52 },
    { at: 'hip', from: 'shoulder', to: 'knee', color: C.eval, r: 28, label: `${n1(r.hipOpen.mean)}°`, d: -40 }, ...common]);
  const svgT = skeletonSVG(r.poseTop, r.pedal, [
    { at: 'knee', from: 'hip', to: 'ankle', color: C[stOf('kneeTop')], r: 28, label: `${n1(r.kneeTop.mean)}°`, d: 50 },
    { at: 'hip', from: 'shoulder', to: 'knee', color: C.eval, r: 28, label: `${n1(r.hipClosed.mean)}°`, d: -40 }, ...common]);

  // ---- comparison ----
  let cmp = '';
  if (base) {
    const b = base.result;
    const d = (k) => r[k].mean - b[k].mean;
    const lines = [['kneeBottom', 'Joelho em baixo'], ['kneeTop', 'Joelho em cima'], ['hipClosed', 'Anca fechada'], ['torso', 'Tronco'], ['elbow', 'Cotovelo'], ['shoulder', 'Ombro'], ['ankleBottom', 'Tornozelo em baixo']];
    let verdict = '';
    if (s.change.type === 'none') {
      verdict = `<p>Mesma posição: o joelho em baixo difere <strong>${n1(Math.abs(d('kneeBottom')))}°</strong>. ${Math.abs(d('kneeBottom')) <= 1 ? 'Medição repetível.' : 'Diferença grande para a mesma posição: verifica a câmara e a luz.'}</p>`;
    } else if (s.change.type === 'height') {
      const pred = predictedKneeChange(b.thighMm, b.shankMm, b.kneeBottom.mean, s.change.mm);
      const meas = d('kneeBottom');
      const mmdeg = Math.abs(meas) > 0.2 ? Math.abs(s.change.mm / meas) : null;
      verdict = `<p>Selim ${sgn(s.change.mm, 0)} mm: o joelho mudou <strong>${sgn(meas)}°</strong> (previsto ${sgn(pred)}°)${mmdeg ? `, ou seja <strong>${n1(mmdeg)} mm por grau</strong>` : ''}. O tornozelo mudou ${sgn(d('ankleBottom'))}°.</p>`;
    } else {
      const k = s.change.mm / 5, p = b.setback5;
      verdict = `<p>Selim ${Math.abs(s.change.mm)} mm ${s.change.mm >= 0 ? 'para a frente' : 'para trás'}: cotovelo <strong>${sgn(d('elbow'))}°</strong> (previsto ${sgn(p.elbow * k)}°), ombro ${sgn(d('shoulder'))}° (previsto ${sgn(p.shoulder * k)}°), joelho em baixo ${sgn(d('kneeBottom'))}° (previsto ${sgn(p.kneeBottom * k)}°).</p>`;
    }
    cmp = `<h2>Comparação</h2><div class="card" style="margin-top:0">
      <div class="row-when">Com “${esc(base.label)}” · ${fmtDate(base.date)} · ${changeText(s.change)}</div>
      ${verdict.replace('<p>', '<p style="font-size:14px;line-height:1.45;color:var(--soft)">')}
      <table class="cmp"><thead><tr><th>Ângulo</th><th>Antes</th><th>Agora</th><th>Dif.</th></tr></thead><tbody>
      ${lines.map(([k, n]) => `<tr><td>${n}</td><td>${n1(b[k].mean)}°</td><td>${n1(r[k].mean)}°</td><td>${sgn(d(k))}°</td></tr>`).join('')}
      </tbody></table></div>`;
  }

  // ---- what to do ----
  const mmdegMeasured = measuredSensitivity();
  const mmdeg = mmdegMeasured ?? r.mmPerDegree;
  const kb = r.kneeBottom.mean;
  let saddle;
  if (kb < RANGES.kneeBottom.lo) {
    const mm = Math.min(10, Math.max(2, Math.round((142.5 - kb) * mmdeg)));
    saddle = ['edge', 'Subir', `O joelho só estica até ${n1(kb)}°, abaixo de 140°. Sobe o selim cerca de ${mm} mm (${n1(mmdeg)} mm por grau${mmdegMeasured ? ', medido por ti' : ', estimado'}) e grava de novo.`];
  } else if (kb > RANGES.kneeBottom.hi) {
    const mm = Math.min(10, Math.max(2, Math.round((kb - 147.5) * mmdeg)));
    saddle = ['edge', 'Baixar', `O joelho estica até ${n1(kb)}°, acima de 150°. Baixa o selim cerca de ${mm} mm (${n1(mmdeg)} mm por grau${mmdegMeasured ? ', medido por ti' : ', estimado'}) e grava de novo.`];
  } else {
    saddle = ['in', 'Mantém', `O joelho estica até ${n1(kb)}°, dentro do intervalo de 140–150°. Cada mm de selim muda cerca de ${n1(1 / mmdeg)}°.`];
  }
  const el = r.elbow.mean, sh = r.shoulder.mean, sb = r.setback5;
  let reach;
  if (el > RANGES.elbow.hi - 0.5 || sh < RANGES.shoulder.lo + 0.5) reach = ['edge', 'A verificar', `Braços quase esticados (${n1(el)}°) e ombro em ${n1(sh)}°: pode indicar um alcance comprido. Simulação: selim 5 mm para a frente → cotovelo ${sgn(sb.elbow)}°, ombro ${sgn(sb.shoulder)}°, joelho ${sgn(sb.kneeBottom)}°.`];
  else if (el < RANGES.elbow.lo + 0.5 || sh > RANGES.shoulder.hi - 0.5) reach = ['edge', 'A verificar', `Cotovelo ${n1(el)}° e ombro ${n1(sh)}°: pode indicar um alcance curto. Simulação: selim 5 mm para trás → cotovelo ${sgn(-sb.elbow)}°, ombro ${sgn(-sb.shoulder)}°.`];
  else reach = ['in', 'Bom', `Cotovelo ${n1(el)}° e ombro ${n1(sh)}°, dentro dos intervalos.`];
  const todo = (title, [st, tag, text]) => `<div class="todo"><div class="todo-top"><div class="todo-title">${title}</div>${pill(st, tag)}</div><p>${text}</p></div>`;

  const lowFps = r.fps < 50;
  $app.innerHTML = `
  <div class="bar"><a class="icon-btn" href="#" aria-label="Voltar">${icon.back}</a><div class="title">Resultados</div><div style="width:44px"></div></div>
  <div class="head">
    <div class="eyebrow">${fmtDate(s.date)} · ${sideName(r.side)}</div>
    <h1>${esc(s.label)}</h1>
    <div class="meta">${r.strokes} pedaladas · ${Math.round(r.rpm)} rpm · ${Math.round(r.fps)} fps${lowFps ? ' <span class="warn">· grava a 60 fps para mais precisão</span>' : ''}</div>
  </div>
  <div class="chips">${counts.in ? chip('in', `${counts.in} dentro`) : ''}${counts.edge ? chip('edge', `${counts.edge} no limite`) : ''}${counts.out ? chip('out', `${counts.out} fora`) : ''}${counts.eval ? chip('eval', `${counts.eval} a avaliar`) : ''}</div>
  <div class="card">
    <div class="seg"><button id="vb" aria-pressed="${poseView === 'bottom'}">Fundo do pedal</button><button id="vt" aria-pressed="${poseView === 'top'}">Topo do pedal</button></div>
    <div id="skel">${poseView === 'bottom' ? svgB : svgT}</div>
    <div class="legend"><span><i class="dot" style="background:${C.in}"></i>Dentro</span><span><i class="dot" style="background:${C.edge}"></i>No limite</span><span><i class="dot" style="background:${C.out}"></i>Fora</span><span><i class="dot" style="background:${C.eval}"></i>A avaliar</span></div>
  </div>
  ${cmp}
  <h2>Ângulos</h2>
  <p class="meta" style="margin:0 20px 10px;font-size:13px">Média de ${r.strokes} pedaladas. A faixa clara é o intervalo de referência.</p>
  <div class="list">${rows.map(([k, name, when]) => {
    const st = stOf(k), R = RANGES[k], v = r[k].mean, [a0, a1] = R.axis;
    const pct = (x) => `${Math.max(0, Math.min(100, ((x - a0) / (a1 - a0)) * 100)).toFixed(1)}%`;
    return `<div class="row"><div class="row-top"><div><div class="row-name">${name}</div><div class="row-when">${when}</div></div>
      <div class="row-val"><div class="num">${n1(v)}°</div>${pill(st)}</div></div>
      <div class="track">${R.lo !== null ? `<div class="band" style="left:${pct(R.lo)};width:${(((R.hi - R.lo) / (a1 - a0)) * 100).toFixed(1)}%"></div>` : ''}<div class="mark" style="left:${pct(v)};background:${C[st]}"></div></div>
      <div class="scale"><span>${a0}°</span><span>${R.lo !== null ? `alvo ${R.lo}–${R.hi}°` : 'depende da flexibilidade'}</span><span>${a1}°</span></div></div>`;
  }).join('')}</div>
  <h2>O que fazer</h2>
  <div class="list" style="gap:10px">
    ${todo('Altura do selim', saddle)}
    ${todo('Alcance ao guiador', reach)}
    ${todo('Flexibilidade', ['eval', 'Falta fazer', `A anca fecha até ${n1(r.hipClosed.mean)}° no topo do pedal. Os testes de flexibilidade (em breve) dizem se é confortável para o teu corpo.`])}
  </div>
  <div class="card flat">${icon.shield}<p style="font-size:13px;line-height:1.4;color:var(--soft)">Joelho em baixo ±${n1(r.kneeBottom.ci)}° (95%) · tornozelo ±${n1(r.ankleBottom.ci)}° · coxa ${Math.round(r.thighMm)} mm, perna ${Math.round(r.shankMm)} mm (escala pelo pedaleiro de ${s.crank} mm) · ${Math.round(r.coverage * 100)}% das imagens analisadas em ${Math.round(r.processingSeconds || 0)} s.</p></div>
  <div class="stack">
    <a class="btn primary" href="#new">${icon.rec}Nova análise</a>
    <button class="btn danger" id="del">Apagar sessão</button>
  </div>
  <p class="note">Intervalos de referência gerais. Não substitui um bike fitter nem aconselhamento médico.</p>`;
  document.getElementById('vb').onclick = () => { poseView = 'bottom'; viewSession(id); };
  document.getElementById('vt').onclick = () => { poseView = 'top'; viewSession(id); };
  document.getElementById('del').onclick = () => {
    if (!confirm('Apagar esta sessão?')) return;
    saveSessions(loadSessions().filter((x) => x.id !== id));
    go('#');
  };
}

// mm per degree measured from the most recent saddle-height comparison, if any
function measuredSensitivity() {
  const all = loadSessions();
  for (let i = all.length - 1; i >= 0; i--) {
    const s = all[i];
    if (s.change?.type !== 'height' || !s.compareTo || !s.change.mm) continue;
    const b = all.find((x) => x.id === s.compareTo);
    if (!b) continue;
    const dk = s.result.kneeBottom.mean - b.result.kneeBottom.mean;
    if (Math.abs(dk) > 1) return Math.abs(s.change.mm / dk);
  }
  return null;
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
