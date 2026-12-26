import { useState } from 'react';
import type { FeatureCollection } from '@/interfaces/data-interfaces';
import type { MapSnapshot } from './snapshot';

export function mapTables(map: MapSnapshot) {
  const labels = new Map<string, string | null>();
  for (const layer of map.layers) {
    // Several prism parts share a dataset and its collective name.
    labels.set(layer.datasetId, labels.has(layer.datasetId) ? null : layer.label);
  }
  const tables: { label: string; data: FeatureCollection }[] = Object.values(map.datasets)
    .map(dataset => ({ label: labels.get(dataset.id) ?? dataset.label, data: dataset.data }));
  if (map.researchArea) tables.push({ label: 'Research area', data: map.researchArea });
  const markers = [...map.pins, ...map.anchors.filter(anchor => anchor !== null)];
  if (markers.length) tables.push({
    label: 'Map markers',
    data: {
      type: 'FeatureCollection',
      features: markers.map(({ lng, lat, alt, ...properties }) => ({
        type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat, alt] }, properties,
      })),
    },
  });
  return tables;
}

function DataValue({ value, label }: { value: unknown; label?: string }) {
  const [open, setOpen] = useState(false);
  if (value == null || typeof value !== 'object') return value == null ? '—' : String(value);
  return (
    <details onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>{label ?? (Array.isArray(value) ? `List (${value.length})` : 'Object')}</summary>
      {open && <pre className="max-h-48 max-w-80 overflow-auto p-1">{JSON.stringify(value, null, 2)}</pre>}
    </details>
  );
}

const PAGE_SIZE = 25;

export function FeatureTable({ tables }: { tables: ReturnType<typeof mapTables> }) {
  const [selected, setSelected] = useState(0);
  const [page, setPage] = useState(0);
  const table = tables[selected];
  if (!table) return <p className="p-4">No feature data.</p>;
  const features = table.data.features;
  const start = page * PAGE_SIZE;
  const rows = features.slice(start, start + PAGE_SIZE);
  const fields = [...new Set(rows.flatMap(f => Object.keys(f.properties ?? {})))]
    .sort((a, b) => Number(a.startsWith('_')) - Number(b.startsWith('_')));
  return (
    <section aria-label="Map data" className="flex min-h-0 flex-1 flex-col gap-2 p-4">
      <h2 className="font-semibold">Map data</h2>
      <select aria-label="Dataset" className="field shrink-0" value={selected}
        onChange={e => { setSelected(Number(e.target.value)); setPage(0); }}>
        {tables.map(({ label }, i) => <option key={i} value={i}>{label}</option>)}
      </select>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span aria-live="polite">{rows.length ? `${start + 1}–${start + rows.length} of ` : ''}{features.length.toLocaleString()} features</span>
        {features.length > PAGE_SIZE && <div className="flex gap-1">
          <button className="field disabled:opacity-50" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
          <button className="field disabled:opacity-50" disabled={start + rows.length >= features.length}
            onClick={() => setPage(page + 1)}>Next</button>
        </div>}
      </div>
      <div className="min-h-0 overflow-auto rounded-md border" tabIndex={0} aria-label="Feature attributes">
        <table aria-label={table.label} className="w-full border-collapse text-left text-xs tabular-nums [&_td]:border-t [&_td]:p-2 [&_th]:p-2">
          <thead className="sticky top-0 bg-sidebar"><tr>
            <th>#</th><th>Geometry</th>{fields.map(key => <th key={key}>{key}</th>)}
          </tr></thead>
          <tbody>{rows.map((feature, i) => (
            <tr key={`${selected}-${start + i}`} className="align-top">
              <td>{start + i + 1}</td>
              <td><DataValue value={feature.geometry} label={feature.geometry?.type} /></td>
              {fields.map(key => <td key={key}><DataValue value={feature.properties?.[key]} /></td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}
