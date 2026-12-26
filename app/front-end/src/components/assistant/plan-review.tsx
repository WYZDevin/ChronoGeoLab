import { Button } from '@/components/ui/button';
import { MapPin, Play } from 'lucide-react';
import { TRAJECTORY, validateAction, type DataAction, type GridAction, type Options, type Column, type PrismAction, type TrajectoryAction } from '@/services/assistant/contracts';
import { useState } from 'react';
import { useAppSelector } from '@/stores/store';
import { describeDataset } from '@/services/assistant/contracts';
import type { Context, LocalBindings } from '@/services/assistant/dispatcher';
import { AnalysisScope } from '@/components/analysis-scope';

interface ReviewProps {
  context: Context;
  action: DataAction;
  previous?: DataAction;
  busy: boolean;
  onChange: (action: DataAction) => void;
  onRun: (bindings?: LocalBindings) => void;
  onDiscard: () => void;
}

const input = 'field mt-1 block w-full';

export function PrismPlanReview({ action, busy, onOpen, onDiscard }: {
  action: PrismAction; busy: boolean; onOpen: () => void; onDiscard: () => void;
}) {
  const { speedMode, customSpeed, speedAdjustment, speedFactor, timeSlices, minActivityMinutes } = action.options;
  const profile = speedMode === 'custom' ? `${customSpeed} km/h` : speedMode;
  const adjustment = speedAdjustment === 'manual' ? `×${speedFactor}` : speedAdjustment === 'auto' ? 'Automatic' : 'Free-flow speeds';
  return (
    <section aria-label="Review analysis" className="space-y-3 border-t bg-background py-3">
      <h3 className="flex items-center gap-2 font-semibold text-foreground"><MapPin size={16} /> Space-Time Prism</h3>
      <dl className="grid grid-cols-2 gap-2 text-label">
        <dt>Travel mode</dt><dd className="capitalize">{profile}</dd>
        {speedMode !== 'custom' && <><dt>Speed adjustment</dt><dd>{adjustment}</dd></>}
        <dt>Minimum activity</dt><dd>{minActivityMinutes} min</dd>
        <dt>Time slices</dt><dd>{timeSlices}</dd>
      </dl>
      <p className="text-xs text-muted-foreground">
        Check two timed anchors and the settings in Prism Explorer, then choose Start Building to run the analysis.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={onOpen}>Open Prism Explorer</Button>
        <Button variant="ghost" disabled={busy} onClick={onDiscard}>Discard plan</Button>
      </div>
    </section>
  );
}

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
    <div className="grid grid-cols-2 items-end gap-3">
      <label>Cell size (meters)
        <input className={input} type="number" min={0} max={100000} step="any"
          value={Number.isFinite(options.cellSizeMeters) ? options.cellSizeMeters : ''}
          onChange={e => onChange({ cellSizeMeters: e.target.valueAsNumber })} />
        <span className="text-xs text-muted-foreground">0 selects a size from the data.</span>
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
  const sources = useAppSelector(state => state.data.dataSources);
  const [environmentId, setEnvironmentId] = useState('');
  const [indicator, setIndicator] = useState('');
  const [singlePerson, setSinglePerson] = useState(false);
  const [focusId, setFocusId] = useState(context.focusId);
  const environment = sources[environmentId];
  const cube = action.toolId === 'space-time-cube' ? action.options : undefined;
  const presence = !!cube?.cubeMeasure && cube.cubeMeasure !== 'point_count';
  const dynamic = cube?.cubeMeasure === 'dynamic_exposure';
  const { fields } = context;
  const { options: o } = action;
  const idColumn = fields.find(f => f.ref === o.userIdField)?.name;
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
    if (focusId === '') invalid = 'Choose one ID or switch to all IDs.';
    if (presence && !o.userIdField && !singlePerson) invalid = 'Choose a grouping field or confirm a single person.';
    if (dynamic && (!environment || !indicator)) invalid = 'Choose the environmental data and indicator locally.';
  } catch (e) {
    invalid = e instanceof Error ? e.message : 'Review these settings.';
  }
  return (
    <section aria-label="Review analysis" className="border-t bg-background">
      <div className="bg-accent px-3 py-3">
        <h3 className="flex items-center gap-2 font-semibold text-foreground"><MapPin size={16} /> {tool?.name ?? 'Review analysis'}</h3>
        {context.source && <p className="mt-1 text-xs text-muted-foreground break-words">
          {context.source.name} · {context.source.featureCount.toLocaleString()} points
          {context.area && ' · Clip to active research area'}
        </p>}
      </div>
      <fieldset disabled={busy} className="min-w-0 space-y-3 py-4 text-label text-body">
        <div className="grid grid-cols-2 items-end gap-3">
          <Field label="Timestamp" fields={fields} empty="Select a column" value={action.attributes.time}
            onChange={time => onChange({ ...action, attributes: { time } })} />
          <Field label="Group by" fields={fields} empty="One trajectory" value={o.userIdField}
            onChange={userIdField => {
              setFocusId(undefined);
              patchDisplay({ userIdField, alignUserTime: !!userIdField && o.alignUserTime });
            }} />
        </div>
        {context.source && idColumn && <AnalysisScope source={context.source} field={idColumn}
          value={focusId} onChange={setFocusId} />}
        {action.toolId === 'space-time-cube' && <div className="space-y-2">
          <label className="block">Cube measure
            <select className={input} value={action.options.cubeMeasure ?? 'point_count'} onChange={e =>
              onChange({ ...action, options: { ...action.options, alignUserTime: false,
                cubeMeasure: e.target.value as typeof action.options.cubeMeasure } })}>
              <option value="point_count">Point count</option>
              <option value="person_minutes">Person-minutes</option>
              <option value="unique_individuals">Unique individuals</option>
              <option value="dynamic_exposure">Dynamic environmental exposure</option>
            </select>
          </label>
          {presence && <>
            {!o.userIdField && <label><input type="checkbox" checked={singlePerson}
              onChange={e => setSinglePerson(e.target.checked)} /> Single person</label>}
            <label className="block">Gap policy
              <select className={input} value={cube?.gapHandling ?? 'strict'} onChange={e => onChange({
                ...action, options: { ...action.options, gapHandling: e.target.value === 'linear' ? 'linear' : 'strict' } })}>
                <option value="strict">Strict</option><option value="linear">Linear (include long gaps)</option>
              </select></label>
            <label className="block">Gap limit (min)<input className={input} type="number" min="0.01" step="any"
              value={cube?.maxGapMinutes ?? 15} onChange={e => onChange({
                ...action, options: { ...action.options, maxGapMinutes: e.target.valueAsNumber } })}/></label>
          </>}
          {dynamic && <>
            <label className="block">Environment dataset
              <select className={input} value={environmentId} onChange={e => { setEnvironmentId(e.target.value); setIndicator(''); }}>
                <option value="">Choose a dataset</option>
                {Object.values(sources).filter(s => s.id !== context.source?.id).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></label>
            <label className="block">Indicator
              <select className={input} value={indicator} onChange={e => setIndicator(e.target.value)}>
                <option value="">Choose a numeric field</option>
                {environment && describeDataset(environment).filter(f => !['hour','timestamp'].includes(f.name))
                  .map(f => <option key={f.ref} value={f.name}>{f.name}</option>)}
              </select></label>
            <label className="block">Threshold (optional)<input className={input} type="number" step="any"
              value={cube?.exposureThreshold ?? ''} onChange={e => onChange({ ...action, options: { ...action.options,
                exposureThreshold: e.target.value === '' ? null : e.target.valueAsNumber } })}/></label>
            <p>Nearest valid hourly reading within {cube?.maxMatchMeters ?? 2000} m. The grid stays local.
              Matched readings go to the GIS backend. Units are detected from the field name.</p>
          </>}
        </div>}
        {o.userIdField && !presence && <label className="flex items-center gap-2">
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
            <select className="field" value={o.timeBreaks}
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
          {!trajectory.options.stayField && <div className="grid grid-cols-2 items-end gap-3">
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
          <div className="grid grid-cols-2 items-end gap-3">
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
          <p className="text-xs text-muted-foreground">{trajectory.options.stayField
            ? 'A longer gap closes the stay at the last matching label.'
            : 'The first point at or beyond the distance sets the end time. A longer gap discards an unconfirmed stay. Include last stay keeps a qualifying final stop without a recorded departure.'}</p>
        </div>}
        {action.toolId !== TRAJECTORY && <GridSettings options={action.options}
          onChange={changes => onChange({ ...action, options: { ...action.options, ...changes } })} />}
        {trajectory && previous?.toolId === TRAJECTORY && <p className="rounded-md bg-indigo-50 p-2 text-xs text-indigo-900 break-words">
          {changes(trajectory, previous, fields)}
        </p>}
        <p className="text-xs leading-5 text-muted-foreground">
          Run sends the selected data{context.area ? ' and research area' : ''} to the GIS backend.
          {previous ? ' This replaces the last assistant result.' : ' This adds a new map result.'}
        </p>
        {invalid && <p role="alert" className="text-sm text-warning">{invalid}</p>}
        <div className="flex gap-2">
          <Button disabled={!!invalid || busy} onClick={() => onRun({ focusId, ...(dynamic ? { environment, indicator } : {}), singlePerson: presence && !o.userIdField && singlePerson })}>
            <Play size={14} className="mr-2" /> Run analysis
          </Button>
          <Button variant="ghost" onClick={onDiscard}>Discard plan</Button>
        </div>
      </fieldset>
    </section>
  );
}
