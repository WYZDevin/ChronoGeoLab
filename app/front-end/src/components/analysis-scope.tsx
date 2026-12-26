import { useEffect, useId, useState } from 'react';
import type { DataSource } from '@/stores/data-slice';
import { idText } from '@/services/analysis-scope';
import { ensureLargeFile } from '@/services/large-file-cache';
import { isLargeFileStub } from '@/services/persistence-service';

interface Props {
  source: DataSource;
  field: string;
  value?: string;
  onChange: (value: string | undefined) => void;
}

const limit = 100;

/** Load the ID list on demand. The full dataset stays in its original store. */
function IdPicker({ source, field, value, onChange }: Props) {
  const [counts, setCounts] = useState<Map<string, number>>();
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const id = useId();
  useEffect(() => {
    let active = true;
    async function collect() {
      const data = isLargeFileStub(source) ? await ensureLargeFile(source.id) : source.data;
      if (!data) throw new Error('Upload the original dataset again to select an ID.');
      const ids = new Map<string, number>();
      // Yield between chunks so switching fields or cancelling a large scan stays responsive.
      for (let i = 0; i < data.features.length; i++) {
        if (i && i % 16384 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        if (!active) return;
        const key = idText(data.features[i], field);
        if (key) ids.set(key, (ids.get(key) ?? 0) + 1);
      }
      if (active) setCounts(ids);
    }
    collect().catch(e => { if (active) setError(e instanceof Error ? e.message : 'Could not read IDs.'); });
    return () => { active = false; };
  }, [source, field]);

  if (error) return <p className="text-xs text-warning" role="alert">{error}</p>;
  if (!counts) return <p className="text-xs text-muted-foreground" role="status">Reading IDs…</p>;
  if (!counts.size) return <p className="text-xs text-warning">No IDs found. Choose another column.</p>;
  const matches = new Set<string>();
  if (value && counts.has(value)) matches.add(value);
  if (counts.has(query)) matches.add(query);
  const search = query.toLowerCase();
  for (const key of counts.keys()) {
    if (matches.size >= limit) break;
    if (!search || key.toLowerCase().includes(search)) matches.add(key);
  }
  return <>
    {counts.size > limit && <input type="search" aria-label="Search IDs" placeholder="Search all IDs"
      className="field w-full" value={query} onChange={e => setQuery(e.currentTarget.value)} />}
    <label className="block text-label font-medium" htmlFor={id}>Person or trajectory ID</label>
    <select id={id} className="field w-full" value={value} onChange={e => onChange(e.currentTarget.value)}>
      <option value="" disabled>{matches.size ? 'Choose an ID' : 'No matching IDs'}</option>
      {[...matches].map(key => <option key={key} value={key}>{key} · {counts.get(key)!.toLocaleString()} points</option>)}
    </select>
    {counts.size > limit && <p className="text-xs text-muted-foreground">
      Showing up to {limit} of {counts.size.toLocaleString()} IDs. Search to narrow the list.
    </p>}
  </>;
}

export function AnalysisScope(props: Props) {
  const all = props.value === undefined;
  const group = useId();
  return <div className="mt-3 space-y-1.5">
    <fieldset className="space-y-1">
      <legend className="text-label font-medium">Analysis scope</legend>
      <div className="flex gap-5 text-label">
        <label className="flex min-h-8 cursor-pointer items-center gap-2">
          <input type="radio" name={group} checked={all} onChange={() => props.onChange(undefined)} /> All IDs
        </label>
        <label className="flex min-h-8 cursor-pointer items-center gap-2">
          <input type="radio" name={group} checked={!all} onChange={() => props.onChange('')} /> One ID
        </label>
      </div>
    </fieldset>
    {!all && <IdPicker key={JSON.stringify([props.source.id, props.field])} {...props} />}
  </div>;
}
