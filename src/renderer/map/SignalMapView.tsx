import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Grid,
  HelpCircle,
  LayoutGrid,
  Maximize,
  Minimize2,
  Palette,
  Pencil,
  Radio,
  Redo2,
  Save,
  Settings,
  Trash2,
  Undo2,
  Zap,
} from 'lucide-react';
import type {
  CableLayout,
  CableSignal,
  Department,
  DeviceKind,
  FloorplanBackground,
  MapLabel,
  MonitorSnapshot,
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
  cardDimensions,
  computeCablePath,
  deriveAutoEdges,
  deriveSnmpMacEdges,
  evaluateCableStatus,
  evaluateRackIssues,
  formatCableLabel,
  getEndpointBounds,
  getVisibleMapCards,
  guessSwitchModel,
  rackRect,
  resolveDeptColors,
  SWATCH_COLORS,
  SWITCH_MODELS,
} from './signalMapHelpers';
import { DeviceDrawer } from './DeviceDrawer';
import { DeviceIcon } from './DeviceIcons';
import { HardwareLibrary } from './HardwareLibrary';
import { InspectorPanel, type MapSelection } from './InspectorPanel';
import { RackFaceplate } from './RackFaceplate';
import { ShortcutsModal } from './ShortcutsModal';
import { SignalColorsModal } from './SignalColorsModal';

interface SignalMapViewProps {
  snapshot: MonitorSnapshot;
  layout: ShowLayout;
  onChangeLayout: (next: ShowLayout) => void;
  onToggleWatch: (ip: string, watched: boolean) => void;
  onUpdateLabel: (ip: string, label: string) => void;
  onSaveTemplateFromMap: () => void;
  onExitShowMode: () => void;
}

type SideTab = 'alerts' | 'traffic' | 'log';
type LogFilter = 'all' | 'warn' | 'problem';

