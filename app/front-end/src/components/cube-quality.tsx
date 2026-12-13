import { useEffect, useRef, useState } from 'react';
import { Download, ScanLine } from 'lucide-react';
import Papa from 'papaparse';
import type { CubeQuality, CubeQualityPeriod } from '@/interfaces/cube-quality';
import type { DataSource } from '@/stores/data-slice';
import { backendApiService } from '@/services/backend-api-service';
import { scopeTrajectory } from '@/services/analysis-scope';
import { ensureLargeFile } from '@/services/large-file-cache';
import { isLargeFileStub } from '@/services/persistence-service';
import { Button } from './ui/button';

function duration(seconds: number) {
  if (seconds === 0) return '0 min';
  if (seconds < 60) return Number(seconds.toPrecision(3)) + ' s';
  return seconds >= 3600 ? (seconds / 3600).toFixed(2) + ' h' : Number((seconds / 60).toFixed(2)) + ' min';
}

function share(seconds: number, denominator: number | null) {
  return denominator ? (100 * seconds / denominator).toFixed(2) + '%' : 'Unavailable';
}

function downloadQuality(report: CubeQuality) {
  const rows = report.people.map(({ timeline, scenarios, ...summary }) => ({
    ...summary, gapHandling: report.gapHandling, maxGapMinutes: report.maxGapMinutes,
    spanCoverage: summary.spanSeconds ? summary.retainedSeconds / summary.spanSeconds : '',
    plannedCoverage: summary.plannedSeconds ? summary.retainedSeconds / summary.plannedSeconds : '',
    windowStartUTC: timeline.length ? new Date(timeline[0].start * 1000).toISOString() : '',
    windowEndUTC: timeline.length ? new Date(timeline[timeline.length - 1].end * 1000).toISOString() : '',
    ...Object.fromEntries(scenarios.map(s => ['strict_' + s.minutes + 'min_seconds', s.seconds])),
  }));
  const csv = Papa.unparse(rows, { escapeFormulae: true });
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'trajectory-quality.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const statusLabels = {
  retained: 'Reconstructed', gap: 'Long gap', outsideSpan: 'Outside fix span',
  interpolated: 'Long gap interpolated', break: 'Track break', overlap: 'Conflicting tracks',
};

function Timeline({ periods }: { periods: CubeQualityPeriod[] }) {
  const [selected, setSelected] = useState(0);
  if (!periods.length) return <p>No interval between fixes.</p>;
  const period = periods[selected];
  const stamp = (time: number) => new Date(time * 1000).toISOString().slice(0, 19).replace('T', ' ');
  const label = (p: CubeQualityPeriod) => statusLabels[p.status] + ' · ' + duration(p.end - p.start);
  return (
    <div className="space-y-1.5">
      <p className="font-medium">Timeline (UTC)</p>
      {periods.length <= 500 && <div className="flex overflow-hidden rounded">
        {periods.map((p, i) => (
          <button type="button" key={p.start} aria-label={label(p)} title={label(p)}
            style={{ flex: p.end - p.start }} onClick={() => setSelected(i)}
            className={'h-4 min-w-0 ' + (p.status === 'retained' ? 'bg-primary' :
              p.status === 'interpolated' ? 'bg-warning' : 'bg-muted-foreground/30')} />
        ))}
      </div>}
      <select aria-label="Inspect interval" className="field w-full" value={selected}
        onChange={e => setSelected(Number(e.target.value))}>
        {periods.map((p, i) => <option key={p.start} value={i}>{i + 1}. {label(p)}</option>)}
      </select>
      <p className="text-muted-foreground">{stamp(period.start)} – {stamp(period.end)}</p>
    </div>
  );
}

