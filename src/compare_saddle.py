"""Saddle test: compare knee and ankle at the bottom of the stroke across clips.

Usage:
    python src/compare_saddle.py --aspect <w/h> \
        base.csv:0 plus10.csv:10 back.csv:0

Each argument is LANDMARK_CSV:SADDLE_CHANGE_MM. The side facing the camera is
picked automatically. Reports per clip: strokes, cadence, knee at bottom/top,
ankle and foot at bottom (averaged over strokes), then:
  - repeatability: difference between clips with the same saddle height
  - sensitivity: degrees of knee change per 10 mm, measured vs geometric prediction
  - ankle compensation: share of the saddle change absorbed by the ankle
"""
import argparse

import numpy as np

from check_video import SIDES, angle, load, peaks, smooth
from stroke_profile import foot_angle

CRANK_MM = 172.5


def analyse(path, aspect):
    frames, xy, vis, t = load(path)
    side = max(SIDES, key=lambda s: np.mean([vis[f][SIDES[s]["knee"]] + vis[f][SIDES[s]["ankle"]] for f in frames]))
    s = SIDES[side]
    P = lambda f, n: xy[f][s[n]]
    knee = np.array([angle(P(f, "hip"), P(f, "knee"), P(f, "ankle"), aspect) for f in frames])
    ankle = np.array([angle(P(f, "knee"), P(f, "ankle"), P(f, "toe"), aspect) for f in frames])
    foot = np.array([foot_angle(P(f, "heel"), P(f, "toe"), aspect) for f in frames])
    fps = 1000.0 * (len(frames) - 1) / (t[frames[-1]] - t[frames[0]])
    ks = smooth(knee, 3)
    k0 = ks - ks.mean()
    ac = np.correlate(k0, k0, mode="full")[len(k0) - 1:]
    lo, hi = int(fps * 60 / 140), int(fps * 60 / 40)
    period = lo + int(np.argmax(ac[lo:hi]))
    bot = peaks(ks, int(period * 0.6), True)
    top = peaks(ks, int(period * 0.6), False)
    win = lambda v, i, f: f(v[max(0, i - 1):i + 2])
    kb = np.array([win(knee, i, np.max) for i in bot])
    # ankle/foot: mean over +/-1 frame around the bottom, averaged over strokes
    ab = np.array([win(ankle, i, np.mean) for i in bot])
    fb = np.array([win(foot, i, np.mean) for i in bot])
    # segment lengths (pixels) and scale from the ankle's circular path
    T = np.median([np.hypot((P(f, "hip")[0] - P(f, "knee")[0]) * aspect, P(f, "hip")[1] - P(f, "knee")[1]) for f in frames])
    S = np.median([np.hypot((P(f, "knee")[0] - P(f, "ankle")[0]) * aspect, P(f, "knee")[1] - P(f, "ankle")[1]) for f in frames])
    A = np.array([[P(f, "ankle")[0] * aspect, P(f, "ankle")[1]] for f in frames])
    M = np.c_[2 * A[:, 0], 2 * A[:, 1], np.ones(len(A))]
    cx, cy, c = np.linalg.lstsq(M, (A ** 2).sum(1), rcond=None)[0]
    R = np.sqrt(c + cx ** 2 + cy ** 2)
    mm = CRANK_MM / R
    n = len(kb)
    return dict(side=side, fps=fps, strokes=n, rpm=60 * fps / period,
                knee_b=kb.mean(), knee_b_ci=1.96 * kb.std() / np.sqrt(n), knee_b_sd=kb.std(),
                knee_t=np.mean([win(knee, i, np.min) for i in top]),
                ankle_b=ab.mean(), ankle_b_ci=1.96 * ab.std() / np.sqrt(n),
                foot_b=fb.mean(), foot_b_ci=1.96 * fb.std() / np.sqrt(n),
                thigh_mm=T * mm, shank_mm=S * mm)


def predicted_knee_change(thigh, shank, knee_deg, delta_mm):
    d = np.sqrt(thigh ** 2 + shank ** 2 - 2 * thigh * shank * np.cos(np.radians(knee_deg)))
    d2 = d + delta_mm
    cos = (thigh ** 2 + shank ** 2 - d2 ** 2) / (2 * thigh * shank)
    return float(np.degrees(np.arccos(np.clip(cos, -1, 1)))) - knee_deg


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("clips", nargs="+", help="landmarks.csv:saddle_change_mm")
    ap.add_argument("--aspect", type=float, default=1.0)
    args = ap.parse_args()

    res = []
    for c in args.clips:
        path, mm = c.rsplit(":", 1)
        r = analyse(path, args.aspect)
        r.update(name=path.split("/")[-1], mm=float(mm))
        res.append(r)

    print(f"{'clip':<28}{'saddle':>7}{'side':>7}{'fps':>5}{'strokes':>8}{'rpm':>5}"
          f"{'knee bottom':>17}{'knee top':>9}{'ankle bottom':>16}{'foot bottom':>15}")
    for r in res:
        print(f"{r['name']:<28}{r['mm']:>+6.0f} {r['side']:>6}{r['fps']:>5.0f}{r['strokes']:>8}{r['rpm']:>5.0f}"
              f"{r['knee_b']:>10.1f} ±{r['knee_b_ci']:.1f}{r['knee_t']:>9.1f}"
              f"{r['ankle_b']:>9.1f} ±{r['ankle_b_ci']:.1f}{r['foot_b']:>9.1f} ±{r['foot_b_ci']:.1f}")
    print("(± = 95% range of the average over strokes)")

    base = [r for r in res if r["mm"] == 0]
    moved = [r for r in res if r["mm"] != 0]
    if len(base) >= 2:
        d = base[-1]["knee_b"] - base[0]["knee_b"]
        print(f"\nRepeatability (same saddle height): knee bottom differs by {d:+.1f} deg, "
              f"ankle by {base[-1]['ankle_b'] - base[0]['ankle_b']:+.1f} deg")
    if base and moved:
        b = {k: np.mean([r[k] for r in base]) for k in ("knee_b", "ankle_b", "foot_b", "thigh_mm", "shank_mm")}
        for r in moved:
            dk, da, dfoot = r["knee_b"] - b["knee_b"], r["ankle_b"] - b["ankle_b"], r["foot_b"] - b["foot_b"]
            pred = predicted_knee_change(b["thigh_mm"], b["shank_mm"], b["knee_b"], r["mm"])
            print(f"\nSaddle {r['mm']:+.0f} mm:")
            print(f"  knee at bottom   {dk:+.1f} deg measured  vs {pred:+.1f} deg predicted by geometry (no ankle change)")
            print(f"  ankle at bottom  {da:+.1f} deg   foot angle {dfoot:+.1f} deg (+ = more toe down)")
            if abs(pred) > 0.5:
                print(f"  -> knee moved {100 * dk / pred:.0f}% of the geometric prediction; "
                      f"the rest ({100 * (1 - dk / pred):.0f}%) was absorbed elsewhere (ankle / hips)")
            print(f"  measured sensitivity: {r['mm'] / dk if abs(dk) > 0.1 else float('nan'):.1f} mm per degree of knee angle")
        print(f"\nSegment lengths (scale from {CRANK_MM} mm crank): thigh ~{b['thigh_mm']:.0f} mm, shank ~{b['shank_mm']:.0f} mm")


if __name__ == "__main__":
    main()
