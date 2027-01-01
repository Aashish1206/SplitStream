# SplitStream (v2 - 3D Highway Build)

A browser-based 3D endless highway dodging game built with Three.js, modular vanilla JavaScript, and Web Audio synthesis. Evolved from the 2D Canvas build (main branch) into a 3D highway build with a 6-speed drivetrain, progressive handbrake drifting, dynamic traffic, procedural audio, and a persistent garage menu.

> **Branch note:** This v2 branch keeps the modular 3D highway build lean. External open-world environment/tree GLBs (assets/open world/) stay ignored via .gitignore on disk; traffic, scenery, and light-impact feedback in this branch are procedural (no separate crash_light asset).

## Features

- **6-Speed Drivetrain & Physics:** Gear ratios up to ~250 km/h, RPM-coupled engine feedback, upshift/downshift transitions, and speed-reactive camera heave, lag, and FOV.
- **Drifting vs. ABS Braking:** Progressive rear-wheel handbrake drift with tire smoke and skid marks; ABS footbraking stops without locking wheels or spawning smoke.
- **Traffic & Scoring:** Procedural traffic and buses, guardrail scrapes, high-speed crash physics with audio, and +500 near-miss streaks.
- **Per-Vehicle Speed, Physics & Audio:** Each garage car carries its own tuning profile across top-speed ceiling, acceleration/weight feel, drift/grip response, and RPM-coupled engine sound instead of sharing a single preset.
- **Custom Per-Car Sound Tuning:** Engine audio in `js/audio.js` is built with pure Web Audio API synthesis-no external engine loop samples. Every car required manual per-vehicle pitch, harmonic, and filter tuning against its own gear ratios and RPM band to avoid thin, droning, or harsh mid-gear notes.
- **Garage & GLB Vehicles:** Loads GLB models from assets/cars/ (armor, elva, fenyr, ghini, italia, jeep, kamaro, mobil, police, rally, van) with synced wheel spin and taillights.
- **HUD & Audio:** Translucent glass tachometer (RPM, gear, speed) and Web Audio API engine synth plus crash_heavy.mp3.mp3.

## Project Structure

```text
SplitStream-v2/
├── index.html
├── css/
│   └── styles.css
├── js/
│   ├── main.js          # Entry point and main loop
│   ├── config.js        # Tuning constants and vehicle configs
│   ├── scene.js         # Renderer, lighting, and camera rig
│   ├── road.js          # Highway segments, shoulders, guardrails
│   ├── cityscape.js     # Procedural skyline and roadside meshes
│   ├── environment.js   # Sky, fog, time-of-day, ambient scenery
│   ├── player.js        # 6-speed drivetrain, drift/ABS, collisions
│   ├── vehicles.js      # GLB loader, wheels, taillights
│   ├── traffic.js       # Traffic and bus spawning/AI
│   ├── fx.js            # Smoke, skid marks, sparks, scrapes
│   ├── audio.js         # Web Audio synth and crash SFX
│   └── hud.js           # Tachometer, gear, score, garage UI
└── assets/
    ├── audio/
    │   └── crash_heavy.mp3.mp3
    └── cars/            # Tracked garage GLB models
```

## Controls

| Action | Key |
| :--- | :--- |
| Accelerate / Brake | W / S or Up / Down |
| Steer | A / D or Left / Right |
| Handbrake Drift | Space |
| Shift Down / Up | Q / E |
| Time of Day | T |

## Running Locally

```cmd
cd /d F:\projects\SplitStream-v2
python -m http.server 8000
```

Open http://localhost:8000 in Chrome or Edge.

## Current Gaps & Planned Polish

- **Game-over sequence:** Crashes currently feel abrupt; hitstop, slow-motion camera pull-back, and a delayed glass overlay are still pending.
- **Engine & drift audio:** Synth layering (downshift crackle, shift blip, lateral tire screech) needs stronger exaggeration.
- **Chassis & wheel readability:** Body roll, dive/squat weight transfer, and front-wheel steering angles can be pushed further.
- **Unused GLB files on disk:** assets/cars/lamb.glb and assets/cars/coupe.glb remain in the v2 tree even though they are excluded from the active garage list.

## Known Issues & Workarounds

1. **elva.glb large-file warning (75.53 MB):** Above GitHub's 50 MB warning threshold, under the 100 MB hard cap. Pushes fine; use Git LFS or decimate in Blender if clones get heavy.
2. **Muted audio on load:** Browsers block AudioContext until a gesture; click the canvas or press a key once.
3. **First-switch stutter:** Heavy GLBs upload to VRAM on demand; stay on one car while profiling.
4. **CORS on file://:** Always serve over HTTP (python -m http.server, Live Server, or npx serve).
5. **crash_heavy.mp3.mp3 filename:** Keep as-is unless updated together with the path in js/audio.js.
6. **CRLF/LF warnings:** Normal Windows Git autocrlf output; safe to ignore.
