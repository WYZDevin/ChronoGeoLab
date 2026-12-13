import { useState } from 'react';
import { Download } from 'lucide-react';
import Papa from 'papaparse';
import type { DynamicExposure } from '@/interfaces/cube-exposure';
import { Button } from './ui/button';

function downloadExposure(report: DynamicExposure) {
  const { people, total, ...settings } = report;
  const rows = [
    { scope: 'pooled', person: '', ...total, ...settings },
    ...people.map(row => ({ scope: 'person', ...row, ...settings })),
  ];
  const csv = Papa.unparse(rows, { escapeFormulae: true });
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'dynamic-exposure.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const format = (value: number | null, unit: string) => value == null ? 'Unavailable'
  : value.toLocaleString(undefined, { maximumSignificantDigits: 5 }) + ' ' + unit;
const minutes = (seconds: number | null) => format(seconds == null ? null : seconds / 60, 'min');

export function CubeExposureReport({ report }: { report: DynamicExposure }) {
  const [index, setIndex] = useState(-1);
  const row = report.people[index] ?? report.total;
  const sound = report.averaging === 'energy';
  return (
    <section aria-label="Dynamic exposure results" className="space-y-3 p-4 text-xs tabular-nums">
      <h3 className="text-sm font-semibold">Dynamic environmental exposure</h3>
      <select className="field w-full" aria-label="Exposure summary for" value={index}
        onChange={e => setIndex(Number(e.target.value))}>
        <option value={-1}>All participants · pooled time</option>
        {report.people.map((p, i) => <option key={p.person} value={i}>{p.person}</option>)}
      </select>
      <div className="space-y-1 rounded-md bg-accent p-3">
        <p className="break-words">{sound ? 'Equivalent sound level' : 'Time-weighted mean'} · {report.indicator}</p>
        <p className="text-metric font-semibold">{format(row.mean, report.unit)}</p>
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-2 [&_dd]:text-right">
        {!sound && <><dt>Cumulative exposure</dt><dd>{format(row.integral, report.unit + '·h')}</dd></>}
        {report.threshold != null && <>
          <dt>Time above {report.threshold} {report.unit}</dt><dd>{minutes(row.aboveThresholdSeconds)}</dd>
        </>}
        <dt>Matched time</dt><dd>{minutes(row.matchedSeconds)}</dd>
        <dt>In-area trajectory time</dt><dd>{minutes(row.durationSeconds)}</dd>
        <dt>Exposure coverage</dt>
        <dd>{row.coverage == null ? 'Unavailable' : (row.coverage * 100).toFixed(2) + '%'}</dd>
        {row.matchedShareOfPlan != null && <>
          <dt>Matched share of planned time</dt>
          <dd>{(row.matchedShareOfPlan * 100).toFixed(2)}%</dd>
        </>}
      </dl>
      {row.coverage != null && <div role="meter" aria-label="Exposure coverage" aria-valuemin={0}
        aria-valuemax={100} aria-valuenow={row.coverage * 100} className="h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary" style={{ width: row.coverage * 100 + '%' }} />
      </div>}
      <p className="text-muted-foreground">
        {sound ? 'Sound levels are averaged by energy over matched time.' : 'Only matched time contributes to the mean and integral.'}
        {report.threshold == null && ' Set a threshold to measure time above it.'}
      </p>
      {(row.missingTimeSeconds > 0 || row.invalidValueSeconds > 0 || row.tooFarSeconds > 0) && (
        <dl className="grid grid-cols-[1fr_auto] gap-1 rounded-md bg-warning-surface p-2 text-warning">
          {row.missingTimeSeconds > 0 && <><dt>No reading for this hour</dt><dd>{minutes(row.missingTimeSeconds)}</dd></>}
          {row.invalidValueSeconds > 0 && <><dt>Invalid readings</dt><dd>{minutes(row.invalidValueSeconds)}</dd></>}
          {row.tooFarSeconds > 0 && <><dt>Beyond {report.maxMatchMeters} m</dt><dd>{minutes(row.tooFarSeconds)}</dd></>}
        </dl>
      )}
      <Button type="button" variant="outline" size="sm" onClick={() => downloadExposure(report)}>
        <Download /> Exposure CSV{report.people.length > 1 && ' · all people'}
      </Button>
    </section>
  );
}
