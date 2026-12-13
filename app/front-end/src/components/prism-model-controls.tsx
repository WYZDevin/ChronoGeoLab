import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, Pause, Play } from 'lucide-react';
import { NumberField } from './ui/number-field';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { updateParams, updatePrismView, type PrismParams } from '@/stores/prism-explorer-slice';
import { setViewState, updateLayer } from '@/stores/map-slice';
import { hasRoadDetail } from '@/interfaces/prism';
import type { PrismResult, PrismView } from '@/interfaces/prism';
import { formatPrismTime } from '@/utils/prism-time';
import { prismCamera } from '@/services/prism-result';

export interface RoadFile {
  name: string;
  data: GeoJSON.FeatureCollection;
}

const field = 'field mt-1 block w-full';
const button = 'flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-input bg-background px-2 text-label font-medium hover:bg-accent';
function RoadSource({ roads, onChange }: { roads: RoadFile | null; onChange: (value: RoadFile | null) => void }) {
  const [error, setError] = useState('');
  const read = async (file?: File) => {
    if (!file) return;
    try {
      const data: GeoJSON.FeatureCollection = JSON.parse(await file.text());
      if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length ||
        data.features.some(f => !['LineString', 'MultiLineString'].includes(f?.geometry?.type))) {
        throw new Error('Expected road lines.');
      }
      onChange({ name: file.name, data });
      setError('');
    } catch {
      setError('Choose a GeoJSON FeatureCollection containing only road lines.');
    }
  };
  return (
    <div className="space-y-1.5">
      <div className="font-medium">Road network</div>
      {roads ? (
        <div className="flex items-center gap-2">
          <span className="truncate" title={roads.name}>{roads.name}</span>
          <button type="button" className={button + ' shrink-0'} onClick={() => onChange(null)}>Use OSM</button>
        </div>
      ) : (
        <>
          <p className="text-muted-foreground">OpenStreetMap by default, or supply connected WGS84 road lines.</p>
          <input type="file" accept=".geojson,.json" aria-label="Road network GeoJSON"
            className="w-full file:mr-2 file:rounded file:bg-gray-100 file:px-2 file:py-1 dark:file:bg-gray-700"
            onChange={e => { void read(e.target.files?.[0]); e.target.value = ''; }} />
        </>
      )}
      {error && <p role="alert" className="text-red-600">{error}</p>}
    </div>
  );
}

export function PrismModelParams({ params, budget, roads, onRoads }: {
  params: PrismParams; budget: number; roads: RoadFile | null; onRoads: (value: RoadFile | null) => void;
}) {
  const dispatch = useAppDispatch();
  const custom = params.speedMode === 'custom';
  const set = (values: Partial<PrismParams>) => dispatch(updateParams(values));
  return (
    <div className="space-y-3 text-label text-body">
      <label className="block">
        Travel mode
        <select className={field} value={params.speedMode} onChange={e => set({ speedMode: e.target.value })}>
          <option value="walking">Walking · road profile</option>
          <option value="cycling">Cycling · road profile</option>
          <option value="transit">Transit · road proxy</option>
          <option value="driving">Driving · road speeds</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {custom && (
        <div>
          <label htmlFor="prism-custom-speed">Custom speed (km/h)</label>
          <NumberField id="prism-custom-speed" className={field} min={1} max={120} step="any" value={params.customSpeed}
            onValueChange={customSpeed => set({ customSpeed })} />
        </div>
      )}
      {!custom && (
        <>
          {params.speedMode === 'transit' && <p>Uses roads at 30 km/h before adjustment. No transit schedules.</p>}
          <label className="block">Speed adjustment
            <select className={field} value={params.speedAdjustment}
              onChange={e => set({ speedAdjustment: e.target.value as PrismParams['speedAdjustment'] })}>
              <option value="off">Free-flow speeds</option>
              <option value="auto">Auto · trajectory or time of day</option>
              <option value="manual">Manual factor</option>
            </select>
          </label>
          {params.speedAdjustment === 'manual' && (
            <label className="block">Speed factor ×{params.speedFactor.toFixed(2)}
              <input type="range" className="w-full" min={0.25} max={1.5} step={0.05}
                value={params.speedFactor} onChange={e => set({ speedFactor: Number(e.target.value) })} />
            </label>
          )}
        </>
      )}
      <div className="flex justify-between rounded bg-blue-50 dark:bg-blue-950 px-2 py-1.5">
        <span>Time budget</span><strong>{budget > 0 ? minutes(budget) : 'Set two times'}</strong>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="prism-activity">Min. activity (min)</label>
          <NumberField id="prism-activity" className={field} min={0} max={120} step="any"
            value={params.minActivityMinutes} onValueChange={minActivityMinutes => set({ minActivityMinutes })} />
        </div>
        <div>
          <label htmlFor="prism-slices">Time slices</label>
          <NumberField id="prism-slices" className={field} min={2} max={30} step={1}
            value={params.timeSlices} onValueChange={timeSlices => set({ timeSlices })} />
        </div>
      </div>
      <p className="text-muted-foreground">Slice count controls the displayed and exported times. The projection stays the same.</p>
      <RoadSource roads={roads} onChange={onRoads} />
    </div>
  );
}

