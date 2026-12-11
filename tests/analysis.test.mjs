// Run: node tests/analysis.test.mjs data/clip1_current.csv 1080 1920
// Feeds a landmark CSV from src/extract_landmarks.py into the web app's analysis.
import { readFileSync } from 'node:fs';
import { analyze } from '../docs/analysis.js';

const [csv, W, H] = [process.argv[2], +process.argv[3], +process.argv[4]];
const lines = readFileSync(csv, 'utf8').trim().split('\n').slice(1);
const byFrame = new Map();
for (const l of lines) {
  const c = l.split(',');
  const f = +c[0];
  if (!byFrame.has(f)) byFrame.set(f, { t: +c[1] / 1000, lm: [] });
  byFrame.get(f).lm[+c[2]] = [+c[4], +c[5], +c[7]];
}
const r = analyze([...byFrame.values()], W, H);
const f = (s) => `${s.mean.toFixed(1)} (sd ${s.sd.toFixed(1)}, ±${s.ci.toFixed(1)})`;
console.log(`side ${r.side}, ${r.fps.toFixed(0)} fps, ${r.strokes} strokes, ${r.rpm.toFixed(0)} rpm`);
for (const k of ['kneeBottom', 'kneeTop', 'hipClosed', 'hipOpen', 'torso', 'elbow', 'shoulder', 'ankleBottom', 'footBottom']) console.log(k.padEnd(12), f(r[k]));
console.log(`thigh ${r.thighMm.toFixed(0)} mm, shank ${r.shankMm.toFixed(0)} mm, ${r.mmPerDegree.toFixed(2)} mm/deg`);
console.log('setback +5mm', Object.fromEntries(Object.entries(r.setback5).map(([k, v]) => [k, +v.toFixed(2)])));
