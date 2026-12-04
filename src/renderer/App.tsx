import React, { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CheckOptions,
  CheckProgress,
  CheckStepId,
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
import { SetupView } from './components/SetupView';
import { ScanningView } from './components/ScanningView';
import { ResultsView } from './components/ResultsView';
import { SignalMapView } from './components/SignalMapView';
import { LiveView } from './components/LiveView';
import { ShowsView } from './components/ShowsView';
import { timecodeManager, type AudioInputOption } from './timecode/timecodeManager';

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
      if (unit.type === 'switch' && unit.linkedIp && !seen.has(unit.linkedIp)) {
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
  return Array.from(seen);
}

export const App: React.FC = () => {
  const [view, setView] = useState<ViewTab>('setup');
  const [interfaces, setInterfaces] = useState<NetworkInterfaceInfo[]>([]);
  const [selectedName, setSelectedName] = useState<string>('');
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

  // Timecode
  const [timecode, setTimecode] = useState<TimecodeSnapshot>(() => timecodeManager.getSnapshot());
  const [audioInputs, setAudioInputs] = useState<AudioInputOption[]>([]);
  const [ltcDeviceId, setLtcDeviceId] = useState('');
  const [ltcChannel, setLtcChannel] = useState(0);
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
        return list[0]?.name ?? '';
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to list network adapters');
    } finally {
      setRefreshing(false);
    }
  }, []);

  const refreshShowsAndLayout = useCallback(async () => {
    if (!window.stageMonitor) return;
    try {
      const [listRes, loadedLayout] = await Promise.all([
        window.stageMonitor.shows.list(),
        window.stageMonitor.shows.loadLayout(),
      ]);
      setShowsData(listRes);
      const nextLayout = normalizeClientLayout(loadedLayout);
      latestLayoutRef.current = nextLayout;
      layoutDirtyRef.current = false;
      setLayout(nextLayout);
      syncSwitchTargets(nextLayout);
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
      })
      .catch(() => {});
    void timecodeManager
      .listAudioInputs()
      .then(setAudioInputs)
      .catch(() => {});
    void window.stageMonitor.updater
      ?.getState()
      .then(setUpdateState)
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

    const flushPendingLayout = () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (layoutDirtyRef.current && window.stageMonitor) {
        layoutDirtyRef.current = false;
        void window.stageMonitor.shows.saveLayout(latestLayoutRef.current).catch(() => {});
      }
    };

    window.addEventListener('beforeunload', flushPendingLayout);

    return () => {
      unsubSnap();
      unsubProg();
      unsubUpdater?.();
      window.clearInterval(tcTimer);
      window.removeEventListener('beforeunload', flushPendingLayout);
      flushPendingLayout();
    };
  }, [loadInterfaces, refreshShowsAndLayout]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && snapshot?.showMode) {
        void window.stageMonitor.setShowMode(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [snapshot?.showMode]);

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

  const handleChangeLtc = useCallback(
    async (deviceId: string, channel: number) => {
      setLtcDeviceId(deviceId);
      setLtcChannel(channel);
      if (!deviceId) {
        timecodeManager.stopLtc();
      } else {
        try {
          await timecodeManager.startLtc(deviceId, channel);
        } catch (err) {
          showToast(err instanceof Error ? err.message : 'Failed to open audio input');
        }
      }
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
      setErrorMsg(null);
      setLastOptions(options);
      setSteps(initialSteps());
      setView('scanning');

      const started = await window.stageMonitor.startMonitor(selectedName, options);
      if (!started.ok) {
        setErrorMsg(started.error || 'Could not start network monitor');
        setView('setup');
        return;
      }

      if (started.iface) {
        void window.stageMonitor.shows.setNetwork(
          `${started.iface.network}/${started.iface.prefix}`,
        );
      }

      const result = await window.stageMonitor.runCheck(options);
      if (!result.ok || !result.snapshot) {
        setErrorMsg(result.error || 'Pre-show check failed');
        setView('setup');
        return;
      }

      setSnapshot(result.snapshot);
      setView('results');
    },
    [selectedName],
  );

  const handleCancelScan = useCallback(async () => {
    await window.stageMonitor.cancelCheck();
    setView(snapshot?.scan ? 'results' : 'setup');
  }, [snapshot?.scan]);

  const handleToggleWatch = useCallback(async (ip: string, watched: boolean) => {
    await window.stageMonitor.setDeviceWatched(ip, watched);
  }, []);

  const handleUpdateLabel = useCallback(async (ip: string, label: string) => {
    await window.stageMonitor.setDeviceLabel(ip, label);
  }, []);

  const handleToggleShowMode = useCallback(async () => {
    const next = !snapshot?.showMode;
    await window.stageMonitor.setShowMode(next);
    if (next && snapshot?.running && view !== 'scanning') {
      setView('map');
    }
  }, [snapshot?.running, snapshot?.showMode, view]);

  const handleExportReport = useCallback(
    async (format: ReportFormat) => {
      const res = await window.stageMonitor.exportReport(format);
      if (res.saved) {
        showToast(`Saved ${format.toUpperCase()} report`);
      } else if (res.error) {
        showToast(`Export error: ${res.error}`);
      }
    },
    [showToast],
  );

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

  return (
    <div className="app-shell">
      {!hideTopBar && (
        <TopBar
          activeView={view}
          onSelectView={setView}
          snapshot={snapshot}
          activeShowName={activeShowName}
          hasResults={hasResults}
          isScanning={view === 'scanning'}
          onToggleShowMode={() => void handleToggleShowMode()}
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
          onSelectName={setSelectedName}
          onRefresh={() => void loadInterfaces()}
          refreshing={refreshing}
          onStartCheck={(opts) => void startCheck(opts)}
          errorMessage={errorMsg}
          timecode={timecode}
          audioInputs={audioInputs}
          selectedLtcDevice={ltcDeviceId}
          selectedLtcChannel={ltcChannel}
          onChangeLtc={(devId, ch) => void handleChangeLtc(devId, ch)}
        />
      )}

      {view === 'scanning' && (
        <ScanningView steps={steps} onCancel={() => void handleCancelScan()} />
      )}

      {view === 'results' && snapshot && (
        <ResultsView
          snapshot={snapshot}
          onRunAgain={() => void startCheck(lastOptions)}
          onOpenSignalMap={() => setView('map')}
          onToggleWatch={(ip, w) => void handleToggleWatch(ip, w)}
          onUpdateLabel={(ip, l) => void handleUpdateLabel(ip, l)}
          onExportReport={(fmt) => void handleExportReport(fmt)}
        />
      )}

      {view === 'map' && snapshot && (
        <SignalMapView
          snapshot={snapshot}
          layout={layout}
          onChangeLayout={handleLayoutChange}
          onToggleWatch={(ip, w) => void handleToggleWatch(ip, w)}
          onUpdateLabel={(ip, l) => void handleUpdateLabel(ip, l)}
          onSaveTemplateFromMap={() => {
            const tplName = `${activeShowName} Template`;
            void window.stageMonitor.shows.saveTemplate(tplName, layout).then(async () => {
              await refreshShowsAndLayout();
              showToast(`Saved template "${tplName}"`);
            });
          }}
          onExitShowMode={() => void window.stageMonitor.setShowMode(false)}
        />
      )}

      {view === 'devices' && snapshot && (
        <LiveView
          snapshot={snapshot}
          onRunCheck={() => void startCheck(lastOptions)}
          onToggleWatch={(ip, w) => void handleToggleWatch(ip, w)}
          onUpdateLabel={(ip, l) => void handleUpdateLabel(ip, l)}
          onExitShowMode={() => void window.stageMonitor.setShowMode(false)}
        />
      )}

      {view === 'shows' && (
        <ShowsView
          showsData={showsData}
          currentLayout={layout}
          onRefreshShows={refreshShowsAndLayout}
          onOpenShow={async (id) => {
            await window.stageMonitor.shows.open(id);
            await refreshShowsAndLayout();
            showToast('Switched active show');
          }}
          onCreateShow={async (name, initLayout) => {
            await window.stageMonitor.shows.create(name, initLayout);
            await refreshShowsAndLayout();
            showToast(`Created "${name}"`);
          }}
          onRenameShow={async (id, name) => {
            await window.stageMonitor.shows.rename(id, name);
            await refreshShowsAndLayout();
          }}
          onDeleteShow={async (id) => {
            await window.stageMonitor.shows.remove(id);
            await refreshShowsAndLayout();
          }}
          onExportShow={async () => {
            const res = await window.stageMonitor.shows.exportShow();
            if (res.saved) showToast('Exported .stagemonitor show file');
          }}
          onImportShow={async () => {
            const res = await window.stageMonitor.shows.importShow();
            if (res?.id) {
              await refreshShowsAndLayout();
              showToast('Imported show');
            } else if (res?.error) {
              showToast(res.error);
            }
          }}
          onSaveTemplate={async (name, tplLayout) => {
            await window.stageMonitor.shows.saveTemplate(name, tplLayout);
            await refreshShowsAndLayout();
            showToast(`Saved template "${name}"`);
          }}
          onCreateFromTemplate={async (tplId, name) => {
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

      {toast && (
        <div
          style={{
            position: 'fixed',
            bottom: 20,
            left: '50%',
            transform: 'translateX(-50%)',
            background: 'var(--surface-3)',
            border: '1px solid var(--border-strong)',
            padding: '8px 16px',
            borderRadius: 999,
            fontSize: 13,
            zIndex: 50,
          }}
        >
          {toast}
        </div>
      )}
    </div>
  );
};