const minutes = (sec: number) => Number((sec / 60).toFixed(2)) + ' min';

function ExportPrism({ result }: { result: PrismResult }) {
  const worker = useRef<Worker>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => worker.current?.terminate(), []);
  const save = () => {
    const w = new Worker(new URL('../services/prism.worker.ts', import.meta.url), { type: 'module' });
    worker.current = w;
    setBusy(true);
    setFailed(false);
    w.onerror = () => { setFailed(true); setBusy(false); w.terminate(); };
    w.onmessage = ({ data }) => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(data.blob);
      link.download = result.metrics.prism_model + '-prism.geojson';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      w.terminate();
      setBusy(false);
    };
    w.postMessage({ jobId: 1, export: true, result });
  };
  return (
    <>
      <button onClick={save} className={button + ' w-full'} disabled={busy}>
        <Download size={14} />{busy ? 'Preparing GeoJSON…' : 'Export prism GeoJSON'}
      </button>
      {failed && <p role="alert">GeoJSON export failed. Try a smaller time budget.</p>}
    </>
  );
}

export function PrismResultControls({ result }: { result: PrismResult }) {
  const dispatch = useAppDispatch();
  const view = useAppSelector(s => s.prismExplorer.view);
  const layers = useAppSelector(s => s.map.layers);
  const [playing, setPlaying] = useState(false);
  const m = result.metrics;
  const last = m.time_slices - 1;
  const clock = formatPrismTime(result.anchors[0].timestamp + m.total_budget_sec * 1000 * view.slice / last);
  const parts = layers.filter(l => l.type === 'prism');
  const change = (changes: Partial<PrismView>) => {
    dispatch(updatePrismView(changes));
    if (changes.focus !== undefined || changes.scale !== undefined) {
      dispatch(setViewState(prismCamera(result, { ...view, ...changes })));
    }
  };
  useEffect(() => {
    if (!playing) return;
    const timeout = window.setTimeout(() => {
      if (view.slice === last) setPlaying(false);
      else dispatch(updatePrismView({ slice: view.slice + 1 }));
    }, 650);
    return () => window.clearTimeout(timeout);
  }, [dispatch, playing, view.slice, last]);
  const stats = [
    ['Time budget', minutes(m.total_budget_sec)],
    ['Fastest trip', minutes(m.shortest_path_sec)],
    ['Max. activity', minutes(m.max_activity_sec)],
    ['Min. activity', minutes(m.min_activity_sec)],
    ['Reachable roads', (m.network_length_m / 1000).toFixed(2) + ' km'],
    ['A / B to road', Math.round(m.snap_a_m) + ' / ' + Math.round(m.snap_b_m) + ' m'],
    ['Speed factor', '×' + m.speed_factor.toFixed(2)],
  ];
  return (
    <section aria-label="Prism result" className="space-y-3 text-label text-body">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">Network + Hull prism</h3>
        <span className="flex items-center gap-1 text-xs font-medium text-success"><CheckCircle2 className="size-4" /> Complete</span>
      </div>
      <p className="flex gap-1.5 items-center tabular-nums">
        {formatPrismTime(result.anchors[0].timestamp)} → {formatPrismTime(result.anchors[1].timestamp)} local time
        <span className="truncate">· {result.settings.roadSource}</span>
      </p>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 border-y py-3 tabular-nums">
        {stats.map(([label, value], i) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className={i < 2 ? 'text-metric font-semibold text-foreground' : 'text-sm font-semibold'}>{value}</dd>
          </div>
        ))}
      </dl>
      {result.warnings.map(w => <p key={w} className="text-amber-700 dark:text-amber-400">{w}</p>)}
      <p className="rounded-md bg-blue-50 px-2.5 py-2 text-blue-900 dark:bg-blue-950 dark:text-blue-100">
        The blue hull can span unreachable blocks. Calculations and exports use the road network.
      </p>
      <div className={hasRoadDetail(m) ? 'grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-3' : ''}>
        <label className="block">Display
          <select className={field} value={view.mode}
            onChange={e => { setPlaying(false); change({ mode: e.target.value as PrismView['mode'], slice: Math.floor(last / 2) }); }}>
            <option value="continuous">Continuous hull with road slices</option>
            <option value="slices">Time slices</option>
            <option value="single">Single slice</option>
          </select>
        </label>
        {hasRoadDetail(m) && (
          <label className="block">Road detail
            <select className={field} value={view.roadDetail}
              onChange={e => { setPlaying(false); change({ roadDetail: e.target.value as PrismView['roadDetail'] }); }}>
              <option value="auto">Automatic</option>
              <option value="main">Main roads</option>
              <option value="all">All roads (slower)</option>
            </select>
          </label>
        )}
      </div>
      {view.mode === 'single' && (
        <div>
          <div className="flex justify-between tabular-nums"><span>{clock} local time</span><span>{view.slice + 1} / {last + 1}</span></div>
          <div className="flex items-center gap-2">
            <button className={button} aria-label={playing ? 'Pause slices' : 'Play slices'} onClick={() => {
              if (!playing && view.slice === last) change({ slice: 0 });
              setPlaying(!playing);
            }}>{playing ? <Pause size={14} /> : <Play size={14} />}</button>
            <input aria-label="Slice time" className="w-full" type="range" min={0} max={last} value={view.slice}
              onChange={e => { setPlaying(false); change({ slice: Number(e.target.value) }); }} />
          </div>
        </div>
      )}
      <label className="flex min-h-8 items-center gap-2 font-semibold"><input type="checkbox" checked={view.focus} onChange={() => change({ focus: !view.focus })} />Focused 3D view</label>
      {view.focus ? (
        <label className="block">Vertical scale ×{view.scale.toFixed(2)}
          <span className="block text-muted-foreground">Only the prism is shown. Turn off focus to align it with the trajectory.</span>
          <input type="range" className="w-full" min={0.25} max={2} step={0.05} value={view.scale} onChange={e => change({ scale: Number(e.target.value) })} />
        </label>
      ) : layers.some(l => l.trajectoryGroupId) && <label className="flex gap-2"><input type="checkbox" checked={view.trajectory} onChange={() => change({ trajectory: !view.trajectory })} />Observed trajectory</label>}
      <div className="grid gap-1 grid-cols-[repeat(auto-fit,minmax(160px,1fr))]">
        {parts.map(layer => (
          <label key={layer.id} className="flex min-h-8 min-w-0 items-center gap-2">
            <input type="checkbox" checked={layer.isVisible} onChange={() => {
              dispatch(updateLayer({ id: layer.id, changes: { isVisible: !layer.isVisible } }));
            }} />
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: 'rgb(' + layer.color.join(',') + ')' }} />
            {layer.label}
          </label>
        ))}
      </div>
      <ExportPrism result={result} />
    </section>
  );
}
