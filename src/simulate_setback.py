"""Simulate moving the saddle forward/back (setback) using a recorded ride.

Model (a closed chain, per frame):
- the hip moves horizontally by DELTA mm (saddle rails are roughly horizontal);
- the torso moves with it without rotating (torso angle unchanged);
- hands stay on the bars (wrist fixed) and the foot follows the same path (ankle fixed);
- thigh, shin, upper arm and forearm keep their lengths;
- new knee and elbow positions are solved as two-link chains.

What it ignores: the rider rotating the pelvis or torso, the ankle changing its
pattern, and the slight saddle-height change of a saddle whose rails are not level.
Scale comes from the ankle's circular path = crank length (rough, about 10%).

Usage:
    python src/simulate_setback.py data/clip.csv --aspect <w/h> --width W --height H [--delta 5] [--crank 172.5]
"""
import argparse

import numpy as np

from check_video import SIDES, load, peaks, smooth


def ang(a, b, c):
    v1, v2 = a - b, c - b
    return float(np.degrees(np.arccos(np.clip(v1 @ v2 / (np.linalg.norm(v1) * np.linalg.norm(v2)), -1, 1))))


def solve_joint(p, q, l1, l2, near):
    """Point at distance l1 from p and l2 from q, on the same side as `near`."""
    d = np.linalg.norm(q - p)
    d = min(d, l1 + l2 - 1e-6)  # fully straight if out of reach
    a = (l1 ** 2 - l2 ** 2 + d ** 2) / (2 * d)
    h = np.sqrt(max(l1 ** 2 - a ** 2, 0))
    u = (q - p) / np.linalg.norm(q - p)
    m = p + a * u
    n = np.array([-u[1], u[0]])
    c1, c2 = m + h * n, m - h * n
    return c1 if np.linalg.norm(c1 - near) < np.linalg.norm(c2 - near) else c2


def run(frames, P, delta_px, fwd):
    out = {k: [] for k in ("knee", "hip", "elbow", "shoulder", "knee_x")}
    shift = np.array([fwd * delta_px, 0.0])
    for f in frames:
        p = P[f]
        H, Sh = p["hip"] + shift, p["shoulder"] + shift
        A, Wr = p["ankle"], p["wrist"]
        # per-frame segment lengths, so the unshifted case reproduces the video exactly
        T = np.linalg.norm(p["hip"] - p["knee"])
        S = np.linalg.norm(p["knee"] - p["ankle"])
        K = solve_joint(H, A, T, S, p["knee"])
        U = np.linalg.norm(p["shoulder"] - p["elbow"])
        Fa = np.linalg.norm(p["elbow"] - p["wrist"])
        E = solve_joint(Sh, Wr, U, Fa, p["elbow"])
        out["knee"].append(ang(H, K, A))
        out["hip"].append(ang(Sh, H, K))
        out["elbow"].append(ang(Sh, E, Wr))
        out["shoulder"].append(ang(E, Sh, H))
        out["knee_x"].append(fwd * (K[0] - A[0]))  # knee ahead of ankle (+ = forward)
    return {k: np.array(v) for k, v in out.items()}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("csv")
    ap.add_argument("--width", type=int, required=True)
    ap.add_argument("--height", type=int, required=True)
    ap.add_argument("--delta", type=float, default=5.0, help="mm, + = saddle forward")
    ap.add_argument("--crank", type=float, default=172.5)
    args = ap.parse_args()

    frames, xy, vis, t = load(args.csv)
    side = max(SIDES, key=lambda s: np.mean([vis[f][SIDES[s]["knee"]] for f in frames]))
    ids = SIDES[side]
    P = {f: {n: np.array([xy[f][i][0] * args.width, xy[f][i][1] * args.height]) for n, i in ids.items()} for f in frames}
    fwd = np.sign(np.median([P[f]["shoulder"][0] - P[f]["hip"][0] for f in frames]))  # direction the rider faces

    A = np.array([P[f]["ankle"] for f in frames])
    M = np.c_[2 * A[:, 0], 2 * A[:, 1], np.ones(len(A))]
    cx, cy, c = np.linalg.lstsq(M, (A ** 2).sum(1), rcond=None)[0]
    R = np.sqrt(c + cx ** 2 + cy ** 2)
    mm_per_px = args.crank / R

    base = run(frames, P, 0.0, fwd)
    new = run(frames, P, args.delta / mm_per_px, fwd)
    ks = smooth(base["knee"], 5)
    bots, tops = peaks(ks, 24, True), peaks(ks, 24, False)
    # crank forward (3 o'clock): ankle furthest forward
    ax = fwd * (A[:, 0] - cx)
    three = peaks(smooth(ax, 5), 24, True)

    def at(v, idx, fn=np.mean):
        return float(np.mean([fn(v[max(0, i - 2):i + 3]) for i in idx]))

    rows = [
        ("Knee at bottom (max extension)", at(base["knee"], bots, np.max), at(new["knee"], bots, np.max)),
        ("Knee at top (max flexion)", at(base["knee"], tops, np.min), at(new["knee"], tops, np.min)),
        ("Hip, most closed (top)", at(base["hip"], tops, np.min), at(new["hip"], tops, np.min)),
        ("Hip, most open (bottom)", at(base["hip"], bots, np.max), at(new["hip"], bots, np.max)),
        ("Elbow (average)", base["elbow"].mean(), new["elbow"].mean()),
        ("Shoulder (average)", base["shoulder"].mean(), new["shoulder"].mean()),
    ]
    move = "forward" if args.delta > 0 else "back"
    print(f"Side: {side}; scale {mm_per_px:.3f} mm/px (crank {args.crank} mm); saddle {abs(args.delta):g} mm {move}\n")
    print(f"{'':34}{'now':>8}{'after':>8}{'change':>9}")
    for name, b, n in rows:
        print(f"{name:34}{b:8.1f}{n:8.1f}{n - b:+9.1f}")
    kb = at(base["knee_x"], three) * mm_per_px
    kn = at(new["knee_x"], three) * mm_per_px
    print(f"\nKnee ahead of ankle, crank at 3 o'clock: {kb:+.0f} mm -> {kn:+.0f} mm ({kn - kb:+.1f} mm)")
    print("Torso angle: unchanged in this model (torso moves without rotating)")


if __name__ == "__main__":
    main()
