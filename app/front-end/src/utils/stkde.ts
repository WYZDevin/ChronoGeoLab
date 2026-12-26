import { COLORS } from './constants';

const localSampleTime = new Intl.DateTimeFormat(undefined, {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  second: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
});

export function formatDensityTime(ms: number) {
  return localSampleTime.format(ms);
}

export const STKDE_BANDS = [
  { label: 'STKDE · P90–P97.5', color: COLORS.STKDE_90, opacity: 0.48 },
  { label: 'STKDE · P97.5–P99', color: COLORS.STKDE_95, opacity: 0.7 },
  { label: 'STKDE · ≥P99', color: COLORS.STKDE_99, opacity: 0.92 },
];

export const STKDE_MEASURES = [
  { value: 'point_count', label: 'Point density', hint: 'Every recorded point has the same weight.' },
  { value: 'time_weighted', label: 'Time-weighted density', hint: 'Weight each location by observed minutes. Long gaps are excluded.' },
  { value: 'person_normalized', label: 'Person-normalized density', hint: 'Each person contributes the same total weight, regardless of recording frequency.' },
];

export interface StkdeReport {
  densityMeasure: string;
  densityUnit: string;
  totalWeight: number;
  cellSizeMeters: number;
  spatialBandwidthMeters: number;
  temporalBandwidthSeconds: number;
  sliceCount: number;
  sliceTimesMs: number[];
  sliceEdgesMs: number[];
  aligned: boolean;
  coveredPoints: number;
  inputPoints: number;
  gridCells: number;
  thresholds: number[];
}
