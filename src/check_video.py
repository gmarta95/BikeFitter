"""Quick quality check of a ride video's landmark CSV (from extract_landmarks.py).

Answers: is this video good enough for bike-fit angles?
- which side faces the camera, and how confident the model is per key point
- knee / hip / torso / elbow angles per frame
- pedal strokes found, and per-stroke knee extension / flexion with spread
- a chart of the knee angle over time

Usage:
    python src/check_video.py data/ride_landmarks.csv [--fps 24] [--plot out.png]
"""
import argparse
import csv
from collections import defaultdict

import numpy as np

SIDES = {"left": dict(shoulder=11, elbow=13, wrist=15, hip=23, knee=25, ankle=27, heel=29, toe=31),
         "right": dict(shoulder=12, elbow=14, wrist=16, hip=24, knee=26, ankle=28, heel=30, toe=32)}


def load(path):
    xy, vis, t = defaultdict(dict), defaultdict(dict), {}
    with open(path) as f:
        for r in csv.DictReader(f):
            fr, i = int(r["frame"]), int(r["landmark_id"])
            xy[fr][i] = (float(r["x"]), float(r["y"]))
            vis[fr][i] = float(r["visibility"])
            t[fr] = int(r["time_ms"])
    frames = sorted(xy)
    return frames, xy, vis, t


def angle(a, b, c, aspect):
    """Angle ABC in degrees. aspect = width/height so x and y are in the same units."""
    a, b, c = (np.array([p[0] * aspect, p[1]]) for p in (a, b, c))
    v1, v2 = a - b, c - b
    cos = np.dot(v1, v2) / (np.linalg.norm(v1) * np.linalg.norm(v2) + 1e-9)
    return float(np.degrees(np.arccos(np.clip(cos, -1, 1))))


def to_horizontal(a, b, aspect):
    """Angle of line a->b above horizontal, degrees."""
    dx, dy = (b[0] - a[0]) * aspect, -(b[1] - a[1])
    return float(np.degrees(np.arctan2(abs(dy), abs(dx))))