export function QualityReport({ report }: { report: CubeQuality }) {
  const [index, setIndex] = useState(report.people.length === 1 ? 0 : -1);
  const person = report.people[index];
  const row = person ?? report.total;
  const denominator = row.plannedSeconds ?? row.spanSeconds;
  const basis = row.plannedSeconds == null ? 'from first to last fix' : 'of planned time';
  const issues = [
    ['Duplicates', row.duplicates], ['Time conflicts', row.conflicts],
    ['Invalid times', row.invalidTimes], ['Invalid positions', row.invalidPositions],
    ['Out of order', row.outOfOrder],
  ] as const;
  return (
    <div role="region" className="space-y-3 text-xs tabular-nums" aria-label="Trajectory quality report">
      {report.people.length > 1 && <select className="field w-full" aria-label="Inspect person" value={index}
        onChange={e => setIndex(Number(e.target.value))}>
        <option value={-1}>All {report.people.length} people</option>
        {report.people.map((p, i) => <option key={p.person} value={i}>{p.person}</option>)}
      </select>}
      <div className="space-y-2" aria-live="polite">
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="font-medium">Trajectory quality index</span>
          <strong className="text-base">{row.qualityIndex == null ? 'Unavailable' : row.qualityIndex + ' / 100'}</strong>
        </div>
        {row.qualityIndex != null ? <>
          <div role="meter" aria-label="Trajectory quality index" aria-valuenow={row.qualityIndex}
            aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: row.qualityIndex + '%' }} />
          </div>
          <p className="text-muted-foreground">
            {duration(row.strictSeconds)} covered out of {duration(denominator)} {basis}.
            {' '}Gaps over {report.maxGapMinutes} min never add to the score.
          </p>
        </> : <p className="text-muted-foreground">No time span to score. Supply planned times or two distinct timestamps.</p>}
      </div>
      <details className="space-y-3">
        <summary className="cursor-pointer font-medium text-primary-hover">Coverage details and timeline</summary>
        <p className="font-medium">
          {report.gapHandling === 'strict' ? 'Strict' : 'Linear'} · {report.maxGapMinutes} min gap limit
        </p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1.5 [&_dd]:text-right">
          <dt>Input rows</dt><dd>{row.rows.toLocaleString()}</dd>
          <dt>First-to-last fix span</dt><dd>{duration(row.spanSeconds)}</dd>
          <dt>Reconstructed time</dt><dd className="font-semibold">{duration(row.retainedSeconds)}</dd>
          <dt>Unknown time</dt><dd>{duration(Math.max(0, (row.plannedSeconds ?? row.spanSeconds) - row.retainedSeconds))}</dd>
          <dt>Share of fix span</dt><dd>{share(row.retainedSeconds, row.spanSeconds)}</dd>
          {row.plannedSeconds != null && <>
            <dt>Planned time</dt><dd>{duration(row.plannedSeconds)}</dd>
            <dt>Planned coverage</dt><dd>{share(row.retainedSeconds, row.plannedSeconds)}</dd>
            <dt>Outside fix span</dt><dd>{duration(row.outsideSpanSeconds)}</dd>
          </>}
          {row.inAreaSeconds != null && <><dt>Assigned to cells</dt><dd>{duration(row.inAreaSeconds)}</dd></>}
          <dt>Longest interval</dt><dd>{duration(row.longestIntervalSeconds)}</dd>
          <dt>Excluded long gaps</dt><dd>{duration(row.gapSeconds)}</dd>
          {report.gapHandling === 'linear' && <>
            <dt>Included across long gaps</dt><dd className="text-warning">{duration(row.interpolatedGapSeconds)}</dd>
          </>}
          {row.breakSeconds > 0 && <><dt>Track breaks</dt><dd>{duration(row.breakSeconds)}</dd></>}
          {row.overlapSeconds > 0 && <><dt>Conflicting tracks</dt><dd>{duration(row.overlapSeconds)}</dd></>}
        </dl>
        <p className="text-muted-foreground">
          {row.plannedSeconds == null && 'No planned window. Coverage uses first to last fix only. '}
          Tracking quality is measured before area clipping.
        </p>
        {issues.some(([, value]) => value > 0) && <p className="text-warning">
          {issues.map(([name, count]) => name + ' ' + count).join(' · ')}
          {row.invalidTimes > 0 && '. Tracks with invalid times are excluded.'}
        </p>}
        <table className="w-full text-right [&_th]:font-medium [&_td]:py-1">
          <caption className="pb-1 text-left font-medium">Strict gap comparison</caption>
          <thead><tr><th className="text-left">Limit</th><th>Gaps</th><th>Retained</th><th>Of span</th></tr></thead>
          <tbody>{row.scenarios.map(s => (
            <tr key={s.minutes} className={s.minutes === report.maxGapMinutes ? 'bg-accent font-medium' : ''}>
              <td className="text-left">{s.minutes} min</td><td>{s.excludedIntervals}</td>
              <td>{duration(s.seconds)}</td><td>{share(s.seconds, row.spanSeconds)}</td>
            </tr>
          ))}</tbody>
        </table>
        {person && <Timeline key={person.person} periods={person.timeline} />}
      </details>
      <Button variant="outline" size="sm" type="button" onClick={() => downloadQuality(report)}>
        <Download /> Quality CSV{report.people.length > 1 && ' · all people'}
      </Button>
    </div>
  );
}

interface PreviewProps {
  source: DataSource;
  time: string;
  options: Record<string, unknown>;
  disabled: boolean;
}

export function QualityPreview({ source, time, options, disabled }: PreviewProps) {
  const [report, setReport] = useState<CubeQuality>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController>();
  useEffect(() => () => controller.current?.abort(), []);

  async function preview() {
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError('');
    try {
      const data = isLargeFileStub(source) ? await ensureLargeFile(source.id) : source.data;
      if (!data) throw new Error('Upload the original file again to inspect its timestamps.');
      if (request.signal.aborted) return;
      const { userIdField, singlePerson, trackIdField, maxGapMinutes, observationStart,
        observationEnd, gapHandling, cubeMeasure } = options;
      const result = await backendApiService.executeTool('space-time-cube', scopeTrajectory(data, options), {
        userIdField, singlePerson, trackIdField, maxGapMinutes, observationStart,
        observationEnd, gapHandling, cubeMeasure, qualityPreview: true,
      }, { time }, [source.id], undefined, request.signal);
      if (!result?.runMeta?.trajectoryQuality) throw new Error(result?.error ?? 'Quality preview unavailable.');
      if (!request.signal.aborted) setReport(result.runMeta.trajectoryQuality);
    } catch (e) {
      if (!request.signal.aborted) setError(e instanceof Error ? e.message : 'Quality preview failed.');
    } finally {
      if (!request.signal.aborted) setBusy(false);
    }
  }

  return (
    <div className="mx-3 mb-2 space-y-3 rounded-md border p-3">
      {!report && <p className="text-xs text-muted-foreground">The analysis includes a 0–100 time coverage score. You can preview it before running.</p>}
      {options.gapHandling === 'linear' && <p className="text-xs text-warning">
        Linear mode estimates positions through every gap within a track, even across hours or days.
      </p>}
      {!report && <Button type="button" size="sm" variant="outline" disabled={disabled || busy} onClick={preview}>
        <ScanLine /> {busy ? 'Checking…' : 'Preview quality index'}
      </Button>}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {report && <QualityReport report={report} />}
    </div>
  );
}
