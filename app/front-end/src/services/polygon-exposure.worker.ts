/// <reference lib="webworker" />
import type { PolygonJob } from './polygon-exposure';
import { describePolygons, encodePolygons } from './polygon-data';

self.onmessage = async ({ data: job }: MessageEvent<PolygonJob>) => {
  const { jobId, input } = job;
  try {
    // Keep large files as File handles between jobs instead of copying all polygons to React.
    const data = input instanceof File ? JSON.parse(await input.text()) : input;
    const result = job.action === 'inspect' ? describePolygons(data) : encodePolygons(data, job);
    self.postMessage({ jobId, result });
  } catch (error) {
    const message = error instanceof SyntaxError ? 'Invalid GeoJSON. Check the file and try again.'
      : error instanceof Error ? error.message : 'Could not prepare the polygon data.';
    self.postMessage({ jobId, error: message });
  }
};
