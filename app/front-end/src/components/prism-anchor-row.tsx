import type { PrismAnchorSlot, SelectedAnchor } from '@/interfaces/map-types';

export function PrismAnchorLetter({ slot }: { slot: PrismAnchorSlot }) {
  return (
    <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${slot === 'A' ? 'bg-red-700' : 'bg-blue-700'}`}>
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
  return (
    <div
      role="group"
      aria-label={`Anchor ${slot}`}
      className={`flex min-w-0 items-center gap-2 rounded-md px-2 py-1 text-xs ${
        active ? 'bg-blue-50 ring-1 ring-blue-400 dark:bg-blue-900/30' : 'bg-gray-50 dark:bg-gray-800'
      }`}
    >
      <PrismAnchorLetter slot={slot} />
      <span className="min-w-0 flex-1 truncate text-gray-700 dark:text-gray-300" title={anchor?.label}>
        {anchor ? anchor.label : active ? 'Click on the map' : 'Not selected'}
      </span>
      {anchor && (
        <button
          type="button"
          aria-label={`Clear anchor ${slot}`}
          onClick={onClear}
          className="shrink-0 cursor-pointer rounded px-2 py-1.5 font-medium text-gray-600 hover:bg-gray-200 focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-gray-300 dark:hover:bg-gray-700"
        >
          Clear
        </button>
      )}
    </div>
  );
}
