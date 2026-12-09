import React, { useEffect, useRef, useState } from 'react';
import {
  Copy,
  Download,
  FolderOpen,
  Layers,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ShowLayout, ShowListResponse } from '../../shared/types';
import { getBuiltinTemplates } from '../map/signalMapHelpers';

interface ShowsViewProps {
  showsData: ShowListResponse;
  currentLayout: ShowLayout;
  onRefreshShows: () => Promise<void>;
  onOpenShow: (id: string) => Promise<void>;
  onCreateShow: (name: string, layout?: ShowLayout | null) => Promise<void>;
  onRenameShow: (id: string, name: string) => Promise<void>;
  onDeleteShow: (id: string) => Promise<void>;
  onExportShow: () => Promise<void>;
  onImportShow: () => Promise<void>;
  onSaveTemplate: (name: string, layout: ShowLayout) => Promise<void>;
  onCreateFromTemplate: (templateId: string, showName: string) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
}

export const ShowsView: React.FC<ShowsViewProps> = ({
  showsData,
  currentLayout,
  onOpenShow,
  onCreateShow,
  onRenameShow,
  onDeleteShow,
  onExportShow,
  onImportShow,
  onSaveTemplate,
  onCreateFromTemplate,
  onDeleteTemplate,
}) => {
  const [newShowName, setNewShowName] = useState('');
  const [newTplName, setNewTplName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const renameCancelRef = useRef(false);
  const [renameText, setRenameText] = useState('');
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const confirmTimerRef = useRef<number | null>(null);

  const runBusy = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) {
        window.clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  const requestDelete = (key: string, action: () => Promise<void>) => {
    if (confirmDeleteKey === key) {
      if (confirmTimerRef.current) {
        window.clearTimeout(confirmTimerRef.current);
        confirmTimerRef.current = null;
      }
      setConfirmDeleteKey(null);
      void runBusy(action);
      return;
    }
    setConfirmDeleteKey(key);
    if (confirmTimerRef.current) {
      window.clearTimeout(confirmTimerRef.current);
    }
    confirmTimerRef.current = window.setTimeout(() => {
      confirmTimerRef.current = null;
      setConfirmDeleteKey(null);
    }, 3500);
  };

  const handleCreate = async () => {
    const name = newShowName.trim() || `Show ${showsData.shows.length + 1}`;
    setNewShowName('');
    await runBusy(() => onCreateShow(name, null));
  };

  const handleSaveTemplate = async () => {
    const name = newTplName.trim() || 'Rack & Map Template';
    setNewTplName('');
    await runBusy(() => onSaveTemplate(name, currentLayout));
  };

  return (
    <div className="main-content">
      <div className="section-head" style={{ marginTop: 0 }}>
        <div>
          <div className="eyebrow">Show Files &amp; Templates</div>
          <h1 style={{ fontSize: 24, margin: 0 }}>Manage Shows</h1>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="btn" disabled={busy} onClick={() => void runBusy(onImportShow)}>
            <Upload size={14} />
            Import .stagemonitor
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void runBusy(onExportShow)}>
            <Download size={14} />
            Export Current Show
          </button>
        </div>
      </div>

      <div className="panel-card" style={{ marginBottom: 20 }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
            marginBottom: 14,
          }}
        >
          <h2 style={{ fontSize: 15, margin: 0 }}>Saved Shows ({showsData.shows.length})</h2>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              className="input"
              style={{ width: 240 }}
              placeholder="New show name..."
              value={newShowName}
              onChange={(e) => setNewShowName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreate();
              }}
            />
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void handleCreate()}>
              <Plus size={14} />
              Create Blank Show
            </button>
          </div>
        </div>
        <div className="shows-grid">
          {showsData.shows.map((s) => {
            const isCurrent = s.id === showsData.currentId;
            return (
              <div key={s.id} className={`show-card ${isCurrent ? 'active' : ''}`}>
                <div className="show-card-top">
                  {renamingId === s.id ? (
                    <input
                      type="text"
                      className="input"
                      style={{ flex: 1 }}
                      value={renameText}
                      autoFocus
                      onChange={(e) => setRenameText(e.target.value)}
                      onBlur={() => {
                        if (renameCancelRef.current) {
                          renameCancelRef.current = false;
                          setRenamingId(null);
                          return;
                        }
                        const trimmed = renameText.trim();
                        if (trimmed && trimmed !== s.name) void runBusy(() => onRenameShow(s.id, trimmed));
                        setRenamingId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          renameCancelRef.current = false;
                          e.currentTarget.blur();
                        }
                        if (e.key === 'Escape') {
                          renameCancelRef.current = true;
                          setRenamingId(null);
                        }
                      }}
                    />
                  ) : (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <strong>{s.name}</strong>
                      {isCurrent && <span className="badge badge-ok">ACTIVE</span>}
                    </div>
                  )}
                </div>

                <div className="show-card-meta">
                  <span>{s.rackCount} rack(s)</span>
                  <span>{s.switchCount} switch(es)</span>
                  <span>{s.cableCount} cable(s)</span>
                  <span>Updated {new Date(s.updated).toLocaleDateString()}</span>
                </div>

                <div className="show-card-actions">
                  {!isCurrent && (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      disabled={busy}
                      onClick={() => void runBusy(() => onOpenShow(s.id))}
                    >
                      <FolderOpen size={13} />
                      Open
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    onClick={() => {
                      renameCancelRef.current = false;
                      setRenamingId(s.id);
                      setRenameText(s.name);
                    }}
                  >
                    <Pencil size={13} />
                    Rename
                  </button>
                  {!isCurrent && (
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => requestDelete(`show:${s.id}`, () => onDeleteShow(s.id))}
                    >
                      <Trash2 size={13} />
                      {confirmDeleteKey === `show:${s.id}` ? 'Confirm?' : 'Delete'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="panel-card">
        <div className="section-head" style={{ marginTop: 0 }}>
          <h2 style={{ margin: 0, fontSize: 15 }}>
            <Layers size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
            Layout Templates ({showsData.templates.length})
          </h2>
        </div>

        <div style={{ display: 'flex', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
          <input
            type="text"
            className="input"
            style={{ flex: 1, minWidth: 220 }}
            placeholder="Save current show's racks, zones & cables as template..."
            value={newTplName}
            onChange={(e) => setNewTplName(e.target.value)}
          />
          <button type="button" className="btn" onClick={() => void handleSaveTemplate()}>
            <Copy size={14} />
            Save Current Layout as Template
          </button>
        </div>

        {showsData.templates.length === 0 ? (
          <p style={{ margin: '0 0 14px 0', color: 'var(--text-muted)', fontSize: 13 }}>
            No custom templates yet. Build a rack &amp; zone layout in Signal Map and save it here
            for future shows.
          </p>
        ) : (
          <div className="shows-grid" style={{ marginBottom: 16 }}>
            {showsData.templates.map((t) => (
              <div key={t.id} className="show-card">
                <div className="show-card-top">
                  <strong>{t.name}</strong>
                </div>
                <div className="show-card-meta">
                  <span>{t.rackCount} rack(s)</span>
                  <span>{t.cableCount} cable(s)</span>
                </div>
                <div className="show-card-actions">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={busy}
                    onClick={() => void runBusy(() => onCreateFromTemplate(t.id, `${t.name} Show`))}
                  >
                    <Plus size={13} />
                    New Show from Template
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => requestDelete(`tpl:${t.id}`, () => onDeleteTemplate(t.id))}
                    title="Delete template (click twice to confirm)"
                  >
                    <Trash2 size={13} />
                    {confirmDeleteKey === `tpl:${t.id}` && 'Confirm?'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="hw-title" style={{ marginTop: 8 }}>Built-in Starter Rigs</div>
        <div className="shows-grid">
          {getBuiltinTemplates().map((bt) => (
            <div key={bt.id} className="show-card">
              <div className="show-card-top">
                <strong>{bt.name}</strong>
                <span className="badge badge-info">STARTER</span>
              </div>
              <div className="show-card-meta">
                <span>{bt.note}</span>
              </div>
              <div className="show-card-actions">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={busy}
                  onClick={() => void runBusy(() => onCreateShow(bt.name, bt.layout))}
                >
                  <Plus size={13} />
                  Use Starter Rig
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
