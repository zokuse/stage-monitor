# Changelog

All notable changes to **StageMonitor** from `v1.0.1` to `v1.0.11` are documented in this file.

---

## [v1.0.11]

Introduces **Configure Node (Beta)** — an Art-Net 4 + RDM node configuration, DMX test signal transmitter, and capability-aware engineering console, ready for live field verification against physical Art-Net nodes.

### Features *(Beta — Pending Hardware Field Verification)*
- **Configure Node Modal (Beta)**: Open directly from `DeviceDrawer` on any discovered Art-Net node. Automatically adapts controls to reported node capabilities (`ArtPollReply` Status1/Status2/`GoodOutputB` and `ArtIpProgReply`), omitting unsupported features (such as `sACN` switching on Art-Net-only nodes or DHCP/`ArtIpProg` when unreported).
- **Port Patching, Direction & RDM Control (Beta)**: Edit `Net` / `Sub-Net` / per-port Universes (`0–15`) across multi-`BindIndex` banks (`P1–P4`, `P5–P8`), toggle **`OUT` ↔ `IN`** (`ArtAddress` + `ArtInput`), switch `HTP` / `LTP` merge and Art-Net / sACN output, toggle per-port **RDM `On`/`Off`** + bulk **`Disable All RDM (Show Safe)`**, trigger **Identify LED** (`Normal` / `Identify` / `Mute`) and connection `Re-Poll`, and verify applied changes against the node's reply.
- **RDM Fixtures Discovery & Identify (Beta)**: Sends `ArtTodControl` / `ArtTodRequest` (`0x8000`–`0x8200`), parses `ArtTodData` responder tables, queries `DEVICE_INFO`, `MODEL_DESC`, and `MANUFACTURER_LABEL` via checksum-verified `ArtRdm` (`0x8300`), and supports per-fixture **`Identify`** (`PID 0x1000`).
- **DMX Test Signal Generator (Beta)**: Transmits 30 Hz `ArtDmx` (`0x5000`) test frames unicast to the selected node/universe in **`Manual`**, **`Chase`**, or **`Sine Wave`** modes across custom channel ranges (`1–512`), with HTP/LTP merge warnings and automatic **Stop & Blackout** when the modal closes.

---

## [v1.0.10]

Refines the UI across Art-Net node port telemetry, Signal Map cards, `ScanningView`, `TopBar`, and Event Logs, and unifies 60fps `LiveTimecodeText` rendering across every live timecode surface.

### UI & UX
- **Recessed Patchbay Port Tray (`.port-tray`)**: Replaced the flat green DMX pill blocks on Signal Map device cards with a matte 4×2 recessed hardware matrix showing physical port (`P1–P8`), universe (`U0–U7`), slim status LED bars (`OUT` green, `IN` cyan, `Merge` amber, `Drop` red), and `+N` overflow protection; hardware Art-Net nodes now also surface **DMX Input** ports directly on the card while keeping console/host virtual slots filtered.
- **Device Drawer Recessed Port Rows**: Upgraded the Art-Net Node port grid in `DeviceDrawer` to full-width port rows (`P#`, `OUT`/`IN`/`I/O`/`OFF` direction badge, universe & protocol, live state, and clickable `DMX` inspector trigger) without cramped text truncation, synced with PNG map exports.
- **Scanning Console, Event Log & Decluttering**: Redesigned `ScanningView` into a clean matte Diagnostic Console panel (`01–04` numbered step tray, solid 3px progress track, zero shimmer/dots), unified Event Logs via shared `EventLogRow` with severity tint + Lucide status icons and neutral timestamps, and removed redundant header/protocol dots and thick side borders across `TopBar`, `SignalMapView`, and `ResultsView`.

### Fixes & Consistency
- **60fps Live Timecode Parity**: Wired real device Signal Map cards (including `This Computer` and multi-protocol Art-Net/sACN/OSC/Dante senders), warning-state Signal Map headers, and `ResultsView` *Who Is Sending What* rows (`Art-Net TC`, `MTC`, `LTC`) to the `timecodeManager` `LiveTimecodeText` pipeline so all timecode readouts tick in frame-accurate sync.

