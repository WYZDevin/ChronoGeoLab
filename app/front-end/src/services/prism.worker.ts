import type { PrismResult, PrismView } from '@/interfaces/prism';
import { drawPrism } from './prism-geometry';
import { prismExport } from './prism-result';

let result: PrismResult;
self.onmessage = ({ data }: MessageEvent<{ jobId: number; result?: PrismResult; view?: PrismView; export?: boolean; onlySlice?: boolean }>) => {
  const { jobId, view } = data;
  if (data.result) result = data.result;
  if (view) {
    const drawing = drawPrism(result, view, data.onlySlice);
    self.postMessage(data.onlySlice ? { jobId, body: drawing.body, activeHull: drawing.activeHull } : { jobId, drawing });
  }
  if (data.export) {
    const geojson = { ...prismExport(result), settings: result.settings, summary: result.metrics, warnings: result.warnings };
    self.postMessage({ jobId, blob: new Blob([JSON.stringify(geojson)], { type: 'application/geo+json' }) });
  }
};
