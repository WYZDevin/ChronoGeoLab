import { useEffect, useRef, useState } from 'react';
import { Download, Shapes, Upload } from 'lucide-react';
import Papa from 'papaparse';
import { useAppSelector } from '@/stores/store';
import { useResolvedCapabilities } from '@/services/execution-resolver';
import { ensureLargeFile } from '@/services/large-file-cache';
import { isLargeFileStub } from '@/services/persistence-service';
import {
  inspectEnvironment, runPolygonExposure, type ExposureSource, type PolygonEnvironment,
  type PolygonReport, type PolygonRow,
} from '@/services/polygon-exposure';
import { Button } from './ui/button';
import { SettingsGroup } from './ui/settings-group';

const format = (value: number) => value.toLocaleString(undefined, { maximumSignificantDigits: 5 });
const coverage = (row: PolygonRow) => row.coverage == null ? 'Unavailable' : (row.coverage * 100).toFixed(2) + '%';
const SAMPLE_NAME = 'Simulated Toronto polygons';

function download(report: PolygonReport, sample: boolean) {
  const { indicator, averaging, hourly } = report;
  const rows = report.rows.map(row => ({ indicator, averaging, hourly, ...row, ...(sample && { sample: SAMPLE_NAME }) }));
  const csv = Papa.unparse(rows, { escapeFormulae: true });
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'polygon-exposure.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Estimate({ row, label, sound }: { row: PolygonRow; label: string; sound: boolean }) {
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-medium">{label}</span>
        {row.exposure == null ? <strong className="text-warning">No match</strong>
          : <strong className="text-base text-foreground">{format(row.exposure)}{sound && ' dB'}</strong>}
      </div>
      <div className="flex flex-wrap justify-between gap-x-2 text-muted-foreground">
        <span>Coverage {coverage(row)}</span>
        <span>{format(row.coveredWeight)} / {format(row.totalWeight)} {row.weightUnit}</span>
      </div>
      {row.exposure == null && <p className="text-warning">{row.totalWeight === 0
        ? 'No weight available for this estimate.'
        : 'Check polygon locations, indicator values and UTC hours.'}</p>}
    </div>
  );
}

