import { estimateStkde } from './stkde-preview';
import type { FeatureCollection } from '@/interfaces/data-interfaces';

let source: FeatureCollection | undefined;
self.onmessage = ({ data }) => {
  if (data.source) source = data.source;
  if (!source || !data.time) return;
  const { jobId, time, options } = data;
  try {
    self.postMessage({ jobId, estimate: estimateStkde(source, time, options) });
  } catch (error) {
    self.postMessage({ jobId, error: error instanceof Error ? error.message : 'Preview unavailable.' });
  }
};
