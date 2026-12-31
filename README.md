<div align="center">
  <img src="web/assets/logo.svg" alt="Real-Time-Checkers Logo" width="140" height="140" />
  <h1>Real-Time-Checkers</h1>
  <p><strong>Checkers in 3D and 2D — played locally, against an AI, or peer-to-peer over WebRTC (RTC, get it? :D).</strong></p>
</div>

---

## Features

- **Configurable Checkers Engine**: Classic `8x8` single-layer board by default (`SIZE x SIZE x LAYERS` configurable in `web/config.js`, even `SIZE >= 4`, `LAYERS >= 1`) powered by a single pure rules engine (`web/scripts/engine.js`) with configurable optional or forced captures, locked multi-jumps, blocked-player loss detection, threefold repetition draws, and quiet-turn draw limits.
- **Game Modes**:
  - **Local Multiplayer** with undo support
  - **vs Computer** (Easy, Medium, Hard, Expert) running a negamax + alpha-beta + Zobrist transposition-table AI in a module Web Worker (`web/scripts/ai.js`, `web/scripts/ai-worker.js`) plus an Expert **Hint** button
  - **AI vs AI** with per-side difficulty pickers, pause/resume, step, and playback speed (`0.5x`–`4x`)
  - **Online Multiplayer** over WebRTC with public matchmaking and private room codes (`signaling-server.js`)
- **Client-Side Replays**: Automatically records the last 20 games in `localStorage`, supports compressed `#replay=` share links and JSON file export/import, validates moves against `engine.js`, and replays games at their original board dimensions.
- **3D & 2D Views**: Toggle between 3D (with orbit/pan/zoom) and flat top-down 2D with 90° rotation, responsive across desktop, tablet, and mobile browsers.
- **Seasonal Christmas Theme**: Automatically active December 1 through January 7 (with `?theme=christmas` and `?theme=default` URL overrides) — adds falling 3D snow, Santa hats for kings, natural snow drifts along the wood frame, festive menus/logo, and holiday sound effects.

## Running

The frontend is a static ES-module site with no build step (compatible with GitHub Pages and any static file server):

1. Serve the `web/` directory from GitHub Pages or any static web server.
2. *(Optional, for online multiplayer)* Run `signaling-server.js` on a Node.js server (`node signaling-server.js`) and point `CONFIG.WS_URL` in `web/config.js` to your WebSocket URL.
3. Open `web/index.html` in a browser.

## Configuration (`web/config.js`)

All game settings live in `web/config.js` so you can customize the game without editing `web/index.html`:

| Section | What it controls |
| --- | --- |
| `GAME` | Page/modal/sidebar titles, how-to-play text, and player names |
| `VIEW_MODE` | Default view (`'3D'` or `'2D'`) |
| `RULES` | Game rules (`FORCED_CAPTURES`, default `false` for optional captures) |
| `BOARD` | `SIZE` (even integer `>= 4`), `LAYERS` (`>= 1`), tile size/opacity, 3D layer `GAP`, and `LAYER_SPACING_2D` |
| `COLORS` & `UI` | 3D scene/tile/piece colors and CSS theme variables for modals, sidebar, and buttons |
| `ANIMATION` | Move, capture, crown, and computer-turn timing (`*_DURATION_MS`) |
| `AI` | `DEFAULT_DIFFICULTY`, `MAX_TIME_MS`, and per-level search depths, randomness, and strategic `evalProfile` weights |
| `AUDIO` | Default mute state (`MUTED_BY_DEFAULT`) |
| `HOLIDAY.CHRISTMAS` | Seasonal enable flag, `START_MONTH`/`START_DAY` to `END_MONTH`/`END_DAY` window, snow settings, Santa hat colors, holiday `UI` palette, and holiday `AUDIO` paths |
| `WS_URL` & `ICE_SERVERS` | WebRTC signaling server URL and STUN/ICE servers |

## Project Structure

```text
├── signaling-server.js         # WebSocket signaling server for WebRTC matchmaking
└── web/
    ├── index.html              # Three.js UI, rendering, controls, and multiplayer client
    ├── config.js               # Standalone game, board, AI, UI, and holiday configuration
    ├── assets/
    │   ├── logo.svg            # Kinged checker logo
    │   └── logo-christmas.svg  # Seasonal Santa-hat logo variant
    ├── audio/                  # Default and christmas/ sound effects
    └── scripts/
        ├── engine.js           # Pure, dimension-independent checkers rules engine
        ├── ai.js               # Negamax/alpha-beta search, Zobrist TT, strategic evaluation
        ├── ai-worker.js        # Module Web Worker wrapper for AI & Hint search
        └── replays.js          # Replay validation, compression, storage, and import/export
```
