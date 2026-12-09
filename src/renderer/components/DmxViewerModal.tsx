import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Pause, Play, Search, X } from 'lucide-react';
import type { DmxFrame, DmxSubscription, MonitorSnapshot } from '../../shared/types';

interface DmxViewerModalProps {
  target: DmxSubscription | null;
  snapshot: MonitorSnapshot;
  onChangeTarget: (sub: DmxSubscription) => void;
  onClose: () => void;
}

type DmxDisplayMode = 'bars' | 'dec' | 'pct' | 'hex';

interface UniverseOption {
  key: string;
  shortLabel: string;
  title: string;
  sub: DmxSubscription;
  isMerge?: boolean;
  cidShort?: string;
}

const DMX_DISPLAY_MODES: Array<{ id: DmxDisplayMode; label: string }> = [
  { id: 'bars', label: 'Bars' },
  { id: 'dec', label: 'Dec' },
  { id: 'pct', label: 'Pct' },
  { id: 'hex', label: 'Hex' },
];

function formatCellValue(raw: number, mode: DmxDisplayMode): string {
  if (mode === 'pct') return `${Math.round((raw / 255) * 100)}%`;
  if (mode === 'hex') return raw.toString(16).toUpperCase().padStart(2, '0');
  return String(raw);
}

const TOOLTIP_W = 196;
const TOOLTIP_H = 104;

function parseChannelFilter(query: string): Set<number> | null {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const set = new Set<number>();
  const normalized = trimmed.replace(/\s*-\s*/g, '-');
  for (const part of normalized.split(/[,\s]+/)) {
    if (!part) continue;
    const rangeMatch = /^(\d+)-(\d+)$/.exec(part);
    if (rangeMatch) {
      const rawA = Number(rangeMatch[1]);
      const rawB = Number(rangeMatch[2]);
      const loRaw = Math.min(rawA, rawB);
      const hiRaw = Math.max(rawA, rawB);
      if (hiRaw < 1 || loRaw > 512) continue;
      const lo = Math.max(1, loRaw);
      const hi = Math.min(512, hiRaw);
      for (let ch = lo; ch <= hi; ch++) set.add(ch);
      continue;
    }
    const single = Number(part);
    if (Number.isInteger(single) && single >= 1 && single <= 512) {
      set.add(single);
    }
  }
  if (set.size > 0) return set;
  return new Set<number>();
}

