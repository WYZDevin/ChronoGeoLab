// Shared by the original focused view and Network + Hull. The two models
// supply different road sections but use the same surface construction.
/** Convex hull of 2D points (Andrew's monotone chain), CCW without repeated last point. */
export function convexHull(pts: [number, number][]): [number, number][] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const u: [number, number][] = [];
  for (const q of p) {
    const l = u[u.length - 1];
    if (!l || l[0] !== q[0] || l[1] !== q[1]) u.push(q);
  }
  // A point or segment can still be an extreme of a larger union of hulls.
  if (u.length < 3) return u;
  const cross = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [];
  for (const q of u) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper: [number, number][] = [];
  for (let i = u.length - 1; i >= 0; i--) {
    const q = u[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

// Vertices per resampled cross-section ring (loft resolution around the body).
export const SURFACE_RING_RES = 48;

// One triangle of the lofted prism surface, in [lng, lat, z] coordinates.
export type SurfTri = { polygon: [number, number, number][] };

/**
 * Resample a convex ring to exactly `k` vertices by casting rays from its
 * centroid at uniform angles. Convexity guarantees one boundary hit per ray,
 * so every ring gets the same vertex count/ordering and consecutive rings can
 * be lofted vertex-to-vertex without twisting. Longitudes are pre-scaled by
 * cos(lat) so angles are measured in ground-metric proportions.
 */
export function resampleConvexRing(
  hull: [number, number][], k: number, cosLat: number,
): [number, number][] | null {
  const pts = hull.map(([lon, lat]) => [lon * cosLat, lat] as [number, number]);
  let cx = 0, cy = 0;
  for (const [x, y] of pts) { cx += x; cy += y; }
  cx /= pts.length; cy /= pts.length;

  const out: [number, number][] = [];
  for (let j = 0; j < k; j++) {
    const th = (2 * Math.PI * j) / k;
    const dx = Math.cos(th), dy = Math.sin(th);
    let bestT = 0;
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      const ex = x2 - x1, ey = y2 - y1;
      const denom = dx * ey - dy * ex;          // ray × edge
      if (Math.abs(denom) < 1e-18) continue;
      const t = ((x1 - cx) * ey - (y1 - cy) * ex) / denom;  // along the ray
      const u = ((x1 - cx) * dy - (y1 - cy) * dx) / denom;  // along the edge
      if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) bestT = Math.max(bestT, t);
    }
    if (bestT <= 0) return null; // degenerate ring
    out.push([(cx + bestT * dx) / cosLat, cy + bestT * dy]);
  }
  return out;
}

type HullRing = { z: number; pts: [number, number][] };

/** Connect the ordered rings and close the two ends at the timed anchors. */
export function loftPrism(
  rings: HullRing[], bottom: [number, number, number], top: [number, number, number],
): SurfTri[] {
  if (!rings.length) return [];
  const tris: SurfTri[] = [];
  const k = SURFACE_RING_RES;
  const at = (r: HullRing, j: number): [number, number, number] =>
    [r.pts[j % k][0], r.pts[j % k][1], r.z];

  for (let j = 0; j < k; j++) {
    tris.push({ polygon: [bottom, at(rings[0], j), at(rings[0], j + 1)] });
    const last = rings[rings.length - 1];
    tris.push({ polygon: [top, at(last, j + 1), at(last, j)] });
  }
  for (let i = 0; i < rings.length - 1; i++) {
    const a = rings[i], b = rings[i + 1];
    for (let j = 0; j < k; j++) {
      tris.push({ polygon: [at(a, j), at(a, j + 1), at(b, j + 1)] });
      tris.push({ polygon: [at(a, j), at(b, j + 1), at(b, j)] });
    }
  }
  return tris;
}
