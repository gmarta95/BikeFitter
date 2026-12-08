"""Phase 0 / task 0.1 - read a video, run MediaPipe Pose, output 33 landmarks per frame.

Usage:
    python src/extract_landmarks.py VIDEO [--out landmarks.csv] [--annotate out.mp4] [--print N]

Output CSV: one row per (frame, landmark)
    frame, time_ms, landmark_id, landmark_name, x, y, z, visibility, presence, wx, wy, wz
    x, y   : normalised image coordinates (0-1, origin top-left)
    z      : relative depth (smaller = closer to camera), same scale as x
    wx..wz : world coordinates in metres, origin between the hips
"""
import argparse
import csv
import sys
from pathlib import Path

import cv2
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions
from mediapipe.tasks.python import vision

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_MODEL = ROOT / "models" / "pose_landmarker_full.task"
NAMES = [lm.name.lower() for lm in vision.PoseLandmark]  # 33 names, index = landmark id
CONNECTIONS = [(c.start, c.end) for c in vision.PoseLandmarksConnections.POSE_LANDMARKS]


def draw(frame, landmarks):
    h, w = frame.shape[:2]
    pts = [(int(l.x * w), int(l.y * h)) for l in landmarks]
    for a, b in CONNECTIONS:
        cv2.line(frame, pts[a], pts[b], (0, 255, 0), 2)
    for p in pts:
        cv2.circle(frame, p, 3, (0, 0, 255), -1)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("video")
    ap.add_argument("--out", default=None, help="CSV path (default: <video>_landmarks.csv)")
    ap.add_argument("--annotate", default=None, help="optional output video with skeleton drawn")
    ap.add_argument("--model", default=str(DEFAULT_MODEL))
    ap.add_argument("--print", type=int, default=1, dest="print_n", help="print landmarks for the first N frames")
    args = ap.parse_args()

    cap = cv2.VideoCapture(args.video)
    if not cap.isOpened():
        sys.exit(f"Cannot open video: {args.video}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    w, h = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH)), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    print(f"Video: {w}x{h} @ {fps:.1f} fps, {total} frames")

    out_csv = Path(args.out or Path(args.video).with_suffix("").as_posix() + "_landmarks.csv")
    writer_vid = None
    if args.annotate:
        writer_vid = cv2.VideoWriter(args.annotate, cv2.VideoWriter_fourcc(*"mp4v"), fps, (w, h))

    options = vision.PoseLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=args.model),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
        min_pose_detection_confidence=0.5,
        min_tracking_confidence=0.5,
    )

    frames = detected = 0
    with vision.PoseLandmarker.create_from_options(options) as landmarker, open(out_csv, "w", newline="") as f:
        out = csv.writer(f)
        out.writerow(["frame", "time_ms", "landmark_id", "landmark_name", "x", "y", "z",
                      "visibility", "presence", "wx", "wy", "wz"])
        while True:
            ok, frame = cap.read()
            if not ok:
                break
            t_ms = int(round(frames * 1000.0 / fps))  # must be strictly increasing in VIDEO mode
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            result = landmarker.detect_for_video(mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb), t_ms)

            if result.pose_landmarks:
                detected += 1
                lms, wlms = result.pose_landmarks[0], result.pose_world_landmarks[0]
                for i, (l, wl) in enumerate(zip(lms, wlms)):
                    out.writerow([frames, t_ms, i, NAMES[i], f"{l.x:.5f}", f"{l.y:.5f}", f"{l.z:.5f}",
                                  f"{l.visibility:.3f}", f"{l.presence:.3f}",
                                  f"{wl.x:.4f}", f"{wl.y:.4f}", f"{wl.z:.4f}"])
                if frames < args.print_n:
                    print(f"\nFrame {frames} (t={t_ms} ms) - {len(lms)} landmarks")
                    for i, l in enumerate(lms):
                        print(f"  {i:2d} {NAMES[i]:<18} x={l.x:.3f} y={l.y:.3f} z={l.z:+.3f} vis={l.visibility:.2f}")
                if writer_vid is not None:
                    draw(frame, lms)
            elif frames < args.print_n:
                print(f"\nFrame {frames}: no person detected")

            if writer_vid is not None:
                writer_vid.write(frame)
            frames += 1

    cap.release()
    if writer_vid is not None:
        writer_vid.release()
    rate = 100 * detected / frames if frames else 0
    print(f"\nDone: {frames} frames, person detected in {detected} ({rate:.0f}%)")
    print(f"CSV: {out_csv}")
    if args.annotate:
        print(f"Annotated video: {args.annotate}")


if __name__ == "__main__":
    main()
