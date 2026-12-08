import React, { useEffect } from 'react';
import type { Department } from '../../shared/types';
import { DEPT_COLORS, SWATCH_COLORS } from './signalMapHelpers';

interface SignalColorsModalProps {
  open: boolean;
  colors: Record<Department, string>;
  onChangeColor: (dept: Department, color: string) => void;
  onReset: () => void;
  onClose: () => void;
}

const DEPT_LABELS: Array<{ dept: Department; label: string }> = [
  { dept: 'lighting', label: 'Lighting (Art-Net · sACN)' },
  { dept: 'sound', label: 'Sound (Dante · AES67 · PTP)' },
  { dept: 'video', label: 'Video & Show Control (NDI · OSC · PSN)' },
  { dept: 'timecode', label: 'Timecode (MTC · LTC)' },
  { dept: 'network', label: 'Network & Switches' },
];

export const SignalColorsModal: React.FC<SignalColorsModalProps> = ({
  open,
  colors,
  onChangeColor,
  onReset,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div className="shortcuts-backdrop" onClick={onClose}>
      <div
        className="shortcuts-box"
        style={{ width: 'min(480px, 92vw)' }}
        role="dialog"
        aria-label="Signal colours"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-head">
          <h2 style={{ margin: 0 }}>Department Signal Colours</h2>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
            ×
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginBottom: 16 }}>
          {DEPT_LABELS.map(({ dept, label }) => (
            <div key={dept} className="color-dept-row">
              <span style={{ fontSize: 13, fontWeight: 500 }}>{label}</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {SWATCH_COLORS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    className={`swatch-btn ${colors[dept].toLowerCase() === col.toLowerCase() ? 'active' : ''}`}
                    style={{ background: col }}
                    onClick={() => onChangeColor(dept, col)}
                  />
                ))}
                <input
                  type="color"
                  value={colors[dept] || DEPT_COLORS[dept]}
                  onChange={(e) => onChangeColor(dept, e.target.value)}
                  style={{ width: 24, height: 24, border: 'none', background: 'none', padding: 0, cursor: 'pointer' }}
                />
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onReset}>
            Reset Defaults
          </button>
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
