import { useEffect, useRef, useState } from 'react';
import type { PrismDrawing, PrismResult, PrismView } from '@/interfaces/prism';

interface Frame {
  source: PrismResult;
  drawing?: PrismDrawing;
  failed?: boolean;
}

export function usePrismDrawing(result: PrismResult | undefined, view: PrismView) {
  const [frame, setFrame] = useState<Frame>();
  const worker = useRef<Worker>();
  const query = useRef(0);
  const hasBase = useRef(false);
  const { focus, scale, mode, slice, roadDetail } = view;
  useEffect(() => {
    hasBase.current = false;
    if (!result) { setFrame(undefined); return; }
    const w = new Worker(new URL('../services/prism.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    w.onerror = () => { hasBase.current = false; setFrame({ source: result, failed: true }); };
    w.onmessage = ({ data }) => {
      if (query.current !== data.jobId) return;
      if (data.body) {
        setFrame(prev => prev?.drawing && {
          source: result, drawing: { ...prev.drawing, body: data.body, activeHull: data.activeHull },
        });
      } else {
        hasBase.current = true;
        setFrame({ source: result, drawing: data.drawing });
      }
    };
    w.postMessage({ jobId: ++query.current, result });
    return () => { w.terminate(); worker.current = undefined; };
  }, [result]);
  useEffect(() => { hasBase.current = false; }, [focus, scale, mode, roadDetail]);
  useEffect(() => {
    worker.current?.postMessage({
      jobId: ++query.current, view: { focus, scale, mode, slice, roadDetail },
      onlySlice: mode === 'single' && hasBase.current,
    });
  }, [result, focus, scale, mode, slice, roadDetail]);
  return frame?.source === result ? { drawing: frame?.drawing, failed: frame?.failed } : {};
}
