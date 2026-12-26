import type { FeatureCollection } from '@/interfaces/data-interfaces';
import type { ExposureSamples } from '@/interfaces/cube-exposure';
import { matchExposure, TOO_FAR, INVALID_READING, type ExposureInput, type DynamicExposureInput, type PointExposureInput } from './cube-exposure';
import type { ExposureJob, ExposureReply } from './cube-exposure.worker';
import { getLargeFile } from './large-file-cache';

let nextJobId = 0;

async function runWorker({ environment, ...input }: ExposureInput, signal?: AbortSignal) {
  const jobId = ++nextJobId;
  const worker = new Worker(new URL('./cube-exposure.worker.ts', import.meta.url), { type: 'module' });
  let abort: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Float64Array>((resolve, reject) => {
      abort = () => reject(signal?.reason ?? new Error('Analysis cancelled.'));
      signal?.addEventListener('abort', abort, { once: true });
      worker.onmessage = ({ data }: MessageEvent<ExposureReply>) => {
        if (data.jobId !== jobId) return;
        if ('error' in data) reject(new Error(data.error));
        else resolve(data.values);
      };
      worker.onerror = () => reject(new Error('Could not process the environment dataset.'));
      // Bound each structured clone for unsaved/in-memory grids. Yield to
      // rendering and cancellation between chunks.
      const rows = environment?.features ?? [];
      let offset = 0;
      const send = () => {
        if (signal?.aborted) return;
        try {
          if (offset < rows.length) {
            worker.postMessage({ jobId, chunk: rows.slice(offset, offset + 4096) } satisfies ExposureJob);
            offset += 4096;
            timer = setTimeout(send, 0);
          } else {
            worker.postMessage({ jobId, input } satisfies ExposureJob);
          }
        } catch (error) {
          reject(error);
        }
      };
      send();
    });
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
    worker.terminate();
  }
}

async function readings(input: ExposureInput, signal?: AbortSignal): Promise<Float64Array> {
  signal?.throwIfAborted();
  const environment = input.environment ?? (input.datasetId ? getLargeFile(input.datasetId) : undefined);
  const job = { ...input, environment };
  const count = input.plan ? input.plan.points.length : input.trajectory.features.length;
  return environment && environment.features.length + count <= 2000
    ? matchExposure(job)
    : runWorker(job, signal);
}

export async function sampleCubeExposure(input: DynamicExposureInput, signal?: AbortSignal): Promise<ExposureSamples> {
  const values = await readings(input, signal);
  return {
    planId: input.plan.planId,
    values: Array.from(values, v => v === TOO_FAR ? 'too_far'
      : v === INVALID_READING ? 'invalid_value' : Number.isFinite(v) ? v : null),
  };
}

export async function joinCubeExposure(input: PointExposureInput, signal?: AbortSignal): Promise<FeatureCollection> {
  const values = await readings(input, signal);
  return {
    type: 'FeatureCollection',
    features: input.trajectory.features.map((f, i) => ({
      ...f,
      properties: { ...f.properties, env_exposure: Number.isFinite(values[i]) ? values[i] : null },
    })),
  };
}