def smooth(x, k=3):
    if k <= 1:
        return x
    pad = np.pad(x, (k // 2, k // 2), mode="edge")
    return np.convolve(pad, np.ones(k) / k, mode="valid")


def peaks(x, min_gap, find_max=True):
    """Indices of local extremes at least min_gap frames apart."""
    y = x if find_max else -x
    idx = [i for i in range(1, len(y) - 1) if y[i] >= y[i - 1] and y[i] > y[i + 1]]
    out = []
    for i in sorted(idx, key=lambda i: -y[i]):
        if all(abs(i - j) >= min_gap for j in out):
            out.append(i)
    return sorted(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv")
    ap.add_argument("--fps", type=float, default=None)
    ap.add_argument("--aspect", type=float, default=1.0, help="video width / height")
    ap.add_argument("--plot", default=None)
    args = ap.parse_args()

    frames, xy, vis, t = load(args.csv)
    fps = args.fps or (1000.0 * (len(frames) - 1) / (t[frames[-1]] - t[frames[0]]))
    print(f"{len(frames)} frames with a person, {fps:.1f} fps, {len(frames)/fps:.1f} s")

    side_vis = {s: np.mean([vis[f][ids["knee"]] + vis[f][ids["ankle"]] + vis[f][ids["hip"]] for f in frames])
                for s, ids in SIDES.items()}
    side = max(side_vis, key=side_vis.get)
    ids = SIDES[side]
    print(f"Side facing camera: {side.upper()} (rider's {side} leg)\n")
    print("Model confidence (visibility) of camera-side points, mean / worst 5%:")
    for name, i in ids.items():
        v = np.array([vis[f][i] for f in frames])
        print(f"  {name:<9} {v.mean():.2f} / {np.percentile(v, 5):.2f}")

    A = args.aspect
    P = lambda f, n: xy[f][ids[n]]
    knee = np.array([angle(P(f, "hip"), P(f, "knee"), P(f, "ankle"), A) for f in frames])
    hip = np.array([angle(P(f, "shoulder"), P(f, "hip"), P(f, "knee"), A) for f in frames])
    torso = np.array([to_horizontal(P(f, "hip"), P(f, "shoulder"), A) for f in frames])
    elbow = np.array([angle(P(f, "shoulder"), P(f, "elbow"), P(f, "wrist"), A) for f in frames])
    shoulder = np.array([angle(P(f, "elbow"), P(f, "shoulder"), P(f, "hip"), A) for f in frames])

    ks = smooth(knee, 3)
    # cadence guess: stroke period from autocorrelation
    k0 = ks - ks.mean()
    ac = np.correlate(k0, k0, mode="full")[len(k0) - 1:]
    lo, hi = int(fps * 60 / 140), int(fps * 60 / 40)  # 40-140 rpm
    period = lo + int(np.argmax(ac[lo:hi]))
    print(f"\nCadence estimate: {60 * fps / period:.0f} rpm (one stroke = {period} frames)")

    gap = int(period * 0.6)
    ext = [i for i in peaks(ks, gap, True)]
    flex = [i for i in peaks(ks, gap, False)]
    # use raw angle at the smoothed extreme (+/-1 frame) to avoid smoothing bias
    ext_vals = np.array([knee[max(0, i - 1):i + 2].max() for i in ext])
    flex_vals = np.array([knee[max(0, i - 1):i + 2].min() for i in flex])
    print(f"Pedal strokes found: {len(ext)} bottoms, {len(flex)} tops")

    def summary(name, v, target):
        if len(v) == 0:
            print(f"  {name}: none found")
            return
        print(f"  {name:<34} mean {v.mean():6.1f}  sd {v.std():4.1f}  range {v.min():.1f}-{v.max():.1f}   (typical {target})")

    print("\nPer-stroke values (degrees):")
    summary("Knee angle at bottom (max ext.)", ext_vals, "140-150")
    summary("Knee angle at top (max flex.)", flex_vals, "~65-75")
    summary("Hip angle, most closed / stroke", np.array([hip[max(0, i - 1):i + 2].min() for i in flex]), "personal")
    summary("Hip angle, most open / stroke", np.array([hip[max(0, i - 1):i + 2].max() for i in ext]), "personal")
    print("\nWhole-video averages (degrees):")
    print(f"  Torso angle to horizontal  {torso.mean():6.1f}  sd {torso.std():.1f}   (endurance ~40-50, race ~30-40)")
    print(f"  Elbow angle                {elbow.mean():6.1f}  sd {elbow.std():.1f}   (~150-160, slight bend)")
    print(f"  Shoulder angle (elbow-shoulder-hip) {shoulder.mean():6.1f}  sd {shoulder.std():.1f}   (~80-90)")

    jitter = np.abs(np.diff(knee) - np.diff(ks)).mean()
    print(f"\nFrame-to-frame knee-angle noise: {jitter:.2f} deg")

    if args.plot:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        ts = np.array([t[f] for f in frames]) / 1000
        fig, ax = plt.subplots(figsize=(11, 4), dpi=110)
        ax.plot(ts, knee, color="#9db4d0", lw=1, label="knee angle (raw)")
        ax.plot(ts, ks, color="#1f4e79", lw=1.6, label="knee angle (smoothed)")
        ax.scatter(ts[ext], ext_vals, color="#c0392b", zorder=3, s=18, label="bottom of stroke")
        ax.scatter(ts[flex], flex_vals, color="#e67e22", zorder=3, s=18, label="top of stroke")
        ax.axhspan(140, 150, color="#2e8b57", alpha=0.12, label="typical bottom range 140-150")
        ax.set_xlabel("time (s)")
        ax.set_ylabel("knee angle (deg)")
        ax.set_title(f"Knee angle, {side} leg")
        ax.legend(loc="lower right", fontsize=8, ncol=3)
        ax.grid(alpha=0.3)
        fig.tight_layout()
        fig.savefig(args.plot)
        print(f"Chart: {args.plot}")


if __name__ == "__main__":
    main()
