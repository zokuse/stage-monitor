import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CheckOptions,
  CheckProgress,
  CheckStepId,
  DiagnosticFinding,
  DiagnosticSeverity,
  DmxSubscription,
  MonitorSnapshot,
  NetworkInterfaceInfo,
  ReportFormat,
  ShowLayout,
  ShowListResponse,
  SwitchTarget,
  TimecodeSnapshot,
  UpdateState,
} from '../shared/types';
import { TopBar, type ViewTab } from './components/TopBar';
import { DmxViewerModal } from './components/DmxViewerModal';
import { TimecodeModal } from './components/TimecodeModal';
import { SetupView } from './views/SetupView';
import { ScanningView } from './views/ScanningView';
import { ResultsView } from './views/ResultsView';
import { SignalMapView } from './map/SignalMapView';
import {
  evaluateBaselineDiff,
  evaluateRackIssues,
  switchModelSupportsSnmp,
} from './map/signalMapHelpers';
import { partitionDismissibleFindings } from '../shared/alerts';
import { LiveView } from './views/LiveView';
import { ShowsView } from './views/ShowsView';
import { timecodeManager, type AudioInputOption } from './timecode/timecodeManager';
import { playAlertChime, unlockAlertAudio } from './utils/alertSound';

function initialSteps(): Record<CheckStepId, CheckProgress> {
  return {
    adapter: { step: 'adapter', status: 'pending' },
    ports: { step: 'ports', status: 'pending' },
    sweep: { step: 'sweep', status: 'pending', fraction: 0 },
    analyze: { step: 'analyze', status: 'pending' },
  };
}

function emptyLayout(): ShowLayout {
  return {
    version: 1,
    cards: {},
    zones: [],
    racks: [],
    cables: [],
    labels: [],
  };
}

function normalizeClientLayout(raw?: ShowLayout | null): ShowLayout {
  if (!raw || typeof raw !== 'object') {
    return emptyLayout();
  }
  return {
    ...raw,
    version: 1,
    cards: raw.cards && typeof raw.cards === 'object' ? raw.cards : {},
    zones: Array.isArray(raw.zones) ? raw.zones : [],
    racks: Array.isArray(raw.racks)
      ? raw.racks.map((r) => ({ ...r, units: Array.isArray(r.units) ? r.units : [] }))
      : [],
    cables: Array.isArray(raw.cables) ? raw.cables : [],
    labels: Array.isArray(raw.labels) ? raw.labels : [],
  };
}

function extractSwitchTargets(layout: ShowLayout): SwitchTarget[] {
  const seen = new Set<string>();
  const list: SwitchTarget[] = [];
  for (const rack of layout.racks || []) {
    for (const unit of rack.units || []) {
      if (
        unit.type === 'switch' &&
        unit.linkedIp &&
        switchModelSupportsSnmp(unit.model) &&
        !seen.has(unit.linkedIp)
      ) {
        seen.add(unit.linkedIp);
        list.push({
          ip: unit.linkedIp,
          community: unit.community || 'public',
        });
      }
    }
  }
  return list;
}

function extractRackIps(layout: ShowLayout): string[] {
  const seen = new Set<string>();
  for (const rack of layout.racks || []) {
    for (const unit of rack.units || []) {
      if (unit.linkedIp) {
        seen.add(unit.linkedIp);
      }
    }
  }
  for (const planned of layout.plannedDevices || []) {
    if (planned.ip) {
      seen.add(planned.ip);
    }
  }
  return Array.from(seen);
}

function readStoredFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

function readStoredString(key: string): string {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
}