---

## [v1.0.9]

Introduces Custom MAC / OUI Vendor Overrides for OEM lighting & show hardware, a cohesive Studio Tray & Matte Device Card UI redesign, Art-Net/sACN live telemetry & wiring accuracy improvements, and a full 4-batch stability, security, and performance hardening pass.

### Features
- **Custom MAC / OUI Vendor Override**: Assign custom hardware vendor names globally or per OUI prefix / exact MAC address in `DeviceDrawer` and `InspectorPanel`, live-updating discovered device rows, `ShortVendor`, and Signal Map subtitles without overriding Private/Randomized MAC protection.
- **Physical Port & Wire Route Fidelity**: Strictly orders multi-universe Art-Net route edges ascending (`U0..U7`), centers multi-wire hover badge stacks while keeping standalone links (`Monitor Link down`) anchored to their wires, propagates switch port link-down states immediately to connected Art-Net node routes/pills, and distinguishes bidirectional (`0xC0`) DMX Input vs Output modes accurately.

### UI & UX
- **Studio Tray Toolbar & Matte Device Cards**: Redesigned the Signal Map connection bar into a balanced single-row tray (`conn-summary-pill` + `conn-proto-group` + anchored right toolbar), added compact 10-protocol `All` mode keeping tools locked top-right, and unified `.zoombar`, `TopBar`, `LiveView`/`DeviceTable` filter trays, `ResultsView` KPI strip, and `DmxViewerModal` controls.
- **Matte Card Casing & Performance**: Replaced the card top color stripe with a solid matte `#131926` card (`1.5px` steel border + top-edge highlight, synced to PNG export), added compact `S/M/L` scaling, and eliminated `DeviceDrawer` backdrop/scroll lag and passive wheel zoom warnings.

### Security, Engine & Reliability
- **4-Batch Codebase Hardening**:
  - **Engine & Protocols**: Guarded sACN `Preview_Data` & `Stream_Terminated` flags, reset stale Art-Net per-port watches when repatching universes, deduplicated multi-bind ArtPollReply recovery logs, preserved `This Computer` labels, tightened `tplinkHttp` array index alignment & JS login wall detection, fixed SNMP varbind error checks, and added European comma-decimal ping parsing.
  - **Persistence & Exports**: Redacted `httpPass` credentials in exports/snapshots, added SVG/HTML escaping & CSV formula injection sanitization in reports and event log exports, enforced atomic show file writes and strict renderer URL/IPC input guards, and added SHA-512 installer verification & retry/cleanup safety in the updater.

---

## [v1.0.8]

Adds TP-Link Easy Smart (`TL-SG105E` / `TL-SG108E` / `TL-SG116E`) HTTP live port telemetry with automatic `Monitor Link` Signal Map routing, 8-port Art-Net DMX output drop & console output watchdogs, smart Unicast Art-Net detection, Lighting Focus (`OSC` preserved), removal of Daylight High-Contrast mode, and 20 stability & UI bug fixes.

### Features
- **TP-Link Easy Smart HTTP Live Port Monitor**: Polls TP-Link Easy Smart switches over HTTP Web UI (`/PortStatisticsRpm.htm`) when SNMP is unavailable, reporting per-port link state, speed, packet errors, intentional `Mark Unplugged` port alert acknowledgment, and automatic `Monitor Link` Signal Map wiring between the StageMonitor host and `TL-SG105E` without requiring Port Mirroring.
- **8-Port Art-Net DMX Output Telemetry & Drop Alarm**: Accurately sorts multi-`bindIndex` `ArtPollReply` ports (`P1–P8`), renders live green/red per-port DMX pills across Signal Map and `DeviceDrawer`, and alerts when an active node port stops outputting DMX for 5+ seconds while the node remains online.
- **Console DMX Output Watchdog & Unicast Art-Net Detector**: Alerts when a live lighting console / onPC host (`grandMA2`/`MA3`, `Hog`, `MagicQ`, `Avolites`, `Onyx`, `Eos`) stops transmitting all DMX universes while still reachable; surfaces an informational notice when nodes report Unicast Art-Net activity not mirrored to this PC.
- **Lighting Focus Mode**: Filters idle Sound noise across `Health`, `TopBar`, Readiness banners, and Signal Map protocol pills while preserving `Lighting` and `OSC` monitoring.

