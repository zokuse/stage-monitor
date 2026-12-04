# StageMonitor

Pre-show network diagnostics, live Signal Map, and real-time health monitoring for live production crews (lighting, audio, video, timecode, and stage networking).

## Features

- **Pre-Show Network Check**: Verifies adapter link, UDP show ports, subnet masks, IP/MAC conflicts, and reachability across active subnets.
- **Live Signal Map**: Interactive canvas with FOH/Stage zones, 19" rack faceplates (switches, DMX nodes, splitters, patch panels, power distros), custom device icons/photos, and animated flowing signal wires (`Network`, `DMX512`, `Audio / Dante`, `Video / SDI / NDI`, `Timecode`, `Power`).
- **Protocol & Hardware Telemetry**: Listens for Art-Net, sACN (E1.31), KiNET, PosiStageNet, CITP, OSC, Dante/AES67 PTPv1/v2, SAP/AES67, mDNS, MIDI Timecode (MTC), Linear Timecode (LTC), and SNMP switch port/MAC tables.
- **Fast Disconnect Alerts (~5–6 s)**: Continuously probes pinned, rack-linked, and ping-capable peer devices (`3 s` interval, offline after `2` misses) and polls SNMP switches every `5 s` for port drops and link-speed downgrades.
- **Show & Report Management**: Multi-show/template storage, `.stagemonitor` export/import, and JSON/TXT/PDF pre-show reports.

## Prerequisites

- **Node.js 20+** (built & verified on Node 24)
- **Windows / macOS / Linux** (Windows 10/11 recommended for standalone `.exe` packaging)

> **Windows Firewall Note:** On first launch, Windows Defender Firewall may prompt to allow inbound UDP traffic on Private/Public networks so StageMonitor can receive Art-Net, sACN, Dante, OSC, and mDNS telemetry.

## Scripts

```powershell
# Install dependencies
npm install

# Run in development mode (Vite + Electron)
npm run dev

# Build main & renderer and launch Electron
npm start

# Run unit tests (Vitest)
npm test

# Typecheck main & renderer TypeScript projects
npm run typecheck

# Compile main & renderer production bundles
npm run build

# Build standalone Windows NSIS installer into release/
npm run dist:win
```

## Project Structure

- `src/main/` — Electron main process, IPC handlers, report generator, `ShowStore`, and protocol/SNMP/ping engine (`src/main/engine/`)
- `src/preload/` — Sandboxed `contextBridge` API (`window.stageMonitor`)
- `src/renderer/` — React UI (`SetupView`, `ScanningView`, `ResultsView`, `SignalMapView`, `LiveView`, `ShowsView`) and Web Audio LTC/MTC decoder
- `src/shared/` — Shared TypeScript interfaces across main, preload, and renderer
- `tests/` — Vitest unit test suites
- `build/` — App icons for Electron window & `electron-builder`

## Auto-Update & Releasing

Installed Windows builds check `https://github.com/zokuse/stage-monitor/releases` via `electron-updater` on launch (unless Show Mode is active) or when clicked from the top-right version badge. Updates never auto-download during a show (`autoDownload = false`); users click **Download Update** and **Restart & Install** when ready.

To publish a new release via GitHub Actions (`.github/workflows/release.yml`):

```powershell
# Bump version (creates a git commit + vX.Y.Z tag)
npm version patch   # or minor / major

# Push commit and tag — GitHub Actions builds & uploads latest.yml + installer .exe
git push origin main --follow-tags
```
