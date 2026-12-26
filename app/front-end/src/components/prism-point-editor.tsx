import { useState, type ReactNode } from 'react';
import { Crosshair, X } from 'lucide-react';
import type { PrismAnchorSlot, SelectedAnchor } from '@/interfaces/map-types';
import {
  anchorFields, hasAnchorTime, MAX_BUDGET_MINUTES, parseLocalTime, validCoordinate, type AnchorFields,
} from '@/utils/prism-anchors';
import { formatAnchorTimestamp } from '@/utils/prism-time';
import { PrismAnchorLetter, PrismAnchorRow } from './prism-anchor-row';
import { IconButton } from './ui/icon-button';

interface Props {
  slot: PrismAnchorSlot;
  anchor: SelectedAnchor | null;
  draft?: AnchorFields;
  active: boolean;
  compact: boolean;
  disabled: boolean;
  children?: ReactNode;
  onEdit: () => void;
  onChange: (fields: AnchorFields) => void;
  onPick: () => void;
  onClear: () => void;
}

export function PrismPointEditor({ slot, anchor, draft, active, compact, disabled, onEdit, onChange, onPick, onClear, children }: Props) {
  const [editing, setEditing] = useState(false);
  const clear = () => { setEditing(false); onClear(); };
  if (anchor && (compact || (!draft && (slot === 'B' || hasAnchorTime(anchor)) && !editing))) {
    return <PrismAnchorRow slot={slot} anchor={anchor} active={active} disabled={disabled} onClear={clear}
      onEdit={() => { setEditing(true); onEdit(); }}>{children}</PrismAnchorRow>;
  }

  const fields = draft ?? anchorFields(anchor);
  const name = `Anchor ${slot}`;
  const errors = {
    lat: fields.lat && !validCoordinate(fields.lat, 90) ? 'Use −90 to 90.' : '',
    lng: fields.lng && !validCoordinate(fields.lng, 180) ? 'Use −180 to 180.' : '',
    time: fields.time && parseLocalTime(fields.time) === null ? 'Choose a valid local time.' : '',
  };
  function field(key: keyof AnchorFields, label: string) {
    const id = `prism-${slot}-${key}`;
    const error = errors[key];
    return (
      <div className={key === 'time' ? 'col-span-2 min-w-0' : 'min-w-0'}>
        <label className="mb-1 block text-xs font-medium" htmlFor={id}>{label}</label>
        <input id={id} aria-label={`${name} ${key === 'time' ? 'local time' : label.toLowerCase()}`} className="field w-full tabular-nums"
          {...(key === 'time' ? { type: 'datetime-local', step: fields.time.includes('.') ? 0.001 : 1 }
            : { type: 'number', step: 'any', min: key === 'lat' ? -90 : -180, max: key === 'lat' ? 90 : 180,
                placeholder: key === 'lat' ? '−90 to 90' : '−180 to 180' })}
          required value={fields[key]} aria-invalid={!!error} aria-describedby={error ? id + '-error' : undefined}
          onChange={event => onChange({ ...fields, [key]: event.currentTarget.value })} />
        {error && <p id={id + '-error'} role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
      </div>
    );
  }

  return (
    <fieldset aria-label={name} disabled={disabled} className="min-w-0 space-y-2">
      <div className="flex items-center gap-2">
        <PrismAnchorLetter slot={slot} />
        <span className="flex-1 text-sm font-semibold text-foreground">{slot === 'A' ? 'Start point' : 'End point'}</span>
        <button type="button" aria-label={`Pick anchor ${slot} on map`} aria-pressed={active} onClick={onPick}
          className="flex min-h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-primary-hover hover:bg-accent aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-primary/50">
          <Crosshair className="size-4" />{active ? 'Picking on map' : 'Pick on map'}
        </button>
        {(anchor || fields.lat || fields.lng || fields.time) && (
          <IconButton title={`Clear anchor ${slot}`} className="size-8 text-muted-foreground" onClick={clear}><X /></IconButton>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        {field('lat', 'Latitude')}
        {field('lng', 'Longitude')}
        {slot === 'A' && field('time', 'Start time (local)')}
      </div>
      {children}
    </fieldset>
  );
}

export function PrismTimeBudget({ value, start, duration, disabled, onChange }: {
  value: string; start: number | null; duration: number | null; disabled: boolean; onChange: (value: string) => void;
}) {
  const invalid = value !== '' && duration === null;
  const end = start !== null && duration !== null ? new Date(start + duration) : null;
  return (
    <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-x-3 gap-y-1">
      <label className="text-xs font-medium" htmlFor="prism-budget">Time budget (min)</label>
      <span className="text-xs font-medium text-muted-foreground">Arrival at B</span>
      <input id="prism-budget" type="number" required min={0} max={MAX_BUDGET_MINUTES} step="any"
        className="field w-full tabular-nums" placeholder="e.g. 30" disabled={disabled}
        aria-invalid={invalid} aria-describedby={invalid ? 'prism-budget-error' : undefined}
        value={value} onChange={event => onChange(event.currentTarget.value)} />
      <div className="flex min-h-9 items-center text-xs text-muted-foreground tabular-nums" aria-live="polite">
        {end ? <time dateTime={end.toISOString()} className="text-foreground">{formatAnchorTimestamp(end)}</time>
          : start === null ? 'Set a start time' : '—'}
      </div>
      {invalid && <p id="prism-budget-error" role="alert" className="col-span-2 text-xs text-destructive">
        Enter more than 0 and up to {MAX_BUDGET_MINUTES} minutes.
      </p>}
    </div>
  );
}
