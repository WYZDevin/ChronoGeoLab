import type { SelectedAnchor } from '@/interfaces/map-types';

/** Keep incomplete entries as text. Only a valid coordinate pair gets a map marker. */
export type AnchorFields = { lat: string; lng: string; time: string };

export function hasAnchorTime(anchor: SelectedAnchor | null) {
  // Untimed map picks use zero. A user can also explicitly enter the Unix epoch.
  return !!anchor && Number.isFinite(anchor.timestamp) && (anchor.timestamp !== 0 || !!anchor.manualTime);
}

function localTime(ms: number) {
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0, date.getMilliseconds() ? 23 : 19);
}

export function anchorFields(anchor: SelectedAnchor | null): AnchorFields {
  return {
    lat: anchor ? String(anchor.lat) : '',
    lng: anchor ? String(anchor.lng) : '',
    time: anchor && hasAnchorTime(anchor) ? localTime(anchor.timestamp) : '',
  };
}

export function parseLocalTime(text: string): number | null {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?$/.test(text)) return null;
  const ms = Date.parse(text);
  // JS moves nonexistent local times through daylight-saving gaps. Reject that shift.
  if (!Number.isFinite(ms) || !localTime(ms).startsWith(text)) return null;
  return ms;
}

export function validCoordinate(text: string, limit: number) {
  return text.trim() !== '' && Number.isFinite(Number(text)) && Math.abs(Number(text)) <= limit;
}

export function pointFromFields(fields: AnchorFields, original: SelectedAnchor | null): SelectedAnchor | null {
  if (!validCoordinate(fields.lat, 90) || !validCoordinate(fields.lng, 180)) return null;
  const lat = Number(fields.lat);
  const lng = Number(fields.lng);
  // Keep the exact instant of a GPS fix even during a repeated local hour.
  const timestamp = original && hasAnchorTime(original) && localTime(original.timestamp) === fields.time
    ? original.timestamp : parseLocalTime(fields.time);
  // A changed location no longer belongs to the original GPS track.
  const position = original && original.lat === lat && original.lng === lng
    ? original : { lat, lng, alt: 0, label: `${lat.toFixed(5)}, ${lng.toFixed(5)}` };
  return { ...position, timestamp: timestamp ?? 0, manualTime: timestamp !== null };
}

export const MAX_BUDGET_MINUTES = 120;

export function budgetMilliseconds(text: string | null): number | null {
  const minutes = Number(text);
  const ms = Math.round(minutes * 60000);
  return minutes > 0 && minutes <= MAX_BUDGET_MINUTES && ms > 0 ? ms : null;
}

export function recordedBudget(a: SelectedAnchor, b: SelectedAnchor): string {
  // Six decimal places in minutes retain the source timestamps to the millisecond.
  return String(Number((Math.abs(b.timestamp - a.timestamp) / 60000).toFixed(6)));
}