### UI & UX
- **DMX Viewer & Modal Refinements**: Restored Windows `titleBarOverlay` (`58px`) top clearance in windowed mode for `DmxViewerModal` (with `.is-fullscreen` Show Mode parity for both `DmxViewerModal` and `TimecodeModal`), fixed `.dmx-waiting` centered flex layout with Unicast hint text, and registered `onDmxFrame` listeners before subscribing.
- **Dark-Only FOH Focus**: Removed the experimental Daylight High-Contrast theme and top-bar theme toggle to keep the interface dark-first and distraction-free.
- **Signal Map, Rack & Inspector Stability**:
  - Fixed phantom auto-edges to absent previous-session cards, switched offline self card status to `Link Lost`, prevented passive rack units (power distros, splitters, blanks, patch panels) from glowing red offline during adapter disconnects, and suppressed premature red `Monitor Link` wires before initial probes finish.
  - Prevented `UnitNetworkInputs` remounting on edits so Show/Hide password toggles, field focus transitions, and uncommitted IP/credential drafts remain intact; fixed `TimecodeModal` stale hero pins and unified `-60..0 dBFS` `clipPath` meters across `TimecodeModal`, `DeviceDrawer`, and `MapSidePanel`.

### Backend, Performance & Reliability
- **Engine, SwitchWatcher & Export Hardening**:
  - Preserved `ArtPollReply` port sorting inside `snapshot()`, added node reboot & adapter recovery grace timestamps to `artnetPortWatch` and the console watchdog, pruned shrunken ports & non-output port drops, and gated console output-stop alerts on `missedProbes === 0`.
  - Guarded `tplinkHttp` against hung chunked/truncated responses, HTTP `302` login redirects, `401`/`403` auth errors, stale session cookies, and 7-entry speed legend false parses; stopped labeling TP-Link HTTP switches as SNMP; deduped HTTP auth failure logs; fixed `acknowledgePortDown` races across misses and adapter recovery; and stripped `httpPass` secrets from `report:export` JSON output alongside corrupted rack unit hardening in `shows.ts`.

---

## [v1.0.7]

Delivers an end-to-end UI/UX overhaul focused on FOH live-show safety, actionable alert triage, compact 24/48-port Signal Map rack ergonomics, pro-grade DMX/Timecode instruments, and an outdoor Daylight High-Contrast theme.

### Features
- **Actionable Alert Triage & Audit Trail**: Added clickable device IP chips on `Health` and Signal Map findings to jump directly to a device on Signal Map, filter `Devices`, or inspect DMX/Timecode; added a collapsible `Dismissed Warnings` drawer with per-item restore and an Undo toast.
- **Department Map Filters & Onboarding**: Added interactive department filter pills (`Lighting`, `Sound`, `Video`, `Timecode`, `Network`, `Issues Only`) on Signal Map, plus a guided Empty-Map onboarding card for new shows.
- **DMX Viewer Numeric Modes & Shortcuts**: Added `Bars` | `Dec` | `Pct` | `Hex` per-channel readouts, multi-source sACN priority/CID/`MERGE` badges, a History Scope discovery hint, and keyboard shortcuts (`Space` freeze, `/` search, `[` / `]` universe switch, arrow keys for scope stepping).
- **Timecode Hero Pin & Controls**: Added click-to-pin source selection for the enlarged Timecode Hero Clock (with `Auto` reset), `Copy TC`, `Reset jumps`, `Refresh MIDI`, and accurate DF vs. NDF source conflict naming.
- **Daylight High-Contrast Theme**: Added a top-bar Sun/Moon toggle switching between Dark FOH and Daylight High-Contrast modes with persistent `localStorage` preference.