interface SidePrefs {
  showTrafficTab: boolean;
  showLogTab: boolean;
  expandAlerts: boolean;
  trafficQuiet: boolean;
  trafficUniverses: boolean;
  logInfo: boolean;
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
  snapshot,
  layout,
  onChangeLayout,
  onToggleWatch,
  onUpdateLabel,
  onSaveTemplateFromMap,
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

  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ kind: 'card' | 'zone' | 'rack' | 'label'; id: string; draft: string } | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [colorsOpen, setColorsOpen] = useState(false);

  const [snmpBusy, setSnmpBusy] = useState(false);
  const [snmpMsg, setSnmpMsg] = useState<string | null>(null);

  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 24, y: 24 });
  const [spaceDown, setSpaceDown] = useState(false);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  const [sideOpen, setSideOpen] = useState(true);
  const [sideTab, setSideTab] = useState<SideTab>('alerts');
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [gearOpen, setGearOpen] = useState(false);
  const [sidePrefs, setSidePrefs] = useState<SidePrefs>(loadSidePrefs);

  const updateSidePref = <K extends keyof SidePrefs>(key: K, val: SidePrefs[K]) => {
    setSidePrefs((prev) => {
      const next = { ...prev, [key]: val };
      try {
        localStorage.setItem('sm.sidePrefs', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const snapEnabled = layout.snapGrid ?? true;
  const globalCardScale = layout.cardScale || 1;
  const cableLabelsMode = layout.cableLabels || 'issues';
  const deptColors = useMemo(() => resolveDeptColors(layout), [layout]);

  const snapCoord = useCallback(
    (v: number) => (snapEnabled ? Math.round(v / 10) * 10 : Math.round(v)),
    [snapEnabled],
  );

  const allCards = useMemo(() => buildMapCards(snapshot), [snapshot]);
  const cards = useMemo(() => getVisibleMapCards(allCards, layout), [allCards, layout]);
  const hiddenCount = useMemo(
    () => allCards.filter((c) => Boolean(layout.cards[c.id]?.hidden)).length,
    [allCards, layout.cards],
  );

  const protocolEdges = useMemo(() => deriveAutoEdges(snapshot, cards), [snapshot, cards]);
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
  const mergedAlerts = useMemo(
    () => [...snapshot.findings, ...rackIssues],
    [rackIssues, snapshot.findings],
  );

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

  const handleUndo = useCallback(() => {
    setUndoStack((u) => {
      if (u.length === 0) return u;
      const prev = u[u.length - 1];
      setRedoStack((r) => [...r, layout]);
      onChangeLayout(prev);
      return u.slice(0, -1);
    });
  }, [layout, onChangeLayout]);

  const handleRedo = useCallback(() => {
    setRedoStack((r) => {
      if (r.length === 0) return r;
      const next = r[r.length - 1];
      setUndoStack((u) => [...u, layout]);
      onChangeLayout(next);
      return r.slice(0, -1);
    });
  }, [layout, onChangeLayout]);

  const didInitialFitRef = useRef(false);

  const fitView = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || vp.clientWidth <= 0 || vp.clientHeight <= 0) return;
    const boxes: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (const c of cards) {
      const p = layout.cards[c.id];
      if (p) {
        const dim = cardDimensions(c.id, layout, Boolean(c.dmxPorts?.length));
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
  const prevSideOpenRef = useRef(sideOpen);

  useEffect(() => {
    if (prevSideOpenRef.current === sideOpen) return undefined;
    prevSideOpenRef.current = sideOpen;
    const raf = window.requestAnimationFrame(() => fitViewRef.current());
    return () => window.cancelAnimationFrame(raf);
  }, [sideOpen]);

  useEffect(() => {
    if (snapshot.showMode) {
      setEditing(false);
      setCableMode(false);
      setCableStart(null);
      setDragWiring(false);
      setSel(null);
      setMultiSel([]);
      setSideOpen(false);
      const t = window.setTimeout(() => fitView(), 60);
      return () => window.clearTimeout(t);
    }
    return undefined;
  }, [fitView, snapshot.showMode]);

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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (e.code === 'Space') {
        e.preventDefault();
        setSpaceDown(true);
        return;
      }

      if (e.key === '?' || (e.shiftKey && e.key === '/')) {
        setShortcutsOpen((o) => !o);
        return;
      }

      if (e.key === 'Escape') {
        setShortcutsOpen(false);
        setColorsOpen(false);
        setGearOpen(false);
        setCableMode(false);
        setCableStart(null);
        setDragWiring(false);
        setSel(null);
        setMultiSel([]);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        fitView();
        return;
      }

      if (!editing) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        deleteSelection();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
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
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') {
        if (clipboard) {
          e.preventDefault();
          pasteClipboardData(clipboard, 30);
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const data = buildClipboardFromSelection();
        if (data) pasteClipboardData(data, 30);
      } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        e.preventDefault();
        const step = e.shiftKey ? 50 : 10;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        nudgeSelection(dx, dy);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceDown(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    buildClipboardFromSelection,
    cards,
    clipboard,
    deleteSelection,
    editing,
    fitView,
    handleRedo,
    handleUndo,
    layout.labels,
    layout.racks,
    layout.zones,
    nudgeSelection,
    pasteClipboardData,
  ]);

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

  const handleWheel = (e: React.WheelEvent) => {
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
    latestLayout: ShowLayout;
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

    setUndoStack((u) => [...u.slice(-29), layout]);
    setRedoStack([]);
    dragRef.current = {
      type: 'items',
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPanX: pan.x,
      origPanY: pan.y,
      items,
      latestLayout: layout,
    };
  };

  const handleCanvasMouseDown = (e: React.MouseEvent) => {
    setGearOpen(false);
    if (cableMode && cableStart) {
      setCableStart(null);
      setDragWiring(false);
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
      latestLayout: layout,
    };
  };

  useEffect(() => {
    let rafId: number | null = null;
    let pendingMove: { clientX: number; clientY: number } | null = null;

    const applyMove = (clientX: number, clientY: number) => {
      if ((cableMode || dragWiring) && cableStart) {
        setCursorWorld(screenToWorld(clientX, clientY));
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
        const cur = screenToWorld(clientX, clientY);
        const start = screenToWorld(d.startClientX, d.startClientY);
        setMarquee({ x1: start.x, y1: start.y, x2: cur.x, y2: cur.y });
        return;
      }

      const worldDx = dx / zoom;
      const worldDy = dy / zoom;
      let next = d.latestLayout;

      if (d.type === 'zoneResize' && d.zoneId) {
        next = {
          ...next,
          zones: next.zones.map((z) =>
            z.id === d.zoneId
              ? {
                  ...z,
                  w: Math.max(180, snapCoord((d.origW || 320) + worldDx)),
                  h: Math.max(120, snapCoord((d.origH || 220) + worldDy)),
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
          const nx = snapCoord(it.origX + worldDx);
          const ny = snapCoord(it.origY + worldDy);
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
      onChangeLayout(next);
    };

    const flushMove = () => {
      rafId = null;
      const pt = pendingMove;
      pendingMove = null;
      if (pt) applyMove(pt.clientX, pt.clientY);
    };

    const onMove = (e: MouseEvent) => {
      pendingMove = { clientX: e.clientX, clientY: e.clientY };
      if (rafId === null) {
        rafId = window.requestAnimationFrame(flushMove);
      }
    };

    const onUp = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (pendingMove) {
        const pt = pendingMove;
        pendingMove = null;
        applyMove(pt.clientX, pt.clientY);
      }

      if (dragWiring) {
        setDragWiring(false);
        setCableStart(null);
      }

      const d = dragRef.current;
      if (d?.type === 'pan' && d.latestPanX !== undefined && d.latestPanY !== undefined) {
        setPan({ x: d.latestPanX, y: d.latestPanY });
      }
      if (d?.type === 'marquee') {
        setMarquee((box) => {
          if (box) {
            const minX = Math.min(box.x1, box.x2);
            const maxX = Math.max(box.x1, box.x2);
            const minY = Math.min(box.y1, box.y2);
            const maxY = Math.max(box.y1, box.y2);
            if (maxX - minX > 8 && maxY - minY > 8) {
              const hits = (r: { x: number; y: number; w: number; h: number }) =>
                r.x < maxX && r.x + r.w > minX && r.y < maxY && r.y + r.h > minY;
              const picked: MultiItemRef[] = [];
              for (const c of cards) {
                const pos = layout.cards[c.id];
                if (pos) {
                  const dim = cardDimensions(c.id, layout, Boolean(c.dmxPorts?.length));
                  if (hits({ x: pos.x, y: pos.y, w: dim.w, h: dim.h })) {
                    picked.push({ kind: 'card', id: c.id });
                  }
                }
              }
              for (const z of layout.zones) {
                if (hits({ x: z.x, y: z.y, w: z.w, h: z.h })) {
                  picked.push({ kind: 'zone', id: z.id });
                }
              }
              for (const r of layout.racks) {
                if (hits(rackRect(r))) {
                  picked.push({ kind: 'rack', id: r.id });
                }
              }
              for (const l of layout.labels) {
                if (hits({ x: l.x, y: l.y, w: 120, h: 30 })) {
                  picked.push({ kind: 'label', id: l.id });
                }
              }
              setMultiSel(picked);
            }
          }
          return null;
        });
      }
      dragRef.current = null;
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [cableMode, cableStart, cards, dragWiring, layout, onChangeLayout, screenToWorld, snapCoord, zoom]);

  const finishWireTo = (targetId: string, portNum?: number) => {
    if (!cableStart) return;
    if (cableStart.id === targetId && cableStart.port === portNum) {
      setCableStart(null);
      setDragWiring(false);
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
    setCableStart(null);
    setDragWiring(false);
    setSel({ kind: 'cable', id: newCable.id });
  };

  const handleWireEndpointClick = (e: React.MouseEvent, targetId: string, portNum?: number) => {
    e.stopPropagation();
    if (!editing && !cableMode) return;

    if (!cableStart) {
      setCableStart({ id: targetId, port: portNum });
      setDragWiring(true);
      setCursorWorld(screenToWorld(e.clientX, e.clientY));
      return;
    }

    finishWireTo(targetId, portNum);
  };

  const handleWireEndpointDrop = (e: React.MouseEvent, targetId: string, portNum?: number) => {
    if (dragWiring && cableStart) {
      e.stopPropagation();
      finishWireTo(targetId, portNum);
    }
  };

  const addZone = (presetName?: string) => {
    const z: ZoneLayout = {
      id: nextUid('zone'),
      name: presetName || `Zone ${layout.zones.length + 1}`,
      x: 40 + layout.zones.length * 30,
      y: 40 + layout.zones.length * 30,
      w: 380,
      h: 280,
      color: SWATCH_COLORS[layout.zones.length % SWATCH_COLORS.length],
    };
    commitLayout({ ...layout, zones: [...layout.zones, z] });
    setSel({ kind: 'zone', id: z.id });
  };

  const addRack = (size = 8) => {
    const r: RackLayout = {
      id: nextUid('rack'),
      name: `Rack ${layout.racks.length + 1}`,
      x: 700 + layout.racks.length * 40,
      y: 40,
      size,
      units: [],
    };
    commitLayout({ ...layout, racks: [...layout.racks, r] });
    setSel({ kind: 'rack', id: r.id });
  };

  const addLabel = (x = 120, y = 24) => {
    const lbl: MapLabel = {
      id: nextUid('lbl'),
      x: snapCoord(x),
      y: snapCoord(y),
      text: 'FOH Area',
      size: 'l',
      color: '#EEF2F8',
    };
    commitLayout({ ...layout, labels: [...layout.labels, lbl] });
    setSel({ kind: 'label', id: lbl.id });
  };

  const ensureTargetRackId = (current: ShowLayout): { rackId: string; nextLayout: ShowLayout } => {
    if (sel?.kind === 'rack') return { rackId: sel.id, nextLayout: current };
    if (sel?.kind === 'unit' || sel?.kind === 'port') {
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
    const nextCards: ShowLayout['cards'] = {};
    for (const [id, c] of Object.entries(layout.cards)) {
      const { x: _x, y: _y, hidden: _h, ...rest } = c;
      if (Object.keys(rest).length > 0) {
        nextCards[id] = { ...rest, x: 0, y: 0 };
        delete (nextCards[id] as Partial<typeof rest & { x: number; y: number }>).x;
        delete (nextCards[id] as Partial<typeof rest & { x: number; y: number }>).y;
      }
    }
    // Cleanly reset card positions and unhide all cards
    const cleared: ShowLayout = { ...layout, cards: {} };
    const placed = autoPlaceMissingCards(
      allCards.filter((c) => !layout.racks.some((r) => r.units.some((u) => u.linkedIp === c.id))),
      cleared,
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
      }
    }
    commitLayout({ ...layout, cards: mergedCards });
  };

  const handleAutoFindSwitches = async () => {
    setSnmpBusy(true);
    setSnmpMsg('Sweeping subnet for SNMP switches...');
    try {
      const found = await window.stageMonitor.sweepSnmp();
      if (found.length === 0) {
        setSnmpMsg('No SNMP switches answered ("public" or "Public").');
        return;
      }
      const { rackId, nextLayout } = ensureTargetRackId(layout);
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
          community: sw.community || 'public',
        });
      }
      if (added.length > 0) {
        commitLayout({
          ...nextLayout,
          racks: nextLayout.racks.map((r) =>
            r.id === rackId
              ? { ...r, size: Math.max(r.size, r.units.length + added.length), units: [...r.units, ...added] }
              : r,
          ),
        });
        setSnmpMsg(`Added ${added.length} switch(es) to rack.`);
      } else {
        setSnmpMsg(`Found ${found.length} switch(es), all already linked.`);
      }
    } finally {
      setSnmpBusy(false);
    }
  };

  const handlePickFloorplan = async () => {
    const res = await window.stageMonitor.pickImage();
    if (!res) return;
    if (res.error) {
      setSnmpMsg(res.error);
      return;
    }
    if (res.dataUrl) {
      commitLayout({
        ...layout,
        bg: {
          dataUrl: res.dataUrl,
          name: res.name,
          opacity: 0.35,
          scale: 1,
          x: 0,
          y: 0,
        },
      });
    }
  };

  const handlePickCardPhoto = async (cardId: string) => {
    const res = await window.stageMonitor.pickImage();
    if (!res || res.error || !res.dataUrl) return;
    const cl = layout.cards[cardId] || { x: 40, y: 40 };
    commitLayout({
      ...layout,
      cards: { ...layout.cards, [cardId]: { ...cl, photo: res.dataUrl } },
    });
  };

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
        const cl = layout.cards[renaming.id] || { x: 40, y: 40 };
        commitLayout({ ...layout, cards: { ...layout.cards, [renaming.id]: { ...cl, customName: val } } });
        onUpdateLabel(renaming.id, val);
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

  const filteredEvents = useMemo(() => {
    const rev = [...snapshot.events].reverse();
    if (logFilter === 'problem') return rev.filter((e) => e.severity === 'problem');
    if (logFilter === 'warn') return rev.filter((e) => e.severity === 'warn' || e.severity === 'problem');
    if (!sidePrefs.logInfo) return rev.filter((e) => e.severity !== 'info');
    return rev;
  }, [logFilter, sidePrefs.logInfo, snapshot.events]);

  const handleExportLog = async () => {
    const text = snapshot.events
      .map(
        (ev) =>
          `${new Date(ev.timestamp).toISOString()} [${ev.severity.toUpperCase()}] ${ev.message}`,
      )
      .join('\n');
    await window.stageMonitor.exportLog(text);
  };

  // Top Connection Strip Chips
  const connChips = useMemo(() => {
    const catSev = (id: string) =>
      snapshot.categories.find((c) => c.id === id)?.severity || 'ok';
    const artActive = snapshot.artnetFlows.filter((f) => f.active).length;
    const sacnActive = snapshot.sacnFlows.filter((f) => f.active).length;
    const danteCount = snapshot.devices.filter((d) => d.dante).length;
    const ptpCount = snapshot.ptpClocks.filter((c) => !c.stopped).length;
    const oscActive = snapshot.oscFlows.filter((f) => f.active).length;

    const mtc = snapshot.timecode.mtc.find((m) => m.running && m.tc);
    const ltc = snapshot.timecode.ltc?.running ? snapshot.timecode.ltc : null;
    const artTc = snapshot.artTimecode.find((a) => a.age < 3000);
    const tcText = mtc
      ? `MTC ${mtc.tc}`
      : ltc
        ? `LTC ${ltc.tc}`
        : artTc
          ? `ArtTC ${artTc.tc}`
          : 'Idle';

    return [
      {
        label: 'Adapter',
        value: snapshot.iface ? `${snapshot.iface.address}/${snapshot.iface.prefix}` : 'None',
        sev: catSev('adapter'),
      },
      {
        label: 'Lighting',
        value: artActive + sacnActive > 0 ? `${artActive} Art · ${sacnActive} sACN` : 'Quiet',
        sev: catSev('lighting'),
      },
      {
        label: 'Sound',
        value: danteCount + ptpCount > 0 ? `${danteCount} Dante · ${ptpCount} PTP` : 'Quiet',
        sev: catSev('sound'),
      },
      {
        label: 'Timecode',
        value: tcText,
        sev: catSev('timecode'),
      },
      {
        label: 'Control',
        value: oscActive > 0 ? `${oscActive} OSC` : 'Quiet',
        sev: catSev('control'),
      },
      {
        label: 'Switches',
        value:
          snapshot.switches.length > 0
            ? `${snapshot.switches.filter((s) => s.ok).length}/${snapshot.switches.length} SNMP`
            : 'None',
        sev: catSev('switches'),
      },
    ];
  }, [snapshot]);

  const onlineCount = snapshot.devices.filter((d) => d.online && !d.danteOffline).length;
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

  const isMultiSelected = (kind: MultiItemRef['kind'], id: string) =>
    multiSel.some((m) => m.kind === kind && m.id === id);

  const selectedLiveCard =
    !editing && sel?.kind === 'card' ? allCards.find((c) => c.id === sel.id) || null : null;

  const cableRenderData = useMemo(() => {
    const pairCount: Record<string, number> = {};
    const lblBoxes: Array<{ x: number; y: number; w: number }> = [];
    const placeLbl = (x: number, y: number, text: string): number => {
      const w = text.length * 6.8 + 14;
      const h = 18;
      const hit = (yy: number) =>
        lblBoxes.some((b) => Math.abs(b.x - x) < (b.w + w) / 2 + 2 && Math.abs(b.y - yy) < h);
      let yy = y;
      for (let i = 1; i < 9 && hit(yy); i++) {
        yy = y + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (h + 2);
      }
      lblBoxes.push({ x, y: yy, w });
      return yy;
    };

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
        hoveredId === c.id ||
        (hoveredId !== null && (c.fromId === hoveredId || c.toId === hoveredId));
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
        ? placeLbl(geom.mid.x, geom.mid.y - (health === 'bad' ? 22 : 14), displayLabel)
        : 0;
      return [{ cable: c, geom, health, isSel, isIncident, displayLabel, showLabel, labelY }];
    });

    const auto = allAutoEdges.flatMap((edge) => {
      const bFrom = getEndpointBounds(edge.fromId, layout, cards);
      const bTo = getEndpointBounds(edge.toId, layout, cards);
      if (!bFrom || !bTo) return [];
      const pk = [edge.fromId, edge.toId].sort().join('>');
      const k = (pairCount[pk] = (pairCount[pk] || 0) + 1);
      const geom = computeCablePath(bFrom, bTo, k - 1);
      const isIncident =
        hoveredId !== null && (edge.fromId === hoveredId || edge.toId === hoveredId);
      const showLabel = isIncident || !edge.active;
      const displayLabel = !edge.active ? `${edge.label} stopped` : edge.label;
      const labelY = showLabel
        ? placeLbl(geom.mid.x, geom.mid.y - (!edge.active ? 22 : 14), displayLabel)
        : 0;
      return [{ edge, geom, isIncident, displayLabel, showLabel, labelY }];
    });

    return { manual, auto };
  }, [allAutoEdges, cableLabelsMode, cards, editing, hoveredId, layout, sel, snapshot]);

  const svgSize = useMemo(() => {
    let maxX = 800;
    let maxY = 500;
    for (const c of cards) {
      const pos = layout.cards[c.id];
      if (pos) {
        const dim = cardDimensions(c.id, layout, Boolean(c.dmxPorts?.length));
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
        <div className={`show-strip sev-${snapshot.overallSeverity}`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Radio size={18} />
            <strong style={{ fontSize: 15, letterSpacing: '0.02em' }}>
              {snapshot.overallSeverity === 'problem' || rackIssues.some((i) => i.severity === 'problem')
                ? `ALERT: ${mergedAlerts[0]?.title || 'Network Problem'}`
                : snapshot.overallSeverity === 'warn' || rackIssues.length > 0
                  ? `WARNING: ${mergedAlerts[0]?.title || 'Check Warnings'}`
                  : 'ALL SYSTEMS OK'}
            </strong>
            <span className="mono" style={{ opacity: 0.85, fontSize: 13 }}>
              {onlineCount}/{snapshot.devices.length} online
            </span>
            {activeTcText && <span className="mono show-tc-pill">{activeTcText}</span>}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => setSideOpen((v) => !v)}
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
            {connChips.map((chip) => (
              <div key={chip.label} className="conn-chip">
                <span className={`dot ${chip.sev}`} />
                <span className="conn-label">{chip.label}</span>
                <span className="mono conn-val">{chip.value}</span>
              </div>
            ))}
            {hiddenCount > 0 && (
              <button
                type="button"
                className="pill-btn"
                onClick={handleAutoArrange}
                title="Click to auto-arrange and reveal hidden cards"
              >
                {hiddenCount} hidden (Restore)
              </button>
            )}
          </div>

          <div className="map-toolbar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`btn btn-sm ${editing ? 'btn-primary' : ''}`}
                onClick={() => {
                  setEditing((v) => !v);
                  setCableMode(false);
                  setCableStart(null);
                  setDragWiring(false);
                }}
              >
                <Pencil size={13} />
                {editing ? 'Done Editing' : 'Edit Layout'}
              </button>

              {editing && (
                <>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${cableMode ? 'btn-primary' : ''}`}
                      onClick={() => {
                        setCableMode((v) => !v);
                        setCableStart(null);
                        setDragWiring(false);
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
                </>
              )}

              {snmpMsg && (
                <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>{snmpMsg}</span>
              )}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setShortcutsOpen(true)}
                title="Keyboard shortcuts (?)"
              >
                <HelpCircle size={13} />
              </button>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setSideOpen((v) => !v)}
              >
                {sideOpen ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
                Panel
              </button>
            </div>
          </div>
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
            snmpBusy={snmpBusy}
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
            className={`map-viewport ${spaceDown ? 'pan-cursor' : ''}`}
            onWheel={handleWheel}
            onMouseDown={handleCanvasMouseDown}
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
                  ['--dw' as string]: `${Math.min(14, Math.max(7, 5 / zoom)).toFixed(1)}px`,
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
                            if (e.key === 'Enter' || e.key === 'Escape') commitInlineRename();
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
                          setUndoStack((u) => [...u.slice(-29), layout]);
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
                            latestLayout: layout,
                          };
                        }}
                      />
                    )}
                  </div>
                );
              })}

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
                  isRenaming={renaming?.kind === 'rack' && renaming.id === rack.id}
                  renameDraft={renaming?.kind === 'rack' && renaming.id === rack.id ? renaming.draft : ''}
                  onChangeRenameDraft={(val) =>
                    renaming && setRenaming({ ...renaming, draft: val })
                  }
                  onCommitRename={commitInlineRename}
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

              {/* SVG Signal Lines */}
              <svg className="map-svg" width={svgSize.w} height={svgSize.h}>
                {cableRenderData.manual.map(({ cable: c, geom, health, isSel, isIncident }) => {
                  const isBad = health === 'bad';
                  const isWarn = health === 'warn';
                  const baseCol = isWarn ? '#F2B24B' : c.color;
                  const dimOthers = hoveredId !== null && !isIncident && !isBad;
                  const baseOp = dimOthers
                    ? 0.14
                    : isSel || isIncident
                      ? 0.9
                      : health === 'idle'
                        ? 0.45
                        : 0.3;

                  return (
                    <g
                      key={c.id}
                      className={isBad ? 'cable-bad' : undefined}
                      style={{ cursor: 'pointer', pointerEvents: 'stroke' }}
                      onMouseEnter={() => setHoveredId(c.id)}
                      onMouseLeave={() => setHoveredId(null)}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSel({ kind: 'cable', id: c.id });
                      }}
                    >
                      <path d={geom.d} fill="none" stroke="transparent" strokeWidth={14} />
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
                  const dimOthers = hoveredId !== null && !isIncident && !isBroken;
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
                          if (e.key === 'Enter' || e.key === 'Escape') commitInlineRename();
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
                const dim = cardDimensions(c.id, layout, Boolean(c.dmxPorts?.length));
                const accent = pos.color || deptColors[c.dept];
                const iconKind = pos.icon || c.kind;
                const isSel =
                  (sel?.kind === 'card' && sel.id === c.id) || isMultiSelected('card', c.id);
                const isRenamingThis = renaming?.kind === 'card' && renaming.id === c.id;
                const displayName = pos.customName || c.name;

                return (
                  <div
                    key={c.id}
                    className={`map-card sev-${c.statusSeverity} ${c.offline ? 'blink-border' : ''} ${
                      isSel ? 'selected' : ''
                    }`}
                    style={{
                      left: pos.x,
                      top: pos.y,
                      width: dim.w,
                      height: dim.h,
                      borderTopColor: accent,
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
                      if (editing) {
                        setRenaming({ kind: 'card', id: c.id, draft: displayName });
                      }
                    }}
                  >
                    <div className="map-card-top">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                        {pos.photo ? (
                          <img src={pos.photo} alt="" className="card-thumb" />
                        ) : (
                          <span className="card-icon-badge" style={{ background: `${accent}1f` }}>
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
                              if (e.key === 'Enter' || e.key === 'Escape') commitInlineRename();
                            }}
                          />
                        ) : (
                          <span className="map-card-name" title={displayName}>
                            {displayName}
                          </span>
                        )}
                      </div>
                      <span className={`dot ${c.statusSeverity}`} />
                    </div>

                    <div className="map-card-sub" title={c.sub}>
                      {c.sub}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                      <span className={`map-card-status status-${c.statusSeverity}`}>
                        {c.statusText}
                      </span>
                      {c.subnetText && (
                        <span className="badge badge-warn" style={{ fontSize: 9, padding: '1px 5px' }}>
                          {c.subnetText}
                        </span>
                      )}
                    </div>

                    {c.dmxPorts && (
                      <div className="dmx-port-pills">
                        {c.dmxPorts.slice(0, 4).map((p) => (
                          <span
                            key={p.port}
                            className={`dmx-pill ${p.merging ? 'merge' : p.active ? 'active' : ''}`}
                            title={`Port ${p.port}: Universe ${p.universe}${p.merging ? ' (Merging)' : ''}`}
                          >
                            P{p.port}·U{p.universe}
                          </span>
                        ))}
                      </div>
                    )}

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

            {/* Edit / Port Inspector */}
            {(editing || sel?.kind === 'port' || sel?.kind === 'cable') && (
              <InspectorPanel
                selection={sel}
                layout={layout}
                snapshot={snapshot}
                cards={cards}
                editing={editing}
                onClose={() => setSel(null)}
                onCommitLayout={commitLayout}
                onToggleWatch={onToggleWatch}
                onUpdateLabel={onUpdateLabel}
                onStartWireFrom={(id, port) => {
                  setCableMode(true);
                  setCableStart({ id, port });
                }}
                onDeleteSelection={deleteSelection}
                onPickCardPhoto={(id) => void handlePickCardPhoto(id)}
              />
            )}

            {/* Live Mode Device Drawer */}
            <DeviceDrawer
              card={selectedLiveCard}
              snapshot={snapshot}
              layout={layout}
              onClose={() => setSel(null)}
              onToggleWatch={onToggleWatch}
              onUpdateLabel={onUpdateLabel}
            />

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
                  <span key={d} className="legend-item">
                    <span className="legend-dot" style={{ background: deptColors[d] }} />
                    <span>{d}</span>
                  </span>
                ))}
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

        {/* Collapsible Right Side Panel */}
        {sideOpen && (
          <aside className="map-side">
            <div className="side-tabs">
              <button
                type="button"
                className={`side-tab ${sideTab === 'alerts' ? 'active' : ''}`}
                onClick={() => setSideTab('alerts')}
              >
                Alerts ({mergedAlerts.length})
              </button>
              {sidePrefs.showTrafficTab && (
                <button
                  type="button"
                  className={`side-tab ${sideTab === 'traffic' ? 'active' : ''}`}
                  onClick={() => setSideTab('traffic')}
                >
                  Traffic
                </button>
              )}
              {sidePrefs.showLogTab && (
                <button
                  type="button"
                  className={`side-tab ${sideTab === 'log' ? 'active' : ''}`}
                  onClick={() => setSideTab('log')}
                >
                  Log
                </button>
              )}
              <button
                type="button"
                className="side-gear-btn"
                title="Customise this panel"
                onClick={() => setGearOpen((o) => !o)}
              >
                <Settings size={13} />
              </button>
            </div>

            {gearOpen && (
              <div className="side-gear-menu">
                <div className="hw-title">Panel Preferences</div>
                <label className="chk">
                  <input
                    type="checkbox"
                    checked={sidePrefs.showTrafficTab}
                    onChange={(e) => updateSidePref('showTrafficTab', e.target.checked)}
                  />
                  Show Traffic tab
                </label>
                <label className="chk">
                  <input
                    type="checkbox"
                    checked={sidePrefs.showLogTab}
                    onChange={(e) => updateSidePref('showLogTab', e.target.checked)}
                  />
                  Show Log tab
                </label>
                <label className="chk">
                  <input
                    type="checkbox"
                    checked={sidePrefs.expandAlerts}
                    onChange={(e) => updateSidePref('expandAlerts', e.target.checked)}
                  />
                  Show remediation in alerts
                </label>
                <label className="chk">
                  <input
                    type="checkbox"
                    checked={sidePrefs.trafficQuiet}
                    onChange={(e) => updateSidePref('trafficQuiet', e.target.checked)}
                  />
                  Show quiet/idle protocols
                </label>
                <label className="chk">
                  <input
                    type="checkbox"
                    checked={sidePrefs.trafficUniverses}
                    onChange={(e) => updateSidePref('trafficUniverses', e.target.checked)}
                  />
                  Show universe list
                </label>
                <label className="chk">
                  <input
                    type="checkbox"
                    checked={sidePrefs.logInfo}
                    onChange={(e) => updateSidePref('logInfo', e.target.checked)}
                  />
                  Show info messages in log
                </label>
              </div>
            )}

            <div className="side-content">
              {sideTab === 'alerts' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {mergedAlerts.length === 0 ? (
                    <div className="panel-card" style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                      No alerts — network, cables &amp; protocols are clean.
                    </div>
                  ) : (
                    mergedAlerts.map((f) => (
                      <div key={f.id} className={`event-item sev-${f.severity}`}>
                        <div style={{ fontWeight: 600, marginBottom: 2 }}>{f.title}</div>
                        <div style={{ color: 'var(--text-muted)' }}>{f.summary}</div>
                        {sidePrefs.expandAlerts && f.remediation.length > 0 && (
                          <ul style={{ margin: '6px 0 0 16px', padding: 0, color: 'var(--text-muted)' }}>
                            {f.remediation.map((step, i) => (
                              <li key={i}>{step}</li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {sideTab === 'traffic' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {snapshot.protocols
                    .filter((pr) => sidePrefs.trafficQuiet || pr.total > 0 || pr.errors.length > 0)
                    .map((pr) => {
                      const isLive = pr.age !== null && pr.age < 3000;
                      const hasErr = pr.errors.length > 0 && !pr.listening;
                      return (
                        <div key={pr.key} className="traffic-row">
                          <div className="traffic-row-top">
                            <strong style={{ fontSize: 13 }}>{pr.key}</strong>
                            <span
                              className={`badge ${
                                hasErr
                                  ? 'badge-problem'
                                  : isLive
                                    ? 'badge-ok'
                                    : pr.total > 0
                                      ? 'badge-warn'
                                      : 'badge-neutral'
                              }`}
                            >
                              {hasErr
                                ? 'Error'
                                : isLive
                                  ? `${pr.rate} pkt/s`
                                  : pr.total > 0
                                    ? 'Quiet'
                                    : 'Idle'}
                            </span>
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>{pr.where}</div>
                          {pr.errors.length > 0 && (
                            <div style={{ fontSize: 11, color: '#fca5a5', marginTop: 3 }}>
                              {pr.errors.join('; ')}
                            </div>
                          )}
                        </div>
                      );
                    })}

                  {sidePrefs.trafficUniverses &&
                    (snapshot.artnetFlows.length > 0 || snapshot.sacnFlows.length > 0) && (
                      <div className="panel-card" style={{ padding: 10 }}>
                        <strong style={{ fontSize: 12 }}>Active Universes</strong>
                        <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                          {snapshot.artnetFlows.map((f) => (
                            <span
                              key={`a-${f.src}-${f.universe}`}
                              className={`badge ${f.active ? 'badge-warn' : 'badge-neutral'}`}
                            >
                              Art U{f.universe} ({f.rate}Hz)
                            </span>
                          ))}
                          {snapshot.sacnFlows.map((f) => (
                            <span
                              key={`s-${f.cid}-${f.universe}`}
                              className={`badge ${f.active ? 'badge-info' : 'badge-neutral'}`}
                            >
                              sACN U{f.universe} ({f.rate}Hz)
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                  {snapshot.sapStreams.length > 0 && (
                    <div className="panel-card" style={{ padding: 10 }}>
                      <strong style={{ fontSize: 12 }}>SAP / AES67 Audio Streams</strong>
                      {snapshot.sapStreams.map((s) => (
                        <div key={`${s.origin}-${s.name}`} style={{ fontSize: 11, marginTop: 4 }}>
                          <strong>{s.name}</strong> · {s.origin} {s.format ? `(${s.format})` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {sideTab === 'log' && (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 6 }}>
                    <div className="filter-pills">
                      <button
                        type="button"
                        className={`pill-btn ${logFilter === 'all' ? 'active' : ''}`}
                        onClick={() => setLogFilter('all')}
                      >
                        All
                      </button>
                      <button
                        type="button"
                        className={`pill-btn ${logFilter === 'warn' ? 'active' : ''}`}
                        onClick={() => setLogFilter('warn')}
                      >
                        Warn+
                      </button>
                      <button
                        type="button"
                        className={`pill-btn ${logFilter === 'problem' ? 'active' : ''}`}
                        onClick={() => setLogFilter('problem')}
                      >
                        Problems
                      </button>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost"
                      onClick={() => void handleExportLog()}
                      title="Export event log as TXT"
                    >
                      <Download size={12} /> Export
                    </button>
                  </div>

                  <ul className="event-list" style={{ maxHeight: 'none' }}>
                    {filteredEvents.slice(0, 150).map((ev) => (
                      <li key={ev.id} className={`event-item sev-${ev.severity}`}>
                        <span className="event-time">
                          {new Date(ev.timestamp).toLocaleTimeString()}
                        </span>
                        <span>{ev.message}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>

      <ShortcutsModal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <SignalColorsModal
        open={colorsOpen}
        colors={deptColors}
        onChangeColor={(dept, color) =>
          commitLayout({
            ...layout,
            colors: { ...(layout.colors || {}), [dept]: color },
          })
        }
        onReset={() => commitLayout({ ...layout, colors: undefined })}
        onClose={() => setColorsOpen(false)}
      />
    </div>
  );
};
