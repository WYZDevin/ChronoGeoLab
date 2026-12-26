import { describe, expect, it } from 'vitest';
import { anchorFields, budgetMilliseconds, hasAnchorTime, parseLocalTime, pointFromFields, recordedBudget } from './prism-anchors';

const fix = {
  lat: 43.65, lng: -79.38, alt: 140, label: 'Station', trajectoryId: 'track', userId: '1',
  timestamp: Date.parse('2025-06-17T13:00:14.123Z'),
};

describe('Prism anchor inputs', () => {
  it('accepts zero and WGS84 bounds but rejects incomplete or out-of-range coordinates', () => {
    const point = (lat: string, lng: string) => pointFromFields({ lat, lng, time: '' }, fix);
    expect(point('0', '0')).toMatchObject({ lat: 0, lng: 0 });
    expect(point('-90', '180')).toMatchObject({ lat: -90, lng: 180 });
    for (const [lat, lng] of [['', '0'], ['1', ' '], ['90.01', '0'], ['0', '-180.01'], ['NaN', '1']]) {
      expect(point(lat, lng)).toBeNull();
    }
  });

  it('round-trips recorded milliseconds and keeps track metadata only at the original position', () => {
    const fields = anchorFields(fix);
    expect(parseLocalTime(fields.time)).toBe(fix.timestamp);
    expect(pointFromFields({ ...fields, time: '2025-06-17T10:00' }, fix))
      .toMatchObject({ label: 'Station', trajectoryId: 'track', userId: '1', alt: 140 });
    const moved = pointFromFields({ ...fields, lng: '-79.379' }, fix);
    expect(moved).toMatchObject({ timestamp: fix.timestamp, alt: 0 });
    expect(moved).not.toHaveProperty('trajectoryId');
    expect(moved).not.toHaveProperty('userId');
  });

  it('rejects incomplete or normalized dates and distinguishes Unix time zero from a missing time', () => {
    for (const time of ['', '2025', '2025-06-17', '2025-02-29T09:30', '2025-06-17T24:15']) {
      expect(parseLocalTime(time)).toBeNull();
    }
    const epoch = { ...fix, timestamp: 0, manualTime: true };
    expect(hasAnchorTime({ ...fix, timestamp: 0 })).toBe(false);
    expect(hasAnchorTime(pointFromFields(anchorFields(epoch), null))).toBe(true);
  });

  it('accepts positive elapsed minutes up to and including two hours', () => {
    expect(budgetMilliseconds('120')).toBe(7200000);
    expect(budgetMilliseconds('0.5')).toBe(30000);
    for (const value of [null, '', '0', '0.0000001', '-1', '120.00001', 'bad']) {
      expect(budgetMilliseconds(value)).toBeNull();
    }
  });

  it('retains the exact elapsed milliseconds between GPS fixes in either order', () => {
    const later = { ...fix, timestamp: fix.timestamp + 246877 };
    expect(recordedBudget(later, fix)).toBe(recordedBudget(fix, later));
    expect(budgetMilliseconds(recordedBudget(fix, later))).toBe(246877);
  });
});
