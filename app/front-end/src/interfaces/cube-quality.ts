export interface CubeQualitySummary {
  rows: number;
  duplicates: number;
  conflicts: number;
  invalidPositions: number;
  invalidTimes: number;
  outOfOrder: number;
  longestIntervalSeconds: number;
  spanSeconds: number;
  plannedSeconds: number | null;
  strictSeconds: number;
  qualityIndex: number | null;
  retainedSeconds: number;
  inAreaSeconds?: number;
  gapSeconds: number;
  interpolatedGapSeconds: number;
  outsideSpanSeconds: number;
  breakSeconds: number;
  overlapSeconds: number;
  scenarios: { minutes: number; seconds: number; excludedIntervals: number }[];
}

export interface CubeQualityPeriod {
  start: number;
  end: number;
  status: 'retained' | 'interpolated' | 'overlap' | 'gap' | 'outsideSpan' | 'break';
}

export interface CubeQuality {
  gapHandling: 'strict' | 'linear';
  maxGapMinutes: number;
  total: CubeQualitySummary;
  people: (CubeQualitySummary & { person: string; timeline: CubeQualityPeriod[] })[];
  grid?: { origin: number[]; stepDegrees: number[]; sliceEdges: number[] };
}
