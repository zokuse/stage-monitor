# Changelog

All notable changes to **StageMonitor** from `v1.0.1` to `v1.0.5` are documented in this file.

---

## [v1.0.5]

Live DMX Viewer, complete Timecode monitoring (Art-Net TC, MTC, LTC) inside the Signal Map, an upgraded Traffic panel and Event Log, and backend stability hardening.

### New Features
- **Live DMX Channel Viewer**: Click any Art-Net or sACN universe (Traffic panel, Device Drawer, or Health view) to open a full 512-channel 32×16 grid with live levels, `Active only` filter, `Freeze`, channel search, and a click-to-pin Channel History scope. Rendered on a cached two-layer canvas for smooth, lag-free updates.
- **Timecode Monitor & Inputs**: New modal (opened from the Signal Map header **Timecode** pill, Traffic panel, or Device Drawer) with a large live readout, frame-rate mismatch warning, LTC audio device/channel picker with refresh and dBFS level meter, MTC port/stream list, and Art-Net TC sources.
- **Art-Net Timecode Map Nodes**: Each Art-Net TC source now appears as a dedicated virtual Timecode node on the Signal Map (alongside MTC and LTC nodes), auto-linked to its sender device.
- **Frame-Accurate Timecode Display**: Timecode digits tick every frame without skipping, via per-frame Art-Net TC streaming, MTC quarter-frame interpolation (including 29.97 drop-frame rules), and direct-DOM updates with zero React re-render overhead.
- **MTC Full-Frame Support**: Decodes MTC Full-Frame SysEx locate messages in addition to quarter-frames.

### UI & UX
- **Traffic Panel Upgrade**: Grouped 4-column Active Universes grid (Art-Net and sACN, click to inspect DMX), plus a live Timecode card.
- **Event Log Tools**: Search/filter, Copy, TXT and CSV export, Clear with confirmation, and baseline change logging.
- **Device Drawer Timecode Section**: Shows protocol, live timecode, frame rate, jump count, and LTC input level for timecode sources.
- **Consistent Modals**: All modals now clear the Windows title bar controls, share a unified backdrop, and toasts always appear above open modals.
- **Edit Layout Fixes**: Undo/redo reliability fixes and `Ctrl+Y` redo shortcut.

### Backend, Performance & Reliability
- **LTC Decoder Fix**: Fixed LTC decoding failing in production builds due to minification, and ensured the audio worklet always runs via a silent output sink.
- **No LTC Stream Leaks**: Rapidly switching LTC inputs now cleanly cancels previous audio streams and contexts.
- **Snapshot Storm Eliminated**: Timecode updates no longer trigger full UI snapshots 4× per second; snapshots are sent only on meaningful state changes.
- **Art-Net TC Tracking**: Art-Net TC senders are classified under the Timecode department, with stop/resume detection and event logging.
- **Bounded History**: MTC/LTC jump history is capped to the last 60 seconds (max 100 entries).
- **Show Mode Escape Guard**: `Escape` closes an open modal without exiting Show Mode.

---

## [v1.0.4]

Major UI/UX polish and backend reliability hardening for live FOH production monitoring.

### UI & UX
- **Streamlined 3-Tab TopBar**: Simplified primary navigation from 5 tabs to 3 (`Signal Map`, `Devices`, `Health`), paired with a clickable **Show** pill on the left and a clickable **NIC/Adapter** selector button on the right.
- **ShowPath-Style 2-Row Signal Map Header**: Displays active adapter details (`IP`, `Mask`, `Network`, `Devices`), 10 live protocol pills (`Art-Net`, `sACN`, `KiNET`, `PSN`, `CITP`, `OSC`, `Dante clock`, `PTPv2`, `AES67`, `mDNS`), a unified right-hand segmented tool capsule (`Edit`, `Find`, `Baseline`, `PNG`, `?`), and a calm `Alerts`/`Panel` toggle without default browser orange focus rings.
- **Docked Device Drawer**: `DeviceDrawer` now opens in the right sidebar slot (mutually exclusive with `MapSidePanel`, closed by default) to keep the Signal Map canvas unobstructed.
- **Protocol Listeners (Replaces Show UDP Ports)**: Updated listener statuses to `ACTIVE`, `SEEN`, `LISTENING`, `IN USE`, and `BLOCKED`, defaulting to active/problem listeners with a `Show all` toggle.
- **Table, Inspector & Card Polish**:
  - Fixed wrapped/pill-shaped badges in `Devices` (`white-space: nowrap`, `border-radius: 6px`).
  - Removed duplicate device names and merged `Vendor + MAC` into a single `Hardware` column in `DeviceTable`.
  - Added `key` props to label inputs in `DeviceDrawer`, `InspectorPanel`, and `DeviceTable` so stale input values do not persist across device switches.
  - Standardized `Pin` / `Pinned` naming with a visual `Pin` badge on Signal Map cards.
  - Styled healthy Art-Net universe pills in the Traffic panel with green `badge-ok`.
  - Dimmed idle categories in `Health` with an `Online X/Y` KPI summary, and compacted `Setup` and `Shows` layouts.

