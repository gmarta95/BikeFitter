// Run: node tests/analysis.test.mjs data/clip.csv <width> <height>
// Feeds a landmark CSV from src/extract_landmarks.py into the web app's analysis.
import { readFileSync } from 'node:fs';
import { analyze, analyzeFront, simulatePose, detectPlane } from '../docs/analysis.js';

const [csv, W, H] = [process.argv[2], +process.argv[3], +process.argv[4]];
const byFrame = new Map();
for (const l of readFileSync(csv, 'utf8').trim().split('\n').slice(1)) {
  const c = l.split(',');
  const f = +c[0];
  if (!byFrame.has(f)) byFrame.set(f, { t: +c[1] / 1000, lm: [] });
  byFrame.get(f).lm[+c[2]] = [+c[4], +c[5], +c[7]];
}
const frames = [...byFrame.values()];
const plane = detectPlane(frames, W, H);
console.log('plane', plane);
const r = analyze(frames, W, H);
const f = (s) => `${s.mean.toFixed(1)} (sd ${s.sd.toFixed(1)}, ±${s.ci.toFixed(1)})`;
console.log(`side ${r.side}, ${r.fps.toFixed(0)} fps, ${r.strokes} strokes, ${r.rpm.toFixed(0)} rpm`);
for (const k of ['kneeBottom', 'kneeTop', 'hipClosed', 'hipOpen', 'torso', 'elbow', 'shoulder', 'ankleBottom', 'footBottom']) console.log(k.padEnd(12), f(r[k]));
console.log(`thigh ${r.thighMm.toFixed(0)} mm, shank ${r.shankMm.toFixed(0)} mm, ${r.mmPerDegree.toFixed(2)} mm/deg`);
const t = r.trajectories.avg;
const rng = (p, i) => (Math.max(...p.map((q) => q[i])) - Math.min(...p.map((q) => q[i]))).toFixed(0);
for (const n of Object.keys(t)) console.log(`path ${n}: x range ${rng(t[n], 0)} mm, y range ${rng(t[n], 1)} mm, start ${t[n][0]}`);
console.log('quality:', r.quality.grade, JSON.stringify(r.quality.issues), `${r.quality.strokesKept}/${r.quality.strokesTotal} strokes`);
const s0 = simulatePose(r.anim), s10 = simulatePose(r.anim, 10, 0), f5 = simulatePose(r.anim, 0, 5);
console.log(`simulation: +10 mm height -> knee ${(s10.metrics.kneeBottom - s0.metrics.kneeBottom).toFixed(1)} deg; 5 mm forward -> elbow ${(f5.metrics.elbow - s0.metrics.elbow).toFixed(1)} deg`);
// front analysis on side data: should either run or refuse with a clear message, never crash
try { const fr = analyzeFront(frames, W, H, r.shankMm); console.log('front on side data:', fr.quality.grade); }
catch (e) { console.log('front on side data refused:', e.message); }
