# Bike Fit – Phase 0 (feasibility test)

## Task 0.1 – read a video and get 33 body points per frame ✅

### Setup (once)
```bash
python3 -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r requirements.txt
# download the pose model (~9 MB) into models/
mkdir -p models
curl -L -o models/pose_landmarker_full.task \
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task
```
Linux only: if you get `libEGL.so.1: cannot open shared object file`, run `sudo apt-get install libegl1 libgles2`.

### Run
```bash
python src/extract_landmarks.py my_ride.mp4 --annotate my_ride_annotated.mp4
```
- Prints the 33 points of the first frame (use `--print 5` for more).
- Writes `my_ride_landmarks.csv`: one row per frame per point
  (`frame, time_ms, landmark_id, landmark_name, x, y, z, visibility, presence, wx, wy, wz`).
- `--annotate` saves a copy of the video with the skeleton drawn, so you can see where tracking fails.

Points that matter for bike fit: shoulders 11/12, elbows 13/14, wrists 15/16, hips 23/24,
knees 25/26, ankles 27/28, heels 29/30, toes 31/32. Even numbers = right side.

### Notes
- `visibility` below ~0.5 means the model is guessing (e.g. the leg hidden behind the bike).
- A log line like `Failed to register engine: ALREADY_EXISTS` is harmless.
- Test clip: `samples/test_clip.mp4` (made from a still photo), so the pipeline is proven, but
  it is **not** a cycling video. Next: task 0.2 – film yourself on the trainer.

## Next: task 0.2 – recording guide
- Side view, phone on a tripod at hip height, level, 2–3 m away, perpendicular to the bike.
- 60 fps if your phone allows; good light; fitted, light-coloured clothes help.
- 30–60 s of steady pedalling at your normal cadence.

## Task 0.3 – angles per frame + video quality check
```bash
python src/check_video.py my_ride_landmarks.csv --aspect <width/height> --plot knee.png
```
Reports which side faces the camera, model confidence per point, cadence, pedal strokes found,
per-stroke knee angle at bottom/top (mean and spread), hip, torso and elbow angles, and a knee-angle chart.
Personal videos go in `data/` (ignored by git).

## Average pedal stroke (knee, ankle, foot)
```bash
python src/stroke_profile.py my_ride_landmarks.csv --aspect <width/height> --plot stroke.png
```
Resamples every stroke to 0–100% (0 = bottom) and averages them. Foot points are noisy frame by frame
(about 5–7° spread per stroke vs about 2° for the knee), so ankle and foot values are only used as averages over many strokes.

## Saddle test: compare clips
```bash
python src/extract_landmarks.py data/clip1.mov --out data/clip1.csv   # repeat for each clip
python src/compare_saddle.py --aspect <w/h> data/clip1.csv:0 data/clip2.csv:10 data/clip3.csv:0
```
Shows knee/ankle/foot at the bottom of the stroke per clip, repeatability between the two clips at the same
height, measured vs predicted knee change, and how much of the saddle change the ankle absorbed.

## Simulate a saddle move forward/back (setback)
```bash
python src/simulate_setback.py data/clip.csv --width 1080 --height 1920 --delta 5   # + = forward, mm
```
Replays every frame of a recorded ride with the hip moved horizontally (torso moves with it, hands and feet stay put)
and reports the predicted change in knee, hip, elbow and shoulder angles and in knee position over the foot.

## Phone app (web app, runs entirely on the phone)
`docs/` is a web app served by GitHub Pages: https://gmarta95.github.io/BikeFitter/
- Record or pick a video → MediaPipe runs in the browser (bundled in `docs/vendor`, model in `docs/models`) →
  results, saved sessions and comparisons. No video leaves the phone.
- `docs/analysis.js` is the JavaScript port of the Python analysis. Check it against Python with
  `node tests/analysis.test.mjs data/clip.csv <width> <height>`.
- On iPhone: open the link in Safari → Share → Add to Home Screen.
- One session can hold up to three videos: left side, right side and front. One video is enough; the view is
  detected automatically (or chosen by hand). Two sides give a left-vs-right table; a front video gives knee
  tracking, pelvis rocking and shoulder tilt (in mm when the session also has a side video, otherwise in % of hip width).
- Each view has an (x, y) plot of the knee, ankle, toe (and heel) paths, averaged over all strokes.
- Results are saved on the phone (localStorage) and can be exported as CSV: metrics per session, all sessions,
  and the averaged paths.
- Quality check on every video: legs swapped by MediaPipe are put back, frames with bad tracking and
  unreliable pedal strokes are left out, and each recording is graded good / usable / unreliable.
  Unreliable recordings get no advice, only filming tips.
- Simulation (side views): your average pedal stroke animated as a stick figure, with sliders for saddle
  height (along a 73° seat tube) and fore-aft, showing the new angles and warning if the leg or arms can't reach.
- Front-view analysis has not yet been checked on a real front video.