### UI & UX
- **Live-Show Safety & Laptop Viewport Fit**:
  - Guarded Show Mode `Escape` handling against open Signal Map modals, selections, and inline renames; prevented clicking cards or toggling the right panel from resetting zoom; and fixed `Alerts (N)` buttons to focus the Alerts tab directly.
  - Resolved `TopBar` overflow on `1280px–1366px` viewports and macOS `hiddenInset` titlebars by moving severity indicators from `.nic-pill` onto `Health`, adding responsive breakpoints, and making `HardwareLibrary` collapsible.
- **Devices & Protocol Clarity**:
  - Unified protocol listener status colors across `Devices`, `Health`, and Signal Map (`ACTIVE`, `LISTENING`, `SEEN`, `IN USE`, `BLOCKED`).
  - Added sortable columns, `Issues (N)` / `Off-Subnet (N)` summary filters, row quick actions (`Locate on Map`, `DMX U#`), collapsible sidebar layout, and sticky headers in `DeviceTable`.
- **Signal Map & Rack Improvements**:
  - Replaced stacked rack faceplate lines with a locked `48px` U-height compact 2-row port grid for 24/48-port switches, clickable DMX XLR dots, and two-layer SVG hit-targets beneath rack ports for unobstructed S-curve schematic wiring.
  - Prioritized `IP` ahead of vendor on map cards, added scrollable max-height bounds and cable endpoint swap to `InspectorPanel`, made `Wire Cable` mode sticky, added `ArrowUp`/`ArrowDown` navigation to `MapSearchModal`, synced `ShortcutsModal`, and added zoombar `Auto: All / Hover` auto-edge filtering.
- **Specialist Modals & Accessibility**:
  - Fixed frozen stream (`FROZEN`), stale rate (`Stopped (0 Hz)`), and `.dmx-tele-bad` / separator formatting in `DmxViewerModal`, while reclaiming vertical grid height on `1280×720` screens.
  - Replaced linear LTC bar stretching with a smooth `-60..0 dBFS` logarithmic meter and scale ticks; moved severity-toned toasts with dismiss controls to top-center; raised `--text-dim` contrast (`#8294ad`); removed hover button jitter; and broadened `:focus-visible`, `:focus-within`, and `prefers-reduced-motion` support.

### Fixes & Reliability
- **Multi-IP Adapter & Scan Fixes**: Keyed adapter selection by `name|address` so Link-Local selections on dual-IP interfaces persist, downgraded Link-Local status badges from problem to warning, and kept `Devices` Rescans in the Devices view.

---

## [v1.0.6]

Eliminates false-positive alerts (loopback detection, grandMA2 onPC IP conflicts, and noisy mDNS/IDLE warnings), adds per-show dismissible warnings, speeds up LAN link-loss recovery, hardens Timecode/DMX Viewer/Signal Map reliability, and makes GitHub Release auto-updater uploads atomic.

### Features
- **Per-Show Dismissible Warnings**: Dismiss expected non-critical `warn` and `info` notices from `Health` or Signal Map Alerts and restore them anytime in one click—persistent per show, reflected across `TopBar`, `Health`, Signal Map, and exported TXT/PDF reports, while keeping all `problem` alerts visible.
- **Unified Severity & Show Diagnostics**: Aligned severity calculation, alert sorting (`problem > warn > info`), rack issue alerts, baseline diffs, and Show Mode banners across `TopBar`, `Health`, Signal Map, Alert Chime, and reports.

### UI & UX
- **Signal Map & Inspector Reliability**:
  - Fixed the 1-second Show Mode `useEffect` reset loop that cleared Signal Map selections, Alerts drawer state, and canvas zoom on every telemetry tick; clears inline edits/modals on entering Show Mode and re-fits viewport cleanly on enter/exit.
  - Stopped duplicate `Art-Net TC` edges from `deriveSnmpMacEdges`, fixed pinned + offline card border specificity so offline critical devices flash red, made SNMP community clearable, and moved cable editing to Edit Mode only.
  - Debounced Inspector manual IP & SNMP community commits to `Enter`/blur, prevented async SNMP sweeps/floorplan picks from bypassing undo or crossing show switches, made inline rename `Escape` cancel, and fixed non-standard rack height selects & PNG exports.