### Backend, Performance & Reliability
- **Show-Switch State Safety**: Flushes pending layout saves before `Open`, `Create`, `Export`, or `Import` Show actions and resets `alertHydratedRef` on show switches to eliminate cross-show overwrites and false alarms.
- **Non-Destructive Rescan & Smart Post-Scan Routing**: `Rescan` on the same adapter preserves active UDP sockets and 24-sample latency history; after scanning, automatically routes to `Signal Map` when healthy (`ok`) or `Health` when warnings/problems are detected.
- **Multi-Locale Windows Ping Parsing**: `parsePingLatency` supports localized Windows `ping` outputs (e.g., English `time`, Indonesian `waktu`/`md`, German `Zeit`).
- **Adapter Link-Loss & Reconnect Detection**: `refreshInterfaces()` detects NIC link drops/reconnects and automatically re-joins sACN multicast groups.
- **Additional Hardening**:
  - 8-second SNMP hard timeout guard in `readSwitch()` so polling cannot hang.
  - Strict `0–255` octet validation via `isValidIpv4()` in `device:openWebUi`.
  - Cleanup of temporary `report-render.html` after PDF export and updated TXT/PDF reports with `Protocol Listeners`.
  - Unlocks `AudioContext` on the first user gesture and plays a test chime when unmuting.
  - Eliminated drag listener churn in `SignalMapView` via `dragCtxRef`.
  - Added 2-click `Confirm?` guard before deleting Shows or Templates.

---

## [v1.0.3]

Added core FOH operational tools, compact rack hardware support, Edit Layout wire-routing fixes, and atomic CI releases.

### FOH Features
- **Baseline Lock**: Captures the known-good network state and alerts on missing devices, MAC changes, rogue devices, or silent universes.
- **Quick Search (`Ctrl+K`)**: Fast lookup across devices, IP addresses, and universes from the Signal Map.
- **2× HiDPI Signal Map PNG Export**: Exports crisp, high-resolution topology snapshots directly to PNG.
- **Audio Alert Chime**: Web Audio notification chime on new alerts with a mute toggle.
- **1-Click Open Web UI**: Opens `http://<ip>` directly for switches and network nodes.
- **Latency Sparkline & Packet Loss**: 24-sample rolling latency sparkline alongside `% packet loss` telemetry.
- **Planned Devices (Pre-Pro)**: Pre-stage expected devices ahead of show day.
- **Auto-Start & Periodic Update Checks**: Automatically starts scanning on launch and silently checks for updates every 30 minutes.
- **Show Mode & Floorplan Controls**: Escalates stopped streams in Show Mode to `problem`, adds custom SNMP community input, and adds X/Y offset sliders for floorplans.

### Hardware & Rig Support
- **TP-Link TL-SG105E Support**: Added 5-port non-SNMP ping-only mode in racks (plus Web UI access) so non-SNMP switches are monitored via reachability without false SNMP errors.
- **Compact Racks & 8-Port DMX Pills**: Added `+1U`, `+2U`, and `3U` rack sizes plus 8 DMX output port pills (`P1`–`P8`) directly on node map cards.
- **FOH Setup Guide**: Added [`docs/FOH_SETUP_FLOW.md`](docs/FOH_SETUP_FLOW.md).

### Fixes & CI
- **Edit Layout Wire-Routing Fix**: Fixed stuck cable-routing mode after connecting a wire; now cancels cleanly on empty canvas click, right-click, `Esc`, or window blur, with a consistent `crosshair` cursor.
- **Data Consistency & Modularization**: Unified `deviceLabels`, persisted `watchedIps`, removed the duplicate device table in Results, and extracted `MapSidePanel`, `MapSearchModal`, and `mapExport`.
- **Atomic GitHub Releases**: Switched GitHub Release publishing to `gh` CLI to prevent duplicate releases.

---

## [v1.0.2]

Focused on centered navigation, initial Signal Map framing, codebase organization, and CI guards.

- **Centered TopBar Navigation**: Balanced 3-column TopBar layout with centered navigation tabs.
- **Signal Map Auto-Fit**: Automatically fits the Signal Map canvas on initial open and when toggling the side panel.
- **Renderer Layout Cleanup**: Organized `src/renderer` into `views`, `components`, and `map` directories and removed dead code (`portcheck.ts`).
- **Release Workflow Concurrency Guard**: Prevented overlapping tag builds in GitHub Actions.

---

## [v1.0.1]

Initial release adding in-app updates and automated Windows packaging.

- **In-App Auto-Updater**: Added `electron-updater` integration with a TopBar version indicator and update popover.
- **GitHub Actions Windows Release Workflow**: Automated Windows installer builds and release publishing.