export const App: React.FC = () => {
  const [view, setView] = useState<ViewTab>('setup');
  const [interfaces, setInterfaces] = useState<NetworkInterfaceInfo[]>([]);
  const [selectedName, setSelectedName] = useState<string>(() => readStoredString('sm.lastNic'));
  const [autoStart, setAutoStart] = useState<boolean>(() => readStoredFlag('sm.autoStart'));
  const [alertMuted, setAlertMuted] = useState<boolean>(() => readStoredFlag('sm.alertMuted'));
  const [refreshing, setRefreshing] = useState(false);
  const [snapshot, setSnapshot] = useState<MonitorSnapshot | null>(null);
  const [steps, setSteps] = useState<Record<CheckStepId, CheckProgress>>(initialSteps);
  const [lastOptions, setLastOptions] = useState<CheckOptions>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Shows & Layout
  const [showsData, setShowsData] = useState<ShowListResponse>({
    currentId: '',
    shows: [],
    templates: [],
  });
  const [layout, setLayout] = useState<ShowLayout>(emptyLayout);
  const saveTimerRef = useRef<number | null>(null);
  const latestLayoutRef = useRef<ShowLayout>(emptyLayout());
  const layoutDirtyRef = useRef(false);
  const lastTcJsonRef = useRef<string>('');
  const lastSwitchTargetsJsonRef = useRef<string>('');
  const lastRackIpsJsonRef = useRef<string>('');
  const autoStartedRef = useRef(false);
  const prevUpdateStatusRef = useRef<string | undefined>(undefined);
  const alertHydratedRef = useRef(false);
  const prevProblemKeysRef = useRef<Set<string>>(new Set());
  const prevBaselineFindingsRef = useRef<Map<string, DiagnosticFinding>>(new Map());
  const latestSnapshotRef = useRef<MonitorSnapshot | null>(null);
  latestSnapshotRef.current = snapshot;
  const [dmxTarget, setDmxTarget] = useState<DmxSubscription | null>(null);
  const [tcModalOpen, setTcModalOpen] = useState(false);

  // Timecode
  const [timecode, setTimecode] = useState<TimecodeSnapshot>(() => timecodeManager.getSnapshot());
  const [audioInputs, setAudioInputs] = useState<AudioInputOption[]>([]);
  const [ltcDeviceId, setLtcDeviceId] = useState('');
  const [ltcChannel, setLtcChannel] = useState(0);
  const ltcActiveRef = useRef({ deviceId: '', channel: 0 });
  ltcActiveRef.current = { deviceId: ltcDeviceId, channel: ltcChannel };
  const ltcReqSeqRef = useRef(0);
  const scanSeqRef = useRef(0);
  const monitorOptsRef = useRef<{ oscPorts: string; sacnUniverses: number } | null>(null);
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);

  const syncSwitchTargets = useCallback((nextLayout: ShowLayout) => {
    if (!window.stageMonitor) return;
    const targets = extractSwitchTargets(nextLayout);
    const key = JSON.stringify(targets);
    if (key !== lastSwitchTargetsJsonRef.current) {
      lastSwitchTargetsJsonRef.current = key;
      void window.stageMonitor.setSwitches(targets).catch(() => {});
    }
    const rackIps = extractRackIps(nextLayout);
    const rackKey = JSON.stringify(rackIps);
    if (rackKey !== lastRackIpsJsonRef.current) {
      lastRackIpsJsonRef.current = rackKey;
      void window.stageMonitor.setRackIps(rackIps).catch(() => {});
    }
  }, []);

  const flushPendingLayout = useCallback(async () => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (layoutDirtyRef.current && window.stageMonitor) {
      layoutDirtyRef.current = false;
      await window.stageMonitor.shows.saveLayout(latestLayoutRef.current).catch(() => {});
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const loadInterfaces = useCallback(async () => {
    if (!window.stageMonitor) {
      setErrorMsg('Preload IPC bridge (window.stageMonitor) is unavailable.');
      return;
    }
    setRefreshing(true);
    try {
      const list = await window.stageMonitor.listInterfaces();
      setInterfaces(list);
      setSelectedName((prev) => {
        if (prev && list.some((i) => i.name === prev)) return prev;
        const first = list[0]?.name ?? '';
        if (first) {
          try {
            localStorage.setItem('sm.lastNic', first);
          } catch {
            // ignore
          }
        }
        return first;
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to list network adapters');
    } finally {
      setRefreshing(false);
    }
  }, []);

  const refreshShowsAndLayout = useCallback(async () => {
    if (!window.stageMonitor) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    try {
      const [listRes, loadedLayout] = await Promise.all([
        window.stageMonitor.shows.list(),
        window.stageMonitor.shows.loadLayout(),
      ]);
      setShowsData(listRes);
      const nextLayout = normalizeClientLayout(loadedLayout);
      const mergedLabels: Record<string, string> = { ...(nextLayout.deviceLabels || {}) };
      for (const [id, card] of Object.entries(nextLayout.cards)) {
        if (card.customName && !mergedLabels[id]) {
          mergedLabels[id] = card.customName;
        }
      }
      if (Object.keys(mergedLabels).length > 0) {
        nextLayout.deviceLabels = mergedLabels;
      }
      latestLayoutRef.current = nextLayout;
      layoutDirtyRef.current = false;
      alertHydratedRef.current = false;
      prevBaselineFindingsRef.current = new Map();
      setLayout(nextLayout);
      syncSwitchTargets(nextLayout);
      void window.stageMonitor
        .syncShowMeta(nextLayout.watchedIps || [], nextLayout.deviceLabels || {})
        .catch(() => {});
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load shows and layout');
    }
  }, [syncSwitchTargets]);

  useEffect(() => {
    if (!window.stageMonitor) {
      setErrorMsg('Preload IPC bridge (window.stageMonitor) failed to initialize.');
      return undefined;
    }

    void loadInterfaces();
    void refreshShowsAndLayout();
    void window.stageMonitor
      .getSnapshot()
      .then(setSnapshot)
      .catch(() => {});
    void timecodeManager
      .initMidi()
      .then(() => {
        const tcSnap = timecodeManager.getSnapshot();
        lastTcJsonRef.current = JSON.stringify(tcSnap);
        setTimecode(tcSnap);
        void window.stageMonitor.setTimecodeState(tcSnap).catch(() => {});
      })
      .catch(() => {});
    void timecodeManager
      .listAudioInputs()
      .then(setAudioInputs)
      .catch(() => {});
    void window.stageMonitor.updater
      ?.getState()
      .then((st) => {
        prevUpdateStatusRef.current = st?.status;
        setUpdateState(st);
      })
      .catch(() => {});

    const unsubSnap = window.stageMonitor.onSnapshot((snap) => {
      setSnapshot(snap);
    });

    const unsubProg = window.stageMonitor.onProgress((prog) => {
      setSteps((prev) => ({
        ...prev,
        [prog.step]: prog,
      }));
    });

    const unsubUpdater = window.stageMonitor.updater?.onState((st) => {
      setUpdateState(st);
      if (st.status === 'available' && prevUpdateStatusRef.current !== 'available') {
        showToast(`Update v${st.availableVersion || 'new'} available — click version pill to install`);
      }
      prevUpdateStatusRef.current = st.status;
    });

    const unsubArtTc = window.stageMonitor.onArtTimecode?.((info) => {
      timecodeManager.ingestArtTimecode(info);
    });

    const tcTimer = window.setInterval(() => {
      const tcSnap = timecodeManager.getSnapshot();
      const key = JSON.stringify(tcSnap);
      if (key !== lastTcJsonRef.current) {
        lastTcJsonRef.current = key;
        setTimecode(tcSnap);
        void window.stageMonitor.setTimecodeState(tcSnap).catch(() => {});
      }
    }, 500);

    const onUnload = () => {
      void flushPendingLayout();
    };

    const onGestureUnlock = () => {
      unlockAlertAudio();
      window.removeEventListener('pointerdown', onGestureUnlock);
      window.removeEventListener('keydown', onGestureUnlock);
    };

    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('pointerdown', onGestureUnlock, { passive: true });
    window.addEventListener('keydown', onGestureUnlock);

    return () => {
      unsubSnap();
      unsubProg();
      unsubUpdater?.();
      unsubArtTc?.();
      window.clearInterval(tcTimer);
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pointerdown', onGestureUnlock);
      window.removeEventListener('keydown', onGestureUnlock);
      void flushPendingLayout();
    };
  }, [flushPendingLayout, loadInterfaces, refreshShowsAndLayout]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && snapshot?.showMode && !tcModalOpen && !dmxTarget) {
        void window.stageMonitor.setShowMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dmxTarget, snapshot?.showMode, tcModalOpen]);

  useEffect(() => {
    if (!snapshot?.running) {
      alertHydratedRef.current = false;
      prevProblemKeysRef.current = new Set();
      prevBaselineFindingsRef.current = new Map();
      return;
    }
    const baseFindings = layout.baseline ? evaluateBaselineDiff(snapshot, layout.baseline) : [];
    const rackIssues = evaluateRackIssues(snapshot, layout);
    const nextBaseMap = new Map(baseFindings.map((f) => [f.id, f]));
    const curKeys = new Set<string>();
    for (const f of snapshot.findings) {
      if (f.severity === 'problem') curKeys.add(f.id);
    }
    for (const f of baseFindings) {
      if (f.severity === 'problem') curKeys.add(f.id);
    }
    for (const f of rackIssues) {
      if (f.severity === 'problem') curKeys.add(f.id);
    }
    for (const d of snapshot.devices) {
      if (d.watched && (!d.online || d.danteOffline)) {
        curKeys.add(`watch-off:${d.ip}`);
      }
    }
    if (!alertHydratedRef.current) {
      alertHydratedRef.current = true;
      prevProblemKeysRef.current = curKeys;
      prevBaselineFindingsRef.current = nextBaseMap;
      return;
    }
    if (layout.baseline) {
      const prevBase = prevBaselineFindingsRef.current;
      for (const f of baseFindings) {
        if (!prevBase.has(f.id)) {
          void window.stageMonitor?.appendLog(f.severity, `[Baseline] ${f.title}`).catch(() => {});
        }
      }
      for (const [id, prev] of prevBase) {
        if (!nextBaseMap.has(id)) {
          void window.stageMonitor?.appendLog('ok', `[Baseline] Resolved: ${prev.title}`).catch(() => {});
        }
      }
    }
    prevBaselineFindingsRef.current = nextBaseMap;
    let hasNewProblem = false;
    for (const k of curKeys) {
      if (!prevProblemKeysRef.current.has(k)) {
        hasNewProblem = true;
        break;
      }
    }
    prevProblemKeysRef.current = curKeys;
    if (hasNewProblem && !alertMuted) {
      playAlertChime('problem');
    }
  }, [alertMuted, layout, snapshot]);

  const handleLayoutChange = useCallback(
    (nextLayout: ShowLayout) => {
      const clean = normalizeClientLayout(nextLayout);
      latestLayoutRef.current = clean;
      layoutDirtyRef.current = true;
      setLayout(clean);
      if (!window.stageMonitor) return;
      syncSwitchTargets(clean);
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        layoutDirtyRef.current = false;
        void window.stageMonitor.shows.saveLayout(clean).catch(() => {});
      }, 350);
    },
    [syncSwitchTargets],
  );

  const handleRefreshAudioInputs = useCallback(async () => {
    const list = await timecodeManager.refreshAudioInputs(true);
    setAudioInputs(list);
  }, []);

  const handleChangeLtc = useCallback(
    async (deviceId: string, channel: number) => {
      const reqSeq = ++ltcReqSeqRef.current;
      const prevDev = ltcActiveRef.current.deviceId;
      const prevCh = ltcActiveRef.current.channel;
      setLtcDeviceId(deviceId);
      setLtcChannel(channel);
      if (!deviceId) {
        timecodeManager.stopLtc();
      } else {
        try {
          await timecodeManager.startLtc(deviceId, channel);
          if (reqSeq !== ltcReqSeqRef.current) return;
          setAudioInputs(await timecodeManager.listAudioInputs());
        } catch (err) {
          if (reqSeq !== ltcReqSeqRef.current) return;
          if (prevDev && prevDev !== deviceId) {
            try {
              await timecodeManager.startLtc(prevDev, prevCh);
              if (reqSeq !== ltcReqSeqRef.current) return;
              setLtcDeviceId(prevDev);
              setLtcChannel(prevCh);
            } catch {
              if (reqSeq !== ltcReqSeqRef.current) return;
              setLtcDeviceId('');
              setLtcChannel(0);
            }
          } else {
            setLtcDeviceId('');
            setLtcChannel(0);
          }
          showToast(err instanceof Error ? err.message : 'Failed to open audio input');
        }
      }
      if (reqSeq !== ltcReqSeqRef.current) return;
      const tcSnap = timecodeManager.getSnapshot();
      lastTcJsonRef.current = JSON.stringify(tcSnap);
      setTimecode(tcSnap);
      void window.stageMonitor.setTimecodeState(tcSnap).catch(() => {});
    },
    [showToast],
  );

  const startCheck = useCallback(
    async (options: CheckOptions) => {
      if (!selectedName) return;
      const scanSeq = ++scanSeqRef.current;
      setErrorMsg(null);
      setLastOptions(options);
      setSteps(initialSteps());
      setView('scanning');

      const oscKey = JSON.stringify(Array.from(new Set(options.oscPorts || [])).sort((a, b) => a - b));
      const sacnLimit = Math.max(1, Math.min(1000, Number(options.sacnUniverses) || 256));
      const sameListenerOpts =
        monitorOptsRef.current?.oscPorts === oscKey &&
        monitorOptsRef.current?.sacnUniverses === sacnLimit;

      const curSnap = latestSnapshotRef.current;
      const alreadyOnSameAdapter = Boolean(
        curSnap?.running && curSnap.iface?.name === selectedName && sameListenerOpts,
      );

      if (!alreadyOnSameAdapter) {
        timecodeManager.clearArtTimecode();
        const started = await window.stageMonitor.startMonitor(selectedName, options);
        if (!started.ok) {
          monitorOptsRef.current = null;
          setSnapshot((prev) => {
            const next = prev ? { ...prev, running: false } : prev;
            latestSnapshotRef.current = next;
            return next;
          });
          if (scanSeq === scanSeqRef.current) {
            setErrorMsg(started.error || 'Could not start network monitor');
            setView('setup');
          }
          return;
        }
        monitorOptsRef.current = { oscPorts: oscKey, sacnUniverses: sacnLimit };

        if (started.iface) {
          void window.stageMonitor.shows.setNetwork(
            `${started.iface.network}/${started.iface.prefix}`,
          );
        }

        const tcSnap = timecodeManager.getSnapshot();
        lastTcJsonRef.current = JSON.stringify(tcSnap);
        void window.stageMonitor.setTimecodeState(tcSnap).catch(() => {});
        if (scanSeq !== scanSeqRef.current) return;
      }

      const result = await window.stageMonitor.runCheck(options);
      if (scanSeq !== scanSeqRef.current || result.canceled) {
        return;
      }
      if (!result.ok || !result.snapshot) {
        setErrorMsg(result.error || 'Pre-show check failed');
        setView('setup');
        return;
      }

      setSnapshot(result.snapshot);
      latestSnapshotRef.current = result.snapshot;
      const curLayout = latestLayoutRef.current;
      const rackIssues = evaluateRackIssues(result.snapshot, curLayout);
      const baseDiffs = curLayout.baseline
        ? evaluateBaselineDiff(result.snapshot, curLayout.baseline)
        : [];
      const postSev = partitionDismissibleFindings(
        [...result.snapshot.findings, ...rackIssues, ...baseDiffs],
        curLayout.dismissedWarnings,
      ).overallSeverity;
      setView(postSev === 'ok' ? 'map' : 'results');
    },
    [selectedName],
  );

  const handleCancelScan = useCallback(async () => {
    const seq = ++scanSeqRef.current;
    await window.stageMonitor.cancelCheck();
    if (seq !== scanSeqRef.current) return;
    setView(latestSnapshotRef.current?.scan ? 'results' : 'setup');
  }, []);

  useEffect(() => {
    if (
      autoStartedRef.current ||
      !autoStart ||
      !selectedName ||
      snapshot?.running ||
      view !== 'setup'
    ) {
      return;
    }
    if (!interfaces.some((i) => i.name === selectedName)) return;
    autoStartedRef.current = true;
    void startCheck({});
  }, [autoStart, interfaces, selectedName, snapshot?.running, startCheck, view]);

  const handleSelectName = useCallback((name: string) => {
    setSelectedName(name);
    try {
      localStorage.setItem('sm.lastNic', name);
    } catch {
      // ignore
    }
  }, []);

  const handleToggleAutoStart = useCallback((enabled: boolean) => {
    setAutoStart(enabled);
    try {
      localStorage.setItem('sm.autoStart', enabled ? '1' : '0');
    } catch {
      // ignore
    }
  }, []);

  const handleToggleAlertMuted = useCallback(() => {
    setAlertMuted((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('sm.alertMuted', next ? '1' : '0');
      } catch {
        // ignore
      }
      if (!next) {
        playAlertChime('warn', true);
      }
      return next;
    });
  }, []);

  const handleToggleWatch = useCallback(
    async (ip: string, watched: boolean) => {
      await window.stageMonitor.setDeviceWatched(ip, watched);
      const cur = latestLayoutRef.current;
      const set = new Set(cur.watchedIps || []);
      if (watched) set.add(ip);
      else set.delete(ip);
      handleLayoutChange({ ...cur, watchedIps: Array.from(set) });
    },
    [handleLayoutChange],
  );

  const handleUpdateLabel = useCallback(
    async (ip: string, label: string) => {
      const clean = label.trim().slice(0, 64);
      await window.stageMonitor.setDeviceLabel(ip, clean);
      const cur = latestLayoutRef.current;
      const nextLabels = { ...(cur.deviceLabels || {}) };
      if (clean) nextLabels[ip] = clean;
      else delete nextLabels[ip];
      const nextCards = { ...cur.cards };
      if (nextCards[ip]?.customName) {
        const { customName: _c, ...rest } = nextCards[ip];
        nextCards[ip] = rest;
      }
      handleLayoutChange({
        ...cur,
        cards: nextCards,
        deviceLabels: nextLabels,
      });
    },
    [handleLayoutChange],
  );

  const handleOpenWebUi = useCallback((ip: string) => {
    void window.stageMonitor?.openDeviceWebUi(ip).catch(() => {});
  }, []);

  const handleDismissWarning = useCallback(
    (findingId: string) => {
      const cur = latestLayoutRef.current;
      const next = Array.from(new Set([...(cur.dismissedWarnings || []), findingId])).slice(-200);
      handleLayoutChange({ ...cur, dismissedWarnings: next });
    },
    [handleLayoutChange],
  );

  const handleRestoreWarnings = useCallback(() => {
    const cur = latestLayoutRef.current;
    if (!cur.dismissedWarnings || cur.dismissedWarnings.length === 0) return;
    handleLayoutChange({ ...cur, dismissedWarnings: undefined });
  }, [handleLayoutChange]);

  const handleToggleShowMode = useCallback(() => {
    const next = !snapshot?.showMode;
    void window.stageMonitor.setShowMode(next).then(() => {
      if (next && snapshot?.running && view !== 'scanning') {
        setView('map');
      }
    });
  }, [snapshot?.running, snapshot?.showMode, view]);

  const handleExportReport = useCallback(
    async (format: ReportFormat) => {
      await flushPendingLayout();
      const res = await window.stageMonitor.exportReport(format);
      if (res.saved) {
        showToast(`Saved ${format.toUpperCase()} report`);
      } else if (res.error) {
        showToast(`Export error: ${res.error}`);
      }
    },
    [flushPendingLayout, showToast],
  );

  const handleExportLog = useCallback(
    async (format: 'txt' | 'csv') => {
      const events = latestSnapshotRef.current?.events || [];
      const content =
        format === 'csv'
          ? [
              'Timestamp,Severity,Message',
              ...events.map((ev) => {
                const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
                return `${esc(new Date(ev.timestamp).toISOString())},${esc(ev.severity)},${esc(ev.message)}`;
              }),
            ].join('\n')
          : events
              .map(
                (ev) =>
                  `${new Date(ev.timestamp).toISOString()} [${ev.severity.toUpperCase()}] ${ev.message}`,
              )
              .join('\n');
      const res = await window.stageMonitor.exportLog(content, format);
      if (res.saved) {
        showToast(`Saved ${format.toUpperCase()} event log`);
      } else if (res.error) {
        showToast(`Export error: ${res.error}`);
      }
    },
    [showToast],
  );

  const handleCopyLog = useCallback(() => {
    const events = latestSnapshotRef.current?.events || [];
    const text = events
      .map(
        (ev) =>
          `${new Date(ev.timestamp).toISOString()} [${ev.severity.toUpperCase()}] ${ev.message}`,
      )
      .join('\n');
    void navigator.clipboard
      ?.writeText(text)
      .then(() => showToast('Copied event log'))
      .catch(() => showToast('Could not copy log'));
  }, [showToast]);

  const handleClearLog = useCallback(() => {
    void window.stageMonitor
      .clearLog()
      .then(() => showToast('Cleared event log'))
      .catch(() => {});
  }, [showToast]);

  const handleCheckUpdates = useCallback(() => {
    void window.stageMonitor?.updater?.check().then(setUpdateState).catch(() => {});
  }, []);

  const handleDownloadUpdate = useCallback(() => {
    void window.stageMonitor?.updater?.download().catch(() => {});
  }, []);

  const handleInstallUpdate = useCallback(() => {
    void window.stageMonitor?.updater?.install().catch(() => {});
  }, []);

  const activeShowName =
    showsData.shows.find((s) => s.id === showsData.currentId)?.name || 'Default Show';
  const hasResults = Boolean(snapshot?.scan?.completedAt);
  const hideTopBar = Boolean(snapshot?.showMode && view === 'map');

  const extraLayoutFindings = useMemo((): DiagnosticFinding[] => {
    if (!snapshot) return [];
    const rackIssues = evaluateRackIssues(snapshot, layout);
    const baselineDiffs = layout.baseline ? evaluateBaselineDiff(snapshot, layout.baseline) : [];
    return [...rackIssues, ...baselineDiffs];
  }, [layout, snapshot]);

  const effectiveSeverity = useMemo((): DiagnosticSeverity => {
    if (!snapshot) return 'ok';
    return partitionDismissibleFindings(
      [...snapshot.findings, ...extraLayoutFindings],
      layout.dismissedWarnings,
    ).overallSeverity;
  }, [extraLayoutFindings, layout.dismissedWarnings, snapshot]);

  return (
    <div className={`app-shell ${dmxTarget ? 'dmx-open' : ''}`}>
      {!hideTopBar && (
        <TopBar
          activeView={view}
          onSelectView={setView}
          snapshot={snapshot}
          overallSeverityOverride={effectiveSeverity}
          activeShowName={activeShowName}
          hasResults={hasResults}
          isScanning={view === 'scanning'}
          alertMuted={alertMuted}
          onToggleAlertMuted={handleToggleAlertMuted}
          onToggleShowMode={handleToggleShowMode}
          updateState={updateState}
          onCheckUpdates={handleCheckUpdates}
          onDownloadUpdate={handleDownloadUpdate}
          onInstallUpdate={handleInstallUpdate}
        />
      )}

      {view === 'setup' && (
        <SetupView
          interfaces={interfaces}
          selectedName={selectedName}
          onSelectName={handleSelectName}
          onRefresh={() => void loadInterfaces()}
          refreshing={refreshing}
          onStartCheck={(opts) => void startCheck(opts)}
          errorMessage={errorMsg}
          timecode={timecode}
          audioInputs={audioInputs}
          selectedLtcDevice={ltcDeviceId}
          selectedLtcChannel={ltcChannel}
          onChangeLtc={(devId, ch) => void handleChangeLtc(devId, ch)}
          onRefreshAudioInputs={() => void handleRefreshAudioInputs()}
          autoStart={autoStart}
          onToggleAutoStart={handleToggleAutoStart}
        />
      )}

      {view === 'scanning' && (
        <ScanningView steps={steps} onCancel={() => void handleCancelScan()} />
      )}

      {view === 'results' && snapshot && (
        <ResultsView
          snapshot={snapshot}
          extraFindings={extraLayoutFindings}
          dismissedWarnings={layout.dismissedWarnings}
          onDismissWarning={handleDismissWarning}
          onRestoreWarnings={handleRestoreWarnings}
          onRunAgain={() => void startCheck(lastOptions)}
          onOpenSignalMap={() => setView('map')}
          onOpenDevices={() => setView('devices')}
          onExportReport={(fmt) => void handleExportReport(fmt)}
          onInspectDmx={setDmxTarget}
        />
      )}

      {view === 'map' && snapshot && (
        <SignalMapView
          showId={showsData.currentId}
          snapshot={snapshot}
          layout={layout}
          activeShowName={activeShowName}
          alertMuted={alertMuted}
          onToggleAlertMuted={handleToggleAlertMuted}
          onChangeLayout={handleLayoutChange}
          onDismissWarning={handleDismissWarning}
          onRestoreWarnings={handleRestoreWarnings}
          onToggleWatch={(ip, w) => void handleToggleWatch(ip, w)}
          onUpdateLabel={(ip, l) => void handleUpdateLabel(ip, l)}
          onOpenWebUi={handleOpenWebUi}
          onInspectDmx={setDmxTarget}
          onOpenTimecode={() => setTcModalOpen(true)}
          onCopyLog={handleCopyLog}
          onExportLog={(fmt) => void handleExportLog(fmt)}
          onClearLog={handleClearLog}
          onSaveTemplateFromMap={() => {
            const tplName = `${activeShowName} Template`;
            void flushPendingLayout()
              .then(() => window.stageMonitor.shows.saveTemplate(tplName, latestLayoutRef.current))
              .then(async () => {
                const listRes = await window.stageMonitor.shows.list();
                setShowsData(listRes);
                showToast(`Saved template "${tplName}"`);
              });
          }}
          onNotify={showToast}
          onExitShowMode={() => void window.stageMonitor.setShowMode(false)}
        />
      )}

      {view === 'devices' && snapshot && (
        <LiveView
          snapshot={snapshot}
          onRunCheck={() => void startCheck(lastOptions)}
          onToggleWatch={(ip, w) => void handleToggleWatch(ip, w)}
          onUpdateLabel={(ip, l) => void handleUpdateLabel(ip, l)}
          onOpenWebUi={handleOpenWebUi}
          onCopyLog={handleCopyLog}
          onExportLog={(fmt) => void handleExportLog(fmt)}
          onClearLog={handleClearLog}
          onExitShowMode={() => void window.stageMonitor.setShowMode(false)}
        />
      )}

      {view === 'shows' && (
        <ShowsView
          showsData={showsData}
          currentLayout={layout}
          onRefreshShows={refreshShowsAndLayout}
          onOpenShow={async (id) => {
            await flushPendingLayout();
            await window.stageMonitor.shows.open(id);
            await refreshShowsAndLayout();
            showToast('Switched active show');
          }}
          onCreateShow={async (name, initLayout) => {
            await flushPendingLayout();
            await window.stageMonitor.shows.create(name, initLayout);
            await refreshShowsAndLayout();
            showToast(`Created "${name}"`);
          }}
          onRenameShow={async (id, name) => {
            await flushPendingLayout();
            await window.stageMonitor.shows.rename(id, name);
            await refreshShowsAndLayout();
          }}
          onDeleteShow={async (id) => {
            await window.stageMonitor.shows.remove(id);
            await refreshShowsAndLayout();
          }}
          onExportShow={async () => {
            await flushPendingLayout();
            const res = await window.stageMonitor.shows.exportShow();
            if (res.saved) showToast('Exported .stagemonitor show file');
          }}
          onImportShow={async () => {
            await flushPendingLayout();
            const res = await window.stageMonitor.shows.importShow();
            if (res?.id) {
              await refreshShowsAndLayout();
              showToast('Imported show');
            } else if (res?.error) {
              showToast(res.error);
            }
          }}
          onSaveTemplate={async (name, tplLayout) => {
            await flushPendingLayout();
            await window.stageMonitor.shows.saveTemplate(name, tplLayout);
            const listRes = await window.stageMonitor.shows.list();
            setShowsData(listRes);
            showToast(`Saved template "${name}"`);
          }}
          onCreateFromTemplate={async (tplId, name) => {
            await flushPendingLayout();
            const tplLayout = await window.stageMonitor.shows.getTemplate(tplId);
            await window.stageMonitor.shows.create(name, tplLayout);
            await refreshShowsAndLayout();
            showToast(`Created show from template`);
          }}
          onDeleteTemplate={async (tplId) => {
            await window.stageMonitor.shows.deleteTemplate(tplId);
            await refreshShowsAndLayout();
          }}
        />
      )}

      {snapshot && (
        <DmxViewerModal
          target={dmxTarget}
          snapshot={snapshot}
          onChangeTarget={setDmxTarget}
          onClose={() => setDmxTarget(null)}
        />
      )}

      {snapshot && (
        <TimecodeModal
          open={tcModalOpen}
          snapshot={snapshot}
          timecode={timecode}
          audioInputs={audioInputs}
          selectedLtcDevice={ltcDeviceId}
          selectedLtcChannel={ltcChannel}
          onChangeLtc={(devId, ch) => void handleChangeLtc(devId, ch)}
          onRefreshAudioInputs={() => void handleRefreshAudioInputs()}
          onClose={() => setTcModalOpen(false)}
        />
      )}

      {toast && (
        <div className="app-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
};
