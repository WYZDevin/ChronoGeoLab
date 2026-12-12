/// <reference lib="webworker" />
import type { FeatureCollection } from '@/interfaces/data-interfaces';
import { matchExposure, type ExposureInput } from './cube-exposure';
import { loadLargeFile } from './persistence-service';

export type ExposureJob = { jobId: number } & (
  | { chunk: FeatureCollection['features'] }
  | { input: ExposureInput }
);
export type ExposureReply = { jobId: number } & ({ values: Float64Array } | { error: string });

// Each worker serves one analysis. Read persisted grids here on reload so
// the UI thread never has to deserialize them.
const grid: FeatureCollection = { type: 'FeatureCollection', features: [] };
self.onmessage = async ({ data }: MessageEvent<ExposureJob>) => {
  const { jobId } = data;
  try {
    if ('chunk' in data) {
      grid.features.push(...data.chunk);
      return;
    }
    const { input } = data;
    const environment = grid.features.length || !input.datasetId ? grid : await loadLargeFile(input.datasetId);
    const values = matchExposure({ ...input, environment });
    self.postMessage({ jobId, values }, { transfer: [values.buffer] });
  } catch (error) {
    self.postMessage({ jobId, error: error instanceof Error ? error.message : 'Could not match environmental readings.' });
  }
};
