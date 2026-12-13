import type { AnalysisRequest } from './analysis-engine';
import type { DataSource } from '@/stores/data-slice';
import { PRISM_MODEL } from '@/interfaces/prism';
import type { PrismAnchorPair } from '@/interfaces/map-types';
import { getLargeFile } from './large-file-cache';
import { isPresenceMeasure } from '@/tools/space-time-cube-tool';
import { scopeTrajectory } from './analysis-scope';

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
  // Filter fixes before any environmental join or exposure planning. The
  // dataset-specific selection belongs to the browser, outside the wire API.
  const data = scopeTrajectory(input.data, options);
  delete options.focusId;
  const sourceDatasetIds = dataSourceId ? [dataSourceId] : [];
  const [anchorA, anchorB] = selectedAnchors;
  if (input.toolId === 'space-time-prism') {
    options.prismMode ??= PRISM_MODEL;
    if (anchorA && anchorB) {
      options._anchorA = anchorA;
      options._anchorB = anchorB;
    }
  }
  if (input.toolId === 'space-time-cube') {
    // Hidden settings may belong to a different measure or an unfinished edit.
    const dynamic = options.cubeMeasure === 'dynamic_exposure';
    const presence = isPresenceMeasure(options.cubeMeasure);
    if (presence) {
      delete options.alignUserTime;
      if (options.userIdField) delete options.singlePerson;
    } else {
      for (const key of ['singlePerson', 'trackIdField', 'gapHandling', 'maxGapMinutes', 'observationStart', 'observationEnd']) {
        delete options[key];
      }
    }
    if (!dynamic) {
      for (const key of ['exposureThreshold', 'exposureUnit', 'sampleStepSeconds', 'sampleSpacingMeters', 'maxMatchMeters']) {
        delete options[key];
      }
    } else if (options.exposureThreshold === '') {
      delete options.exposureThreshold;
    }
    if (presence && !dynamic) {
      for (const key of ['envDataset', 'envDatasetData', 'envField']) delete options[key];
    } else {
      const id = options.envDataset;
      if (typeof id === 'string' && id) {
        sourceDatasetIds.push(id);
        // The engine resolves large environment datasets from its cache.
        const envData = dataSourcesById[id]?.data;
        if (!getLargeFile(id) && envData?.features.length) options.envDatasetData = envData;
      }
    }
  }
  return { ...input, data, options, sourceDatasetIds };
}
