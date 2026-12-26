import { WebMercatorViewport } from '@deck.gl/core';
import type { MapViewState, PrismAnchorPair } from '@/interfaces/map-types';
import { projectAnchorMarkers } from '@/utils/anchor-markers';
import { hasAnchorTime } from '@/utils/prism-anchors';
import { getMapHoverInfo, type MapHoverInfo } from '@/utils/map-hover';
import { PrismAnchorLetter } from './prism-anchor-row';

export function PrismAnchorMarkers({ anchors, viewState, width, height, onHover }: {
  anchors: PrismAnchorPair;
  viewState: MapViewState;
  width: number;
  height: number;
  onHover?: (info: MapHoverInfo | null) => void;
}) {
  const viewport = new WebMercatorViewport({ ...viewState, width, height });
  const markers = projectAnchorMarkers(anchors, viewport);
  return (
    <div className="pointer-events-none absolute inset-0 z-[1] overflow-hidden">
      {markers.map(({ slot, anchor, x, y, offset }) => {
        const show = () => onHover?.(getMapHoverInfo({
          object: hasAnchorTime(anchor) ? anchor : { ...anchor, timestamp: undefined }, x: x + offset, y,
        }, undefined, `Anchor ${slot}`));
        const clear = () => onHover?.(null);
        return (
          <div key={slot} className="absolute" style={{ left: x, top: y }}>
            {offset !== 0 && (
              <>
                <span aria-hidden="true" className="absolute h-px bg-slate-800 ring-1 ring-white"
                  style={{ left: Math.min(0, offset), width: Math.abs(offset) }} />
                <span aria-hidden="true" className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-slate-800 ring-1 ring-white" />
              </>
            )}
            <span
              role="img"
              aria-label={`Anchor ${slot} on map`}
              tabIndex={onHover ? 0 : undefined}
              onPointerEnter={show} onFocus={show} onPointerLeave={clear} onBlur={clear}
              className="absolute -translate-x-1/2 -translate-y-1/2 rounded-full shadow-md ring-2 ring-white"
              style={{ left: offset, pointerEvents: onHover ? 'auto' : undefined }}
            >
              <PrismAnchorLetter slot={slot} />
            </span>
          </div>
        );
      })}
    </div>
  );
}
