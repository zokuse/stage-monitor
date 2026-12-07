import React, { useEffect, useRef } from 'react';
import { timecodeManager, type LiveTcSource } from '../timecode/timecodeManager';

interface LiveTimecodeTextProps {
  source: LiveTcSource;
  fallback: string;
  includePrefix?: boolean;
  includeFps?: boolean;
  className?: string;
}

export const LiveTimecodeText: React.FC<LiveTimecodeTextProps> = ({
  source,
  fallback,
  includePrefix = false,
  includeFps = false,
  className,
}) => {
  const spanRef = useRef<HTMLSpanElement | null>(null);

  const sourceKind = source.kind;
  const sourceKey =
    source.kind === 'mtc' ? source.name : source.kind === 'arttc' ? source.src : '';

  const readText = (): string => {
    const srcObj: LiveTcSource =
      sourceKind === 'mtc'
        ? { kind: 'mtc', name: sourceKey }
        : sourceKind === 'arttc'
          ? { kind: 'arttc', src: sourceKey }
          : { kind: sourceKind };
    return timecodeManager.getLiveText(srcObj, { includePrefix, includeFps }) ?? fallback;
  };

  useEffect(() => {
    const sync = () => {
      if (!spanRef.current) return;
      const next = readText();
      if (spanRef.current.textContent !== next) {
        spanRef.current.textContent = next;
      }
    };
    sync();
    return timecodeManager.subscribeLive(sync);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKind, sourceKey, fallback, includePrefix, includeFps]);

  return (
    <span ref={spanRef} className={className}>
      {readText()}
    </span>
  );
};
