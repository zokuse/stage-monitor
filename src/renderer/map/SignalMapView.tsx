import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Clock,
  Grid,
  HelpCircle,
  LayoutGrid,
  Lock,
  Minimize2,
  Palette,
  Pencil,
  Pin,
  Radio,
  Redo2,
  Save,
  Search,
  Trash2,
  Undo2,
  Unlock,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import type {
  CableLayout,
  CableSignal,
  Department,
  DeviceKind,
  DiscoveredDevice,
  DmxSubscription,
  EngineEvent,
  FloorplanBackground,
  MapLabel,
  MonitorSnapshot,
  PlannedDevice,
  RackLayout,
  RackUnit,
  RackUnitType,
  ShowLayout,
  SwitchState,
  ZoneLayout,
} from '../../shared/types';
import {
  autoPlaceMissingCards,
  buildMapCards,
  CABLE_SIGNALS,
  captureBaseline,
  cardDimensions,
  computeCablePath,
  deriveAutoEdges,
  deriveSnmpMacEdges,
  evaluateBaselineDiff,
  evaluateCableStatus,
  evaluateRackIssues,
  formatCableLabel,
  getEndpointBounds,
  getVisibleMapCards,
  guessSwitchModel,
  placeNonOverlappingLabelY,
  type PlacedLabelBox,
  rackRect,
  resolveDeptColors,
  SWATCH_COLORS,
  SWITCH_MODELS,
} from './signalMapHelpers';
import { DeviceDrawer } from './DeviceDrawer';
import { DeviceIcon } from './DeviceIcons';
import { HardwareLibrary } from './HardwareLibrary';
import { InspectorPanel, type MapSelection } from './InspectorPanel';
import { MapSearchModal, type SearchHit } from './MapSearchModal';
import { MapSidePanel, type LogFilter, type SidePrefs, type SideTab } from './MapSidePanel';
import { renderSignalMapPng } from './mapExport';
import { RackFaceplate } from './RackFaceplate';
import { ShortcutsModal } from './ShortcutsModal';
import { SignalColorsModal } from './SignalColorsModal';
import { LiveTimecodeText } from '../components/LiveTimecodeText';
import {
  computeMaxSeverity,
  filterFindingsForRigProfile,
  partitionDismissibleFindings,
} from '../../shared/alerts';

interface SignalMapViewProps {
  showId: string;
  snapshot: MonitorSnapshot;
  layout: ShowLayout;
  vendorOverrides?: Record<string, string>;
  activeShowName: string;
  alertMuted: boolean;
  onToggleAlertMuted: () => void;
  rigProfile?: 'all' | 'lighting';
  onToggleRigProfile?: () => void;
  onChangeLayout: (next: ShowLayout) => void;
  onDismissWarning?: (id: string) => void;
  onRestoreWarning?: (id: string) => void;
  onRestoreWarnings?: () => void;
  focusIpRequest?: { ip: string; seq: number } | null;
  onToggleWatch: (ip: string, watched: boolean) => void;
  onUpdateLabel: (ip: string, label: string) => void;
  onSetVendorOverride?: (keysToClear: string[], targetKey: string | null, vendor: string) => void;
  onOpenWebUi: (ip: string) => void;
  onInspectDmx: (sub: DmxSubscription) => void;
  onOpenTimecode: () => void;
  onConfigureNode?: (ip: string) => void;
  onCopyLog: (events?: EngineEvent[]) => void;
  onExportLog: (format: 'txt' | 'csv', events?: EngineEvent[]) => void;
  onClearLog: () => void;
  onSaveTemplateFromMap: () => void;
  onNotify: (msg: string) => void;
  onExitShowMode: () => void;
}

const DEFAULT_SIDE_PREFS: SidePrefs = {
  showTrafficTab: true,
  showLogTab: true,
  expandAlerts: false,
  trafficQuiet: false,
  trafficUniverses: true,
  logInfo: false,
};

function loadSidePrefs(): SidePrefs {
  try {
    const raw = localStorage.getItem('sm.sidePrefs');
    if (!raw) return DEFAULT_SIDE_PREFS;
    return { ...DEFAULT_SIDE_PREFS, ...(JSON.parse(raw) as Partial<SidePrefs>) };
  } catch {
    return DEFAULT_SIDE_PREFS;
  }
}

interface MultiItemRef {
  kind: 'card' | 'zone' | 'rack' | 'label';
  id: string;
}

interface ClipboardData {
  zones: ZoneLayout[];
  racks: RackLayout[];
  labels: MapLabel[];
}

