import type { ReactNode } from 'react';
import type { PrismAnchorSlot, SelectedAnchor } from '@/interfaces/map-types';
import { formatAnchorTimestamp } from '@/utils/prism-time';
import { hasAnchorTime } from '@/utils/prism-anchors';

export function PrismAnchorLetter({ slot }: { slot: PrismAnchorSlot }) {
  return (
    <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${slot === 'A' ? 'bg-[#B91C1C]' : 'bg-[#1D4ED8]'}`}>
      {slot}
    </span>
  );
}

export function PrismAnchorRow({ slot, anchor, active, onClear, onEdit, disabled, children }: {
  slot: PrismAnchorSlot;
  anchor: SelectedAnchor | null;
  active?: boolean;
  onClear: () => void;
  onEdit?: () => void;
  disabled?: boolean;
  children?: ReactNode;
}) {
  const date = anchor && hasAnchorTime(anchor) ? new Date(anchor.timestamp) : undefined;
  return (
    <div
      role="group"
      aria-label={`Anchor ${slot}`}
      className={`grid min-h-9 min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2 rounded-md px-2 py-1 text-label tabular-nums ${
        active ? 'bg-accent ring-1 ring-primary/50' : 'bg-sidebar'
      }`}
    >
      <PrismAnchorLetter slot={slot} />
      <span className="min-w-0 text-body [overflow-wrap:anywhere]">
        {anchor ? anchor.label : active ? 'Click on the map' : 'Not selected'}
      </span>
      {anchor && (
        <div className="flex items-center">
          {onEdit && <button type="button" disabled={disabled} aria-label={`Edit anchor ${slot}`} onClick={onEdit}
            className="min-h-8 rounded-md px-2 text-xs font-medium text-primary-hover hover:bg-accent">Edit</button>}
          <button type="button" aria-label={`Clear anchor ${slot}`} disabled={disabled} onClick={onClear}
            className="min-h-8 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted">
            Clear
          </button>
        </div>
      )}
      {children ? <div className="col-span-3 min-w-0 py-1">{children}</div> : date && Number.isFinite(date.getTime()) && (
        <time dateTime={date.toISOString()} className="col-span-2 col-start-2 min-w-0 pb-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {formatAnchorTimestamp(date)}
        </time>
      )}
    </div>
  );
}
