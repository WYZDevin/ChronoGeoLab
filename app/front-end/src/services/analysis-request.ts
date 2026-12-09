import type { AnalysisRequest } from './analysis-engine';
import type { DataSource } from '@/stores/data-slice';
import type { PrismAnchorPair } from '@/interfaces/map-types';
import { getLargeFile } from './large-file-cache';

/** Bind the same local inputs for the wizard and reviewed commands.
 * Keep form units here. AnalysisEngine is the sole wire-format adapter. */
export function buildAnalysisRequest(
  { dataSourceId, ...input }: Omit<AnalysisRequest, 'sourceDatasetIds'> & { dataSourceId: string | null },
  context: {
    sideLength: number;
    heightScale: number;
    selectedAnchors: PrismAnchorPair;
    dataSourcesById: Record<string, DataSource>;
  },
): AnalysisRequest {
  const { sideLength, heightScale, selectedAnchors, dataSourcesById } = context;
  const options: Record<string, unknown> = { ...input.options, sideLength, heightScale };
  const sourceDatasetIds = dataSourceId ? [dataSourceId] : [];
  const [anchorA, anchorB] = selectedAnchors;
  if (input.toolId === 'space-time-prism' && options.analysisMode === 'interactive' && anchorA && anchorB) {
    options._anchorA = anchorA;
    options._anchorB = anchorB;
  }
  if (input.toolId === 'space-time-cube' && typeof options.envDataset === 'string' && options.envDataset) {
    const id = options.envDataset;
    sourceDatasetIds.push(id);
    // The engine resolves large environment datasets from its cache.
    const envData = dataSourcesById[id]?.data;
    if (!getLargeFile(id) && envData?.features.length) options.envDatasetData = envData;
  }
  return { ...input, options, sourceDatasetIds };
}
