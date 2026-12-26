import type { Viewport } from '@deck.gl/core';
import type { PrismAnchorPair } from '@/interfaces/map-types';

export function projectAnchorMarkers(anchors: PrismAnchorPair, viewport: Viewport) {
  const markers = anchors.flatMap((anchor, index) => {
    if (!anchor) return [];
    const [x, y, z] = viewport.project([anchor.lng, anchor.lat, anchor.alt]);
    if (!(z >= -1 && z <= 1 && x >= 0 && x <= viewport.width && y >= 0 && y <= viewport.height)) return [];
    return [{ anchor, slot: index === 0 ? 'A' as const : 'B' as const, x, y, offset: 0 }];
  });
  // Different times can share a position, especially in the top-down view.
  const [a, b] = markers;
  if (a && b && Math.abs(a.y - b.y) < 26) {
    const gap = b.x - a.x;
    a.offset = Math.max(0, (42 - Math.abs(gap)) / 2) * (gap < 0 ? 1 : -1);
    b.offset = -a.offset;
  }
  return markers;
}
