import type { PrismAnchorSlot, SelectedAnchor } from '@/interfaces/map-types';
import { formatAnchorTimestamp } from '@/utils/prism-time';

export function PrismAnchorLetter({ slot }: { slot: PrismAnchorSlot }) {
  return (
    <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${slot === 'A' ? 'bg-[#B91C1C]' : 'bg-[#1D4ED8]'}`}>
      {slot}
    </span>
  );
}

export function PrismAnchorRow({ slot, anchor, active, onClear }: {
  slot: PrismAnchorSlot;
  anchor: SelectedAnchor | null;
  active?: boolean;
  onClear: () => void;
}) {
  const date = anchor?.timestamp ? new Date(anchor.timestamp) : undefined;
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
        <button
          type="button"
          aria-label={`Clear anchor ${slot}`}
          onClick={onClear}
          className="min-h-8 shrink-0 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-muted"
        >
          Clear
        </button>
      )}
      {date && Number.isFinite(date.getTime()) && (
        <time dateTime={date.toISOString()} className="col-span-2 col-start-2 min-w-0 pb-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {formatAnchorTimestamp(date)}
        </time>
      )}
    </div>
  );
}
