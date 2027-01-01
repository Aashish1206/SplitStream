# SplitStream (v2 - 3D Highway Build)

A browser-based 3D endless highway dodging game built with Three.js, modular vanilla JavaScript, and Web Audio synthesis. Evolved from the original 2D Canvas version (`main` branch) into a 3D build with a 6-speed drivetrain, progressive handbrake drifting, dynamic traffic, procedural audio, and a persistent garage menu.

> **Branch note:** This `v2` branch preserves the modular 3D highway build. External open-world environment/tree GLBs (`assets/open world/`) are intentionally excluded via `.gitignore` to keep the repository lightweight; all traffic vehicles and scenery in this branch are procedural.

## Controls

- `W` / `S` or `Up` / `Down`: Accelerate / Brake
- `A` / `D` or `Left` / `Right`: Steer
- `Space`: Handbrake Drift
- `Q` / `E`: Shift Down / Up

## Running Locally

```cmd
cd /d F:\projects\SplitStream-v2
python -m http.server 8000
```

## Known Issues & Workarounds

- **Large GLB warning (assets/cars/elva.glb, 75.53 MB):** Above GitHub's 50 MB warning threshold; still pushes cleanly. Use Git LFS or decimate before export if needed.
- **Muted audio on load:** Click the canvas or press a key to unlock `AudioContext`.
- **CORS on `file://`:** Always serve via HTTP rather than opening `index.html` directly.
- **Double extension (`crash_heavy.mp3.mp3`):** Keep filename unless updated together in `js/audio.js`.
