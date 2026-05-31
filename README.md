# WindowPilot

A sci-fi themed desktop window manager for Windows. List all open windows and browser tabs, pin favorites, multi-select, and deploy professional layouts — all in one cyberpunk UI.

![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-blue)
![License](https://img.shields.io/badge/license-MIT-green)
![Electron](https://img.shields.io/badge/Electron-42-47848F)

## Features

- **Live window listing** — every visible window on your desktop, refreshed automatically
- **Browser tab detection** — reads tabs from Firefox (UIA), Chrome/Edge/Brave (CDP fallback)
- **Pin frequently-used apps** — pinned items persist across restarts via `pinned.json`
- **Multi-select + one-click layout** — pick windows, choose a layout (Side-by-Side, Primary+Secondary, Stacked, Grid 2×2, etc.), deploy instantly
- **Multi-monitor aware** — layout is automatically remapped to the target monitor's work area; respects per-monitor DPI and working regions
- **Bypasses window min-width restrictions** — uses `SetWindowPos` with `SWP_NOSENDCHANGING` to enforce exact widths like Windows Snap does
- **Sequential deployment with overlap prevention** — reads actual window rects after each move and compresses subsequent windows' widths to fit the screen
- **Sci-fi UI** — dark theme, cyan accent, `requestAnimationFrame`-batched renders, no polling stutter
- **Tray integration** — minimize to tray, double-click to restore, full Show/Quit menu
- **Active window banner** — live display of the currently focused window with CPU/MEM stats

## Architecture

```
┌──────────────────────────────────────────────────────┐
│  Electron Renderer (index.html / app.js / style.css) │
│   • Live window/tab/pin lists                         │
│   • Selection + layout recommendation                 │
└────────────────────────┬─────────────────────────────┘
                         │ preload.js (contextBridge)
                         ▼
┌──────────────────────────────────────────────────────┐
│  Electron Main (main.js)                              │
│   • IPC handlers for every API                        │
│   • Ratio-based multi-monitor remapping               │
│   • Sequential deploy with actual-rect feedback       │
└────────────────────────┬─────────────────────────────┘
                         │ execFile / execFileSync
                         ▼
┌──────────────────────────────────────────────────────┐
│  Native layer (scripts/)                              │
│   • WinActivate.exe  — aw / mv / iv / ms / mm / gr    │
│   • TabActivate.exe  — UIA tab switcher               │
│   • get-all.ps1      — combined enum + tab fetch      │
│   • get-system-stats.ps1                              │
│   All compiled from .cs at startup via                │
│   compile-winapi.ps1                                  │
└──────────────────────────────────────────────────────┘
```

## Technical Highlights

### Window placement pipeline

The biggest challenge was making multi-window layouts behave like Windows Snap:

1. Frontend computes positions as ratios of the primary screen
2. Backend remaps those ratios to the **actual monitor's work area** using `MonitorFromWindow` + `GetMonitorInfo`
3. Each window is deployed sequentially:
   - `ShowWindow(SW_RESTORE)` once (prevents flicker)
   - `SetWindowPos` with `SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED | SWP_NOSENDCHANGING` — this bypasses `WM_GETMINMAXINFO`, so apps with hard-coded minimum widths can't override our sizing
   - `SetWindowPlacement` is called to store the new normal position for future restores
   - Actual rect is read back via `GetWindowRect`
4. If window N ended up wider than targeted (resisted our size), subsequent windows' widths are compressed to `originalSpan − actualRight − gap` so nothing overflows the screen edge

### Browser tab detection

Primary path: **UIA** (UI Automation) — finds tab containers by control type and Y-position (top 80px for Firefox).
Fallback path: **CDP** (Chrome DevTools Protocol) — probes `localhost` TCP ports filtered by PID; requires browser launched with `--remote-debugging-port`.

### Ghost window filtering

Firefox creates hidden "ghost" windows at coordinates like (−21333, −21333) with tiny dimensions (158×26). These pass `IsWindowVisible` but would pollute the window list. `get-all.ps1` filters any window with `w < 200`, `h < 200`, or `left < -5000`.

## Requirements

- Windows 10 or 11
- Node.js 18+ (for running Electron)
- PowerShell 5.1 (ships with Windows)
- .NET Framework 3.5+ (for compiling C# helpers — first-run only)

## Getting Started

```powershell
git clone https://github.com/kirk2023/windowpilot.git
cd windowpilot
npm install
npm start
```

Or on Windows, double-click `run.bat` after `npm install`.

## Project Structure

```
windowpilot/
├── main.js              # Electron main process, IPC, layout math
├── preload.js           # Context bridge exposing electronAPI
├── package.json
├── run.bat              # Windows launcher
├── frontend/
│   ├── index.html       # UI structure
│   ├── style.css        # Sci-fi theme
│   └── app.js           # Rendering, layout suggestions, IPC calls
└── scripts/
    ├── compile-winapi.ps1   # Compiles C# helpers on first run
    ├── WinActivate.cs       # Window management (aw/mv/iv/ms/mm/gr)
    ├── TabActivate.cs       # UIA tab switching
    ├── get-all.ps1          # Enumerate windows + fetch browser tabs
    └── get-system-stats.ps1 # CPU/MEM stats
```

## Layout Types

For the selected N windows:
- **Side by Side** (2) — 50/50 horizontal split
- **Primary + Secondary** (2) — 2/3 + 1/3 split
- **Stacked** (2) — top/bottom halves
- **Three Columns** (3)
- **Grid 2×2** (4)
- **Primary + Right Stack** (3)
- **Four Columns** (4)
- **Grid 3+1** (4)
- **Full Screen** (1)

## Known Limitations

- Edge/Chrome/Brave tabs require `--remote-debugging-port=9222` (CDP) — UIA can't penetrate GPU-rendered tab strips
- 360 Browser: not supported (`Intermediate D3D Window` class blocks UIA traversal)
- WeChat tray restore: depends on WeChat's single-instance IPC; launching from a pinned closed card works, but may not bring the existing window to front if it's fully hidden in tray

## License

MIT
