import type { PrismResult } from '@/interfaces/prism';
import { backendApiService } from './backend-api-service';

export type ExposureSource =
  | { kind: 'path'; segments: GeoJSON.FeatureCollection }
  | { kind: 'prism'; prism: PrismResult };

export interface PolygonRow {
  scope: 'pooled' | 'person' | 'network' | 'slice';
  person: string | null;
  slice: number | null;
  elapsedSeconds: number | null;
  weight: 'duration' | 'pdt' | 'length' | 'uniform';
  weightUnit: 's' | 'm' | 'm·s' | 'points';
  exposure: number | null;
  coverage: number | null;
  coveredWeight: number;
  totalWeight: number;
}

export interface PolygonReport {
  indicator: string;
  averaging: 'arithmetic' | 'energy';
  hourly: boolean;
  rows: PolygonRow[];
}

type Input = File | GeoJSON.FeatureCollection;
export type PolygonEnvironment = { fields: string[]; hourly: boolean; count: number; input: Input };
export type PolygonJob = { jobId: number; input: Input } & (
  | { action: 'inspect' }
  | { action: 'encode'; track: GeoJSON.FeatureCollection; kind: ExposureSource['kind'];
      indicator: string; averaging: PolygonReport['averaging'] }
);

let sequence = 0;
async function processJob<T>(job: PolygonJob, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./polygon-exposure.worker.ts', import.meta.url), { type: 'module' });
  let abort: (() => void) | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      worker.onerror = () => reject(new Error('Could not read the polygon data.'));
      worker.onmessage = ({ data }) => {
        if (data.jobId !== job.jobId) return;
        if (data.error) reject(new Error(data.error));
        else resolve(data.result);
      };
      worker.postMessage(job);
    });
  } finally {
    if (abort) signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}

export async function inspectEnvironment(input: Input, signal: AbortSignal): Promise<PolygonEnvironment> {
  const info = await processJob<Omit<PolygonEnvironment, 'input'>>({
    action: 'inspect', jobId: ++sequence, input,
  }, signal);
  return { ...info, input };
}

export async function runPolygonExposure(
  source: ExposureSource, environment: PolygonEnvironment, indicator: string,
  averaging: PolygonReport['averaging'], signal: AbortSignal,
): Promise<PolygonReport> {
  const body = await processJob<Blob>({
    action: 'encode', jobId: ++sequence, kind: source.kind, input: environment.input, indicator, averaging,
    track: source.kind === 'path' ? source.segments : source.prism.data,
  }, signal);
  signal.throwIfAborted();
  const result = await backendApiService.polygonExposure(body, signal);
  signal.throwIfAborted();
  if ('error' in result) throw new Error(result.error);
  if (result.indicator !== indicator || result.averaging !== averaging ||
      result.hourly !== environment.hourly || !Array.isArray(result.rows) || !result.rows.length) {
    throw new Error('The GIS backend returned an incomplete polygon report.');
  }
  return result;
}