- **DMX Viewer, LiveView & Timecode Polish**:
  - Fixed spaced DMX channel filter ranges (`1 - 32`, `1-1000`), first-frame header telemetry rendering, multi-source sACN CID universe pills, stopped-stream staleness (`Stopped (0 Hz)`), LiveView `adapterOffline` badge, and Watchlist `danteOffline` status.
  - Fixed the `Health` two-click collapse bug on problems, quiet PSN/stopped Art-Net TC states, and `TimecodeModal` capture-phase `Escape` handling.

### Backend, Performance & Reliability
- **Zero-False-Positive Loopback & IP Conflict Detection**:
  - Collapsed `127.0.0.0/8` loopback and secondary local NIC traffic onto `This Computer`, blocked remote `127.0.0.1` payloads from impersonating self, and protected self from false ArtPoll/Dante offline timers.
  - Stopped `ArtPollReply.mac` from triggering false duplicate-IP conflicts during grandMA2 onPC multi-NIC sessions, allowed authoritative ARP MAC updates, and filtered localized Windows & Unix `arp -a` interfaces properly.
- **Fast Link-Loss Detection & Clean Replug Recovery**:
  - Cut adapter polling to `1.5s`, surfaced immediate `adapter-disconnected` alerts, suppressed cascading downstream alarms while unplugged, paused probing, and cleanly rejoined PTP/PSN/CITP/SAP/sACN multicast groups and mDNS on replug (including static-IP and USB NIC delays).
- **Accurate mDNS, SNMP, Classifier & Timecode Engines**:
  - Fixed `MDNS_SERVICE_RX` matching, allowed link-local Dante (`169.254.x.x`) on static subnets while blocking leaked foreign adapter subnets, prevented `_netaudio-chan` from overwriting device names, and ensured dead Dante hosts expire on time.
  - Fixed `SwitchWatcher` restart after `monitor.start()`, queued in-flight community updates (`pendingPoll`), preserved explicit switch priority while keeping Luminex DMX nodes, DMX Gateways, Resolume Arena, and amplifiers in their proper categories, downgraded OSC idle notices to `'info'`, and isolated Art-Net vs sACN universes on idle node ports.
  - Fixed LTC frame-rate stability with a two-bucket completed-window tracker, restricted drop-frame jump math to non-10th-minute boundaries, cleared stale `gotMask` across MTC gaps & Full-Frame SysEx locates, handled USB audio disconnect level drops, and fixed `handleChangeLtc` & scan cancel races.

### Fixes & CI
- **Atomic Auto-Updater Release Publishing**: Updated `.github/workflows/release.yml` to verify `package.json` version tags, create new releases as drafts, and upload `.exe` + `.blockmap` installers *before* `latest.yml` so auto-updater clients never encounter transient HTTP 404 errors.
- **Strict Test Typechecking**: Added `tsconfig.test.json` to `npm run typecheck` and expanded the Vitest suite to 9 files / 61 tests covering SNMP `SwitchWatcher`, classifier, diagnostics, Signal Map, shows/reports, ARP parsing, and Timecode.

---

## [v1.0.5]

Added a real-time 512-channel Live DMX Viewer, frame-accurate Timecode monitoring (Art-Net TC, MTC, LTC) inside Signal Map, upgraded Traffic and Event Log tools, and backend stability hardening.

