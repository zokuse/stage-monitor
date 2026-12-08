import React, { useEffect } from 'react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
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
        role="dialog"
        aria-label="Keyboard shortcuts"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shortcuts-head">
          <h2 style={{ margin: 0 }}>Map Keyboard Shortcuts</h2>
          <button type="button" className="btn btn-sm btn-ghost" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="shortcuts-cols">
          <div>
            <h3>Select &amp; Modes</h3>
            <p>
              <span>Toggle Edit mode</span>
              <kbd>E</kbd>
            </p>
            <p>
              <span>Marquee select (Edit)</span>
              <kbd>Drag canvas</kbd>
            </p>
            <p>
              <span>Add / remove item (Edit)</span>
              <kbd>Shift + Click</kbd>
            </p>
            <p>
              <span>Select all (Edit)</span>
              <kbd>Ctrl/⌘ + A</kbd>
            </p>
            <p>
              <span>Rename card / zone / label (Edit)</span>
              <kbd>Double-click</kbd>
            </p>
            <p>
              <span>New label on canvas (Edit)</span>
              <kbd>Double-click bg</kbd>
            </p>
            <p>
              <span>Cancel wire / clear selection</span>
              <kbd>Esc / Right-click</kbd>
            </p>
          </div>

          <div>
            <h3>Edit &amp; Arrange</h3>
            <p>
              <span>Toggle Wire Cable (Edit)</span>
              <kbd>W</kbd>
            </p>
            <p>
              <span>Toggle 10 px grid snap (Edit)</span>
              <kbd>G</kbd>
            </p>
            <p>
              <span>Copy / Paste zones, racks, labels</span>
              <kbd>Ctrl/⌘ + C / V</kbd>
            </p>
            <p>
              <span>Duplicate zones, racks, labels</span>
              <kbd>Ctrl/⌘ + D</kbd>
            </p>
            <p>
              <span>Delete / hide selected (Edit)</span>
              <kbd>Del / Backspace</kbd>
            </p>
            <p>
              <span>Undo / Redo (Edit)</span>
              <kbd>Ctrl/⌘ + Z / Shift+Z</kbd>
            </p>
            <p>
              <span>Nudge 10 / 50 px (Edit)</span>
              <kbd>Arrows / +Shift</kbd>
            </p>
          </div>

          <div>
            <h3>Navigate</h3>
            <p>
              <span>Pan canvas anytime</span>
              <kbd>Space / Mid-Drag</kbd>
            </p>
            <p>
              <span>Zoom at cursor</span>
              <kbd>Wheel / + / -</kbd>
            </p>
            <p>
              <span>Quick search map</span>
              <kbd>Ctrl/⌘ + K</kbd>
            </p>
            <p>
              <span>Fit map to screen</span>
              <kbd>Ctrl/⌘ + 0</kbd>
            </p>
            <p>
              <span>Toggle shortcuts guide</span>
              <kbd>?</kbd>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
