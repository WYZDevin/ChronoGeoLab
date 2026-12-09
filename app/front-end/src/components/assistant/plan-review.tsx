import { Button } from '@/components/ui/button';
import { MapPin, Play } from 'lucide-react';
import { TRAJECTORY, validateAction, type Action, type GridAction, type Options, type Column, type TrajectoryAction } from '@/services/assistant/contracts';
import type { Context } from '@/services/assistant/dispatcher';

interface ReviewProps {
  context: Context;
  action: Action;
  previous?: Action;
  busy: boolean;
  onChange: (action: Action) => void;
  onRun: () => void;
  onDiscard: () => void;
}

const input = 'mt-1 block h-9 w-full rounded-md border border-slate-300 bg-white px-2 text-sm font-normal text-slate-900';

function Field({ label, value, fields, empty, onChange }: {
  label: string; value: string; fields: Column[]; empty: string; onChange: (ref: string) => void;
}) {
  return (
    <label className="min-w-0">
      {label}
      <select className={input} value={value} onChange={e => onChange(e.target.value)}>
        <option value="">{empty}</option>
        {fields.map(f => <option key={f.ref} value={f.ref}>{f.name}</option>)}
      </select>
    </label>
  );
}

const labels: Record<keyof Options, string> = {
  showAxes: '3D axes', show2D: 'Ground path', timeBreaks: 'Axis labels',
  userIdField: 'Group by', alignUserTime: 'Align days', visualizeStay: 'Stay points',
  stayField: 'Stay label', timeWindow: 'Maximum gap', minStayMinutes: 'Minimum stay',
  stayDistanceThreshold: 'Departure distance', includeLastStay: 'Include last stay',
};

function changes(action: TrajectoryAction, previous: TrajectoryAction, fields: Column[]) {
  const name = (r: string) => fields.find(f => f.ref === r)?.name || 'none';
  const display = (k: keyof Options, v: Options[keyof Options]) => {
    if (k === 'userIdField' || k === 'stayField') return name(String(v));
    if (typeof v === 'boolean') return v ? 'on' : 'off';
    if (k === 'timeWindow') return Number((Number(v) * 60).toFixed(5)) + ' min';
    if (k === 'stayDistanceThreshold') return v + ' m';
    return k === 'minStayMinutes' ? v + ' min' : String(v);
  };
  const diff = (Object.keys(labels) as (keyof Options)[])
    .filter(k => action.options[k] !== previous.options[k])
    .map(k => labels[k] + ' ' + display(k, previous.options[k]) + ' → ' + display(k, action.options[k]));
  if (previous.attributes.time !== action.attributes.time) {
    diff.unshift('Time ' + name(previous.attributes.time) + ' → ' + name(action.attributes.time));
  }
  return diff.join(' · ') || 'Settings match the last run.';
}

function GridSettings({ options, onChange }: {
  options: GridAction['options'];
  onChange: (changes: Partial<GridAction['options']>) => void;
}) {
  return <div className="space-y-3 border-t pt-3">
    <div className="grid grid-cols-2 gap-3">
      <label>Cell size (meters)
        <input className={input} type="number" min={0} max={100000} step="any"
          value={Number.isFinite(options.cellSizeMeters) ? options.cellSizeMeters : ''}
          onChange={e => onChange({ cellSizeMeters: e.target.valueAsNumber })} />
        <span className="text-xs text-slate-500">0 selects a size from the data.</span>
      </label>
      <label>Time slice method
        <select className={input} value={options.timeSliceMethod}
          onChange={e => onChange({ timeSliceMethod: e.target.value as GridAction['options']['timeSliceMethod'] })}>
          <option value="equal_interval">Equal duration</option>
          <option value="equal_count">Equal point count</option>
          <option value="fixed_duration">Fixed duration</option>
        </select>
      </label>
      {options.timeSliceMethod === 'fixed_duration' ? <label>Hours per slice
        <input className={input} type="number" min={0.01} max={8760} step="any"
          value={Number.isFinite(options.sliceDurationHours) ? options.sliceDurationHours : ''}
          onChange={e => onChange({ sliceDurationHours: e.target.valueAsNumber })} />
      </label> : <label>Time slices
        <input className={input} type="number" min={1} max={240}
          value={Number.isFinite(options.timeSlices) ? options.timeSlices : ''}
          onChange={e => onChange({ timeSlices: e.target.valueAsNumber })} />
      </label>}
    </div>
    <label className="flex items-center gap-2">
      <input type="checkbox" checked={options.groundProjection}
        onChange={e => onChange({ groundProjection: e.target.checked })} /> 2D ground projection
    </label>
  </div>;
}

