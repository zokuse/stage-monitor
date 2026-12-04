import React from 'react';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
}

export const ShortcutsModal: React.FC<ShortcutsModalProps> = ({ open, onClose }) => {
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
            <h3>Select &amp; Rename</h3>
            <p>
              <span>Marquee select (Edit)</span>
              <kbd>Drag canvas</kbd>
            </p>
            <p>
              <span>Add / remove item</span>
              <kbd>Shift + Click</kbd>
            </p>
            <p>
              <span>Select all</span>
              <kbd>Ctrl/⌘ + A</kbd>
            </p>
            <p>
              <span>Rename inline</span>
              <kbd>Double-click</kbd>
            </p>
            <p>
              <span>New label on canvas</span>
              <kbd>Double-click bg</kbd>
            </p>
            <p>
              <span>Clear selection / wire</span>
              <kbd>Esc</kbd>
            </p>
          </div>

          <div>
            <h3>Edit &amp; Arrange</h3>
            <p>
              <span>Copy selection</span>
              <kbd>Ctrl/⌘ + C</kbd>
            </p>
            <p>
              <span>Paste selection</span>
              <kbd>Ctrl/⌘ + V</kbd>
            </p>
            <p>
              <span>Duplicate</span>
              <kbd>Ctrl/⌘ + D</kbd>
            </p>
            <p>
              <span>Delete selected</span>
              <kbd>Delete</kbd>
            </p>
            <p>
              <span>Undo / Redo</span>
              <kbd>Ctrl/⌘ + Z / Shift+Z</kbd>
            </p>
          </div>

          <div>
            <h3>Navigate</h3>
            <p>
              <span>Nudge 10 px</span>
              <kbd>← ↑ → ↓</kbd>
            </p>
            <p>
              <span>Nudge 50 px</span>
              <kbd>Shift + Arrows</kbd>
            </p>
            <p>
              <span>Pan canvas anytime</span>
              <kbd>Space + Drag</kbd>
            </p>
            <p>
              <span>Zoom at cursor</span>
              <kbd>Mouse Wheel</kbd>
            </p>
            <p>
              <span>Quick search devices</span>
              <kbd>Ctrl/⌘ + K</kbd>
            </p>
            <p>
              <span>Fit map to screen</span>
              <kbd>Ctrl/⌘ + 0</kbd>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
