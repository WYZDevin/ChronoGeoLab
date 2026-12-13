import type { FeatureCollection, GeoJSONFeature } from '@/interfaces/data-interfaces';

// Compare by the text shown in the picker. Keep zero and leading zeros distinct.
export function idText(feature: GeoJSONFeature, field: string): string {
  const value: unknown = feature.properties?.[field];
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return typeof value === 'string' && value.trim() ? value : '';
}

/** An omitted focus keeps the complete input, including rows without IDs.
 * Never fall back to all participants if an individual selection is stale. */
export function scopeTrajectory(data: FeatureCollection, options: Record<string, unknown>): FeatureCollection {
  const { userIdField, focusId } = options;
  if (focusId === undefined) return data;
  if (typeof userIdField !== 'string' || !userIdField || typeof focusId !== 'string' || !focusId.trim()) {
    throw new Error('Choose one ID or switch to all IDs.');
  }
  const features = data.features.filter(feature => idText(feature, userIdField) === focusId);
  if (!features.length) throw new Error('This ID is missing from the dataset. Choose another ID.');
  return { type: 'FeatureCollection', features };
}