### FOH Features
- **Live DMX Channel Viewer**: Inspect any active Art-Net or sACN universe from the Traffic panel, `DeviceDrawer`, or `Health` view in a full 512-channel `32×16` beveled grid with live LED level bars, `Active only` filter, `Freeze`, channel/range search, hover tooltip, and a click-to-pin Channel History scope.
- **Timecode Monitor & Inputs Modal**: Open directly from the Signal Map header **Timecode** pill, Traffic panel, or `DeviceDrawer` to monitor live `HH:MM:SS:FF` readouts, detect multi-FPS frame-rate mismatches, configure LTC audio input/channel (`Ch 1` / `Ch 2`) with a refresh button and live dBFS level meter, and inspect MTC ports and Art-Net TC sources.
- **Dedicated Art-Net Timecode Map Nodes**: Each Art-Net TC (`OpCode 0x9700`) source now appears as a virtual `Art-Net TC` node (`arttc:<src>`) in the `timecode` department on Signal Map, auto-linked to its sender device alongside MTC and LTC nodes.
- **Frame-Accurate Timecode Ticking**: Eliminated skipped frames across Art-Net TC, MTC, and LTC via per-frame `timecode:arttc` IPC streaming, MTC quarter-frame interpolation (including `29.97` drop-frame rollover rules), and `requestAnimationFrame`-coalesced direct-DOM `<LiveTimecodeText>` updates.
- **MTC Full-Frame SysEx Support**: Decodes MTC Full-Frame Universal Real-Time SysEx (`F0 7F <dev> 01 01 ... F7`) locate messages in addition to `0xF1` quarter-frame streams.

### UI & UX
- **Traffic Panel Upgrade**: Replaced flat universe lists with a grouped 4-column **Active Universes** grid (`Art-Net` and `sACN`, click any tile to inspect DMX) and added a live **Timecode** summary card with quick `Inputs` access.
- **Event Log Search & Export**: Added real-time search/filter, `Copy`, `TXT` and `CSV` export, 2-click `Confirm?` clear guard, and baseline lock/unlock/diff event logging in both Signal Map and `Devices`.
- **Modal, Drawer & Layout Polish**:
  - Added a `Timecode` section to `DeviceDrawer` showing protocol, live timecode, FPS, jump count, and LTC dBFS level bar.
  - Reserved `58px` top safe-area clearance across all modal backdrops (`.dmx-backdrop`, `.tc-backdrop`, `.shortcuts-backdrop`) so modals never overlap Windows `titleBarOverlay` controls.
  - Unified modal backdrop styling, aligned MTC/Art-Net TC monospace typography, tied `.tc-meter-fill` to `:root` color tokens, and elevated `.app-toast` (`z-index: 90`) above open modals.
  - Removed all `backdrop-filter` rules and `pkt` abbreviations across Traffic and reports.

### Backend, Performance & Reliability
- **Two-Layer Cached DMX Canvas**: Replaced per-cell DOM updates with pre-baked offscreen background/label canvases, batched active-bar draws, and opaque modal occlusion for zero-lag 512-channel rendering.
- **LTC AudioWorklet Production Fix**: Aliased `LtcDecoder` inside `buildLtcWorkletCode()` so Vite/esbuild minification cannot break worklet instantiation, resumed suspended `AudioContext`s, and routed the worklet through a silent `GainNode` sink.
- **Timecode Snapshot Storm Eliminated**: Added structural diffing in `monitor.setTimecodeState()` so ticking digits and sub-millivolt audio noise no longer trigger 4Hz full-snapshot broadcasts.
- **Additional Hardening**:
  - Guarded `TimecodeManager.startLtc()` with a sequence token (`ltcStartSeq`) to prevent leaked `MediaStream`/`AudioContext` handles on rapid input switches.
  - Added Art-Net TC IP normalization (`upsertDevice`), `timecode` department classification, and stop/resume state tracking with event logging.
  - Bounded MTC/LTC jump history arrays to the last 60 seconds (max 100 entries) and quantized `ltc.level`.
  - Fixed Edit Layout undo/redo edge cases, added `Ctrl+Y` redo shortcut, and prevented `Escape` from exiting Show Mode while a modal is open.

### Fixes & CI
- **Automated Release Notes Publishing**: Updated `.github/workflows/release.yml` to publish GitHub Releases directly from `docs/releases/<tag>.md` via `--notes-file` (falling back to `--generate-notes`).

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