function ExposureResults({ report, source, sample }: { report: PolygonReport; source: ExposureSource; sample: boolean }) {
  const [index, setIndex] = useState(-1);
  const sound = report.averaging === 'energy';
  const pooled = report.rows.find(r => r.scope === 'pooled');
  const people = report.rows.filter(r => r.scope === 'person');
  const network = report.rows.filter(r => r.scope === 'network');
  const slices = report.rows.filter(r => r.scope === 'slice');
  const start = source.kind === 'prism' ? source.prism.anchors[0].timestamp : 0;
  return (
    <section aria-label="Polygon exposure results" className="space-y-3 border-t pt-3 text-xs tabular-nums">
      <h4 role="status" className="break-words text-label font-semibold">
        {report.indicator} · {sound ? 'Energy mean (dB)' : 'Arithmetic mean'}
        {sample && ' · Simulated'}
      </h4>
      {pooled && <>
        {people.length > 0 && <select className="field w-full" aria-label="Polygon exposure for" value={index}
          onChange={e => setIndex(Number(e.target.value))}>
          <option value={-1}>All participants · pooled time</option>
          {people.map((row, i) => <option key={row.person} value={i}>{row.person}</option>)}
        </select>}
        <Estimate row={people[index] ?? pooled} sound={sound} label="Time-weighted mean" />
      </>}
      {network.map(row => <Estimate key={row.weight} row={row} sound={sound}
        label={row.weight === 'pdt' ? 'Potential dwell time (PDT)' : 'Road length'} />)}
      {network.length > 0 && <p className="text-muted-foreground">
        {network[0].weightUnit === 's'
          ? 'This stationary prism uses available time at one point. There is no road length to compare.'
          : 'PDT estimates potential exposure by weighting reachable roads by length and available time.'}
        {report.hourly && network[0].weightUnit !== 's' && !network.some(row => row.weight === 'length') &&
          ' Road length alone cannot distinguish readings across UTC hours.'}
      </p>}
      {slices.length > 0 && <div className="max-h-52 overflow-auto" tabIndex={0}>
        <table className="w-full text-right [&_th]:font-medium [&_td]:py-1">
          <caption className="pb-1 text-left font-medium">Time slices (UTC)</caption>
          <thead className="sticky top-0 bg-background"><tr>
            <th className="text-left">Slice</th><th>Weight</th><th>Mean</th><th>Coverage</th>
          </tr></thead>
          <tbody>{slices.map(row => <tr key={row.slice}>
            <td className="text-left">{row.slice == null ? '' : row.slice + 1} · {row.elapsedSeconds != null &&
              new Date(start + row.elapsedSeconds * 1000).toISOString().slice(11, 19)}</td>
            <td>{row.weight === 'uniform' ? 'Points' : 'Length'}</td>
            <td>{row.exposure == null ? 'No match' : format(row.exposure)}</td>
            <td>{coverage(row)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      <p className="text-muted-foreground">Coverage is matched weight divided by total weight. Only matched values enter the mean.</p>
      <Button type="button" variant="outline" size="sm" onClick={() => download(report, sample)}>
        <Download /> Polygon exposure CSV
      </Button>
    </section>
  );
}

type ReadEnvironment = (signal: AbortSignal) => File | Promise<GeoJSON.FeatureCollection>;

export function PolygonExposure({ source }: { source: ExposureSource }) {
  const path = source.kind === 'path';
  const { canRunBackend } = useResolvedCapabilities(path ? 'space-time-cube' : 'space-time-prism');
  const datasets = useAppSelector(s => s.data.dataSources);
  const polygons = Object.values(datasets).filter(ds => isLargeFileStub(ds) ||
    ['Polygon', 'MultiPolygon'].includes(ds.data.features[0]?.geometry?.type));
  const fileInput = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController>();
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState<{ name: string; environment: PolygonEnvironment; sample: boolean }>();
  const [indicator, setIndicator] = useState('');
  const [averaging, setAveraging] = useState<PolygonReport['averaging']>('arithmetic');
  const [report, setReport] = useState<PolygonReport>();
  useEffect(() => () => request.current?.abort(), []);

  function changeIndicator(field: string) {
    setIndicator(field);
    setAveraging(/(?:^|[^a-z])db(?:a|\(a\))?(?:$|[^a-z])/i.test(field) ? 'energy' : 'arithmetic');
    setReport(undefined);
    setError('');
  }

  async function perform(label: string, action: (signal: AbortSignal) => Promise<void>) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(label);
    setError('');
    try {
      await action(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Check your data and try again.');
    } finally {
      if (!controller.signal.aborted) setBusy('');
    }
  }

  function load(name: string, read: ReadEnvironment, sample = false) {
    setLoaded(undefined);
    setReport(undefined);
    void perform('Checking polygons…', async signal => {
      const input = await read(signal);
      signal.throwIfAborted();
      const environment = await inspectEnvironment(input, signal);
      if (signal.aborted) return;
      setLoaded({ name, environment, sample });
      changeIndicator(environment.fields[0]);
    });
  }

  function run() {
    if (!loaded || busy || !canRunBackend) return;
    void perform('Estimating exposure…', async signal => {
      const result = await runPolygonExposure(source, loaded.environment, indicator, averaging, signal);
      if (!signal.aborted) setReport(result);
    });
  }

  const summary = busy ? 'In progress…' : error ? 'Review the error and try again' : report ? 'View results or download CSV'
    : path ? 'Estimate exposure along the reconstructed path' : 'Compare reachable roads and time slices';
  return (
    <SettingsGroup title="Polygon exposure" icon={Shapes} summary={summary}>
      <fieldset disabled={!!busy} className="min-w-0 space-y-2 text-label text-body">
        <legend className="font-medium">Environment polygons · WGS84</legend>
        <p className="text-xs text-muted-foreground">
          Use polygons that do not overlap within each hour. An optional <code>hour</code> field (0–23 UTC)
          repeats daily. Without it, values stay constant.
        </p>
        <div className="flex flex-wrap gap-2">
          <input type="file" hidden ref={fileInput} accept=".geojson,.json" aria-label="Environment GeoJSON"
            onChange={e => {
              const file = e.target.files?.[0];
              if (file) load(file.name, () => file);
              e.target.value = '';
            }} />
          <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
            <Upload /> GeoJSON
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => load(SAMPLE_NAME, async signal => {
            const response = await fetch(import.meta.env.BASE_URL + 'examples/polygon-exposure.geojson', { signal });
            if (!response.ok) throw new Error('Sample unavailable. Upload a GeoJSON file instead.');
            return response.json();
          }, true)}>Use sample polygons</Button>
        </div>
        {polygons.length > 0 && <select value="" className="field w-full" aria-label="Saved environment polygons"
          onChange={e => {
            const ds = datasets[e.target.value];
            if (ds) load(ds.name, async () => {
              const data = isLargeFileStub(ds) ? await ensureLargeFile(ds.id) : ds.data;
              if (!data) throw new Error('Dataset unavailable. Upload the original GeoJSON file.');
              return data;
            });
          }}>
          <option value="">Choose from Data…</option>
          {polygons.map(ds => <option key={ds.id} value={ds.id}>{ds.name}</option>)}
        </select>}
        {loaded && <>
          <p className="break-words text-xs text-muted-foreground">
            {loaded.name} · {loaded.environment.count.toLocaleString()} features · {loaded.environment.hourly ? 'Hourly (UTC)' : 'Static'}
          </p>
          <label className="block">Indicator
            <select aria-label="Indicator" className="field mt-1 w-full" value={indicator} onChange={e => changeIndicator(e.target.value)}>
              {loaded.environment.fields.map(field => <option key={field} value={field}>{field}</option>)}
            </select>
          </label>
          <label className="block">Averaging
            <select aria-label="Averaging" className="field mt-1 w-full" value={averaging} onChange={e => {
              setAveraging(e.target.value as PolygonReport['averaging']);
              setReport(undefined);
              setError('');
            }}>
              <option value="arithmetic">Arithmetic mean</option>
              <option value="energy">Energy mean (dB)</option>
            </select>
          </label>
          <p className="text-xs text-muted-foreground">
            Run sends only geometry, the selected indicator, optional hour and {path
              ? 'path timing and person IDs' : 'road time windows and slice timing'} to the GIS backend.
          </p>
          {!canRunBackend && <p role="status" className="text-xs text-warning">GIS backend unavailable. Check Settings.</p>}
          <Button type="button" disabled={!canRunBackend || !!busy} onClick={run}>Run polygon exposure</Button>
        </>}
      </fieldset>
      {busy && <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span role="status">{busy}</span>
        <Button type="button" variant="outline" size="sm" onClick={() => {
          request.current?.abort();
          setBusy('');
        }}>Cancel</Button>
      </div>}
      {error && <p role="alert" className="break-words rounded-md bg-danger-surface p-2 text-xs text-destructive">{error}</p>}
      {report && loaded && <>
        {(busy || error) && <p className="text-xs text-muted-foreground">Previous results for these settings</p>}
        <ExposureResults report={report} source={source} sample={loaded.sample} />
      </>}
    </SettingsGroup>
  );
}
