# Avoid the Traffic

A 3-lane endless highway dodging game built with vanilla HTML5 Canvas, CSS, and JavaScript.

**Live Demo:** [https://<your-username>.github.io/<your-repo-name>/](https://<your-username>.github.io/<your-repo-name>/) *(replace with your GitHub Pages URL)*

## Features

- Smooth 3-lane steering with keyboard and touch swipe controls
- 8 car body colors and 2 pin-stripe options (`White` / `Black`)
- Dynamic traffic spawning with cars, buses, and trucks moving at relative scroll speeds
- Progressive speed scaling displayed in km/h
- Persistent top-5 leaderboard stored in `localStorage` (with in-memory fallback and entry deletion)
- Pause / resume menu and game over summary overlay

## Controls

| Action | Desktop | Mobile |
| --- | --- | --- |
| Move Left | `ArrowLeft` | Swipe left on canvas |
| Move Right | `ArrowRight` | Swipe right on canvas |
| Pause / Resume | `Space` or **Pause** button | **Pause** button |

## Project Structure

```text
.
├── index.html          # App markup and ordered <script defer> tags
├── css/
│   └── styles.css      # Layout, menus, overlays, and color picker styles
├── js/
│   ├── storage.js      # localStorage leaderboard CRUD and rendering
│   ├── renderer.js     # Canvas drawing functions (road, player, traffic, HUD)
│   ├── engine.js       # Game loop, constants, spawning, speeds, and collision logic
│   └── main.js         # DOM bindings, color/stripe selection, audio, and input events
├── .gitignore
└── README.md
```

## Running Locally

Scripts are loaded using ordered `<script defer>` tags (no ES modules), so the game works directly over `file://`, via a local HTTP server, and on GitHub Pages. To test over HTTP locally:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000` in your browser.

## Deploying to GitHub Pages

1. Push this repository to GitHub.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, select your branch (e.g. `main`) and root folder (`/`).
4. Save and update the live demo link above with your published GitHub Pages URL.
