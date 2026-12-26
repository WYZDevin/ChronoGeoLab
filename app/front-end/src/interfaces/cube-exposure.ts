export interface ExposurePlan {
  planId: string;
  points: [number, number, number][]; // longitude, latitude, UTC seconds
  maxMatchMeters: number;
}

export interface ExposureSamples {
  planId: string;
  values: (number | null | 'too_far' | 'invalid_value')[];
}

export interface ExposureMetrics {
  durationSeconds: number;
  matchedSeconds: number;
  coverage: number | null;
  plannedSeconds: number | null;
  matchedShareOfPlan: number | null;
  mean: number | null;
  integral: number | null;
  aboveThresholdSeconds: number | null;
  missingTimeSeconds: number;
  invalidValueSeconds: number;
  tooFarSeconds: number;
}

export interface DynamicExposure {
  indicator: string;
  unit: string;
  threshold: number | null;
  averaging: 'time' | 'energy';
  sampleCount: number;
  gapHandling: 'strict' | 'linear';
  maxGapMinutes: number;
  observationStart: string | null;
  observationEnd: string | null;
  maxMatchMeters: number;
  sampleStepSeconds: number;
  sampleSpacingMeters: number;
  total: ExposureMetrics;
  people: (ExposureMetrics & { person: string })[];
}
