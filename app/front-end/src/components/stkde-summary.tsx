import { useEffect, useMemo, useRef, useState } from 'react';
import type { DataSource } from '@/stores/data-slice';
import type { StkdeEstimate } from '@/services/stkde-preview';
import type { FeatureCollection } from '@/interfaces/data-interfaces';
import { ensureLargeFile } from '@/services/large-file-cache';
import { isLargeFileStub } from '@/services/persistence-service';
import { formatAlignedTime } from '@/utils/axes-utils';
import { formatDensityTime, STKDE_MEASURES, type StkdeReport } from '@/utils/stkde';
import { useAppDispatch } from '@/stores/store';
import { setAnimationMode, setAnimationPlaying, setAnimationProgress, setViewState } from '@/stores/map-slice';
import { Button } from './ui/button';

const fmt = (x: number) => Number(x.toPrecision(3)).toLocaleString(undefined, { maximumSignificantDigits: 3 });
const coverage = (n: number, total: number) => n === total ? '100%' : n / total >= 0.9995 ? '>99.9%' : (100 * n / total).toFixed(1) + '%';

type PreviewProps = {
  source: DataSource;
  time: string;
  options: Record<string, unknown>;
  resetTime: () => void;
};

export function StkdePreview({ source, time, options, resetTime }: PreviewProps) {
  const worker = useRef<Worker | null>(null);
  const [ready, setReady] = useState(false);
  const [response, setResponse] = useState<{ estimate?: StkdeEstimate; error?: string }>({});
  const job = useRef(0);
  useEffect(() => {
    const instance = new Worker(new URL('../services/stkde-preview.worker.ts', import.meta.url), { type: 'module' });
    worker.current = instance;
    const unavailable = () => setResponse({ error: 'Preview unavailable. Check the final settings after running.' });
    instance.onerror = unavailable;
    instance.onmessage = ({ data }) => {
      if (data.jobId === job.current) setResponse(data);
    };
    const load = async () => {
      const data = isLargeFileStub(source) ? await ensureLargeFile(source.id) : source.data;
      if (worker.current !== instance) return;
      if (!data) return unavailable();
      instance.postMessage({ source: data });
      setReady(true);
    };
    void load().catch(unavailable);
    return () => { worker.current = null; instance.terminate(); };
  }, [source]);

  useEffect(() => {
    if (!ready) return;
    const jobId = ++job.current;
    const timer = setTimeout(() => worker.current?.postMessage({ jobId, options, time }), 120);
    return () => clearTimeout(timer);
  }, [time, options, ready]);

  const p = response.estimate;
  if (!p) return <p className="text-xs text-muted-foreground">{response.error ?? 'Estimating grid and time coverage…'}</p>;
  const missed = p.total - p.covered;
  const manual = options.timeSliceMethod !== 'equal_interval' || !!options.nTimeSlices || !!options.temporalBandwidthMinutes;
  return <div className="space-y-1.5 rounded-lg bg-muted p-3 text-label tabular-nums" aria-live="polite">
    <div className="flex items-center justify-between gap-2">
      <strong>Estimated time coverage</strong>
      <span className={missed ? 'font-semibold text-warning' : 'font-semibold text-success'}>{coverage(p.covered, p.total)}</span>
    </div>
    <p>≈ {fmt(p.cell)} m cells · {p.slices} {p.slices === 1 ? 'slice' : 'slices'}</p>
    <p className="text-xs text-muted-foreground">Bandwidth ≈ {fmt(p.spatial)} m · ±{fmt(p.temporal / 60)} min</p>
    {p.coarsened && <p className="text-xs text-warning">The grid limit increases the requested cell size.</p>}
    {missed > 0 && <div className="text-xs text-warning">
      <p>{missed.toLocaleString()} of {p.total.toLocaleString()} points fall outside all time windows.
        {!p.covered && ' No 3D hotspots will appear.'}</p>
      {manual ? <Button type="button" variant="link" size="sm" className="h-auto px-0 py-1 text-xs"
        onClick={resetTime}>Use automatic time settings</Button> : <p>Increase temporal bandwidth to cover more points.</p>}
    </div>}
  </div>;
}

export function StkdeResults({ report, outputs, onMap }: {
  report: StkdeReport; outputs: FeatureCollection[]; onMap: boolean;
}) {
  const dispatch = useAppDispatch();
  const rows = useMemo(() => {
    const slices = report.sliceTimesMs.map((ms, index) => ({
      label: (index + 1) + ' · ' + (report.aligned ? formatAlignedTime(ms - report.sliceEdgesMs[0])
        : formatDensityTime(ms)),
      count: 0, peak: 0,
    }));
    for (const output of outputs.slice(0, 3)) {
      for (const f of output.features) {
        const row = slices[f.properties?.time_slice_index];
        if (row) { row.count++; row.peak = Math.max(row.peak, f.properties?.density); }
      }
    }
    return slices;
  }, [outputs, report]);
  const [pair, setPair] = useState([0, rows.length - 1]);
  const show = (index: number) => {
    dispatch(setAnimationPlaying(false));
    dispatch(setAnimationMode('window'));
    dispatch(setAnimationProgress((index + 1) / rows.length));
    dispatch(setViewState({ pitch: 0 }));
  };
  return <section className="space-y-2 p-4 text-label tabular-nums">
    <h3 className="font-semibold">{STKDE_MEASURES.find(m => m.value === report.densityMeasure)?.label}</h3>
    <p>{fmt(report.cellSizeMeters)} m cells · {report.gridCells.toLocaleString()} cells per slice · {report.sliceCount} {report.sliceCount === 1 ? 'slice' : 'slices'}</p>
    <p>Bandwidth {fmt(report.spatialBandwidthMeters)} m · ±{fmt(report.temporalBandwidthSeconds / 60)} min</p>
    <p>{coverage(report.coveredPoints, report.inputPoints)} time coverage
      {' '}({report.coveredPoints.toLocaleString()} / {report.inputPoints.toLocaleString()} points)</p>
    <p className="text-xs text-muted-foreground">Bands rank nonzero density across all slices.
      {report.thresholds.length > 0 && ' P90, P97.5 and P99 start at ' + report.thresholds.map(fmt).join(', ') + ' ' + report.densityUnit + '.'}</p>
    {rows.length > 1 && <details className="border-t pt-2">
      <summary className="cursor-pointer font-medium text-primary-hover">Compare time slices</summary>
      {pair.map((index, i) => <div key={i} className="mt-3 space-y-1">
        <div className="flex items-center gap-2">
          <label htmlFor={'slice-' + i}>{i ? 'B' : 'A'}</label>
          <select className="field min-w-0 flex-1 text-xs" id={'slice-' + i} value={index}
            onChange={e => setPair(pair.map((v, j) => j === i ? Number(e.target.value) : v))}>
            {rows.map((row, k) => <option key={k} value={k}>{row.label}</option>)}
          </select>
          {onMap && <Button size="sm" variant="outline" aria-label={'Show slice ' + (i ? 'B' : 'A') + ' in 2D'}
            onClick={() => show(index)}>2D</Button>}
        </div>
        <p className="text-xs">{rows[index].count ? rows[index].count.toLocaleString() + ' hotspot cells · Peak ' +
          fmt(rows[index].peak) + ' ' + report.densityUnit : 'No cells reached the hotspot threshold.'}</p>
      </div>)}
    </details>}
  </section>;
}
