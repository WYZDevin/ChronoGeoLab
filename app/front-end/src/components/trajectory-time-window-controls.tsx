import { useState, type FormEvent } from 'react';
import type { TrajectoryTimeWindow } from '@/interfaces/map-types';
import { DAY_MS, type TrajectoryTimeRange } from '@/services/trajectory-time-window';

interface TimeInput {
  day: string;
  value: string;
}

export interface TrajectoryTimeline {
  groupId: string;
  range: TrajectoryTimeRange;
}

function toInput(ms: number, range: TrajectoryTimeRange): TimeInput {
  const iso = new Date(ms).toISOString();
  return range.aligned
    ? { day: String(Math.floor((ms - range.startMs) / DAY_MS) + 1), value: iso.slice(11, -1) }
    : { day: '', value: iso.slice(0, -1) };
}

function fromInput(input: TimeInput, range: TrajectoryTimeRange): number {
  if (!input.value) return NaN;
  if (!range.aligned) return Date.parse(`${input.value}Z`);
  const day = Number(input.day);
  if (!Number.isInteger(day) || day < 1) return NaN;
  return range.startMs + (day - 1) * DAY_MS + Date.parse(`1970-01-01T${input.value}Z`);
}

const inputClass = 'min-w-0 rounded border border-gray-300 dark:border-gray-600 bg-transparent px-1.5 py-1 text-xs';

function TimeField({ label, input, aligned, onChange }: {
  label: string;
  input: TimeInput;
  aligned: boolean;
  onChange: (input: TimeInput) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="w-9 text-xs">{label}</span>
      {aligned && (
        <label className="flex items-center gap-1 text-xs">
          Day
          <input
            className={`w-16 ${inputClass}`}
            aria-label={`${label} day`}
            type="number"
            min={1}
            value={input.day}
            onChange={event => onChange({ ...input, day: event.target.value })}
          />
        </label>
      )}
      <input
        className={inputClass}
        aria-label={`${label} time (UTC)`}
        type={aligned ? 'time' : 'datetime-local'}
        step={0.001}
        value={input.value}
        onChange={event => onChange({ ...input, value: event.target.value })}
      />
    </div>
  );
}

function TimeWindowForm({ timeline, active, onChange }: {
  timeline: TrajectoryTimeline;
  active: TrajectoryTimeWindow | null;
  onChange: (window: TrajectoryTimeWindow | null) => void;
}) {
  const { groupId, range } = timeline;
  const [start, setStart] = useState(() => toInput(active?.startMs ?? range.startMs, range));
  const [end, setEnd] = useState(() => toInput(active?.endMs ?? range.endMs, range));
  const [error, setError] = useState('');

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const startMs = fromInput(start, range);
    const endMs = fromInput(end, range);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) {
      setError('Enter a start time before the end time.');
      return;
    }
    if (startMs < range.startMs || endMs > range.endMs) {
      setError('Choose times within the trajectory timeline.');
      return;
    }
    setError('');
    onChange({ groupId, startMs, endMs });
  };

  return (
    <form onSubmit={apply} className="grid gap-1.5 pt-2" noValidate>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        {range.aligned ? 'Aligned day and time (UTC)' : 'Calendar time (UTC)'}
      </p>
      <TimeField label="Start" input={start} aligned={range.aligned} onChange={setStart} />
      <TimeField label="End" input={end} aligned={range.aligned} onChange={setEnd} />
      {error && <p role="alert" className="text-xs text-red-600 dark:text-red-400">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" className="rounded bg-blue-600 px-2 py-1 text-xs text-white">
          Apply window
        </button>
      </div>
    </form>
  );
}

export function TrajectoryTimeWindowControls({ timelines, active, onChange }: {
  timelines: TrajectoryTimeline[];
  active: TrajectoryTimeWindow | null;
  onChange: (window: TrajectoryTimeWindow | null) => void;
}) {
  const [selected, setSelected] = useState(active?.groupId);
  const timeline = timelines.find(item => item.groupId === selected) ?? timelines[timelines.length - 1];
  const activeWindow = active?.groupId === timeline.groupId ? active : null;

  return (
    <details className="border-t border-gray-200 pt-1.5 dark:border-gray-700">
      <summary className="cursor-pointer text-xs font-medium">
        {active ? 'Time window active' : 'Time window'}
      </summary>
      {timelines.length > 1 && (
        <label className="mt-2 flex items-center gap-2 text-xs">
          Trajectory
          <select className={inputClass} value={timeline.groupId} onChange={event => setSelected(event.target.value)}>
            {timelines.map((item, index) => (
              <option key={item.groupId} value={item.groupId}>
                {index === 0 ? '3D Trajectory' : `3D Trajectory ${index + 1}`}
              </option>
            ))}
          </select>
        </label>
      )}
      <TimeWindowForm
        key={`${timeline.groupId}:${activeWindow?.startMs}:${activeWindow?.endMs}`}
        timeline={timeline}
        active={activeWindow}
        onChange={onChange}
      />
      {active && (
        <button
          type="button"
          className="mt-1.5 rounded border border-gray-300 px-2 py-1 text-xs dark:border-gray-600"
          onClick={() => onChange(null)}
        >
          Clear window
        </button>
      )}
    </details>
  );
}
