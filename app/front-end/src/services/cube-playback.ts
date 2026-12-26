import type { AnimationMode, CubeTimeline, DeckLayerDescriptor, TrajectorySegment } from '@/interfaces/map-types';
import { interpolate } from './trajectory-time-window';

// A slice is selected by its upper playback boundary. Both the player and
// the renderer must agree at exact boundaries, including the final frame.
export function cubeSlice(progress: number, count: number): number {
  return Math.min(count - 1, Math.max(0, Math.ceil(progress * count - 1e-9) - 1));
}

// When results are appended, use the finest visible timeline for the controls.
// Each run still renders its own slices at the shared fractional progress.
export function activeCubeTimeline(layers: DeckLayerDescriptor[]) {
  let timeline: CubeTimeline | undefined;
  for (const layer of layers) {
    if (layer.isVisible && layer.cubeTimeline && layer.cubeTimeline.count >= (timeline?.count ?? 2)) {
      timeline = layer.cubeTimeline;
    }
  }
  return timeline;
}

// The backend maps slice edges to evenly spaced Z planes, including for
// equal-count slices whose clock durations differ. Each path runs forward.
export function clipCubePath(
  segments: TrajectorySegment[], timeline: CubeTimeline, progress: number, mode: AnimationMode,
): TrajectorySegment[] {
  const { count, height } = timeline;
  const slice = cubeSlice(progress, count);
  if (count === 1 || height <= 0 || (mode === 'progressive' && slice === count - 1)) return segments;
  const low = mode === 'window' ? slice * height : 0;
  const high = slice === count - 1 ? Infinity : (slice + 1) * height;
  const visible: TrajectorySegment[] = [];
  for (const segment of segments) {
    const { source, target } = segment;
    const start = source[2];
    const end = target[2];
    if (end < low || start >= high) continue;
    if (start >= low && end <= high) {
      visible.push(segment);
    } else if (end > low) {
      visible.push({
        ...segment,
        source: start < low ? interpolate(source, target, (low - start) / (end - start)) : source,
        target: end > high ? interpolate(source, target, (high - start) / (end - start)) : target,
      });
    }
  }
  return visible;
}