export function PlanReview({ context, action, previous, busy, onChange, onRun, onDiscard }: ReviewProps) {
  const { fields } = context;
  const { options: o } = action;
  const trajectory = action.toolId === TRAJECTORY ? action : null;
  const tool = context.tools.find(tool => tool.id === action.toolId);
  function patchDisplay(changes: Partial<Pick<Options, 'userIdField' | 'alignUserTime' | 'showAxes' | 'timeBreaks'>>) {
    if (action.toolId === TRAJECTORY) onChange({ ...action, options: { ...action.options, ...changes } });
    else onChange({ ...action, options: { ...action.options, ...changes } });
  }
  function patchTrajectory(changes: Partial<Options>) {
    if (trajectory) onChange({ ...trajectory, options: { ...trajectory.options, ...changes } });
  }
  let invalid = '';
  try {
    validateAction(action, fields);
  } catch (e) {
    invalid = e instanceof Error ? e.message : 'Review these settings.';
  }
  return (
    <section aria-label="Review analysis" className="rounded-xl border border-indigo-200 bg-white shadow-sm">
      <div className="border-b border-indigo-100 bg-indigo-50/60 px-4 py-3 rounded-t-xl">
        <h3 className="flex items-center gap-2 font-semibold text-indigo-950"><MapPin size={16} /> {tool?.name ?? 'Review analysis'}</h3>
        <p className="mt-1 text-xs text-slate-600 break-words">
          {context.source.name} · {context.source.featureCount.toLocaleString()} points
          {context.area && ' · Clip to active research area'}
        </p>
      </div>
      <fieldset disabled={busy} className="space-y-3 p-4 text-sm text-slate-700">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Timestamp" fields={fields} empty="Select a column" value={action.attributes.time}
            onChange={time => onChange({ ...action, attributes: { time } })} />
          <Field label="Group by" fields={fields} empty="One trajectory" value={o.userIdField}
            onChange={userIdField => patchDisplay({ userIdField, alignUserTime: !!userIdField && o.alignUserTime })} />
        </div>
        {o.userIdField && <label className="flex items-center gap-2">
          <input type="checkbox" checked={o.alignUserTime} onChange={e => patchDisplay({ alignUserTime: e.target.checked })} />
          {trajectory ? 'Align each user’s first day (UTC)' : 'Align each user’s start time'}
        </label>}
        <div className="flex flex-wrap gap-x-5 gap-y-2 border-t pt-3">
          {trajectory && <label className="flex items-center gap-2">
            <input type="checkbox" checked={trajectory.options.show2D} onChange={e => patchTrajectory({ show2D: e.target.checked })} /> 2D ground path
          </label>}
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={o.showAxes} onChange={e => patchDisplay({ showAxes: e.target.checked })} /> 3D axes
          </label>
          {o.showAxes && <label className="flex items-center gap-2">
            Labels
            <select className="rounded border p-1" value={o.timeBreaks}
              onChange={e => patchDisplay({ timeBreaks: e.target.value as Options['timeBreaks'] })}>
              {['auto', '1h', '4h', '12h', '24h'].map(v => <option key={v} value={v}>{v}</option>)}
            </select>
          </label>}
        </div>
        {trajectory && <label className="flex items-center gap-2 border-t pt-3 font-medium">
          <input type="checkbox" checked={trajectory.options.visualizeStay} onChange={e => patchTrajectory({ visualizeStay: e.target.checked })} />
          Detect stay points
        </label>}
        {trajectory?.options.visualizeStay && <div className="space-y-3">
          <Field label="Stay label" fields={fields} empty="Detect from GPS (Trackintel)" value={trajectory.options.stayField}
            onChange={stayField => patchTrajectory({ stayField })} />
          {!trajectory.options.stayField && <div className="grid grid-cols-2 gap-3">
            <label>Departure distance (meters)
              <input className={input} type="number" min={1} step="any"
                value={Number.isFinite(trajectory.options.stayDistanceThreshold) ? trajectory.options.stayDistanceThreshold : ''}
                onChange={e => patchTrajectory({ stayDistanceThreshold: e.target.valueAsNumber })} />
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={trajectory.options.includeLastStay}
                onChange={e => patchTrajectory({ includeLastStay: e.target.checked })} />
              Include last stay
            </label>
          </div>}
          <div className="grid grid-cols-2 gap-3">
            <label>Minimum stay (minutes)
              <input className={input} type="number" min={1} max={525600} step="any"
                value={Number.isFinite(trajectory.options.minStayMinutes) ? trajectory.options.minStayMinutes : ''}
                onChange={e => patchTrajectory({ minStayMinutes: e.target.valueAsNumber })} />
            </label>
            <label>Maximum gap (minutes)
              <input className={input} type="number" min={0.6} max={525600} step="any"
                value={Number.isFinite(trajectory.options.timeWindow) ? Number((trajectory.options.timeWindow * 60).toFixed(8)) : ''}
                onChange={e => patchTrajectory({ timeWindow: e.target.valueAsNumber / 60 })} />
            </label>
          </div>
          <p className="text-xs text-slate-500">{trajectory.options.stayField
            ? 'A longer gap closes the stay at the last matching label.'
            : 'The first point at or beyond the distance sets the end time. A longer gap discards an unconfirmed stay. Include last stay keeps a qualifying final stop without a recorded departure.'}</p>
        </div>}
        {action.toolId !== TRAJECTORY && <GridSettings options={action.options}
          onChange={changes => onChange({ ...action, options: { ...action.options, ...changes } })} />}
        {trajectory && previous?.toolId === TRAJECTORY && <p className="rounded-md bg-indigo-50 p-2 text-xs text-indigo-900 break-words">
          {changes(trajectory, previous, fields)}
        </p>}
        <p className="text-xs leading-5 text-slate-600">
          Run sends the selected data{context.area ? ' and research area' : ''} to the GIS backend.
          {previous ? ' This replaces the last assistant result.' : ' This adds a new map result.'}
        </p>
        {invalid && <p role="alert" className="text-sm text-amber-800">{invalid}</p>}
        <div className="flex gap-2">
          <Button disabled={!!invalid || busy} onClick={onRun} className="bg-indigo-600 hover:bg-indigo-700">
            <Play size={14} className="mr-2" /> Run analysis
          </Button>
          <Button variant="ghost" onClick={onDiscard}>Discard plan</Button>
        </div>
      </fieldset>
    </section>
  );
}