let localUidSeq = 1;
const nextUid = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${localUidSeq++}`;

export const SignalMapView: React.FC<SignalMapViewProps> = ({
  showId,
  snapshot,
  layout,
  vendorOverrides,
  activeShowName,
  alertMuted,
  onToggleAlertMuted,
  rigProfile = 'all',
  onToggleRigProfile,
  onChangeLayout,
  onDismissWarning,
  onRestoreWarning,
  onRestoreWarnings,
  focusIpRequest,
  onToggleWatch,
  onUpdateLabel,
  onSetVendorOverride,
  onOpenWebUi,
  onInspectDmx,
  onOpenTimecode,
  onConfigureNode,
  onCopyLog,
  onExportLog,
  onClearLog,
  onSaveTemplateFromMap,
  onNotify,
  onExitShowMode,
}) => {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const mapWorldRef = useRef<HTMLDivElement | null>(null);
  const [editing, setEditing] = useState(false);
  const [undoStack, setUndoStack] = useState<ShowLayout[]>([]);
  const [redoStack, setRedoStack] = useState<ShowLayout[]>([]);

  const [sel, setSel] = useState<MapSelection>(null);
  const [multiSel, setMultiSel] = useState<MultiItemRef[]>([]);
  const [clipboard, setClipboard] = useState<ClipboardData | null>(null);

  const [cableMode, setCableMode] = useState(false);
  const [cableSignal, setCableSignal] = useState<CableSignal>('network');
  const [cableStart, setCableStart] = useState<{ id: string; port?: number } | null>(null);
  const [dragWiring, setDragWiring] = useState(false);
  const [cursorWorld, setCursorWorld] = useState<{ x: number; y: number } | null>(null);

  const cancelWiring = useCallback(() => {
    setCableMode(false);
    setCableStart(null);
    setDragWiring(false);
    setCursorWorld(null);
  }, []);

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ kind: 'card' | 'zone' | 'rack' | 'label'; id: string; draft: string } | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [colorsOpen, setColorsOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const [snmpBusy, setSnmpBusy] = useState(false);
  const [snmpMsg, setSnmpMsg] = useState<string | null>(null);
  const [snmpCommunity, setSnmpCommunity] = useState('');
  const [deptFilter, setDeptFilter] = useState<Department | 'issues' | null>(null);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);
  const [autoWiresHoverOnly, setAutoWiresHoverOnly] = useState(false);

  useEffect(() => {
    if (!snmpMsg) return undefined;
    const t = window.setTimeout(() => setSnmpMsg(null), 6000);
    return () => window.clearTimeout(t);
  }, [snmpMsg]);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 24, y: 24 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const marqueeRef = useRef<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  const [sideOpen, setSideOpen] = useState(false);
  const [sideTab, setSideTab] = useState<SideTab>('alerts');
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [logQuery, setLogQuery] = useState('');
  const [gearOpen, setGearOpen] = useState(false);
  const [sidePrefs, setSidePrefs] = useState<SidePrefs>(loadSidePrefs);

  const updateSidePref = <K extends keyof SidePrefs>(key: K, val: SidePrefs[K]) => {
    const next = { ...sidePrefs, [key]: val };
    setSidePrefs(next);
    try {
      localStorage.setItem('sm.sidePrefs', JSON.stringify(next));
    } catch {
      // ignore
    }
    if (
      (key === 'showTrafficTab' && !val && sideTab === 'traffic') ||
      (key === 'showLogTab' && !val && sideTab === 'log')
    ) {
      setSideTab('alerts');
    }
  };

  const snapEnabled = layout.snapGrid ?? true;
  const globalCardScale = layout.cardScale || 1;
  const cableLabelsMode = layout.cableLabels || 'issues';
  const deptColors = useMemo(() => resolveDeptColors(layout), [layout]);

  const snapCoord = useCallback(
    (v: number) => (snapEnabled ? Math.round(v / 10) * 10 : Math.round(v)),
    [snapEnabled],
  );

  const allCards = useMemo(() => buildMapCards(snapshot, layout), [layout, snapshot]);
  const cards = useMemo(() => getVisibleMapCards(allCards, layout), [allCards, layout]);
  const hiddenCount = useMemo(
    () => allCards.filter((c) => Boolean(layout.cards[c.id]?.hidden)).length,
    [allCards, layout.cards],
  );

  const protocolEdges = useMemo(
    () => deriveAutoEdges(snapshot, cards, layout),
    [cards, layout, snapshot],
  );
  const snmpEdges = useMemo(
    () => deriveSnmpMacEdges(snapshot, layout, cards),
    [cards, layout, snapshot],
  );
  const allAutoEdges = useMemo(
    () => [...protocolEdges, ...snmpEdges],
    [protocolEdges, snmpEdges],
  );

  const rackIssues = useMemo(
    () => evaluateRackIssues(snapshot, layout),
    [layout, snapshot],
  );
  const baselineIssues = useMemo(
    () => evaluateBaselineDiff(snapshot, layout.baseline),
    [layout.baseline, snapshot],
  );
  const {
    active: mergedAlerts,
    dismissed: dismissedAlerts,
    overallSeverity: showStripSeverity,
  } = useMemo(
    () =>
      partitionDismissibleFindings(
        filterFindingsForRigProfile(
          [...snapshot.findings, ...rackIssues, ...baselineIssues],
          rigProfile,
        ),
        layout.dismissedWarnings,
      ),
    [baselineIssues, layout.dismissedWarnings, rackIssues, rigProfile, snapshot.findings],
  );

  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const showIdRef = useRef(showId);
  showIdRef.current = showId;

  const commitFromLatest = useCallback(
    (updater: (cur: ShowLayout) => ShowLayout | null, recordHistory = true) => {
      const cur = layoutRef.current;
      const next = updater(cur);
      if (!next) return;
      if (recordHistory) {
        setUndoStack((u) => [...u.slice(-29), cur]);
        setRedoStack([]);
      }
      layoutRef.current = next;
      onChangeLayout(next);
    },
    [onChangeLayout],
  );

  const handleDismissAlert = useCallback(
    (id: string) => {
      if (onDismissWarning) {
        onDismissWarning(id);
        return;
      }
      commitFromLatest((cur) => {
        const next = Array.from(new Set([...(cur.dismissedWarnings || []), id])).slice(-200);
        return { ...cur, dismissedWarnings: next };
      }, false);
    },
    [commitFromLatest, onDismissWarning],
  );

  const handleRestoreAlert = useCallback(
    (id: string) => {
      if (onRestoreWarning) {
        onRestoreWarning(id);
        return;
      }
      commitFromLatest((cur) => {
        const list = cur.dismissedWarnings || [];
        if (!list.includes(id)) return null;
        const next = list.filter((x) => x !== id);
        return { ...cur, dismissedWarnings: next.length > 0 ? next : undefined };
      }, false);
    },
    [commitFromLatest, onRestoreWarning],
  );

  const handleRestoreAlerts = useCallback(() => {
    if (onRestoreWarnings) {
      onRestoreWarnings();
      return;
    }
    commitFromLatest((cur) => {
      if (!cur.dismissedWarnings || cur.dismissedWarnings.length === 0) return null;
      return { ...cur, dismissedWarnings: undefined };
    }, false);
  }, [commitFromLatest, onRestoreWarnings]);

  // Auto-place newly discovered visible cards
  useEffect(() => {
    const updated = autoPlaceMissingCards(cards, layout);
    if (updated) {
      onChangeLayout(updated);
    }
  }, [cards, layout, onChangeLayout]);

  const commitLayout = useCallback(
    (next: ShowLayout, recordHistory = true) => {
      if (recordHistory) {
        setUndoStack((u) => [...u.slice(-29), layout]);
        setRedoStack([]);
      }
      onChangeLayout(next);
    },
    [layout, onChangeLayout],
  );

  const pruneSelForLayout = (s: MapSelection, target: ShowLayout): MapSelection => {
    if (!s) return null;
    if (s.kind === 'zone') return target.zones.some((z) => z.id === s.id) ? s : null;
    if (s.kind === 'rack') return target.racks.some((r) => r.id === s.id) ? s : null;
    if (s.kind === 'unit' || s.kind === 'port') {
      return target.racks.some(
        (r) => r.id === s.rackId && r.units.some((u) => u.id === s.unitId),
      )
        ? s
        : null;
    }
    if (s.kind === 'cable') return target.cables.some((c) => c.id === s.id) ? s : null;
    if (s.kind === 'label') return target.labels.some((l) => l.id === s.id) ? s : null;
    return s;
  };

  const handleUndo = useCallback(() => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r.slice(-29), layout]);
    setMultiSel([]);
    setRenaming(null);
    setSel((cur) => pruneSelForLayout(cur, prev));
    onChangeLayout(prev);
  }, [layout, onChangeLayout, undoStack]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u.slice(-29), layout]);
    setMultiSel([]);
    setRenaming(null);
    setSel((cur) => pruneSelForLayout(cur, next));
    onChangeLayout(next);
  }, [layout, onChangeLayout, redoStack]);

  const didInitialFitRef = useRef(false);

  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
    setSel(null);
    setMultiSel([]);
    setClipboard(null);
    setRenaming(null);
    setShortcutsOpen(false);
    setColorsOpen(false);
    setSearchOpen(false);
    setGearOpen(false);
    marqueeRef.current = null;
    setMarquee(null);
    dragRef.current = null;
    setSpaceDown(false);
    setCableMode(false);
    setCableStart(null);
    setDragWiring(false);
    setCursorWorld(null);
    setDeptFilter(null);
    didInitialFitRef.current = false;
  }, [showId]);

  const fitView = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || vp.clientWidth <= 0 || vp.clientHeight <= 0) return;
    const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const c of cards) {
      const p = layout.cards[c.id];
      if (p) {
        const dim = cardDimensions(c.id, layout, c.dmxPorts?.length || 0);
        boxes.push({ x: p.x, y: p.y, w: dim.w, h: dim.h });
      }
    }
    for (const z of layout.zones) boxes.push({ x: z.x, y: z.y, w: z.w, h: z.h });
    for (const r of layout.racks) boxes.push(rackRect(r));
    for (const l of layout.labels) {
      boxes.push({ x: l.x, y: l.y, w: Math.max(80, l.text.length * 10), h: 32 });
    }
    if (boxes.length === 0) {
      setZoom(1);
      setPan({ x: 24, y: 24 });
      return;
    }

    const minX = Math.min(...boxes.map((b) => b.x));
    const minY = Math.min(...boxes.map((b) => b.y));
    const maxX = Math.max(...boxes.map((b) => b.x + b.w));
    const maxY = Math.max(...boxes.map((b) => b.y + b.h));
    const spanW = Math.max(220, maxX - minX + 90);
    const spanH = Math.max(220, maxY - minY + 90);
    const rawZoom = Math.max(
      0.32,
      Math.min(1.25, Math.min(vp.clientWidth / spanW, vp.clientHeight / spanH)),
    );
    const nextZoom = Math.round(rawZoom * 100) / 100;
    setZoom(nextZoom);
    setPan({
      x: Math.round((vp.clientWidth - (maxX - minX) * nextZoom) / 2 - minX * nextZoom),
      y: Math.round((vp.clientHeight - (maxY - minY) * nextZoom) / 2 - minY * nextZoom),
    });
  }, [cards, layout]);

  useEffect(() => {
    if (didInitialFitRef.current) return undefined;
    const hasContent =
      cards.length > 0 ||
      layout.zones.length > 0 ||
      layout.racks.length > 0 ||
      layout.labels.length > 0;
    const allCardsPlaced = cards.every((c) => Boolean(layout.cards[c.id]));
    if (!hasContent || !allCardsPlaced) return undefined;

    const raf = window.requestAnimationFrame(() => {
      const vp = viewportRef.current;
      if (!vp || vp.clientWidth <= 0 || vp.clientHeight <= 0) return;
      fitView();
      didInitialFitRef.current = true;
    });
    return () => window.cancelAnimationFrame(raf);
  }, [cards, fitView, layout]);

  const fitViewRef = useRef(fitView);
  fitViewRef.current = fitView;
  const cancelWiringRef = useRef(cancelWiring);
  cancelWiringRef.current = cancelWiring;
  const wasShowModeRef = useRef(Boolean(snapshot.showMode));

  useEffect(() => {
    const isShow = Boolean(snapshot.showMode);
    if (isShow) {
      setEditing(false);
      cancelWiringRef.current();
      setSel(null);
      setMultiSel([]);
      setSideOpen(false);
      setRenaming(null);
      setShortcutsOpen(false);
      setColorsOpen(false);
      setSearchOpen(false);
      setGearOpen(false);
      marqueeRef.current = null;
      setMarquee(null);
      dragRef.current = null;
      wasShowModeRef.current = true;
      const t1 = window.setTimeout(() => fitViewRef.current(), 60);
      const t2 = window.setTimeout(() => fitViewRef.current(), 260);
      return () => {
        window.clearTimeout(t1);
        window.clearTimeout(t2);
      };
    }
    if (wasShowModeRef.current) {
      wasShowModeRef.current = false;
      const t = window.setTimeout(() => fitViewRef.current(), 60);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [snapshot.showMode]);

  useEffect(() => {
    if (!editing) {
      setRenaming(null);
      setMultiSel([]);
      marqueeRef.current = null;
      setMarquee(null);
    }
  }, [editing]);

  const deleteSelection = useCallback(() => {
    if (!editing) return;
    if (multiSel.length > 0) {
      const cIds = new Set(multiSel.filter((m) => m.kind === 'card').map((m) => m.id));
      const zIds = new Set(multiSel.filter((m) => m.kind === 'zone').map((m) => m.id));
      const rIds = new Set(multiSel.filter((m) => m.kind === 'rack').map((m) => m.id));
      const lIds = new Set(multiSel.filter((m) => m.kind === 'label').map((m) => m.id));
      const unitIds = new Set(
        layout.racks.filter((r) => rIds.has(r.id)).flatMap((r) => r.units.map((u) => u.id)),
      );
      const nextCards = { ...layout.cards };
      for (const cid of cIds) {
        nextCards[cid] = { ...(nextCards[cid] || { x: 40, y: 40 }), hidden: true };
      }
      if (cIds.size + zIds.size + rIds.size + lIds.size > 0) {
        commitLayout({
          ...layout,
          cards: nextCards,
          zones: layout.zones.filter((z) => !zIds.has(z.id)),
          racks: layout.racks.filter((r) => !rIds.has(r.id)),
          labels: layout.labels.filter((l) => !lIds.has(l.id)),
          cables: layout.cables.filter(
            (c) =>
              !rIds.has(c.fromId) &&
              !rIds.has(c.toId) &&
              !unitIds.has(c.fromId) &&
              !unitIds.has(c.toId),
          ),
        });
      }
      setMultiSel([]);
      setSel(null);
      return;
    }

    if (!sel) return;
    if (sel.kind === 'card') {
      const cur = layout.cards[sel.id] || { x: 40, y: 40 };
      commitLayout({
        ...layout,
        cards: { ...layout.cards, [sel.id]: { ...cur, hidden: true } },
      });
    } else if (sel.kind === 'zone') {
      commitLayout({ ...layout, zones: layout.zones.filter((z) => z.id !== sel.id) });
    } else if (sel.kind === 'rack') {
      const removedUnitIds = new Set(
        layout.racks.find((r) => r.id === sel.id)?.units.map((u) => u.id) || [],
      );
      commitLayout({
        ...layout,
        racks: layout.racks.filter((r) => r.id !== sel.id),
        cables: layout.cables.filter(
          (c) =>
            c.fromId !== sel.id &&
            c.toId !== sel.id &&
            !removedUnitIds.has(c.fromId) &&
            !removedUnitIds.has(c.toId),
        ),
      });
    } else if (sel.kind === 'unit') {
      commitLayout({
        ...layout,
        racks: layout.racks.map((r) =>
          r.id === sel.rackId ? { ...r, units: r.units.filter((u) => u.id !== sel.unitId) } : r,
        ),
        cables: layout.cables.filter((c) => c.fromId !== sel.unitId && c.toId !== sel.unitId),
      });
    } else if (sel.kind === 'cable') {
      commitLayout({ ...layout, cables: layout.cables.filter((c) => c.id !== sel.id) });
    } else if (sel.kind === 'label') {
      commitLayout({ ...layout, labels: layout.labels.filter((l) => l.id !== sel.id) });
    }
    setSel(null);
  }, [commitLayout, editing, layout, multiSel, sel]);

  const nudgeSelection = useCallback(
    (dx: number, dy: number) => {
      if (!editing) return;
      const targets: MultiItemRef[] =
        multiSel.length > 0
          ? multiSel
          : sel && (sel.kind === 'card' || sel.kind === 'zone' || sel.kind === 'rack' || sel.kind === 'label')
            ? [{ kind: sel.kind, id: sel.id }]
            : [];
      if (targets.length === 0) return;

      let next = layout;
      for (const item of targets) {
        if (item.kind === 'card') {
          const cur = next.cards[item.id] || { x: 40, y: 40 };
          next = {
            ...next,
            cards: { ...next.cards, [item.id]: { ...cur, x: cur.x + dx, y: cur.y + dy } },
          };
        } else if (item.kind === 'zone') {
          next = {
            ...next,
            zones: next.zones.map((z) => (z.id === item.id ? { ...z, x: z.x + dx, y: z.y + dy } : z)),
          };
        } else if (item.kind === 'rack') {
          next = {
            ...next,
            racks: next.racks.map((r) => (r.id === item.id ? { ...r, x: r.x + dx, y: r.y + dy } : r)),
          };
        } else if (item.kind === 'label') {
          next = {
            ...next,
            labels: next.labels.map((l) => (l.id === item.id ? { ...l, x: l.x + dx, y: l.y + dy } : l)),
          };
        }
      }
      commitLayout(next);
    },
    [commitLayout, editing, layout, multiSel, sel],
  );

  const buildClipboardFromSelection = useCallback((): ClipboardData | null => {
    const items: MultiItemRef[] =
      multiSel.length > 0
        ? multiSel
        : sel && (sel.kind === 'zone' || sel.kind === 'rack' || sel.kind === 'label')
          ? [{ kind: sel.kind, id: sel.id }]
          : [];
    if (items.length === 0) return null;

    const zIds = new Set(items.filter((i) => i.kind === 'zone').map((i) => i.id));
    const rIds = new Set(items.filter((i) => i.kind === 'rack').map((i) => i.id));
    const lIds = new Set(items.filter((i) => i.kind === 'label').map((i) => i.id));
    return {
      zones: layout.zones.filter((z) => zIds.has(z.id)),
      racks: layout.racks.filter((r) => rIds.has(r.id)),
      labels: layout.labels.filter((l) => lIds.has(l.id)),
    };
  }, [layout.labels, layout.racks, layout.zones, multiSel, sel]);

  const pasteClipboardData = useCallback(
    (data: ClipboardData, offset = 30) => {
      const newZones = data.zones.map((z) => ({ ...z, id: nextUid('zone'), x: z.x + offset, y: z.y + offset }));
      const newRacks = data.racks.map((r) => ({
        ...r,
        id: nextUid('rack'),
        x: r.x + offset,
        y: r.y + offset,
        units: r.units.map((u) => ({ ...u, id: nextUid('unit') })),
      }));
      const newLabels = data.labels.map((l) => ({ ...l, id: nextUid('lbl'), x: l.x + offset, y: l.y + offset }));
      if (newZones.length + newRacks.length + newLabels.length === 0) return;

      commitLayout({
        ...layout,
        zones: [...layout.zones, ...newZones],
        racks: [...layout.racks, ...newRacks],
        labels: [...layout.labels, ...newLabels],
      });
      setMultiSel([
        ...newZones.map((z): MultiItemRef => ({ kind: 'zone', id: z.id })),
        ...newRacks.map((r): MultiItemRef => ({ kind: 'rack', id: r.id })),
        ...newLabels.map((l): MultiItemRef => ({ kind: 'label', id: l.id })),
      ]);
      setSel(null);
    },
    [commitLayout, layout],
  );

  const runKeyDownRef = useRef<(e: KeyboardEvent) => void>(() => {});
  const runDocKeyDownRef = useRef<(e: KeyboardEvent) => void>(() => {});

  runKeyDownRef.current = (e: KeyboardEvent) => {
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((o) => !o);
        return;
      }

      if (shortcutsOpen || colorsOpen || searchOpen) {
        return;
      }

      if (e.code === 'Space') {
        if (tag === 'BUTTON' || tag === 'A' || targetEl?.getAttribute('role') === 'button') {
          return;
        }
        e.preventDefault();
        setSpaceDown(true);
        return;
      }

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        setShortcutsOpen((o) => !o);
        return;
      }

      if (e.key === 'Escape') {
        if (e.defaultPrevented) return;
        setShortcutsOpen(false);
        setColorsOpen(false);
        setSearchOpen(false);
        setGearOpen(false);
        cancelWiring();
        setSel(null);
        setMultiSel([]);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        fitView();
        return;
      }

      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'e' && !snapshot.showMode) {
          e.preventDefault();
          setEditing((v) => !v);
          cancelWiring();
          return;
        }
        if ((e.key === '+' || e.key === '=') && zoomAtCenterRef.current) {
          e.preventDefault();
          zoomAtCenterRef.current(Math.min(2.4, Math.round((zoom + 0.15) * 100) / 100));
          return;
        }
        if (e.key === '-' && zoomAtCenterRef.current) {
          e.preventDefault();
          zoomAtCenterRef.current(Math.max(0.3, Math.round((zoom - 0.15) * 100) / 100));
          return;
        }
        if (editing && lower === 'w') {
          e.preventDefault();
          if (cableMode) {
            cancelWiring();
          } else {
            setCableMode(true);
            setCableStart(null);
            setDragWiring(false);
            setCursorWorld(null);
          }
          return;
        }
        if (editing && lower === 'g') {
          e.preventDefault();
          commitLayout({ ...layout, snapGrid: !snapEnabled }, false);
          return;
        }
      }

      if (!editing) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSelection();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setMultiSel([
          ...cards.map((c): MultiItemRef => ({ kind: 'card', id: c.id })),
          ...layout.zones.map((z): MultiItemRef => ({ kind: 'zone', id: z.id })),
          ...layout.racks.map((r): MultiItemRef => ({ kind: 'rack', id: r.id })),
          ...layout.labels.map((l): MultiItemRef => ({ kind: 'label', id: l.id })),
        ]);
        setSel(null);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c') {
        const data = buildClipboardFromSelection();
        if (data) setClipboard(data);
        else if (sel) onNotify('Copy applies to zones, racks & text labels');
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (clipboard) {
          e.preventDefault();
          pasteClipboardData(clipboard, 30);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const data = buildClipboardFromSelection();
        if (data) pasteClipboardData(data, 30);
        else if (sel) onNotify('Duplicate applies to zones, racks & text labels');
      } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 50 : 10;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        nudgeSelection(dx, dy);
      }
  };

  runDocKeyDownRef.current = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || targetEl?.isContentEditable) {
        return;
      }
      const hasLocalToClear =
        shortcutsOpen ||
        colorsOpen ||
        searchOpen ||
        gearOpen ||
        cableMode ||
        Boolean(cableStart) ||
        dragWiring ||
        Boolean(sel) ||
        multiSel.length > 0 ||
        (Boolean(snapshot.showMode) && sideOpen);
      if (!hasLocalToClear) return;
      e.preventDefault();
      setShortcutsOpen(false);
      setColorsOpen(false);
      setSearchOpen(false);
      setGearOpen(false);
      cancelWiring();
      setSel(null);
      setMultiSel([]);
      if (snapshot.showMode && !sel && multiSel.length === 0 && !gearOpen && !cableMode && !cableStart) {
        setSideOpen(false);
      }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => runKeyDownRef.current(e);
    const onDocKeyDown = (e: KeyboardEvent) => runDocKeyDownRef.current(e);
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };

    document.addEventListener('keydown', onDocKeyDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      document.removeEventListener('keydown', onDocKeyDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const zoomAtCenter = (nextZoom: number) => {
    const vp = viewportRef.current;
    if (!vp) {
      setZoom(nextZoom);
      return;
    }
    const sx = vp.clientWidth / 2;
    const sy = vp.clientHeight / 2;
    const wx = (sx - pan.x) / zoom;
    const wy = (sy - pan.y) / zoom;
    setZoom(nextZoom);
    setPan({
      x: Math.round(sx - wx * nextZoom),
      y: Math.round(sy - wy * nextZoom),
    });
  };
  const zoomAtCenterRef = useRef<((z: number) => void) | null>(null);
  zoomAtCenterRef.current = zoomAtCenter;

  const runWheelRef = useRef<(e: WheelEvent) => void>(() => {});
  runWheelRef.current = (e: WheelEvent) => {
    e.preventDefault();
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const worldX = (sx - pan.x) / zoom;
    const worldY = (sy - pan.y) / zoom;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const nextZoom = Math.max(0.3, Math.min(2.4, Math.round(zoom * factor * 100) / 100));
    setZoom(nextZoom);
    setPan({
      x: Math.round(sx - worldX * nextZoom),
      y: Math.round(sy - worldY * nextZoom),
    });
  };

  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return undefined;
    const onWheel = (e: WheelEvent) => runWheelRef.current(e);
    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, []);

  const dragRef = useRef<{
    type: 'pan' | 'marquee' | 'items' | 'zoneResize';
    zoneId?: string;
    startClientX: number;
    startClientY: number;
    origPanX: number;
    origPanY: number;
    latestPanX?: number;
    latestPanY?: number;
    origW?: number;
    origH?: number;
    items: Array<{ kind: 'card' | 'zone' | 'rack' | 'label'; id: string; origX: number; origY: number }>;
    startLayout: ShowLayout;
    latestLayout: ShowLayout;
    moved?: boolean;
  } | null>(null);

  const screenToWorld = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } => {
      const vp = viewportRef.current;
      if (!vp) return { x: 0, y: 0 };
      const rect = vp.getBoundingClientRect();
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan.x, pan.y, zoom],
  );

  const beginItemsDrag = (e: React.MouseEvent, primary: MultiItemRef) => {
    if (!editing) return;
    e.stopPropagation();

    if (e.shiftKey) {
      setSel(null);
      setMultiSel((prev) => {
        const exists = prev.some((m) => m.kind === primary.kind && m.id === primary.id);
        if (exists) return prev.filter((m) => !(m.kind === primary.kind && m.id === primary.id));
        return [...prev, primary];
      });
      return;
    }

    const inMulti = multiSel.some((m) => m.kind === primary.kind && m.id === primary.id);
    const activeList = inMulti ? multiSel : [primary];
    if (!inMulti) {
      setMultiSel([]);
      setSel(primary);
    }

    const items = activeList.map((m) => {
      if (m.kind === 'card') {
        const p = layout.cards[m.id] || { x: 40, y: 40 };
        return { ...m, origX: p.x, origY: p.y };
      }
      if (m.kind === 'zone') {
        const z = layout.zones.find((x) => x.id === m.id);
        return { ...m, origX: z?.x ?? 0, origY: z?.y ?? 0 };
      }
      if (m.kind === 'rack') {
        const r = layout.racks.find((x) => x.id === m.id);
        return { ...m, origX: r?.x ?? 0, origY: r?.y ?? 0 };
      }
      const l = layout.labels.find((x) => x.id === m.id);
      return { ...m, origX: l?.x ?? 0, origY: l?.y ?? 0 };
    });

    dragRef.current = {
      type: 'items',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      items,
      startLayout: layout,
      latestLayout: layout,
      moved: false,
    };
  };

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    setGearOpen(false);
    if (cableMode || cableStart || dragWiring) {
      cancelWiring();
      return;
    }
    const wantPan = !editing || spaceDown || e.button === 1;
    if (wantPan) {
      setSel(null);
      setMultiSel([]);
      dragRef.current = {
        type: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y,
        latestPanX: pan.x,
        latestPanY: pan.y,
        items: [],
        startLayout: layout,
        latestLayout: layout,
      };
      return;
    }

    const w = screenToWorld(e.clientX, e.clientY);
    setSel(null);
    setMultiSel([]);
    setMarquee({ x1: w.x, y1: w.y, x2: w.x, y2: w.y });
    dragRef.current = {
      type: 'marquee',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      items: [],
      startLayout: layout,
      latestLayout: layout,
    };
  };

  const dragCtxRef = useRef({
    cableMode,
    cableStart,
    cards,
    dragWiring,
    layout,
    onChangeLayout,
    screenToWorld,
    snapCoord,
    zoom,
  });
  dragCtxRef.current = {
    cableMode,
    cableStart,
    cards,
    dragWiring,
    layout,
    onChangeLayout,
    screenToWorld,
    snapCoord,
    zoom,
  };

  useEffect(() => {
    let rafId: number | null = null;
    let pendingMove: { clientX: number; clientY: number } | null = null;

    const applyMove = (clientX: number, clientY: number) => {
      const ctx = dragCtxRef.current;
      if ((ctx.cableMode || ctx.dragWiring) && ctx.cableStart) {
        setCursorWorld(ctx.screenToWorld(clientX, clientY));
      }

      const d = dragRef.current;
      if (!d) return;
      const dx = clientX - d.startClientX;
      const dy = clientY - d.startClientY;

      if (d.type === 'pan') {
        const nx = d.origPanX + dx;
        const ny = d.origPanY + dy;
        d.latestPanX = nx;
        d.latestPanY = ny;
        if (mapWorldRef.current) {
          mapWorldRef.current.style.transform = `translate(${Math.round(nx)}px, ${Math.round(ny)}px)`;
        } else {
          setPan({ x: nx, y: ny });
        }
        return;
      }

      if (d.type === 'marquee') {
        const cur = ctx.screenToWorld(clientX, clientY);
        const start = ctx.screenToWorld(d.startClientX, d.startClientY);
        const nextBox = { x1: start.x, y1: start.y, x2: cur.x, y2: cur.y };
        marqueeRef.current = nextBox;
        setMarquee(nextBox);
        return;
      }

      if (!d.moved) {
        if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
        d.moved = true;
        const snapshotBeforeDrag = d.startLayout;
        setUndoStack((u) => [...u.slice(-29), snapshotBeforeDrag]);
        setRedoStack([]);
      }

      const worldDx = dx / ctx.zoom;
      const worldDy = dy / ctx.zoom;
      let next = ctx.layout;

      if (d.type === 'zoneResize' && d.zoneId) {
        next = {
          ...next,
          zones: next.zones.map((z) =>
            z.id === d.zoneId
              ? {
                  ...z,
                  w: Math.max(180, ctx.snapCoord((d.origW || 320) + worldDx)),
                  h: Math.max(120, ctx.snapCoord((d.origH || 220) + worldDy)),
                }
              : z,
          ),
        };
      } else if (d.type === 'items') {
        const nextCards = { ...next.cards };
        const zoneMoves = new Map<string, { x: number; y: number }>();
        const rackMoves = new Map<string, { x: number; y: number }>();
        const labelMoves = new Map<string, { x: number; y: number }>();

        for (const it of d.items) {
          const nx = ctx.snapCoord(it.origX + worldDx);
          const ny = ctx.snapCoord(it.origY + worldDy);
          if (it.kind === 'card') {
            nextCards[it.id] = { ...(nextCards[it.id] || { x: it.origX, y: it.origY }), x: nx, y: ny };
          } else if (it.kind === 'zone') {
            zoneMoves.set(it.id, { x: nx, y: ny });
          } else if (it.kind === 'rack') {
            rackMoves.set(it.id, { x: nx, y: ny });
          } else {
            labelMoves.set(it.id, { x: nx, y: ny });
          }
        }

        next = {
          ...next,
          cards: nextCards,
          zones: zoneMoves.size
            ? next.zones.map((z) => (zoneMoves.has(z.id) ? { ...z, ...zoneMoves.get(z.id)! } : z))
            : next.zones,
          racks: rackMoves.size
            ? next.racks.map((r) => (rackMoves.has(r.id) ? { ...r, ...rackMoves.get(r.id)! } : r))
            : next.racks,
          labels: labelMoves.size
            ? next.labels.map((l) => (labelMoves.has(l.id) ? { ...l, ...labelMoves.get(l.id)! } : l))
            : next.labels,
        };
      }

      d.latestLayout = next;
      ctx.onChangeLayout(next);
    };

    const flushMove = () => {
      rafId = null;
      const pt = pendingMove;
      pendingMove = null;
      if (pt) applyMove(pt.clientX, pt.clientY);
    };

    const onMove = (e: MouseEvent) => {
      if (!dragRef.current && !dragCtxRef.current.cableMode && !dragCtxRef.current.dragWiring) {
        return;
      }
      pendingMove = { clientX: e.clientX, clientY: e.clientY };
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushMove);
      }
    };

    const onUp = () => {
      const ctx = dragCtxRef.current;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (pendingMove) {
        const pt = pendingMove;
        pendingMove = null;
        applyMove(pt.clientX, pt.clientY);
      }

      if (ctx.dragWiring) {
        setDragWiring(false);
        setCableStart(null);
        setCursorWorld(null);
      }

      const d = dragRef.current;
      if (d?.type === 'pan' && d.latestPanX !== undefined && d.latestPanY !== undefined) {
        setPan({ x: d.latestPanX, y: d.latestPanY });
      }
      if (d?.type === 'marquee') {
        const box = marqueeRef.current;
        marqueeRef.current = null;
        setMarquee(null);
        if (box) {
          const minX = Math.min(box.x1, box.x2);
          const maxX = Math.max(box.x1, box.x2);
          const minY = Math.min(box.y1, box.y2);
          const maxY = Math.max(box.y1, box.y2);
          if (maxX - minX > 8 && maxY - minY > 8) {
            const hits = (r: { x: number; y: number; w: number; h: number }) =>
              r.x < maxX && r.x + r.w > minX && r.y < maxY && r.y + r.h > minY;
            const picked: MultiItemRef[] = [];
            for (const c of ctx.cards) {
              const pos = ctx.layout.cards[c.id];
              if (pos) {
                const dim = cardDimensions(c.id, ctx.layout, c.dmxPorts?.length || 0);
                if (hits({ x: pos.x, y: pos.y, w: dim.w, h: dim.h })) {
                  picked.push({ kind: 'card', id: c.id });
                }
              }
            }
            for (const z of ctx.layout.zones) {
              if (hits({ x: z.x, y: z.y, w: z.w, h: z.h })) {
                picked.push({ kind: 'zone', id: z.id });
              }
            }
            for (const r of ctx.layout.racks) {
              if (hits(rackRect(r))) {
                picked.push({ kind: 'rack', id: r.id });
              }
            }
            for (const l of ctx.layout.labels) {
              if (hits({ x: l.x, y: l.y, w: 120, h: 30 })) {
                picked.push({ kind: 'label', id: l.id });
              }
            }
            setMultiSel(picked);
          }
        }
      }
      dragRef.current = null;
    };

    const onBlur = () => {
      const d = dragRef.current;
      if (d?.type === 'pan' && d.latestPanX !== undefined && d.latestPanY !== undefined) {
        setPan({ x: d.latestPanX, y: d.latestPanY });
      }
      if (d?.type === 'marquee') {
        marqueeRef.current = null;
        setMarquee(null);
      }
      dragRef.current = null;
      setSpaceDown(false);
      setDragWiring(false);
      if (!dragCtxRef.current.cableMode) {
        setCableStart(null);
        setCursorWorld(null);
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const finishWireTo = (targetId: string, portNum?: number) => {
    if (!cableStart) return;
    if (cableStart.id === targetId && cableStart.port === portNum) {
      setCableStart(null);
      setDragWiring(false);
      setCursorWorld(null);
      return;
    }
    const sigDef = CABLE_SIGNALS.find((s) => s.id === cableSignal) || CABLE_SIGNALS[0];
    const newCable: CableLayout = {
      id: nextUid('cbl'),
      fromId: cableStart.id,
      fromPort: cableStart.port,
      toId: targetId,
      toPort: portNum,
      signal: cableSignal,
      color: sigDef.color,
    };
    commitLayout({ ...layout, cables: [...layout.cables, newCable] });
    // Keep Wire Cable mode sticky so multi-cable patching stays fast until Esc/Right-click
    setCableStart(null);
    setDragWiring(false);
    setCursorWorld(null);
    setSel({ kind: 'cable', id: newCable.id });
  };

  const handleWireEndpointClick = (e: React.MouseEvent, targetId: string, portNum?: number) => {
    e.stopPropagation();
    if (!editing && !cableMode) return;

    if (!cableStart) {
      setCableStart({ id: targetId, port: portNum });
      // Only enable drag-drop mode when starting from a wire handle outside toolbar cableMode
      setDragWiring(!cableMode);
      setCursorWorld(screenToWorld(e.clientX, e.clientY));
      return;
    }

    finishWireTo(targetId, portNum);
  };

  const handleWireEndpointDrop = (e: React.MouseEvent, targetId: string, portNum?: number) => {
    if (!cableStart) return;
    const isSame = cableStart.id === targetId && cableStart.port === portNum;
    if (dragWiring) {
      e.stopPropagation();
      if (isSame) {
        setCableStart(null);
        setDragWiring(false);
        setCursorWorld(null);
      } else {
        finishWireTo(targetId, portNum);
      }
    } else if (cableMode && !isSame) {
      // Support click-and-drag onto a different target while in Wire Cable mode too
      e.stopPropagation();
      finishWireTo(targetId, portNum);
    }
  };

  const viewportCenterWorld = useCallback((): { x: number; y: number } => {
    const vp = viewportRef.current;
    if (!vp || vp.clientWidth <= 0 || vp.clientHeight <= 0) {
      return { x: 160, y: 120 };
    }
    return {
      x: snapCoord((vp.clientWidth / 2 - pan.x) / zoom),
      y: snapCoord((vp.clientHeight / 2 - pan.y) / zoom),
    };
  }, [pan.x, pan.y, snapCoord, zoom]);

  const addZone = (presetName?: string) => {
    cancelWiring();
    const ctr = viewportCenterWorld();
    const w = 380;
    const h = 280;
    const z: ZoneLayout = {
      id: nextUid('zone'),
      name: presetName || `Zone ${layout.zones.length + 1}`,
      x: snapCoord(ctr.x - w / 2 + (layout.zones.length % 4) * 20),
      y: snapCoord(ctr.y - h / 2 + (layout.zones.length % 4) * 20),
      w,
      h,
      color: SWATCH_COLORS[layout.zones.length % SWATCH_COLORS.length],
    };
    commitLayout({ ...layout, zones: [...layout.zones, z] });
    setSel({ kind: 'zone', id: z.id });
  };

  const addRack = (size = 8) => {
    cancelWiring();
    const ctr = viewportCenterWorld();
    const r: RackLayout = {
      id: nextUid('rack'),
      name: `Rack ${layout.racks.length + 1}`,
      x: snapCoord(ctr.x - 184 + (layout.racks.length % 4) * 30),
      y: snapCoord(ctr.y - 160 + (layout.racks.length % 4) * 20),
      size,
      units: [],
    };
    commitLayout({ ...layout, racks: [...layout.racks, r] });
    setSel({ kind: 'rack', id: r.id });
  };

  const addLabel = (x?: number, y?: number) => {
    cancelWiring();
    const ctr = viewportCenterWorld();
    const lbl: MapLabel = {
      id: nextUid('lbl'),
      x: snapCoord(x ?? ctr.x - 50),
      y: snapCoord(y ?? ctr.y - 16),
      text: 'FOH Area',
      size: 'l',
      color: '#EEF2F8',
    };
    commitLayout({ ...layout, labels: [...layout.labels, lbl] });
    setSel({ kind: 'label', id: lbl.id });
  };

  const ensureTargetRackId = (current: ShowLayout): { rackId: string; nextLayout: ShowLayout } => {
    if (sel?.kind === 'rack' && current.racks.some((r) => r.id === sel.id)) {
      return { rackId: sel.id, nextLayout: current };
    }
    if (
      (sel?.kind === 'unit' || sel?.kind === 'port') &&
      current.racks.some((r) => r.id === sel.rackId)
    ) {
      return { rackId: sel.rackId, nextLayout: current };
    }
    if (current.racks.length > 0) {
      return { rackId: current.racks[0].id, nextLayout: current };
    }
    const created: RackLayout = {
      id: nextUid('rack'),
      name: 'Network Rack',
      x: 700,
      y: 40,
      size: 6,
      units: [],
    };
    return {
      rackId: created.id,
      nextLayout: { ...current, racks: [...current.racks, created] },
    };
  };

  const addUnitToSelectedOrFirstRack = (type: RackUnitType, modelId?: string) => {
    cancelWiring();
    const { rackId, nextLayout } = ensureTargetRackId(layout);
    const modelDef = modelId ? SWITCH_MODELS.find((m) => m.id === modelId) : undefined;
    const unit: RackUnit = {
      id: nextUid('unit'),
      type,
      name: modelDef?.name || type.toUpperCase(),
      model: modelId,
      ports: modelDef?.ports ?? (type === 'node' ? 4 : type === 'splitter' ? 8 : type === 'patch' ? 12 : undefined),
      community: type === 'switch' ? 'public' : undefined,
    };
    commitLayout({
      ...nextLayout,
      racks: nextLayout.racks.map((r) =>
        r.id === rackId
          ? { ...r, size: Math.max(r.size, r.units.length + 1), units: [...r.units, unit] }
          : r,
      ),
    });
    setSel({ kind: 'unit', rackId, unitId: unit.id });
  };

  const handleAutoArrange = () => {
    // Cleanly reset card positions and unhide all cards
    const cleared: ShowLayout = { ...layout, cards: {} };
    const placed = autoPlaceMissingCards(
      allCards.filter((c) => !layout.racks.some((r) => r.units.some((u) => u.linkedIp === c.id))),
      cleared,
    );
    const rackLinkedIps = new Set(
      layout.racks.flatMap((r) => r.units.map((u) => u.linkedIp).filter(Boolean)),
    );
    const mergedCards = placed ? { ...placed.cards } : {};
    for (const [id, prev] of Object.entries(layout.cards)) {
      if (mergedCards[id]) {
        mergedCards[id] = {
          ...mergedCards[id],
          color: prev.color,
          customName: prev.customName,
          size: prev.size,
          photo: prev.photo,
          icon: prev.icon,
        };
      } else if (!rackLinkedIps.has(id)) {
        mergedCards[id] = prev;
      }
    }
    commitLayout({ ...layout, cards: mergedCards });
  };

  const handleAutoFindSwitches = async () => {
    const startShowId = showIdRef.current;
    setSnmpBusy(true);
    const comm = snmpCommunity.trim();
    setSnmpMsg(`Sweeping subnet for SNMP switches${comm ? ` ("${comm}")` : ''}...`);
    try {
      const found = await window.stageMonitor.sweepSnmp(comm || undefined);
      if (showIdRef.current !== startShowId) return;
      if (found.length === 0) {
        setSnmpMsg(
          comm
            ? `No SNMP switches answered ("${comm}").`
            : 'No SNMP switches answered ("public" or "Public").',
        );
        return;
      }
      let addedCount = 0;
      commitFromLatest((latest) => {
        const { rackId, nextLayout } = ensureTargetRackId(latest);
        const existingIps = new Set(
          nextLayout.racks.flatMap((r) => r.units.map((u) => u.linkedIp).filter(Boolean)),
        );
        const added: RackUnit[] = [];
        for (const sw of found) {
          if (existingIps.has(sw.ip)) continue;
          const modelId = guessSwitchModel(sw.descr, sw.name);
          const modelDef = SWITCH_MODELS.find((m) => m.id === modelId);
          added.push({
            id: nextUid('unit'),
            type: 'switch',
            name: sw.name || modelDef?.name || sw.ip,
            model: modelId,
            ports: modelDef?.ports || 16,
            linkedIp: sw.ip,
            community: sw.community || comm || 'public',
          });
        }
        addedCount = added.length;
        if (added.length === 0) return null;
        return {
          ...nextLayout,
          racks: nextLayout.racks.map((r) =>
            r.id === rackId
              ? { ...r, size: Math.max(r.size, r.units.length + added.length), units: [...r.units, ...added] }
              : r,
          ),
        };
      });
      if (addedCount > 0) {
        setSnmpMsg(`Added ${addedCount} switch(es) to rack.`);
      } else {
        setSnmpMsg(`Found ${found.length} switch(es), all already linked.`);
      }
    } finally {
      setSnmpBusy(false);
    }
  };

  const handlePickFloorplan = async () => {
    const startShowId = showIdRef.current;
    const res = await window.stageMonitor.pickImage();
    if (!res || showIdRef.current !== startShowId) return;
    if (res.error) {
      setSnmpMsg(res.error);
      return;
    }
    if (res.dataUrl) {
      commitFromLatest((latest) => ({
        ...latest,
        bg: {
          dataUrl: res.dataUrl!,
          name: res.name,
          opacity: 0.35,
          scale: 1,
          x: 0,
          y: 0,
        },
      }));
    }
  };

  const handleAddPlannedDevice = (dev: PlannedDevice) => {
    const existing = layout.plannedDevices || [];
    const nextPlanned = existing.some((p) => p.ip === dev.ip)
      ? existing.map((p) => (p.ip === dev.ip ? dev : p))
      : [...existing, dev];
    commitLayout({
      ...layout,
      plannedDevices: nextPlanned,
    });
    setSel({ kind: 'card', id: dev.ip });
    onNotify(`Added planned device ${dev.name} (${dev.ip})`);
  };

  const handleRemovePlannedDevice = (ip: string) => {
    const nextPlanned = (layout.plannedDevices || []).filter((p) => p.ip !== ip);
    commitLayout({
      ...layout,
      plannedDevices: nextPlanned,
    });
  };

  const handleToggleBaseline = () => {
    if (layout.baseline) {
      commitLayout({ ...layout, baseline: null });
      onNotify('Baseline unlocked');
      return;
    }
    const baseline = captureBaseline(snapshot, layout);
    commitLayout({ ...layout, baseline });
    onNotify(`Locked baseline (${baseline.devices.length} online device(s))`);
  };

  const handleExportPng = async () => {
    const dataUrl = renderSignalMapPng({
      showName: activeShowName,
      snapshot,
      layout,
      cards,
    });
    if (!dataUrl) {
      onNotify('Failed to render Signal Map PNG');
      return;
    }
    const res = await window.stageMonitor.exportMapImage(dataUrl);
    if (res.saved) {
      onNotify('Exported Signal Map PNG');
    } else if (res.error) {
      onNotify(`Export error: ${res.error}`);
    }
  };

  const focusBox = useCallback(
    (box: { x: number; y: number; w: number; h: number }) => {
      const vp = viewportRef.current;
      if (!vp) return;
      const targetZoom = Math.max(zoom, 0.9);
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      setZoom(targetZoom);
      setPan({
        x: Math.round(vp.clientWidth / 2 - cx * targetZoom),
        y: Math.round(vp.clientHeight / 2 - cy * targetZoom),
      });
    },
    [zoom],
  );
  const focusBoxRef = useRef(focusBox);
  focusBoxRef.current = focusBox;

  const focusIpOnMap = useCallback(
    (ip: string) => {
      const curLayout = layoutRef.current;
      for (const r of curLayout.racks) {
        const unit = r.units.find((u) => u.linkedIp === ip);
        if (unit) {
          const box = rackRect(r);
          setSel({ kind: 'unit', rackId: r.id, unitId: unit.id });
          setMultiSel([]);
          window.requestAnimationFrame(() => focusBoxRef.current(box));
          return;
        }
      }
      const card = allCards.find((c) => c.id === ip || c.ip === ip);
      if (!card) {
        onNotify(`Device ${ip} is not on the Signal Map`);
        return;
      }
      if (curLayout.cards[card.id]?.hidden) {
        commitFromLatest((cur) => {
          const prevCard = cur.cards[card.id];
          if (!prevCard?.hidden) return null;
          const { hidden: _h, ...rest } = prevCard;
          return { ...cur, cards: { ...cur.cards, [card.id]: rest } };
        }, false);
      }
      const pos = curLayout.cards[card.id] || { x: 40, y: 40 };
      const dim = cardDimensions(card.id, curLayout, card.dmxPorts?.length || 0);
      setSel({ kind: 'card', id: card.id });
      setMultiSel([]);
      window.requestAnimationFrame(() => focusBoxRef.current({ x: pos.x, y: pos.y, w: dim.w, h: dim.h }));
    },
    [allCards, commitFromLatest, onNotify],
  );

  const lastFocusSeqRef = useRef(0);
  useEffect(() => {
    if (!focusIpRequest || focusIpRequest.seq === lastFocusSeqRef.current) return;
    lastFocusSeqRef.current = focusIpRequest.seq;
    focusIpOnMap(focusIpRequest.ip);
  }, [focusIpOnMap, focusIpRequest]);

  const handleApplyIconToCard = (cardId: string, icon: DeviceKind) => {
    const cl = layout.cards[cardId] || { x: 40, y: 40 };
    commitLayout({
      ...layout,
      cards: { ...layout.cards, [cardId]: { ...cl, icon } },
    });
  };

  const commitInlineRename = () => {
    if (!renaming) return;
    const val = renaming.draft.trim();
    if (val) {
      if (renaming.kind === 'card') {
        onUpdateLabel(renaming.id, val);
        const existingPlanned = layout.plannedDevices || [];
        const hasPlanned = existingPlanned.some((p) => p.ip === renaming.id);
        const curCard = layout.cards[renaming.id];
        if (hasPlanned || curCard?.customName) {
          const nextCards = { ...layout.cards };
          if (curCard?.customName) {
            const { customName: _c, ...rest } = curCard;
            nextCards[renaming.id] = rest;
          }
          commitLayout({
            ...layout,
            cards: nextCards,
            deviceLabels: { ...(layout.deviceLabels || {}), [renaming.id]: val },
            plannedDevices: hasPlanned
              ? existingPlanned.map((p) => (p.ip === renaming.id ? { ...p, name: val } : p))
              : layout.plannedDevices,
          });
        }
      } else if (renaming.kind === 'zone') {
        commitLayout({
          ...layout,
          zones: layout.zones.map((z) => (z.id === renaming.id ? { ...z, name: val } : z)),
        });
      } else if (renaming.kind === 'rack') {
        commitLayout({
          ...layout,
          racks: layout.racks.map((r) => (r.id === renaming.id ? { ...r, name: val } : r)),
        });
      } else if (renaming.kind === 'label') {
        commitLayout({
          ...layout,
          labels: layout.labels.map((l) => (l.id === renaming.id ? { ...l, text: val } : l)),
        });
      }
    }
    setRenaming(null);
  };

  const switchStateByIp = useMemo(() => {
    const map = new Map<string, SwitchState>();
    for (const sw of snapshot.switches) map.set(sw.ip, sw);
    return map;
  }, [snapshot.switches]);

  const deviceByIp = useMemo(() => {
    const map = new Map<string, DiscoveredDevice>();
    for (const d of snapshot.devices) map.set(d.ip, d);
    return map;
  }, [snapshot.devices]);

  const filteredEvents = useMemo(() => {
    const q = logQuery.trim().toLowerCase();
    const rev = [...snapshot.events].reverse();
    return rev.filter((e) => {
      if (logFilter === 'problem' && e.severity !== 'problem') return false;
      if (logFilter === 'warn' && e.severity !== 'warn' && e.severity !== 'problem') return false;
      if (logFilter === 'all' && !sidePrefs.logInfo && e.severity === 'info') return false;
      if (q && !e.message.toLowerCase().includes(q) && !e.severity.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [logFilter, logQuery, sidePrefs.logInfo, snapshot.events]);

  // Top Connection Strip (ShowPath-style: Adapter + IP/Mask/Network/Devices + All Protocol Pills)
  const onlineCount = snapshot.devices.filter((d) => d.online && !d.danteOffline).length;

  const connHeader = useMemo(() => {
    const shortLabels: Record<string, string> = {
      'Art-Net': 'Art-Net',
      sACN: 'sACN',
      KiNET: 'KiNET',
      PSN: 'PSN',
      CITP: 'CITP',
      OSC: 'OSC',
      'Dante clock (PTPv1)': 'PTPv1',
      'AES67 clock (PTPv2)': 'PTPv2',
      'AES67 / Ravenna (SAP)': 'AES67',
      'mDNS (Dante, NDI, QLab, MIDI)': 'mDNS',
    };
    const adapterFindings = mergedAlerts.filter((f) => f.category === 'adapter');
    const adapterSev = snapshot.adapterOffline
      ? 'problem'
      : adapterFindings.length > 0
        ? computeMaxSeverity(adapterFindings)
        : snapshot.iface
          ? 'ok'
          : 'problem';
    const nicKind = !snapshot.iface
      ? 'Disconnected'
      : snapshot.adapterOffline
        ? 'Link Lost'
        : snapshot.iface.isWifi
          ? 'Wi-Fi'
          : snapshot.iface.isVirtual
            ? 'Virtual'
            : 'Wired';
    const nicTitle = snapshot.iface ? `${nicKind} · ${snapshot.iface.label}` : 'No adapter';
    const protoPills = snapshot.protocols.map((pr) => {
      const hasErr = !pr.listening && pr.errors.length > 0;
      const isLive = pr.age !== null && pr.age < 3000;
      const state: 'live' | 'seen' | 'err' | 'idle' = hasErr
        ? 'err'
        : isLive
          ? 'live'
          : pr.total > 0
            ? 'seen'
            : 'idle';
      const statusHint = hasErr
        ? pr.errors.join('; ')
        : isLive
          ? `Active · ${pr.rate} packets/s`
          : pr.total > 0
            ? `${pr.total} packets seen`
            : 'Listening';
      return {
        key: pr.key,
        dept: pr.dept,
        label: shortLabels[pr.key] || pr.key,
        state,
        rate: pr.rate,
        title: `${pr.key} (${pr.where}) — ${statusHint}. Click to open Traffic.`,
      };
    });
    const visibleProtoPills =
      rigProfile === 'lighting'
        ? protoPills.filter(
            (p) =>
              p.dept === 'lighting' ||
              p.key === 'OSC' ||
              p.state === 'live' ||
              p.state === 'err',
          )
        : protoPills;
    return { adapterSev, nicTitle, protoPills: visibleProtoPills };
  }, [mergedAlerts, rigProfile, snapshot.adapterOffline, snapshot.iface, snapshot.protocols]);
  const activeTcText = useMemo(() => {
    const mtc = snapshot.timecode.mtc.find((m) => m.running && m.tc);
    if (mtc) return `MTC ${mtc.tc}`;
    if (snapshot.timecode.ltc?.running && snapshot.timecode.ltc.tc) {
      return `LTC ${snapshot.timecode.ltc.tc}`;
    }
    const artTc = snapshot.artTimecode.find((a) => a.age < 3000);
    if (artTc) return `ArtTC ${artTc.tc}`;
    return null;
  }, [snapshot.artTimecode, snapshot.timecode]);

  const tcHeaderState = useMemo((): {
    state: 'live' | 'err' | 'seen' | 'idle';
    isLive: boolean;
    label: string;
    title: string;
  } => {
    const mtc = snapshot.timecode.mtc.find((m) => m.running && m.tc);
    if (mtc) {
      return {
        state: mtc.jumpsRecent > 0 ? 'err' : 'live',
        isLive: true,
        label: `MTC ${mtc.tc}`,
        title: `${mtc.name}${mtc.fpsLabel ? ` · ${mtc.fpsLabel}` : ''} — Click to open Timecode Monitor`,
      };
    }
    const ltc = snapshot.timecode.ltc;
    if (ltc?.running && ltc.tc) {
      return {
        state: ltc.jumpsRecent > 0 ? 'err' : 'live',
        isLive: true,
        label: `LTC ${ltc.tc}`,
        title: `${ltc.deviceLabel}${ltc.fpsLabel ? ` · ${ltc.fpsLabel}` : ''} — Click to open Timecode Monitor`,
      };
    }
    const artTc = snapshot.artTimecode.find((a) => a.age < 3000);
    if (artTc) {
      return {
        state: 'live',
        isLive: true,
        label: `ArtTC ${artTc.tc}`,
        title: `Art-Net TC from ${artTc.src} (${artTc.fps} fps) — Click to open Timecode Monitor`,
      };
    }
    if (ltc && ltc.listenSecs > 3) {
      return {
        state: 'err',
        isLive: false,
        label: ltc.level > 0.01 ? 'LTC Unreadable' : 'LTC No audio',
        title: `${ltc.deviceLabel} — Click to check LTC audio input`,
      };
    }
    if (snapshot.timecode.mtc.some((m) => m.seen) || snapshot.artTimecode.length > 0 || ltc) {
      return {
        state: 'seen',
        isLive: false,
        label: 'TC Stopped',
        title: 'Timecode source configured or seen recently — Click to inspect',
      };
    }
    return {
      state: 'idle',
      isLive: false,
      label: 'Timecode',
      title: 'Click to monitor Art-Net TC / MTC or configure LTC audio input',
    };
  }, [snapshot.artTimecode, snapshot.timecode]);

  const isMultiSelected = (kind: MultiItemRef['kind'], id: string) =>
    multiSel.some((m) => m.kind === kind && m.id === id);

  const selectedLiveCard = useMemo(() => {
    if (editing || !sel) return null;
    if (sel.kind === 'card') {
      return allCards.find((c) => c.id === sel.id) || null;
    }
    if (sel.kind === 'unit') {
      const rack = layout.racks.find((r) => r.id === sel.rackId);
      const unit = rack?.units.find((u) => u.id === sel.unitId);
      if (unit?.linkedIp) {
        return allCards.find((c) => c.id === unit.linkedIp) || null;
      }
    }
    return null;
  }, [allCards, editing, layout.racks, sel]);

  const handleCloseDrawer = useCallback(() => setSel(null), []);

  const activeHighlightId =
    hoveredId ??
    (sel?.kind === 'card' || sel?.kind === 'cable'
      ? sel.id
      : sel?.kind === 'unit' || sel?.kind === 'port'
        ? sel.unitId
        : null);

  const cableRenderData = useMemo(() => {
    const pairCount: Record<string, number> = {};
    const lblBoxes: PlacedLabelBox[] = [];
    const placeLbl = (
      x: number,
      y: number,
      text: string,
      mode: 'down' | 'nearest' = 'nearest',
    ): number => placeNonOverlappingLabelY(lblBoxes, x, y, text, mode);

    const manualPortLinks = new Set<string>();
    for (const c of layout.cables) {
      if (c.fromPort !== undefined) {
        manualPortLinks.add(`${c.fromId}:${c.fromPort}:${c.toId}`);
      }
      if (c.toPort !== undefined) {
        manualPortLinks.add(`${c.toId}:${c.toPort}:${c.fromId}`);
      }
    }

    const visibleAutoEdges = allAutoEdges.filter(
      (edge) =>
        !(
          edge.kind === 'snmp' &&
          edge.fromPort !== undefined &&
          manualPortLinks.has(`${edge.fromId}:${edge.fromPort}:${edge.toId}`)
        ),
    );

    const manual = layout.cables.flatMap((c) => {
      const bFrom = getEndpointBounds(c.fromId, layout, cards);
      const bTo = getEndpointBounds(c.toId, layout, cards);
      if (!bFrom || !bTo) return [];
      const pk = [c.fromId, c.toId].sort().join('>');
      const k = (pairCount[pk] = (pairCount[pk] || 0) + 1);
      const geom = computeCablePath(bFrom, bTo, k - 1 + (c.signal === 'dmx' ? 2 : 0));
      const health = evaluateCableStatus(c, snapshot, layout);
      const isSel = sel?.kind === 'cable' && sel.id === c.id;
      const isIncident =
        activeHighlightId === c.id ||
        (activeHighlightId !== null && (c.fromId === activeHighlightId || c.toId === activeHighlightId));
      const labelText = formatCableLabel(c, snapshot, layout);
      const showLabel =
        editing ||
        isSel ||
        isIncident ||
        health === 'bad' ||
        health === 'warn' ||
        cableLabelsMode === 'all';
      const displayLabel = health === 'bad' ? `✕ ${labelText}` : labelText;
      const labelY = showLabel
        ? placeLbl(geom.mid.x, geom.mid.y - (health === 'bad' ? 22 : 14), displayLabel, 'nearest')
        : 0;
      return [{ cable: c, geom, health, isSel, isIncident, displayLabel, showLabel, labelY }];
    });

    const filteredAuto = visibleAutoEdges.flatMap((edge) => {
      const isIncident =
        activeHighlightId === edge.id ||
        (activeHighlightId !== null && (edge.fromId === activeHighlightId || edge.toId === activeHighlightId));
      if (autoWiresHoverOnly && edge.active && !isIncident) {
        return [];
      }
      const bFrom = getEndpointBounds(edge.fromId, layout, cards);
      const bTo = getEndpointBounds(edge.toId, layout, cards);
      if (!bFrom || !bTo) return [];
      const pk = [edge.fromId, edge.toId].sort().join('>');
      const showLabel = isIncident || !edge.active;
      const displayLabel = !edge.active
        ? edge.downLabel ||
          (edge.kind === 'snmp'
            ? `✕ ${edge.label} down`
            : `${edge.label} stopped`)
        : edge.label;
      return [{ edge, bFrom, bTo, pk, isIncident, showLabel, displayLabel }];
    });

    const autoPairTotal: Record<string, number> = {};
    for (const item of filteredAuto) {
      autoPairTotal[item.pk] = (autoPairTotal[item.pk] || 0) + 1;
    }
    const autoPairSeen: Record<string, number> = {};
    const autoGeoms = filteredAuto.map((item) => {
      const idx = autoPairSeen[item.pk] || 0;
      autoPairSeen[item.pk] = idx + 1;
      const count = autoPairTotal[item.pk];
      // Spread multi-edge protocol bundles symmetrically around center instead of bowing downward only
      const offsetIndex = count > 1 ? idx - (count - 1) / 2 : 0;
      const geom = computeCablePath(item.bFrom, item.bTo, offsetIndex);
      return { ...item, geom, bundleIdx: idx, bundleCount: count };
    });

    const visibleLblPairTotal: Record<string, number> = {};
    for (const item of autoGeoms) {
      if (item.showLabel) {
        visibleLblPairTotal[item.pk] = (visibleLblPairTotal[item.pk] || 0) + 1;
      }
    }
    const visibleLblPairSeen: Record<string, number> = {};
    const autoGeomsWithVis = autoGeoms.map((item) => {
      if (!item.showLabel) {
        return { ...item, visibleLblIdx: 0, visibleLblCount: visibleLblPairTotal[item.pk] || 0 };
      }
      const vIdx = visibleLblPairSeen[item.pk] || 0;
      visibleLblPairSeen[item.pk] = vIdx + 1;
      return { ...item, visibleLblIdx: vIdx, visibleLblCount: visibleLblPairTotal[item.pk] || 1 };
    });

    for (const item of autoGeomsWithVis) {
      if (!item.edge.active && item.visibleLblCount <= 1) {
        lblBoxes.push({
          x: item.geom.mid.x,
          y: item.geom.mid.y,
          w: 20,
        });
      }
    }

    const autoLabelGroupMidY: Record<string, { sum: number; count: number }> = {};
    for (const item of autoGeomsWithVis) {
      if (item.showLabel && item.visibleLblCount > 1) {
        const g = autoLabelGroupMidY[item.pk] || { sum: 0, count: 0 };
        g.sum += item.geom.mid.y;
        g.count += 1;
        autoLabelGroupMidY[item.pk] = g;
      }
    }

    // Place multi-label bundles first (centered vertically around visible labels' midpoint) and
    // standalone links (e.g. Monitor Link down) afterwards using nearest-free-Y to stay next to their wire
    const labelOrder = [
      ...autoGeomsWithVis.map((g, i) => ({ g, i })).filter((x) => x.g.visibleLblCount > 1),
      ...autoGeomsWithVis.map((g, i) => ({ g, i })).filter((x) => x.g.visibleLblCount <= 1),
    ];
    const placedLabelY = new Array<number>(autoGeomsWithVis.length).fill(0);
    for (const { g, i } of labelOrder) {
      if (!g.showLabel) continue;
      if (g.visibleLblCount > 1) {
        const grp = autoLabelGroupMidY[g.pk];
        const centerY = grp && grp.count > 0 ? grp.sum / grp.count : g.geom.mid.y;
        const centeredTargetY = Math.round(
          centerY + (g.visibleLblIdx - (g.visibleLblCount - 1) / 2) * 24,
        );
        placedLabelY[i] = placeLbl(g.geom.mid.x, centeredTargetY, g.displayLabel, 'down');
      } else {
        placedLabelY[i] = placeLbl(
          g.geom.mid.x,
          g.geom.mid.y - (!g.edge.active ? 22 : 14),
          g.displayLabel,
          'nearest',
        );
      }
    }

    const auto = autoGeoms.map((item, i) => ({
      edge: item.edge,
      geom: item.geom,
      isIncident: item.isIncident,
      displayLabel: item.displayLabel,
      showLabel: item.showLabel,
      labelY: placedLabelY[i],
    }));

    return { manual, auto };
  }, [activeHighlightId, allAutoEdges, autoWiresHoverOnly, cableLabelsMode, cards, editing, layout, sel, snapshot]);

  const svgSize = useMemo(() => {
    let maxX = 800;
    let maxY = 500;
    for (const c of cards) {
      const pos = layout.cards[c.id];
      if (pos) {
        const dim = cardDimensions(c.id, layout, c.dmxPorts?.length || 0);
        if (pos.x + dim.w > maxX) maxX = pos.x + dim.w;
        if (pos.y + dim.h > maxY) maxY = pos.y + dim.h;
      }
    }
    for (const z of layout.zones) {
      if (z.x + z.w > maxX) maxX = z.x + z.w;
      if (z.y + z.h > maxY) maxY = z.y + z.h;
    }
    for (const r of layout.racks) {
      const rr = rackRect(r);
      if (rr.x + rr.w > maxX) maxX = rr.x + rr.w;
      if (rr.y + rr.h > maxY) maxY = rr.y + rr.h;
    }
    return {
      w: Math.max(960, Math.ceil(maxX + 160)),
      h: Math.max(640, Math.ceil(maxY + 160)),
    };
  }, [cards, layout]);

  return (
    <div
      className={`map-page ${snapshot.showMode ? 'show-mode-active' : ''} ${
        editing ? 'is-editing' : ''
      }`}
    >
      {/* FOH Show Mode Strip OR Edit Toolbar + Connection Strip */}
      {snapshot.showMode ? (
        <div className={`show-strip sev-${showStripSeverity}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Radio size={18} />
            <strong style={{ fontSize: 15, letterSpacing: '0.02em' }}>
              {showStripSeverity === 'problem'
                ? `ALERT: ${mergedAlerts[0]?.title || 'Network Problem'}`
                : showStripSeverity === 'warn'
                  ? `WARNING: ${mergedAlerts[0]?.title || 'Check Warnings'}`
                  : 'ALL SYSTEMS OK'}
            </strong>
            <span className="mono" style={{ opacity: 0.85, fontSize: 13 }}>
              {onlineCount}/{snapshot.devices.length} online
            </span>
            {layout.baseline && (
              <span className="show-tc-pill" title="Baseline lock active">
                Baseline: {layout.baseline.devices.length}
              </span>
            )}
            {activeTcText && (
              <button
                type="button"
                className="mono show-tc-pill"
                style={{ color: 'inherit', cursor: 'pointer' }}
                onClick={onOpenTimecode}
                title="Open Timecode Monitor and Inputs"
              >
                <LiveTimecodeText
                  source={{ kind: 'primary' }}
                  includePrefix
                  fallback={activeTcText}
                />
              </button>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={onToggleAlertMuted}
              title={alertMuted ? 'Unmute alert sound' : 'Mute alert sound'}
            >
              {alertMuted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => {
                if (sideOpen && sideTab === 'alerts' && !selectedLiveCard) {
                  setSideOpen(false);
                } else {
                  setSel(null);
                  setSideTab('alerts');
                  setSideOpen(true);
                }
              }}
            >
              Alerts ({mergedAlerts.length})
            </button>
            <button type="button" className="btn btn-sm" onClick={onExitShowMode}>
              <Minimize2 size={13} /> Exit Show Mode (Esc)
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="conn-bar">
            <div className="conn-left">
              <div
                className={`conn-summary-pill sev-${connHeader.adapterSev}`}
                title={
                  snapshot.iface
                    ? `${connHeader.nicTitle} · IP ${snapshot.iface.address} · Mask ${snapshot.iface.netmask} · Network ${snapshot.iface.network} · ${onlineCount}/${snapshot.devices.length} online`
                    : 'No active network adapter'
                }
              >
                <span className="conn-adapter">
                  <span className={`dot ${connHeader.adapterSev}`} />
                  <strong>{connHeader.nicTitle}</strong>
                </span>
                {snapshot.iface && (
                  <>
                    <span className="conn-seg-divider" aria-hidden="true" />
                    <span className="mono conn-net-badge">
                      {snapshot.iface.address}/{snapshot.iface.prefix}
                    </span>
                  </>
                )}
                <span className="conn-sep-dot" aria-hidden="true">·</span>
                <span className="mono conn-dev-badge">
                  {onlineCount}/{snapshot.devices.length} online
                </span>
              </div>

              {hiddenCount > 0 && (
                <button
                  type="button"
                  className="conn-panel-btn"
                  style={{ padding: '5px 10px', fontSize: 11.5 }}
                  onClick={handleAutoArrange}
                  title="Click to auto-arrange and reveal hidden cards"
                >
                  {hiddenCount} hidden (Restore)
                </button>
              )}

              <div className={`conn-proto-group ${rigProfile === 'all' ? 'is-compact' : ''}`}>
                {connHeader.protoPills.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    className={`conn-proto-seg is-${p.state}`}
                    title={p.title}
                    onClick={() => {
                      if (selectedLiveCard) setSel(null);
                      setSideOpen(true);
                      setSideTab('traffic');
                    }}
                  >
                    <span>{p.label}</span>
                    {p.state === 'live' && p.rate > 0 && (
                      <span className="mono conn-proto-rate">{p.rate}/s</span>
                    )}
                  </button>
                ))}
                <span className="conn-seg-divider" aria-hidden="true" />
                <button
                  type="button"
                  className={`conn-proto-seg is-${tcHeaderState.state}`}
                  title={tcHeaderState.title}
                  onClick={onOpenTimecode}
                >
                  <Clock size={12} />
                  {tcHeaderState.isLive ? (
                    <LiveTimecodeText
                      source={{ kind: 'primary' }}
                      includePrefix
                      fallback={tcHeaderState.label}
                      className="mono"
                    />
                  ) : (
                    <span>{rigProfile === 'all' ? 'TC' : tcHeaderState.label}</span>
                  )}
                </button>
                {onToggleRigProfile && (
                  <>
                    <span className="conn-seg-divider" aria-hidden="true" />
                    <button
                      type="button"
                      className={`conn-proto-seg ${rigProfile === 'lighting' ? 'is-live' : 'is-idle'}`}
                      onClick={onToggleRigProfile}
                      title={
                        rigProfile === 'lighting'
                          ? 'Lighting Focus active (Lighting, OSC & active streams) — click to show All'
                          : 'Showing All 10 protocols — click to switch to Lighting Focus'
                      }
                    >
                      <span>{rigProfile === 'lighting' ? 'Lighting Focus' : 'All'}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="conn-right">
              <div className="conn-tool-group">
                <button
                  type="button"
                  className={`conn-tool-btn ${editing ? 'is-active' : ''}`}
                  onClick={() => {
                    setEditing((v) => !v);
                    cancelWiring();
                  }}
                  title={editing ? 'Finish editing layout' : 'Edit racks, zones, and cable layout'}
                >
                  <Pencil size={13} />
                  <span>{editing ? 'Done' : 'Edit'}</span>
                </button>
                <button
                  type="button"
                  className="conn-tool-btn"
                  onClick={() => setSearchOpen(true)}
                  title="Quick search devices, IPs, universes, racks (Ctrl+K)"
                  aria-label="Quick search (Ctrl+K)"
                >
                  <Search size={13} />
                </button>
                <button
                  type="button"
                  className={`conn-tool-btn ${layout.baseline ? 'is-baseline' : ''}`}
                  onClick={handleToggleBaseline}
                  title={
                    layout.baseline
                      ? `Baseline locked (${layout.baseline.devices.length} devices) — click to unlock`
                      : 'Lock current online devices & universes as show baseline'
                  }
                >
                  {layout.baseline ? <Lock size={13} /> : <Unlock size={13} />}
                  <span>
                    {layout.baseline ? `Baseline (${layout.baseline.devices.length})` : 'Baseline'}
                  </span>
                </button>
                <button
                  type="button"
                  className="conn-tool-btn"
                  onClick={() => void handleExportPng()}
                  title="Export Signal Map as PNG image"
                  aria-label="Export PNG"
                >
                  <Camera size={13} />
                </button>
                <button
                  type="button"
                  className="conn-tool-btn"
                  onClick={() => setShortcutsOpen(true)}
                  title="Keyboard shortcuts (?)"
                  aria-label="Keyboard shortcuts"
                >
                  <HelpCircle size={13} />
                </button>
              </div>

              <button
                type="button"
                className={`conn-panel-btn ${sideOpen && !selectedLiveCard ? 'is-open' : ''} ${
                  mergedAlerts.length > 0 ? `has-alerts sev-${showStripSeverity}` : ''
                }`}
                onClick={() => {
                  if (mergedAlerts.length > 0) {
                    if (sideOpen && sideTab === 'alerts' && !selectedLiveCard) {
                      setSideOpen(false);
                    } else {
                      setSel(null);
                      setSideTab('alerts');
                      setSideOpen(true);
                    }
                  } else if (selectedLiveCard) {
                    setSel(null);
                    setSideOpen(true);
                  } else {
                    setSideOpen((v) => !v);
                  }
                }}
                title="Toggle Alerts, Traffic & Log side panel"
              >
                {mergedAlerts.length > 0 ? (
                  <>
                    <span>Alerts</span>
                    <span className="conn-alert-count mono">{mergedAlerts.length}</span>
                  </>
                ) : (
                  <>
                    {sideOpen && !selectedLiveCard ? (
                      <ChevronRight size={13} />
                    ) : (
                      <ChevronLeft size={13} />
                    )}
                    <span>Panel</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {editing && (
            <div className="map-toolbar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    className={`btn btn-sm ${cableMode ? 'btn-primary' : ''}`}
                    onClick={() => {
                      if (cableMode) {
                        cancelWiring();
                      } else {
                        setCableMode(true);
                        setCableStart(null);
                        setDragWiring(false);
                        setCursorWorld(null);
                      }
                    }}
                  >
                    <Zap size={13} />
                    {cableMode
                      ? cableStart
                        ? 'Click Target...'
                        : 'Click Source...'
                      : 'Wire Cable'}
                  </button>
                  <select
                    className="select"
                    style={{ padding: '4px 8px', fontSize: 12 }}
                    value={cableSignal}
                    onChange={(e) => setCableSignal(e.target.value as CableSignal)}
                  >
                    {CABLE_SIGNALS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  className={`btn btn-sm ${snapEnabled ? 'btn-primary' : 'btn-ghost'}`}
                  onClick={() => commitLayout({ ...layout, snapGrid: !snapEnabled }, false)}
                  title="Snap items to 10 px grid"
                >
                  <Grid size={13} /> Snap
                </button>

                <div className="filter-pills" title="All cards size">
                  {[
                    { label: 'S', val: 0.85 },
                    { label: 'M', val: 1 },
                    { label: 'L', val: 1.2 },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      className={`pill-btn ${globalCardScale === opt.val ? 'active' : ''}`}
                      onClick={() => commitLayout({ ...layout, cardScale: opt.val }, false)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setColorsOpen(true)}
                  title="Customize department signal colours"
                >
                  <Palette size={13} /> Signal colours
                </button>

                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={handleAutoArrange}
                  title="Auto-arrange and unhide all cards"
                >
                  <LayoutGrid size={13} /> Auto-arrange
                </button>

                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={onSaveTemplateFromMap}
                  title="Save current racks, zones & cables as a template"
                >
                  <Save size={13} /> Save template
                </button>

                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                  title="Undo (Ctrl+Z)"
                >
                  <Undo2 size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={redoStack.length === 0}
                  onClick={handleRedo}
                  title="Redo (Ctrl+Shift+Z)"
                >
                  <Redo2 size={13} />
                </button>
                {(multiSel.length > 0 || (sel && sel.kind !== 'port')) && (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={deleteSelection}
                    title="Delete / hide selected"
                  >
                    <Trash2 size={13} />
                  </button>
                )}

                {snmpMsg && (
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{snmpMsg}</span>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* Body: Left Hardware Library + Canvas + Live Device Drawer / Side Panel */}
      <div className="map-body">
        {editing && !snapshot.showMode && (
          <HardwareLibrary
            onAddZone={(name) => addZone(name)}
            onAddRack={(sz) => addRack(sz)}
            onAddLabel={() => addLabel()}
            onAddSwitchModel={(modelId) => addUnitToSelectedOrFirstRack('switch', modelId)}
            onAddRackUnit={(type) => addUnitToSelectedOrFirstRack(type)}
            onPickCardIcon={(kind) => {
              if (sel?.kind === 'card') {
                handleApplyIconToCard(sel.id, kind);
              }
            }}
            onFindSwitches={() => void handleAutoFindSwitches()}
            snmpCommunity={snmpCommunity}
            onChangeSnmpCommunity={setSnmpCommunity}
            snmpBusy={snmpBusy}
            onAddPlannedDevice={handleAddPlannedDevice}
            bg={layout.bg}
            onPickBg={() => void handlePickFloorplan()}
            onUpdateBg={(patch: Partial<FloorplanBackground>) =>
              layout.bg && commitLayout({ ...layout, bg: { ...layout.bg, ...patch } }, false)
            }
            onClearBg={() => commitLayout({ ...layout, bg: null })}
          />
        )}

        <div className="map-col">
          <div
            ref={viewportRef}
            className={`map-viewport ${spaceDown ? 'pan-cursor' : cableMode || dragWiring ? 'wire-cursor' : ''}`}
            onMouseDown={handleCanvasMouseDown}
            onContextMenu={(e) => {
              if (cableMode || cableStart || dragWiring) {
                e.preventDefault();
                cancelWiring();
              }
            }}
            onDoubleClick={(e) => {
              if (!editing) return;
              const w = screenToWorld(e.clientX, e.clientY);
              addLabel(w.x, w.y);
            }}
          >
            <div
              ref={mapWorldRef}
              className="map-pan"
              style={{
                transform: `translate(${Math.round(pan.x)}px, ${Math.round(pan.y)}px)`,
              }}
            >
              <div
                className="map-world"
                style={{
                  zoom,
                  ['--dw' as string]: `${Math.min(6.5, Math.max(4, 3.6 / zoom)).toFixed(1)}px`,
                }}
              >
              {/* Floorplan Background */}
              {layout.bg && (
                <img
                  src={layout.bg.dataUrl}
                  alt="Venue floorplan"
                  className="map-bg-img"
                  style={{
                    left: layout.bg.x,
                    top: layout.bg.y,
                    opacity: layout.bg.opacity,
                    transform: `scale(${layout.bg.scale})`,
                    transformOrigin: '0 0',
                  }}
                />
              )}

              {/* Zones */}
              {layout.zones.map((z) => {
                const isSel = (sel?.kind === 'zone' && sel.id === z.id) || isMultiSelected('zone', z.id);
                const isRenamingThis = renaming?.kind === 'zone' && renaming.id === z.id;
                return (
                  <div
                    key={z.id}
                    className={`map-zone ${isSel ? 'selected' : ''}`}
                    style={{
                      left: z.x,
                      top: z.y,
                      width: z.w,
                      height: z.h,
                      borderColor: z.color,
                      background: `${z.color}14`,
                    }}
                    onMouseDown={(e) => beginItemsDrag(e, { kind: 'zone', id: z.id })}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (editing) setRenaming({ kind: 'zone', id: z.id, draft: z.name });
                    }}
                  >
                    <div className="map-zone-head" style={{ color: z.color }}>
                      {isRenamingThis ? (
                        <input
                          type="text"
                          className="inline-canvas-input"
                          value={renaming.draft}
                          autoFocus
                          onClick={(e) => e.stopPropagation()}
                          onMouseDown={(e) => e.stopPropagation()}
                          onChange={(e) => setRenaming({ ...renaming, draft: e.target.value })}
                          onBlur={commitInlineRename}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitInlineRename();
                            else if (e.key === 'Escape') {
                              e.preventDefault();
                              setRenaming(null);
                            }
                          }}
                        />
                      ) : (
                        <span>{z.name}</span>
                      )}
                    </div>
                    {editing && (
                      <div
                        className="zone-resize"
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          dragRef.current = {
                            type: 'zoneResize',
                            zoneId: z.id,
                            startClientX: e.clientX,
                            startClientY: e.clientY,
                            origPanX: pan.x,
                            origPanY: pan.y,
                            origW: z.w,
                            origH: z.h,
                            items: [],
                            startLayout: layout,
                            latestLayout: layout,
                            moved: false,
                          };
                        }}
                      />
                    )}
                  </div>
                );
              })}

              {/* Cable Hit Layer (behind racks & cards so wires never steal switch-port clicks) */}
              <svg className="map-svg-hit" width={svgSize.w} height={svgSize.h}>
                {cableRenderData.manual.map(({ cable: c, geom }) => (
                  <path
                    key={`hit-${c.id}`}
                    d={geom.d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={14}
                    style={{ cursor: 'pointer', pointerEvents: 'stroke' }}
                    onMouseEnter={() => setHoveredId(c.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSel({ kind: 'cable', id: c.id });
                    }}
                  />
                ))}
                {cableRenderData.auto.map(({ edge, geom }) => (
                  <path
                    key={`hit-${edge.id}`}
                    d={geom.d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={12}
                    style={{ cursor: 'pointer', pointerEvents: 'stroke' }}
                    onMouseEnter={() => setHoveredId(edge.id)}
                    onMouseLeave={() => setHoveredId(null)}
                  />
                ))}
              </svg>

              {/* 19-Inch Racks */}
              {layout.racks.map((rack) => (
                <RackFaceplate
                  key={rack.id}
                  rack={rack}
                  editing={editing}
                  cableMode={cableMode || dragWiring}
                  isRackSelected={
                    (sel?.kind === 'rack' && sel.id === rack.id) || isMultiSelected('rack', rack.id)
                  }
                  selectedUnitId={
                    sel?.kind === 'unit' && sel.rackId === rack.id ? sel.unitId : null
                  }
                  selectedPort={
                    sel?.kind === 'port' && sel.rackId === rack.id
                      ? { unitId: sel.unitId, portNum: sel.portNum }
                      : null
                  }
                  switchStateByIp={switchStateByIp}
                  deviceByIp={deviceByIp}
                  adapterOffline={Boolean(snapshot.adapterOffline)}
                  isRenaming={renaming?.kind === 'rack' && renaming.id === rack.id}
                  renameDraft={renaming?.kind === 'rack' && renaming.id === rack.id ? renaming.draft : ''}
                  onChangeRenameDraft={(val) =>
                    renaming && setRenaming({ ...renaming, draft: val })
                  }
                  onCommitRename={commitInlineRename}
                  onCancelRename={() => setRenaming(null)}
                  onStartRename={() =>
                    editing && setRenaming({ kind: 'rack', id: rack.id, draft: rack.name })
                  }
                  onRackMouseDown={(e) => {
                    if (cableMode) {
                      handleWireEndpointClick(e, rack.id);
                      return;
                    }
                    beginItemsDrag(e, { kind: 'rack', id: rack.id });
                  }}
                  onSelectUnit={(e, unitId) => {
                    if (dragWiring) {
                      handleWireEndpointDrop(e, unitId);
                      return;
                    }
                    setMultiSel([]);
                    setSel({ kind: 'unit', rackId: rack.id, unitId });
                  }}
                  onSelectPort={(e, unitId, portNum) => {
                    if (dragWiring) {
                      handleWireEndpointDrop(e, unitId, portNum);
                      return;
                    }
                    setMultiSel([]);
                    setSel({ kind: 'port', rackId: rack.id, unitId, portNum });
                  }}
                  onHoverEntity={setHoveredId}
                  onWireEndpointClick={handleWireEndpointClick}
                  onWireEndpointDrop={handleWireEndpointDrop}
                />
              ))}

              {/* Visual SVG Signal Lines (classic schematic curves, pointer-events: none so rack ports stay unobstructed) */}
              <svg className="map-svg" width={svgSize.w} height={svgSize.h}>
                {cableRenderData.manual.map(({ cable: c, geom, health, isSel, isIncident }) => {
                  const isBad = health === 'bad';
                  const isWarn = health === 'warn';
                  const baseCol = isWarn ? '#F2B24B' : c.color;
                  const dimOthers = activeHighlightId !== null && !isIncident && !isBad;
                  const baseOp = dimOthers
                    ? 0.14
                    : isSel || isIncident
                      ? 0.9
                      : health === 'idle'
                        ? 0.45
                        : 0.3;

                  return (
                    <g key={c.id} className={isBad ? 'cable-bad' : undefined}>
                      {isBad ? (
                        <>
                          <path
                            d={geom.d}
                            fill="none"
                            stroke="#FF5C7A"
                            strokeOpacity={dimOthers ? 0.3 : 1}
                            strokeWidth={isSel || isIncident ? 4 : 2.5}
                            strokeDasharray="6 6"
                          />
                          <circle
                            cx={geom.mid.x}
                            cy={geom.mid.y}
                            r={10}
                            fill="#2A161C"
                            stroke="#FF5C7A"
                            strokeWidth={2}
                          />
                          <path
                            d={`M${geom.mid.x - 4} ${geom.mid.y - 4}l8 8M${geom.mid.x + 4} ${geom.mid.y - 4}l-8 8`}
                            stroke="#FF5C7A"
                            strokeWidth={2.2}
                            strokeLinecap="round"
                          />
                        </>
                      ) : (
                        <>
                          <path
                            d={geom.d}
                            fill="none"
                            stroke={baseCol}
                            strokeOpacity={baseOp}
                            strokeWidth={isSel || isIncident ? 4.5 : c.signal === 'network' ? 3 : 2.5}
                            strokeDasharray={c.signal === 'dmx' && health === 'idle' ? '2 5' : undefined}
                          />
                          {(health === 'ok' || health === 'warn') && (
                            <path
                              d={geom.d}
                              fill="none"
                              stroke={baseCol}
                              strokeOpacity={dimOthers ? 0.16 : 1}
                              className={c.signal === 'network' ? 'map-flow slow' : 'map-flow'}
                            />
                          )}
                        </>
                      )}
                    </g>
                  );
                })}

                {cableRenderData.auto.map(({ edge, geom, isIncident }) => {
                  const isBroken = !edge.active;
                  const dimOthers = activeHighlightId !== null && !isIncident && !isBroken;
                  return (
                    <g key={edge.id}>
                      {isBroken ? (
                        <>
                          <path
                            d={geom.d}
                            fill="none"
                            stroke="#FF5C7A"
                            strokeOpacity={dimOthers ? 0.25 : 0.95}
                            strokeWidth={2.5}
                            strokeDasharray="6 6"
                          />
                          <circle
                            cx={geom.mid.x}
                            cy={geom.mid.y}
                            r={10}
                            fill="#2A161C"
                            stroke="#FF5C7A"
                            strokeWidth={2}
                          />
                          <path
                            d={`M${geom.mid.x - 4} ${geom.mid.y - 4}l8 8M${geom.mid.x + 4} ${geom.mid.y - 4}l-8 8`}
                            stroke="#FF5C7A"
                            strokeWidth={2.2}
                            strokeLinecap="round"
                          />
                        </>
                      ) : (
                        <>
                          <path
                            d={geom.d}
                            fill="none"
                            stroke={edge.color}
                            strokeOpacity={dimOthers ? 0.12 : isIncident ? 0.85 : 0.3}
                            strokeWidth={isIncident ? 3.5 : 2.5}
                          />
                          <path
                            d={geom.d}
                            fill="none"
                            stroke={edge.color}
                            strokeOpacity={dimOthers ? 0.14 : 1}
                            className={
                              edge.kind === 'snmp' || edge.label === 'Dante Clock'
                                ? 'map-flow slow'
                                : 'map-flow'
                            }
                          />
                        </>
                      )}
                    </g>
                  );
                })}

                {cableStart && cursorWorld && (() => {
                  const bFrom = getEndpointBounds(cableStart.id, layout, cards);
                  if (!bFrom) return null;
                  const goRight = cursorWorld.x >= bFrom.x + bFrom.w / 2;
                  const x0 = goRight ? bFrom.x + bFrom.w : bFrom.x;
                  const y0 = bFrom.y + bFrom.h / 2;
                  const dir = goRight ? 1 : -1;
                  const sigDef = CABLE_SIGNALS.find((s) => s.id === cableSignal) || CABLE_SIGNALS[0];
                  const path = `M${x0} ${y0} C ${x0 + dir * 60} ${y0}, ${cursorWorld.x - dir * 60} ${cursorWorld.y}, ${cursorWorld.x} ${cursorWorld.y}`;
                  return (
                    <>
                      <path
                        d={path}
                        fill="none"
                        stroke={sigDef.color}
                        strokeWidth={3}
                        strokeDasharray="6 5"
                      />
                      <circle cx={cursorWorld.x} cy={cursorWorld.y} r={4.5} fill={sigDef.color} />
                    </>
                  );
                })()}
              </svg>

              {/* Cable Labels & Freeform Map Labels */}
              {cableRenderData.manual.map(({ cable: c, geom, health, isSel, displayLabel, showLabel, labelY }) =>
                showLabel ? (
                  <div
                    key={`clbl-${c.id}`}
                    className={`cable-lbl ${health === 'bad' ? 'bad' : ''} ${isSel ? 'on' : ''} ${
                      editing ? 'clickable' : ''
                    }`}
                    style={{
                      left: geom.mid.x,
                      top: labelY,
                      color: health === 'bad' ? undefined : health === 'warn' ? '#F2B24B' : c.color,
                    }}
                    onMouseEnter={() => setHoveredId(c.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      setSel({ kind: 'cable', id: c.id });
                    }}
                  >
                    {displayLabel}
                  </div>
                ) : null,
              )}

              {cableRenderData.auto.map(({ edge, geom, displayLabel, showLabel, labelY }) =>
                showLabel ? (
                  <div
                    key={`elbl-${edge.id}`}
                    className={`cable-lbl ${!edge.active ? 'bad' : ''}`}
                    style={{
                      left: geom.mid.x,
                      top: labelY,
                      color: !edge.active ? undefined : edge.color,
                    }}
                  >
                    {displayLabel}
                  </div>
                ) : null,
              )}

              {layout.labels.map((lbl) => {
                const isSel =
                  (sel?.kind === 'label' && sel.id === lbl.id) || isMultiSelected('label', lbl.id);
                const isRenamingThis = renaming?.kind === 'label' && renaming.id === lbl.id;
                const fontMap = { s: 13, m: 16, l: 22, xl: 30 };
                return (
                  <div
                    key={lbl.id}
                    className={`map-label ${isSel ? 'selected' : ''}`}
                    style={{
                      left: lbl.x,
                      top: lbl.y,
                      fontSize: fontMap[lbl.size],
                      color: lbl.color,
                    }}
                    onMouseDown={(e) => beginItemsDrag(e, { kind: 'label', id: lbl.id })}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (editing) setRenaming({ kind: 'label', id: lbl.id, draft: lbl.text });
                    }}
                  >
                    {isRenamingThis ? (
                      <input
                        type="text"
                        className="inline-canvas-input"
                        value={renaming.draft}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onChange={(e) => setRenaming({ ...renaming, draft: e.target.value })}
                        onBlur={commitInlineRename}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitInlineRename();
                          else if (e.key === 'Escape') {
                            e.preventDefault();
                            setRenaming(null);
                          }
                        }}
                      />
                    ) : (
                      lbl.text
                    )}
                  </div>
                );
              })}

              {/* Device Cards */}
              {cards.map((c) => {
                const pos = layout.cards[c.id] || { x: 40, y: 40 };
                const dim = cardDimensions(c.id, layout, c.dmxPorts?.length || 0);
                const accent = pos.color || deptColors[c.dept];
                const iconKind = pos.icon || c.kind;
                const isSel =
                  (sel?.kind === 'card' && sel.id === c.id) || isMultiSelected('card', c.id);
                const isRenamingThis = renaming?.kind === 'card' && renaming.id === c.id;
                const displayName = layout.deviceLabels?.[c.id] || pos.customName || c.name;

                const isFilteredOut =
                  deptFilter === 'issues'
                    ? c.statusSeverity === 'ok' && !c.offline
                    : deptFilter !== null && c.dept !== deptFilter;

                return (
                  <div
                    key={c.id}
                    className={`map-card sev-${c.statusSeverity} ${c.offline ? 'blink-border' : ''} ${
                      c.device?.watched ? 'is-pinned' : ''
                    } ${isSel ? 'selected' : ''} ${isFilteredOut ? 'is-filtered-dim' : ''}`}
                    style={{
                      left: pos.x,
                      top: pos.y,
                      width: dim.w,
                      height: dim.h,
                    }}
                    onMouseEnter={() => setHoveredId(c.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onDragOver={(e) => {
                      if (editing && e.dataTransfer.types.includes('text/sm-icon')) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'copy';
                      }
                    }}
                    onDrop={(e) => {
                      if (!editing) return;
                      const dropped = e.dataTransfer.getData('text/sm-icon') as DeviceKind;
                      if (dropped) {
                        e.preventDefault();
                        handleApplyIconToCard(c.id, dropped);
                      }
                    }}
                    onMouseUp={(e) => handleWireEndpointDrop(e, c.id)}
                    onMouseDown={(e) => {
                      if (cableMode) {
                        handleWireEndpointClick(e, c.id);
                        return;
                      }
                      if (editing) {
                        beginItemsDrag(e, { kind: 'card', id: c.id });
                      } else {
                        e.stopPropagation();
                        setMultiSel([]);
                        setSel({ kind: 'card', id: c.id });
                      }
                    }}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (editing && !c.isSelf && !c.isVirtual) {
                        setRenaming({ kind: 'card', id: c.id, draft: displayName });
                      }
                    }}
                  >
                    <div className="map-card-top">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                        {pos.photo ? (
                          <img src={pos.photo} alt="" className="card-thumb" />
                        ) : (
                          <span
                            className="card-icon-badge"
                            style={{ background: `${accent}18`, borderColor: `${accent}40` }}
                          >
                            <DeviceIcon kind={iconKind} size={14} color={accent} />
                          </span>
                        )}
                        {isRenamingThis ? (
                          <input
                            type="text"
                            className="inline-canvas-input"
                            value={renaming.draft}
                            autoFocus
                            onClick={(e) => e.stopPropagation()}
                            onMouseDown={(e) => e.stopPropagation()}
                            onChange={(e) => setRenaming({ ...renaming, draft: e.target.value })}
                            onBlur={commitInlineRename}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commitInlineRename();
                              else if (e.key === 'Escape') {
                                e.preventDefault();
                                setRenaming(null);
                              }
                            }}
                          />
                        ) : (
                          <span className="map-card-name" title={displayName}>
                            {displayName}
                          </span>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
                        {c.device?.watched && (
                          <span className="card-pin-badge" title="Pinned critical device">
                            <Pin size={10} />
                          </span>
                        )}
                        <span className={`dot ${c.statusSeverity}`} />
                      </div>
                    </div>

                    <div className="map-card-sub" title={c.sub}>
                      {c.sub}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <span className={`map-card-status status-${c.statusSeverity}`}>
                        {c.liveArtTc ? (
                          <>
                            {c.liveArtTc.prefix}
                            <LiveTimecodeText
                              source={{ kind: 'arttc', src: c.liveArtTc.src }}
                              includeFps={c.liveArtTc.includeFps}
                              fallback={c.liveArtTc.fallbackTc}
                              className="mono"
                            />
                          </>
                        ) : c.id.startsWith('arttc:') && c.statusSeverity === 'ok' ? (
                          <LiveTimecodeText
                            source={{ kind: 'arttc', src: c.id.slice(6) }}
                            includeFps
                            fallback={c.statusText}
                            className="mono"
                          />
                        ) : c.id.startsWith('midi:') && c.statusSeverity !== 'info' ? (
                          <LiveTimecodeText
                            source={{ kind: 'mtc', name: c.id.slice(5) }}
                            includeFps
                            fallback={c.statusText}
                            className="mono"
                          />
                        ) : c.id === 'ltc:audio' && snapshot.timecode.ltc?.running ? (
                          <LiveTimecodeText
                            source={{ kind: 'ltc' }}
                            includeFps
                            fallback={c.statusText}
                            className="mono"
                          />
                        ) : (
                          c.statusText
                        )}
                      </span>
                      {c.subnetText && (
                        <span className="badge badge-warn" style={{ fontSize: 9, padding: '1px 5px' }}>
                          {c.subnetText}
                        </span>
                      )}
                    </div>

                    {c.dmxPorts && c.dmxPorts.length > 0 && (() => {
                      const hasOverflow = c.dmxPorts.length > 8;
                      const visiblePorts = hasOverflow ? c.dmxPorts.slice(0, 7) : c.dmxPorts;
                      return (
                        <div className="port-tray">
                          {visiblePorts.map((p) => {
                            const dirClass = p.direction === 'in' ? 'dir-in' : 'dir-out';
                            const stateClass = p.dropped
                              ? 'drop'
                              : p.merging
                                ? 'merge'
                                : p.active
                                  ? 'active'
                                  : 'idle';
                            const titleDir =
                              p.direction === 'in'
                                ? ' (DMX Input)'
                                : p.direction === 'bidir'
                                  ? ' (Bidirectional)'
                                  : '';
                            const titleState = p.dropped
                              ? ' (DMX output dropped)'
                              : p.merging
                                ? ' (Merging)'
                                : p.active
                                  ? p.direction === 'in'
                                    ? ' (Input active)'
                                    : ' (Active)'
                                  : ' (Idle)';
                            return (
                              <div
                                key={p.port}
                                className={`port-tray-cell ${dirClass} ${stateClass}`}
                                title={`Port ${p.port}${titleDir}: Universe ${p.universe}${titleState}`}
                              >
                                <div className="p-top">
                                  <span className="p-num">P{p.port}</span>
                                  {p.direction === 'in' && <span className="p-dir-in">IN</span>}
                                </div>
                                <span className="p-uni">U{p.universe}</span>
                                <span className="p-bar" />
                              </div>
                            );
                          })}
                          {hasOverflow && (
                            <div
                              className="port-tray-cell idle"
                              title={`${c.dmxPorts.length - 7} more ports (click card)`}
                            >
                              <div className="p-top">
                                <span className="p-num">MORE</span>
                              </div>
                              <span className="p-uni">+{c.dmxPorts.length - 7}</span>
                              <span className="p-bar" />
                            </div>
                          )}
                        </div>
                      );
                    })()}

                    {(editing || cableMode) && (
                      <>
                        <button
                          type="button"
                          className="wire-handle left"
                          title="Drag or click to wire cable"
                          onMouseDown={(e) => handleWireEndpointClick(e, c.id)}
                          onMouseUp={(e) => handleWireEndpointDrop(e, c.id)}
                        />
                        <button
                          type="button"
                          className="wire-handle right"
                          title="Drag or click to wire cable"
                          onMouseDown={(e) => handleWireEndpointClick(e, c.id)}
                          onMouseUp={(e) => handleWireEndpointDrop(e, c.id)}
                        />
                      </>
                    )}
                  </div>
                );
              })}

              {marquee && (
                <div
                  className="marquee-box"
                  style={{
                    left: Math.min(marquee.x1, marquee.x2),
                    top: Math.min(marquee.y1, marquee.y2),
                    width: Math.abs(marquee.x2 - marquee.x1),
                    height: Math.abs(marquee.y2 - marquee.y1),
                  }}
                />
              )}
              </div>
            </div>

            {cards.length <= 1 &&
              layout.racks.length === 0 &&
              layout.zones.length === 0 &&
              !editing &&
              !snapshot.showMode &&
              !onboardingDismissed && (
                <div className="map-empty-onboarding" onMouseDown={(e) => e.stopPropagation()}>
                  <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>
                    Build Your Stage Signal Map
                  </div>
                  <div style={{ fontSize: 12.5, color: 'var(--text-muted)', marginBottom: 12 }}>
                    Only this computer is visible right now. Wait for show-network devices to appear, or set up racks, zones, and pre-production gear:
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => setEditing(true)}
                    >
                      <Pencil size={12} /> Enter Edit Mode
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setEditing(true);
                        addRack(8);
                      }}
                    >
                      Add 8U Rack
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setEditing(true);
                        void handleAutoFindSwitches();
                      }}
                    >
                      <Search size={12} /> Auto-Find Switches
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => setOnboardingDismissed(true)}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

            {/* Edit / Port Inspector */}
            {(editing || sel?.kind === 'port' || sel?.kind === 'cable') && (
              <InspectorPanel
                selection={sel}
                layout={layout}
                snapshot={snapshot}
                cards={allCards}
                editing={editing}
                onClose={() => setSel(null)}
                onCommitLayout={commitLayout}
                onUpdateLayoutFromLatest={commitFromLatest}
                onToggleWatch={onToggleWatch}
                onUpdateLabel={onUpdateLabel}
                onOpenWebUi={onOpenWebUi}
                onStartWireFrom={(id, port) => {
                  setCableMode(true);
                  setCableStart({ id, port });
                  setDragWiring(false);
                  setCursorWorld(null);
                }}
                onDeleteSelection={deleteSelection}
                onRemovePlannedDevice={handleRemovePlannedDevice}
              />
            )}

            {/* Floating Zoom Pill + Cable Labels Toggle */}
            <div className="zoombar" onMouseDown={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => zoomAtCenter(Math.max(0.3, Math.round((zoom - 0.15) * 100) / 100))}
                aria-label="Zoom out"
              >
                −
              </button>
              <span className="mono">{Math.round(zoom * 100)}%</span>
              <button
                type="button"
                onClick={() => zoomAtCenter(Math.min(2.4, Math.round((zoom + 0.15) * 100) / 100))}
                aria-label="Zoom in"
              >
                +
              </button>
              <button type="button" onClick={fitView}>
                Fit
              </button>
              <span className="zsep" />
              <button
                type="button"
                className={autoWiresHoverOnly ? 'active' : ''}
                onClick={() => setAutoWiresHoverOnly((v) => !v)}
                title="Show all SNMP/Protocol auto-wires, or show only on hover/selection"
              >
                Auto: {autoWiresHoverOnly ? 'Hover' : 'All'}
              </button>
              <button
                type="button"
                className={cableLabelsMode === 'all' ? 'active' : ''}
                onClick={() =>
                  commitLayout(
                    {
                      ...layout,
                      cableLabels: cableLabelsMode === 'all' ? 'issues' : 'all',
                    },
                    false,
                  )
                }
                title="Show labels on every cable, or only on issues & hovered wires"
              >
                Labels: {cableLabelsMode === 'all' ? 'All' : 'Issues'}
              </button>
            </div>
          </div>

          {/* Map Footer: Legend & Hints */}
          {!snapshot.showMode && (
            <div className="map-foot">
              <div className="legend">
                {(['lighting', 'sound', 'video', 'timecode', 'network'] as Department[]).map((d) => (
                  <button
                    key={d}
                    type="button"
                    className={`legend-filter-btn ${deptFilter === d ? 'active' : ''}`}
                    onClick={() => setDeptFilter((cur) => (cur === d ? null : d))}
                    title={`Isolate ${d} devices`}
                  >
                    <span className="legend-dot" style={{ background: deptColors[d] }} />
                    <span>{d}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className={`legend-filter-btn ${deptFilter === 'issues' ? 'active' : ''}`}
                  onClick={() => setDeptFilter((cur) => (cur === 'issues' ? null : 'issues'))}
                  title="Isolate devices with warnings or problems"
                >
                  <span className="legend-dot" style={{ background: '#EF4444' }} />
                  <span>Issues</span>
                </button>
                {deptFilter && (
                  <button
                    type="button"
                    className="legend-filter-btn"
                    onClick={() => setDeptFilter(null)}
                    title="Clear department filter"
                  >
                    All
                  </button>
                )}
                <span className="legend-item">
                  <span className="legend-dot" style={{ background: '#22C55E' }} />
                  <span>SNMP Link</span>
                </span>
                <span className="legend-item">
                  <span className="legend-line stopped" />
                  <span>Stopped</span>
                </span>
              </div>
              <span className="map-hint">
                {editing
                  ? 'Drag canvas to marquee-select · Drag round handles to wire · Double-click to rename'
                  : 'Click a device for details · Wheel to zoom · Drag empty space to pan'}
              </span>
            </div>
          )}
        </div>

        {/* Docked Right Side Panel: Device Details OR Alerts/Traffic/Log */}
        {selectedLiveCard ? (
          <DeviceDrawer
            card={selectedLiveCard}
            snapshot={snapshot}
            layout={layout}
            vendorOverrides={vendorOverrides}
            onClose={handleCloseDrawer}
            onToggleWatch={onToggleWatch}
            onUpdateLabel={onUpdateLabel}
            onSetVendorOverride={onSetVendorOverride}
            onOpenWebUi={onOpenWebUi}
            onRemovePlannedDevice={handleRemovePlannedDevice}
            onInspectDmx={onInspectDmx}
            onOpenTimecode={onOpenTimecode}
            onConfigureNode={onConfigureNode}
          />
        ) : (
          sideOpen && (
            <MapSidePanel
              snapshot={snapshot}
              mergedAlerts={mergedAlerts}
              dismissedAlerts={dismissedAlerts}
              onDismissAlert={handleDismissAlert}
              onRestoreAlert={handleRestoreAlert}
              onRestoreAlerts={handleRestoreAlerts}
              onFocusIp={focusIpOnMap}
              filteredEvents={filteredEvents}
              sideTab={sideTab}
              onChangeSideTab={setSideTab}
              logFilter={logFilter}
              onChangeLogFilter={setLogFilter}
              logQuery={logQuery}
              onChangeLogQuery={setLogQuery}
              gearOpen={gearOpen}
              onToggleGear={() => setGearOpen((o) => !o)}
              sidePrefs={sidePrefs}
              onUpdateSidePref={updateSidePref}
              onInspectDmx={onInspectDmx}
              onOpenTimecode={onOpenTimecode}
              onCopyLog={onCopyLog}
              onExportLog={onExportLog}
              onClearLog={onClearLog}
            />
          )
        )}
      </div>

      <MapSearchModal
        open={searchOpen}
        cards={allCards}
        layout={layout}
        onSelectHit={(hit: SearchHit) => {
          if (hit.selection?.kind === 'card' && layout.cards[hit.selection.id]?.hidden) {
            const prevCard = layout.cards[hit.selection.id];
            const { hidden: _h, ...rest } = prevCard;
            commitLayout({
              ...layout,
              cards: { ...layout.cards, [hit.selection.id]: rest },
            }, false);
          }
          setSel(hit.selection);
          setMultiSel([]);
          setSearchOpen(false);
          window.requestAnimationFrame(() => focusBox(hit.box));
        }}
        onClose={() => setSearchOpen(false)}
      />
      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <SignalColorsModal
        open={colorsOpen}
        colors={deptColors}
        onChangeColor={(dept, color) =>
          commitLayout(
            {
              ...layout,
              colors: { ...(layout.colors || {}), [dept]: color },
            },
            false,
          )
        }
        onReset={() => commitLayout({ ...layout, colors: undefined })}
        onClose={() => setColorsOpen(false)}
      />
    </div>
  );
};
