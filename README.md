# Steply – Smart Floor Mat Balance Trainer

An interactive health demo that coaches foot placement on a 3×3 smart floor mat. The app prompts you to move your left or right foot to a highlighted tile, times your reaction, analyses where on the tile your foot landed, and shows a performance report after 10 prompts.

Built with **vanilla HTML, CSS and JavaScript** and synced to a **Firebase Realtime Database**.

## How it works

1. Stand on the middle tile (5) with **both feet**. The session starts when the mat reports a press on tile 5.
2. A neighbouring tile lights up with a left/right foot symbol. Move **only that foot** there within 4 seconds; the other foot stays planted.
3. The moving foot's new position becomes the starting point for the next prompt.
4. After 10 prompts a report is shown: score, accuracy, reaction times, toe/heel and inner/outer pressure distribution, left vs right comparison and a per-step log.

## Tech stack

| Part | Technology |
|------|------------|
| UI | HTML5, CSS3 (grid, custom properties, no framework) |
| Logic | Vanilla ES6+ JavaScript (classes, async/await) |
| Backend | Firebase Realtime Database, JS SDK v8.10.1 (loaded from CDN) |

No build step and no dependencies to install.

## Project structure

```
steply/
├── index.html          # Intro, session and results views
├── style.css           # Styling
├── script.js           # App logic and Firebase listener
└── firebase-config.js  # Your Firebase config (not included, see below)
```

## Getting started

1. **Provide Firebase config.** Create `firebase-config.js` next to `index.html` (reuse the one from the Roach Crusher demo):
   ```js
   const firebaseConfig = {
     apiKey: "...",
     authDomain: "...",
     databaseURL: "...",
     projectId: "...",
     // ...
   };
   ```
2. **Serve the folder** with any static server:
   ```bash
   python3 -m http.server 8000
   # or: npx serve
   ```
3. Open `http://localhost:8000`.
4. Press the mat (or the mat simulator) and tap **Start session**.

**Mat simulator:** no physical mat is needed. The simulator is available at [EricChen0701/Smart_Mat_Simulator](https://github.com/EricChen0701/Smart_Mat_Simulator). It writes presses to Firebase in the format described below, so use the same Firebase project and `groupId` in both apps.

**No mat or simulator?** Tick **Test mode** on the intro screen and click tiles on screen. The quadrant you click (top-left, bottom-right, …) simulates where the foot landed.

## Data format

Mat presses are read from `/mat_presses`, filtered by `groupId` (default `1`):

```json
{
  "date": "2026-12-07T01:43:01.085Z",
  "groupId": 1,
  "matNumber": 5,
  "pressedZones": ["top-right"],
  "sessionId": "session_1796607781085_uu7scaaoy",
  "timestamp": "2026/12/07 02:43:01"
}
```

`matNumber` 1–9 is the tile, numbered row by row. Only presses made after a session starts are counted. Finished sessions are written to `/steply_sessions` (score, accuracy, average reaction, and each step with from/target/stance tiles, pressed zones and reaction time). If your database rules forbid the write, the app logs a warning and carries on.

## Main functions (`script.js`)

| Function / class | Purpose |
|------------------|---------|
| `MatListener` | Connects to Firebase, shows connection status, streams new presses (`start`, `stop`) and saves results (`saveResult`) |
| `SteplyApp` | Session state machine: `waitCenter → countdown → prompt → feedback → done` |
| `pickPrompt()` | Chooses which foot moves and a legal adjacent target, with no crossing and no landing on the other foot |
| `handlePress()` | Routes mat events; ignores presses on the stance foot's tile or the tile being left |
| `resolve()` | Scores a step as `hit`, `wrong` or `timeout`, records the reaction time and updates foot positions |
| `computeStats()` | Calculates accuracy, score, mean reaction time and variability, left/right comparison, and toe/heel and inner/outer distribution |
| `renderResults()` | Draws the report, heatmap, insights and log |
| `parseZones()` / `zoneToPoint()` | Convert zone names like `top-right` into flags and a marker position |

## Configuration

Constants at the top of `script.js`:

| Constant | Default | Meaning |
|----------|---------|---------|
| `GROUP_ID` | `1` | Mat group to listen to |
| `TOTAL_PROMPTS` | `10` | Prompts per session |
| `PROMPT_TIME_MS` | `4000` | Time allowed per prompt |
| `FEEDBACK_MS` | `900` | Pause between prompts |
| `CENTER_TILE` | `5` | Starting tile |

## Assumptions and limitations

- The top zones are treated as the toe side of a tile and the bottom zones as the heel side. Swap them in `computeStats()` if your mat is oriented the other way.
- Inner and outer edges are mirrored for the left and right foot.
- Zone names are matched loosely on `top`, `bottom`, `left` and `right`.
- The metrics are for demonstration only and are **not a medical diagnosis**.
- Firebase keys are visible in client code. Use restrictive database rules in any real deployment.
