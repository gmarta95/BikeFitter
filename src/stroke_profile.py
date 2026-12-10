"""Average pedal stroke: knee, ankle and foot angles averaged over all strokes.

Single-frame foot landmarks are noisy, so each stroke is resampled to 0-100% of the
cycle (0% = bottom of the stroke, max knee extension) and averaged. Averaging N strokes
cuts random noise by about sqrt(N).

Usage:
    python src/stroke_profile.py data/ride_landmarks.csv --aspect <w/h> [--side right] [--plot out.png]
"""
import argparse

import numpy as np

from check_video import SIDES, angle, load, peaks, smooth

N = 100  # samples per stroke


def foot_angle(heel, toe, aspect):
    """Heel->toe line vs horizontal, degrees; positive = toe pointing down."""
    return float(np.degrees(np.arctan2(toe[1] - heel[1], abs(toe[0] - heel[0]) * aspect)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv")
    ap.add_argument("--aspect", type=float, default=1.0)
    ap.add_argument("--side", choices=["left", "right"], default="right")
    ap.add_argument("--plot", default=None)
    args = ap.parse_args()

    frames, xy, vis, t = load(args.csv)
    s, A = SIDES[args.side], args.aspect
    P = lambda f, n: xy[f][s[n]]
    series = {
        "knee": np.array([angle(P(f, "hip"), P(f, "knee"), P(f, "ankle"), A) for f in frames]),
        "ankle": np.array([angle(P(f, "knee"), P(f, "ankle"), P(f, "toe"), A) for f in frames]),
        "foot": np.array([foot_angle(P(f, "heel"), P(f, "toe"), A) for f in frames]),
    }
    ks = smooth(series["knee"], 3)
    k0 = ks - ks.mean()
    ac = np.correlate(k0, k0, mode="full")[len(k0) - 1:]
    fps = 1000.0 * (len(frames) - 1) / (t[frames[-1]] - t[frames[0]])
    lo, hi = int(fps * 60 / 140), int(fps * 60 / 40)
    period = lo + int(np.argmax(ac[lo:hi]))
    bottoms = peaks(ks, int(period * 0.6), True)
    print(f"{len(bottoms) - 1} full strokes, {args.side} side")

    grid = np.linspace(0, 1, N, endpoint=False)
    prof = {}
    for name, v in series.items():
        strokes = []
        for a, b in zip(bottoms[:-1], bottoms[1:]):
            x = np.linspace(0, 1, b - a, endpoint=False)
            strokes.append(np.interp(grid, x, v[a:b]))
        strokes = np.array(strokes)
        mean, sd = strokes.mean(0), strokes.std(0)
        se = sd / np.sqrt(len(strokes))
        prof[name] = (mean, sd, se)
        print(f"\n{name}:")
        print(f"  at bottom (0%)     {mean[0]:6.1f}  (single-stroke sd {sd[0]:.1f}, averaged +/-{1.96 * se[0]:.1f})")
        print(f"  min / max          {mean.min():6.1f} at {grid[mean.argmin()]*100:.0f}% / {mean.max():6.1f} at {grid[mean.argmax()]*100:.0f}%")
        print(f"  range over stroke  {mean.max() - mean.min():6.1f}")

    if args.plot:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        fig, axes = plt.subplots(1, 3, figsize=(13, 3.8), dpi=110)
        colors = {"knee": "#1f4e79", "ankle": "#c0392b", "foot": "#e67e22"}
        titles = {"knee": "Knee angle", "ankle": "Ankle angle (knee-ankle-toe)", "foot": "Foot angle (+ = toe down)"}
        for ax, (name, (m, sd, se)) in zip(axes, prof.items()):
            x = grid * 100
            ax.fill_between(x, m - sd, m + sd, color=colors[name], alpha=0.12, label="one stroke (±1 sd)")
            ax.fill_between(x, m - 1.96 * se, m + 1.96 * se, color=colors[name], alpha=0.35, label="average (95% band)")
            ax.plot(x, m, color=colors[name], lw=1.8)
            ax.axvline(0, color="grey", lw=0.8, ls="--")
            ax.set_title(titles[name], fontsize=10)
            ax.set_xlabel("% of pedal stroke (0 = bottom)")
            ax.grid(alpha=0.3)
        axes[0].set_ylabel("degrees")
        axes[0].legend(fontsize=7, loc="lower right")
        fig.tight_layout()
        fig.savefig(args.plot)
        print(f"\nChart: {args.plot}")


if __name__ == "__main__":
    main()