const DmxViewerModalInner: React.FC<DmxViewerModalProps> = ({
  target,
  snapshot,
  onChangeTarget,
  onClose,
}) => {
  const [hasFrame, setHasFrame] = useState(false);
  const [streamStale, setStreamStale] = useState(false);
  const [paused, setPaused] = useState(false);
  const [activeOnly, setActiveOnly] = useState(false);
  const [displayMode, setDisplayMode] = useState<DmxDisplayMode>('bars');
  const [channelQuery, setChannelQuery] = useState('');
  const [selectedCh, setSelectedCh] = useState<number | null>(null);
  const [metaText, setMetaText] = useState<{
    senderLabel: string | null;
    priority: number | undefined;
  }>({ senderLabel: null, priority: undefined });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scopeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const tipTitleRef = useRef<HTMLDivElement | null>(null);
  const tipValRef = useRef<HTMLSpanElement | null>(null);
  const tipHexRef = useRef<HTMLSpanElement | null>(null);
  const tipUniRef = useRef<HTMLSpanElement | null>(null);

  const rateTextRef = useRef<HTMLSpanElement | null>(null);
  const activeTextRef = useRef<HTMLSpanElement | null>(null);
  const activeBtnCountRef = useRef<HTMLSpanElement | null>(null);
  const seqSpanRef = useRef<HTMLSpanElement | null>(null);
  const scopeReadoutRef = useRef<HTMLSpanElement | null>(null);

  const frameRef = useRef<DmxFrame | null>(null);
  const hoveredIdxRef = useRef<number | null>(null);
  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const pendingMoveRef = useRef<{ x: number; y: number } | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const lastTipKeyRef = useRef<string>('');
  const lastTeleAtRef = useRef<number>(0);
  const lastFrameAtRef = useRef<number>(0);

  const selectedChRef = useRef<number | null>(null);
  const historySamplesRef = useRef<number[]>([]);
  const sizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const scopeSizeRef = useRef<{ w: number; h: number; dpr: number }>({ w: 0, h: 0, dpr: 1 });
  const rafRef = useRef<number | null>(null);

  const optsRef = useRef({
    paused: false,
    activeOnly: false,
    channelSet: null as Set<number> | null,
    displayMode: 'bars' as DmxDisplayMode,
  });

  const gridMetricsRef = useRef({
    cols: 32,
    rows: 16,
    pad: 12,
    colGap: 2,
    rowGap: 6,
    cellW: 0,
    cellH: 0,
  });

  const channelSet = useMemo(() => parseChannelFilter(channelQuery), [channelQuery]);
  optsRef.current = { paused, activeOnly, channelSet, displayMode };
  selectedChRef.current = selectedCh;

  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const targetRef = useRef(target);
  targetRef.current = target;

  const updateTooltip = useCallback(() => {
    const tip = tooltipRef.current;
    if (!tip) return;
    const idx = hoveredIdxRef.current;
    const ptr = pointerPosRef.current;
    const f = frameRef.current;
    const curTarget = targetRef.current;
    if (idx === null || !ptr || !f || !curTarget) {
      if (lastTipKeyRef.current !== '') {
        lastTipKeyRef.current = '';
        tip.classList.remove('visible');
      }
      return;
    }

    const raw = f.channels[idx] || 0;
    const key = `${idx}:${raw}:${curTarget.protocol}:${curTarget.universe}`;
    if (key !== lastTipKeyRef.current) {
      const wasHidden = lastTipKeyRef.current === '';
      lastTipKeyRef.current = key;
      const pct = Math.round((raw / 255) * 100);
      const hex = raw.toString(16).toUpperCase().padStart(2, '0');
      const chLabel = String(idx + 1).padStart(3, '0');
      if (tipTitleRef.current) {
        tipTitleRef.current.textContent = `Channel ${idx + 1} (${curTarget.universe}.${chLabel})`;
      }
      if (tipValRef.current) tipValRef.current.textContent = `${raw} (${pct}%)`;
      if (tipHexRef.current) tipHexRef.current.textContent = `0x${hex}`;
      if (tipUniRef.current) {
        tipUniRef.current.textContent = `${curTarget.protocol === 'artnet' ? 'Art-Net' : 'sACN'} U${curTarget.universe}`;
      }
      if (wasHidden) tip.classList.add('visible');
    }

    const left = Math.max(8, Math.min(window.innerWidth - TOOLTIP_W - 12, ptr.x + 14));
    const top = Math.max(8, Math.min(window.innerHeight - TOOLTIP_H - 12, ptr.y + 14));
    tip.style.transform = `translate3d(${left}px, ${top}px, 0)`;
  }, []);

  const updateScopeReadout = useCallback(() => {
    const el = scopeReadoutRef.current;
    const chIdx = selectedChRef.current;
    if (!el || chIdx === null) return;
    const f = frameRef.current;
    const raw = f ? f.channels[chIdx] || 0 : 0;
    const pct = Math.round((raw / 255) * 100);
    const hex = raw.toString(16).toUpperCase().padStart(2, '0');
    const samples = historySamplesRef.current;
    let minVal = raw;
    let maxVal = raw;
    for (let i = 0; i < samples.length; i++) {
      if (samples[i] < minVal) minVal = samples[i];
      if (samples[i] > maxVal) maxVal = samples[i];
    }
    el.textContent = `CH ${chIdx + 1} History · VAL ${raw} (${pct}%) · 0x${hex} · MIN ${minVal} · MAX ${maxVal}`;
  }, []);

  const drawScopeNow = useCallback(() => {
    const canvas = scopeCanvasRef.current;
    const chIdx = selectedChRef.current;
    const { w, h, dpr } = scopeSizeRef.current;
    if (!canvas || chIdx === null || w <= 0 || h <= 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0b0f17';
    ctx.fillRect(0, 0, w, h);

    ctx.beginPath();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    for (const frac of [0.25, 0.5, 0.75]) {
      const gy = Math.round(h * frac) + 0.5;
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
    }
    ctx.stroke();

    const samples = historySamplesRef.current;
    if (samples.length === 0) return;

    if (samples.length === 1) {
      const y = h - 3 - ((h - 6) * (samples[0] || 0)) / 255;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(w - 4, y, 2.5, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8';
      ctx.fill();
      return;
    }

    const maxSamples = 120;
    const stepX = w / Math.max(1, maxSamples - 1);
    const startX = w - (samples.length - 1) * stepX;

    ctx.beginPath();
    for (let i = 0; i < samples.length; i++) {
      const x = startX + i * stepX;
      const y = h - 3 - ((h - 6) * (samples[i] || 0)) / 255;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.75;
    ctx.stroke();

    ctx.lineTo(startX + (samples.length - 1) * stepX, h);
    ctx.lineTo(startX, h);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
    ctx.fill();
  }, []);

  // Build cached offscreen static background + static channel numbers ONCE per resize
  const rebuildStaticLayers = useCallback((w: number, h: number, dpr: number) => {
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (targetW <= 0 || targetH <= 0) return;

    const cols = 32;
    const rows = 16;
    const pad = 10;
    const colGap = 3;
    const rowGap = 5;
    const availW = Math.max(1, w - pad * 2 - colGap * (cols - 1));
    const availH = Math.max(1, h - pad * 2 - rowGap * (rows - 1));
    const cellW = availW / cols;
    const cellH = availH / rows;
    gridMetricsRef.current = { cols, rows, pad, colGap, rowGap, cellW, cellH };

    // 1. Background layer: deep console tray + 512 beveled cards + block dividers
    let bg = bgCanvasRef.current;
    if (!bg) {
      bg = document.createElement('canvas');
      bgCanvasRef.current = bg;
    }
    bg.width = targetW;
    bg.height = targetH;
    const bctx = bg.getContext('2d');
    if (bctx) {
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      bctx.fillStyle = '#090d14';
      bctx.fillRect(0, 0, w, h);

      // Subtle 8-col & 4-row block rhythm hairlines
      bctx.beginPath();
      bctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
      bctx.lineWidth = 1;
      for (let c = 8; c < 32; c += 8) {
        const gx = Math.round(pad + c * (cellW + colGap) - colGap / 2) + 0.5;
        bctx.moveTo(gx, pad);
        bctx.lineTo(gx, h - pad);
      }
      for (let r = 4; r < 16; r += 4) {
        const gy = Math.round(pad + r * (cellH + rowGap) - rowGap / 2) + 0.5;
        bctx.moveTo(pad, gy);
        bctx.lineTo(w - pad, gy);
      }
      bctx.stroke();

      // Drop shadows under each pad
      bctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      for (let i = 0; i < 512; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        bctx.beginPath();
        bctx.roundRect(x, y + 1.5, cellW, cellH, 3);
        bctx.fill();
      }

      // Recessed gradient fills (1 gradient per row = 16 total)
      for (let row = 0; row < rows; row++) {
        const y = pad + row * (cellH + rowGap);
        const grad = bctx.createLinearGradient(0, y, 0, y + cellH);
        grad.addColorStop(0, '#161e2e');
        grad.addColorStop(1, '#0e1420');
        bctx.fillStyle = grad;
        for (let col = 0; col < cols; col++) {
          const x = pad + col * (cellW + colGap);
          bctx.beginPath();
          bctx.roundRect(x, y, cellW, cellH, 3);
          bctx.fill();
        }
      }

      // Top inner sheen highlight
      bctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      for (let i = 0; i < 512; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        bctx.fillRect(x + 2, y + 1, Math.max(0, cellW - 4), 1);
      }

      // Subtle 1px cell frame borders
      bctx.beginPath();
      bctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      bctx.lineWidth = 1;
      for (let i = 0; i < 512; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        bctx.roundRect(x + 0.5, y + 0.5, Math.max(0, cellW - 1), Math.max(0, cellH - 1), 3);
      }
      bctx.stroke();

      // Idle bottom track groove
      const lineW = Math.max(4, cellW * 0.78);
      const lineOffsetX = (cellW - lineW) / 2;
      bctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      for (let i = 0; i < 512; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        bctx.fillRect(x + lineOffsetX - 1, y + cellH - 4, lineW + 2, 3);
      }
      bctx.fillStyle = 'rgba(148, 163, 184, 0.16)';
      for (let i = 0; i < 512; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        bctx.fillRect(x + lineOffsetX, y + cellH - 3, lineW, 2);
      }
    }

    // 2. Foreground text layer: 512 channel numbers drawn ONCE (zero fillText per frame!)
    let fg = fgCanvasRef.current;
    if (!fg) {
      fg = document.createElement('canvas');
      fgCanvasRef.current = fg;
    }
    fg.width = targetW;
    fg.height = targetH;
    const fctx = fg.getContext('2d');
    if (fctx) {
      fctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      fctx.clearRect(0, 0, w, h);
      const numSize = Math.max(8, Math.min(10, Math.floor(cellW * 0.27)));
      fctx.font = `600 ${numSize}px "Segoe UI", -apple-system, ui-monospace, monospace`;
      fctx.textAlign = 'center';
      fctx.textBaseline = 'top';
      fctx.fillStyle = '#cbd5e1';
      for (let i = 0; i < 512; i++) {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        fctx.fillText(String(i + 1), x + cellW / 2, y + 3.5);
      }
    }
  }, []);

  const scheduleDraw = useCallback(() => {
    if (rafRef.current !== null) return;

    const drawFrame = () => {
      rafRef.current = null;
      const canvas = canvasRef.current;
      const bg = bgCanvasRef.current;
      const fg = fgCanvasRef.current;
      const { w, h, dpr } = sizeRef.current;
      if (!canvas || !bg || !fg || w <= 0 || h <= 0) return;

      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Blit pre-rendered static background layer
      ctx.drawImage(bg, 0, 0, w, h);

      const frame = frameRef.current;
      if (!frame) return;

      const ch = frame.channels;
      const { cols, pad, colGap, rowGap, cellW, cellH } = gridMetricsRef.current;
      const lineW = Math.max(4, cellW * 0.78);
      const lineOffsetX = (cellW - lineW) / 2;

      // Batch 1: mid-range vertical level meters (#29b6f6 body + #7dd3fc luminous cap)
      ctx.fillStyle = 'rgba(41, 182, 246, 0.36)';
      for (let i = 0; i < 512; i++) {
        const raw = ch[i] || 0;
        if (raw <= 0 || raw >= 255) continue;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap) + 1;
        const y = pad + row * (cellH + rowGap);
        const levelH = Math.max(3, ((cellH - 2) * raw) / 255);
        ctx.fillRect(x, y + cellH - 1 - levelH, Math.max(1, cellW - 2), levelH);
      }

      ctx.fillStyle = '#7dd3fc';
      for (let i = 0; i < 512; i++) {
        const raw = ch[i] || 0;
        if (raw <= 0 || raw >= 255) continue;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap) + 1;
        const y = pad + row * (cellH + rowGap);
        const levelH = Math.max(3, ((cellH - 2) * raw) / 255);
        ctx.fillRect(x, y + cellH - 1 - levelH, Math.max(1, cellW - 2), 2);
      }

      // Batch 2: full (255) vertical level meters (#00e676 body + #86efac top cap)
      ctx.fillStyle = 'rgba(0, 230, 118, 0.24)';
      for (let i = 0; i < 512; i++) {
        const raw = ch[i] || 0;
        if (raw < 255) continue;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap) + 1;
        const y = pad + row * (cellH + rowGap) + 1;
        ctx.fillRect(x, y, Math.max(1, cellW - 2), Math.max(1, cellH - 2));
      }

      ctx.fillStyle = '#86efac';
      for (let i = 0; i < 512; i++) {
        const raw = ch[i] || 0;
        if (raw < 255) continue;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap) + 1;
        const y = pad + row * (cellH + rowGap);
        ctx.fillRect(x, y, Math.max(1, cellW - 2), 1.5);
      }

      // Batch 3: active bottom lines & active borders so lit pads pop off the tray
      ctx.fillStyle = 'rgba(41, 182, 246, 0.9)';
      for (let i = 0; i < 512; i++) {
        const raw = ch[i] || 0;
        if (raw <= 0 || raw >= 255) continue;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        ctx.fillRect(x + lineOffsetX, y + cellH - 3, lineW, 2);
      }

      ctx.fillStyle = 'rgba(0, 230, 118, 0.95)';
      for (let i = 0; i < 512; i++) {
        const raw = ch[i] || 0;
        if (raw < 255) continue;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        ctx.fillRect(x + lineOffsetX, y + cellH - 3, lineW, 2);
      }

      ctx.beginPath();
      ctx.strokeStyle = 'rgba(41, 182, 246, 0.4)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 512; i++) {
        const raw = ch[i] || 0;
        if (raw <= 0 || raw >= 255) continue;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        ctx.rect(x + 0.5, y + 0.5, Math.max(0, cellW - 1), Math.max(0, cellH - 1));
      }
      ctx.stroke();

      ctx.beginPath();
      ctx.strokeStyle = 'rgba(0, 230, 118, 0.5)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 512; i++) {
        const raw = ch[i] || 0;
        if (raw < 255) continue;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        ctx.rect(x + 0.5, y + 0.5, Math.max(0, cellW - 1), Math.max(0, cellH - 1));
      }
      ctx.stroke();

      // Blit pre-rendered static channel numbers on top (zero fillText in Bars mode!)
      ctx.drawImage(fg, 0, 0, w, h);

      // Optional live per-cell numeric readout (Dec / Pct / Hex)
      const { activeOnly: onlyAct, channelSet: filterSet, displayMode: mode } = optsRef.current;
      if (mode !== 'bars') {
        const valSize = Math.max(8, Math.min(11, Math.floor(Math.min(cellW * 0.29, cellH * 0.34))));
        ctx.font = `700 ${valSize}px "JetBrains Mono", "Cascadia Mono", ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        const valYOffset = Math.max(4, Math.min(6, Math.floor(cellH * 0.16)));

        ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
        for (let i = 0; i < 512; i++) {
          const raw = ch[i] || 0;
          if (raw > 0) continue;
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = pad + col * (cellW + colGap);
          const y = pad + row * (cellH + rowGap);
          ctx.fillText(formatCellValue(0, mode), x + cellW / 2, y + cellH - valYOffset);
        }

        ctx.fillStyle = '#e0f2fe';
        for (let i = 0; i < 512; i++) {
          const raw = ch[i] || 0;
          if (raw <= 0 || raw >= 255) continue;
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = pad + col * (cellW + colGap);
          const y = pad + row * (cellH + rowGap);
          ctx.fillText(formatCellValue(raw, mode), x + cellW / 2, y + cellH - valYOffset);
        }

        ctx.fillStyle = '#bbf7d0';
        for (let i = 0; i < 512; i++) {
          const raw = ch[i] || 0;
          if (raw < 255) continue;
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = pad + col * (cellW + colGap);
          const y = pad + row * (cellH + rowGap);
          ctx.fillText(formatCellValue(raw, mode), x + cellW / 2, y + cellH - valYOffset);
        }
      }

      // Search / Active-only dim overlay & search highlight outline
      const hasSearch = Boolean(filterSet);
      if (hasSearch || onlyAct) {
        ctx.fillStyle = 'rgba(11, 15, 23, 0.72)';
        for (let i = 0; i < 512; i++) {
          const chNum = i + 1;
          const raw = ch[i] || 0;
          const isMatch = (!hasSearch || filterSet!.has(chNum)) && (!onlyAct || raw > 0);
          if (isMatch) continue;
          const col = i % cols;
          const row = Math.floor(i / cols);
          const x = pad + col * (cellW + colGap);
          const y = pad + row * (cellH + rowGap);
          ctx.fillRect(x, y, cellW, cellH);
        }

        if (hasSearch && filterSet!.size > 0) {
          ctx.beginPath();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.5;
          for (const chNum of filterSet!) {
            const i = chNum - 1;
            if (onlyAct && (ch[i] || 0) <= 0) continue;
            const col = i % cols;
            const row = Math.floor(i / cols);
            const x = pad + col * (cellW + colGap);
            const y = pad + row * (cellH + rowGap);
            ctx.rect(x + 0.5, y + 0.5, Math.max(0, cellW - 1), Math.max(0, cellH - 1));
          }
          ctx.stroke();
        }
      }

      // Hover & Pinned outlines (at most 2 strokeRect calls)
      const hoveredIdx = hoveredIdxRef.current;
      if (hoveredIdx !== null) {
        const col = hoveredIdx % cols;
        const row = Math.floor(hoveredIdx / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, cellW - 1), Math.max(0, cellH - 1));
      }

      const pinnedIdx = selectedChRef.current;
      if (pinnedIdx !== null) {
        const col = pinnedIdx % cols;
        const row = Math.floor(pinnedIdx / cols);
        const x = pad + col * (cellW + colGap);
        const y = pad + row * (cellH + rowGap);
        ctx.strokeStyle = '#f1f5f9';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, cellW - 1), Math.max(0, cellH - 1));
      }

      drawScopeNow();
    };

    rafRef.current = window.requestAnimationFrame(drawFrame);
  }, [drawScopeNow]);

  const isOpen = Boolean(target);

  useEffect(() => {
    if (!isOpen) {
      if (bgCanvasRef.current) {
        bgCanvasRef.current.width = 0;
        bgCanvasRef.current.height = 0;
        bgCanvasRef.current = null;
      }
      if (fgCanvasRef.current) {
        fgCanvasRef.current.width = 0;
        fgCanvasRef.current.height = 0;
        fgCanvasRef.current = null;
      }
      return undefined;
    }
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const updateSize = (width: number, height: number) => {
      const w = Math.max(0, Math.floor(width));
      const h = Math.max(0, Math.floor(height));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      sizeRef.current = { w, h, dpr };
      rebuildStaticLayers(w, h, dpr);
      scheduleDraw();
    };

    const rect = canvas.getBoundingClientRect();
    updateSize(rect.width, rect.height);

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        updateSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [isOpen, rebuildStaticLayers, scheduleDraw]);

  useEffect(() => {
    if (!isOpen || selectedCh === null) return undefined;
    const scope = scopeCanvasRef.current;
    if (!scope) return undefined;

    const updateScopeSize = (width: number, height: number) => {
      scopeSizeRef.current = {
        w: Math.max(0, Math.floor(width)),
        h: Math.max(0, Math.floor(height)),
        dpr: Math.min(2, window.devicePixelRatio || 1),
      };
      drawScopeNow();
    };

    const rect = scope.getBoundingClientRect();
    updateScopeSize(rect.width, rect.height);

    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) {
        updateScopeSize(entry.contentRect.width, entry.contentRect.height);
      }
    });
    ro.observe(scope);
    return () => ro.disconnect();
  }, [drawScopeNow, isOpen, selectedCh]);

  const targetProto = target?.protocol;
  const targetUni = target?.universe;
  const targetSrc = target?.src;
  const targetCid = target?.cid;

  useEffect(() => {
    if (!targetProto || targetUni === undefined) return undefined;
    const subTarget: DmxSubscription = {
      protocol: targetProto,
      universe: targetUni,
      src: targetSrc,
      cid: targetCid,
    };
    frameRef.current = null;
    hoveredIdxRef.current = null;
    pointerPosRef.current = null;
    pendingMoveRef.current = null;
    historySamplesRef.current = [];
    lastTipKeyRef.current = '';
    lastTeleAtRef.current = 0;
    lastFrameAtRef.current = 0;
    tooltipRef.current?.classList.remove('visible');
    setSelectedCh(null);
    selectedChRef.current = null;
    setHasFrame(false);
    setStreamStale(false);
    setPaused(false);
    optsRef.current.paused = false;

    const targetDev = subTarget.src
      ? snapshotRef.current.devices.find((d) => d.ip === subTarget.src)
      : undefined;
    const targetName = targetDev?.displayName || targetDev?.label;
    setMetaText({
      senderLabel: subTarget.src ? (targetName ? `${targetName} (${subTarget.src})` : subTarget.src) : null,
      priority: undefined,
    });

    if (rateTextRef.current) rateTextRef.current.textContent = '';
    if (activeTextRef.current) activeTextRef.current.textContent = '';
    if (activeBtnCountRef.current) activeBtnCountRef.current.textContent = '0';
    if (seqSpanRef.current) seqSpanRef.current.textContent = '';
    scheduleDraw();

    const unsub = window.stageMonitor?.onDmxFrame((incoming) => {
      if (optsRef.current.paused) return;
      if (incoming.protocol !== subTarget.protocol || incoming.universe !== subTarget.universe) return;
      if (subTarget.src && incoming.src !== subTarget.src) return;
      if (subTarget.cid && incoming.cid && incoming.cid !== subTarget.cid) return;

      const ch = incoming.channels;
      const wasMissing = frameRef.current === null;
      frameRef.current = incoming;
      const now = performance.now();
      lastFrameAtRef.current = now;
      setStreamStale(false);

      if (selectedChRef.current !== null) {
        const samples = historySamplesRef.current;
        samples.push(ch[selectedChRef.current] || 0);
        if (samples.length > 120) samples.shift();
        updateScopeReadout();
      }

      // Throttle header DOM telemetry updates to every 400ms (plus immediate on first frame)
      if (wasMissing || now - lastTeleAtRef.current >= 400) {
        lastTeleAtRef.current = now;
        let activeCount = 0;
        for (let i = 0; i < 512; i++) {
          if ((ch[i] || 0) > 0) activeCount++;
        }
        if (rateTextRef.current) rateTextRef.current.textContent = `${incoming.rate} Hz`;
        if (activeTextRef.current) activeTextRef.current.textContent = `${activeCount}/512 active`;
        if (activeBtnCountRef.current) activeBtnCountRef.current.textContent = String(activeCount);
        if (seqSpanRef.current) seqSpanRef.current.textContent = `SEQ ${incoming.sequence}`;
      }

      if (hoveredIdxRef.current !== null) {
        updateTooltip();
      }

      const dev = snapshotRef.current.devices.find((d) => d.ip === incoming.src);
      const devLabel = incoming.sourceName || dev?.displayName || dev?.label;
      const nextSenderLabel = devLabel ? `${devLabel} (${incoming.src})` : incoming.src;
      const nextPriority = incoming.protocol === 'sacn' ? incoming.priority : undefined;
      if (wasMissing) {
        setMetaText({ senderLabel: nextSenderLabel, priority: nextPriority });
        setHasFrame(true);
      } else {
        setMetaText((prev) =>
          prev.senderLabel === nextSenderLabel && prev.priority === nextPriority
            ? prev
            : { senderLabel: nextSenderLabel, priority: nextPriority },
        );
      }

      scheduleDraw();
    });
    void window.stageMonitor?.subscribeDmx(subTarget).catch(() => {});

    const staleTimer = window.setInterval(() => {
      if (optsRef.current.paused || !lastFrameAtRef.current) return;
      if (performance.now() - lastFrameAtRef.current > 3000) {
        setStreamStale(true);
        if (rateTextRef.current) rateTextRef.current.textContent = 'Stopped (0 Hz)';
      }
    }, 1000);

    return () => {
      window.clearInterval(staleTimer);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (hoverRafRef.current !== null) {
        window.cancelAnimationFrame(hoverRafRef.current);
        hoverRafRef.current = null;
      }
      unsub?.();
      void window.stageMonitor?.unsubscribeDmx().catch(() => {});
    };
  }, [scheduleDraw, targetCid, targetProto, targetSrc, targetUni, updateScopeReadout, updateTooltip]);

  useEffect(() => {
    scheduleDraw();
  }, [activeOnly, channelSet, displayMode, paused, selectedCh, scheduleDraw]);

  const universeOptions = useMemo<UniverseOption[]>(() => {
    const list: UniverseOption[] = [];
    const seenKeys = new Set<string>();
    const artSorted = [...snapshot.artnetFlows].sort((a, b) => a.universe - b.universe);
    const artUniCounts = new Map<number, number>();
    for (const f of artSorted) artUniCounts.set(f.universe, (artUniCounts.get(f.universe) || 0) + 1);
    for (const f of artSorted) {
      const key = `artnet|${f.universe}|${f.src}|`;
      seenKeys.add(key);
      const multi = (artUniCounts.get(f.universe) || 0) > 1;
      const suffix = multi ? ` · .${f.src.split('.').pop() || f.src}` : '';
      list.push({
        key,
        shortLabel: `Art U${f.universe}${suffix}`,
        title: `Art-Net Universe ${f.universe} · ${f.src} (${f.active ? `${f.rate} Hz` : 'Stopped'})`,
        sub: { protocol: 'artnet', universe: f.universe, src: f.src },
        isMerge: multi,
      });
    }
    const sacnSorted = [...snapshot.sacnFlows].sort(
      (a, b) => a.universe - b.universe || b.priority - a.priority,
    );
    const sacnUniCounts = new Map<number, number>();
    for (const f of sacnSorted) sacnUniCounts.set(f.universe, (sacnUniCounts.get(f.universe) || 0) + 1);
    for (const f of sacnSorted) {
      const key = `sacn|${f.universe}|${f.src}|${f.cid}`;
      seenKeys.add(key);
      const multi = (sacnUniCounts.get(f.universe) || 0) > 1;
      const cidShort = f.cid ? f.cid.slice(0, 4).toUpperCase() : '';
      const suffix = multi ? ` · P${f.priority}${cidShort ? `·${cidShort}` : ''}` : '';
      list.push({
        key,
        shortLabel: `sACN U${f.universe}${suffix}`,
        title: `sACN Universe ${f.universe} · Prio ${f.priority}${cidShort ? ` · CID ${f.cid.slice(0, 8)}` : ''} · ${f.name || f.src} (${f.active ? `${f.rate} Hz` : 'Stopped'})`,
        sub: { protocol: 'sacn', universe: f.universe, src: f.src, cid: f.cid },
        isMerge: multi,
        cidShort,
      });
    }
    if (target) {
      const targetKey = `${target.protocol}|${target.universe}|${target.src || ''}|${target.cid || ''}`;
      const hasMatchingFlow =
        seenKeys.has(targetKey) ||
        list.some(
          (opt) =>
            opt.sub.protocol === target.protocol &&
            opt.sub.universe === target.universe &&
            (!target.src || opt.sub.src === target.src) &&
            (!target.cid || opt.sub.cid === target.cid),
        );
      if (!hasMatchingFlow) {
        list.unshift({
          key: targetKey,
          shortLabel: `${target.protocol === 'artnet' ? 'Art' : 'sACN'} U${target.universe}`,
          title: `${target.protocol === 'artnet' ? 'Art-Net' : 'sACN'} Universe ${target.universe}${target.src ? ` · ${target.src}` : ''}`,
          sub: target,
        });
      }
    }
    return list;
  }, [snapshot.artnetFlows, snapshot.sacnFlows, target]);

  const selectedKey = target
    ? `${target.protocol}|${target.universe}|${target.src || ''}|${target.cid || ''}`
    : '';

  const togglePaused = useCallback(() => {
    setPaused((p) => {
      const next = !p;
      optsRef.current.paused = next;
      if (!next) {
        lastFrameAtRef.current = performance.now();
        setStreamStale(false);
      }
      return next;
    });
  }, []);

  const selectChannelForScope = useCallback(
    (chIdx: number | null) => {
      selectedChRef.current = chIdx;
      historySamplesRef.current =
        chIdx !== null && frameRef.current ? [frameRef.current.channels[chIdx] || 0] : [];
      setSelectedCh(chIdx);
      scheduleDraw();
      if (chIdx !== null) {
        window.requestAnimationFrame(() => {
          updateScopeReadout();
          drawScopeNow();
        });
      }
    },
    [drawScopeNow, scheduleDraw, updateScopeReadout],
  );

  useEffect(() => {
    if (!target) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
        return;
      }
      const el = e.target as HTMLElement | null;
      const inInput =
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement;
      if (inInput) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePaused();
      } else if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      } else if ((e.key === '[' || e.key === ']') && universeOptions.length > 1) {
        e.preventDefault();
        const curIdx = universeOptions.findIndex((o) => o.key === selectedKey);
        const dir = e.key === ']' ? 1 : -1;
        const nextIdx =
          curIdx < 0
            ? 0
            : (curIdx + dir + universeOptions.length) % universeOptions.length;
        const opt = universeOptions[nextIdx];
        if (opt && opt.key !== selectedKey) onChangeTarget(opt.sub);
      } else if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight' ||
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown'
      ) {
        e.preventDefault();
        const delta =
          e.key === 'ArrowLeft'
            ? -1
            : e.key === 'ArrowRight'
              ? 1
              : e.key === 'ArrowUp'
                ? -32
                : 32;
        const cur = selectedChRef.current;
        const next = cur === null ? 0 : Math.max(0, Math.min(511, cur + delta));
        if (next !== cur) selectChannelForScope(next);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onChangeTarget, onClose, selectChannelForScope, selectedKey, target, togglePaused, universeOptions]);

  const hitTestCell = useCallback((clientX: number, clientY: number): number | null => {
    const canvas = canvasRef.current;
    const g = gridMetricsRef.current;
    if (!canvas || g.cellW <= 0 || g.cellH <= 0) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left - g.pad;
    const y = clientY - rect.top - g.pad;
    if (x < 0 || y < 0) return null;
    const col = Math.floor(x / (g.cellW + g.colGap));
    const row = Math.floor(y / (g.cellH + g.rowGap));
    if (col < 0 || col >= g.cols || row < 0 || row >= g.rows) return null;
    const localX = x - col * (g.cellW + g.colGap);
    const localY = y - row * (g.cellH + g.rowGap);
    if (localX > g.cellW || localY > g.cellH) return null;
    const idx = row * g.cols + col;
    return idx >= 0 && idx < 512 ? idx : null;
  }, []);

  const handleCanvasMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      pendingMoveRef.current = { x: e.clientX, y: e.clientY };
      if (hoverRafRef.current !== null) return;
      hoverRafRef.current = window.requestAnimationFrame(() => {
        hoverRafRef.current = null;
        const pt = pendingMoveRef.current;
        if (!pt) return;
        pointerPosRef.current = pt;
        const nextIdx = hitTestCell(pt.x, pt.y);
        if (nextIdx !== hoveredIdxRef.current) {
          hoveredIdxRef.current = nextIdx;
          scheduleDraw();
        }
        updateTooltip();
      });
    },
    [hitTestCell, scheduleDraw, updateTooltip],
  );

  const handleCanvasClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const hitIdx = hitTestCell(e.clientX, e.clientY);
      if (hitIdx === null) return;
      const next = selectedChRef.current === hitIdx ? null : hitIdx;
      selectChannelForScope(next);
    },
    [hitTestCell, selectChannelForScope],
  );

  const handleCanvasLeave = useCallback(() => {
    pendingMoveRef.current = null;
    if (hoverRafRef.current !== null) {
      window.cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = null;
    }
    const prevIdx = hoveredIdxRef.current;
    hoveredIdxRef.current = null;
    pointerPosRef.current = null;
    if (lastTipKeyRef.current !== '') {
      lastTipKeyRef.current = '';
      tooltipRef.current?.classList.remove('visible');
    }
    if (prevIdx !== null) {
      scheduleDraw();
    }
  }, [scheduleDraw]);

  if (!target) return null;

  const uniSourceCount =
    target.protocol === 'artnet'
      ? snapshot.artnetFlows.filter((f) => f.universe === target.universe).length
      : snapshot.sacnFlows.filter((f) => f.universe === target.universe).length;

  return (
    <div
      className={`dmx-backdrop ${snapshot.showMode ? 'is-fullscreen' : ''}`}
      onClick={onClose}
    >
      <div
        className="dmx-modal-box"
        role="dialog"
        aria-modal="true"
        aria-label="DMX Viewer"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dmx-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0 }}>
              <Activity size={16} color="var(--accent)" />
              <strong style={{ fontSize: 15 }}>DMX Viewer</strong>
            </div>

            <div className="dmx-uni-strip">
              {universeOptions.map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  className={`dmx-uni-btn ${opt.key === selectedKey ? 'active' : ''} ${opt.isMerge ? 'is-merge' : ''}`}
                  title={opt.title}
                  onClick={() => {
                    if (opt.key !== selectedKey) onChangeTarget(opt.sub);
                  }}
                >
                  <span>{opt.shortLabel}</span>
                  {opt.isMerge && <span className="dmx-merge-tag">MERGE</span>}
                </button>
              ))}
            </div>
          </div>

          <div className="conn-tool-group" style={{ flexShrink: 0 }}>
            <button
              type="button"
              className={`conn-tool-btn ${activeOnly ? 'is-active' : ''}`}
              onClick={() => setActiveOnly((v) => !v)}
            >
              <span>
                Active only (<span ref={activeBtnCountRef}>0</span>)
              </span>
            </button>

            <button
              type="button"
              className={`conn-tool-btn ${paused ? 'dmx-btn-frozen' : ''}`}
              onClick={togglePaused}
              title={paused ? 'Resume live stream (Space)' : 'Freeze current DMX frame (Space)'}
            >
              {paused ? <Play size={12} /> : <Pause size={12} />}
              <span>{paused ? 'Resume' : 'Freeze'}</span>
            </button>

            <span className="conn-seg-divider" aria-hidden="true" />

            <button
              type="button"
              className="conn-tool-btn"
              onClick={onClose}
              aria-label="Close"
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="dmx-workspace">
          <div className="dmx-workspace-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
              <span className="dmx-workspace-title">
                {target.protocol === 'artnet' ? 'ART-NET' : 'sACN'} U{target.universe} (512 CH)
              </span>
              <div className="dmx-telemetry mono">
                <span className={`dot ${hasFrame ? (paused ? 'warn' : streamStale ? 'problem' : 'ok') : 'warn'}`} />
                {hasFrame && paused && <span className="dmx-tele-warn">FROZEN</span>}
                <span
                  ref={rateTextRef}
                  className={streamStale ? 'dmx-tele-bad' : 'dmx-tele-hi'}
                  style={{ display: hasFrame && !paused ? undefined : 'none' }}
                />
                <span className="dmx-tele-sep" style={{ display: hasFrame ? undefined : 'none' }}>·</span>
                <span ref={activeTextRef} style={{ display: hasFrame ? undefined : 'none' }} />
                {!hasFrame && <span>Listening...</span>}
                {uniSourceCount > 1 && (
                  <>
                    <span className="dmx-tele-sep">·</span>
                    <span
                      className="dmx-tele-merge"
                      title={`${uniSourceCount} concurrent sources detected on Universe ${target.universe}`}
                    >
                      MERGE ×{uniSourceCount}
                    </span>
                  </>
                )}
                {metaText.senderLabel && (
                  <>
                    <span className="dmx-tele-sep">·</span>
                    <span className="dmx-tele-src">{metaText.senderLabel}</span>
                  </>
                )}
                {metaText.priority !== undefined && (
                  <>
                    <span className="dmx-tele-sep">·</span>
                    <span>P{metaText.priority}</span>
                  </>
                )}
                {target.cid && (
                  <>
                    <span className="dmx-tele-sep">·</span>
                    <span>CID {target.cid.slice(0, 4).toUpperCase()}</span>
                  </>
                )}
                <span className="dmx-tele-sep" style={{ display: hasFrame ? undefined : 'none' }}>
                  ·
                </span>
                <span
                  ref={seqSpanRef}
                  className="dmx-tele-src"
                  style={{ display: hasFrame ? undefined : 'none' }}
                />
              </div>
              <span className="dmx-hint">
                {selectedCh !== null
                  ? '←/→/↑/↓ step ch · Esc close'
                  : 'Click cell for scope · Space freeze · / search'}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
              <div className="dmx-mode-group" role="group" aria-label="DMX value display mode">
                {DMX_DISPLAY_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className={`dmx-mode-btn ${displayMode === m.id ? 'active' : ''}`}
                    onClick={() => setDisplayMode(m.id)}
                    title={`Show channels as ${m.label}`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="dmx-search-wrap">
                <Search size={13} color="var(--text-dim)" />
                <input
                  ref={searchInputRef}
                  type="text"
                  className="input-bare dmx-search-input"
                  placeholder="Ch / range (/)"
                  value={channelQuery}
                  onChange={(e) => setChannelQuery(e.target.value)}
                />
                {channelQuery && (
                  <button
                    type="button"
                    className="btn btn-sm btn-ghost"
                    style={{ padding: '2px 5px' }}
                    onClick={() => setChannelQuery('')}
                    aria-label="Clear search"
                  >
                    <X size={11} />
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="dmx-canvas-wrap">
            <canvas
              ref={canvasRef}
              className="dmx-canvas"
              onMouseMove={handleCanvasMove}
              onClick={handleCanvasClick}
              onMouseLeave={handleCanvasLeave}
            />
            {!hasFrame && (
              <div className="dmx-waiting">
                <div>
                  Listening for {target.protocol === 'artnet' ? 'Art-Net ArtDMX' : 'sACN E1.31'} packets on Universe{' '}
                  <strong className="mono">{target.universe}</strong>
                  {target.src ? ` from ${target.src}` : ''}...
                </div>
                {target.protocol === 'artnet' && (
                  <div style={{ fontSize: 12, color: 'var(--text-dim)', maxWidth: 460 }}>
                    No ArtDMX packets received on this PC yet. If transmitting via Unicast, enable Art-Net Broadcast or switch Port Mirroring toward this PC.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {selectedCh !== null && (
          <div className="dmx-scope-wrap">
            <div className="dmx-scope-head">
              <span ref={scopeReadoutRef} className="mono">
                CH {selectedCh + 1} History
              </span>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                style={{ padding: '1px 6px' }}
                onClick={() => {
                  selectedChRef.current = null;
                  historySamplesRef.current = [];
                  setSelectedCh(null);
                }}
                aria-label="Close channel history"
              >
                <X size={12} />
              </button>
            </div>
            <canvas ref={scopeCanvasRef} className="dmx-scope-canvas" />
          </div>
        )}
      </div>

      <div ref={tooltipRef} className="dmx-tooltip">
        <div ref={tipTitleRef} className="dmx-tooltip-title" />
        <div className="dmx-tooltip-row">
          <span className="dmx-tooltip-label">Value:</span>
          <span ref={tipValRef} className="dmx-tooltip-value mono" />
        </div>
        <div className="dmx-tooltip-row">
          <span className="dmx-tooltip-label">Hex:</span>
          <span ref={tipHexRef} className="dmx-tooltip-value mono" />
        </div>
        <div className="dmx-tooltip-row">
          <span className="dmx-tooltip-label">Stream:</span>
          <span ref={tipUniRef} className="dmx-tooltip-value" />
        </div>
      </div>
    </div>
  );
};

export const DmxViewerModal = React.memo(DmxViewerModalInner);
