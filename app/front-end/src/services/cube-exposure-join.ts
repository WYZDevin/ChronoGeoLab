import type { FeatureCollection } from '@/interfaces/data-interfaces';
import { matchExposure, type ExposureInput } from './cube-exposure';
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

export async function joinCubeExposure(input: ExposureInput, signal?: AbortSignal): Promise<FeatureCollection> {
  signal?.throwIfAborted();
  const environment = input.environment ?? (input.datasetId ? getLargeFile(input.datasetId) : undefined);
  const job = { ...input, environment };
  const values = environment && environment.features.length + input.trajectory.features.length <= 2000
    ? matchExposure(job)
    : await runWorker(job, signal);
  return {
    type: 'FeatureCollection',
    features: input.trajectory.features.map((f, i) => ({
      ...f,
      properties: { ...f.properties, env_exposure: Number.isFinite(values[i]) ? values[i] : null },
    })),
  };
}
