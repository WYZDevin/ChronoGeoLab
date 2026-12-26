import { SimpleTool, ToolRunMeta, ExecutionMode } from '@/interfaces/simple-tool';
import { FeatureCollection } from '@/interfaces/data-interfaces';
import { AttributeMapping } from '@/interfaces/attribute-mapping';
import { toolRegistry } from '@/utils/tool-registry';
import { backendApiService } from './backend-api-service';
import { normalizeBackendResponse } from './backend-normalizer';
import type { ExposurePlan, ExposureSamples } from '@/interfaces/cube-exposure';
import { joinCubeExposure, sampleCubeExposure } from './cube-exposure-join';
import * as turf from '@turf/turf';

export interface AnalysisRequest {
  toolId: string;
  data: FeatureCollection;
  options: Record<string, any>;
  attributes?: AttributeMapping;
  sourceDatasetIds?: string[];
  mode?: ExecutionMode;
  /** Optional polygon to clip backend output to (applied on the backend). */
  researchArea?: FeatureCollection;
  signal?: AbortSignal;
}

export interface AnalysisResult {
  success: boolean;
  toolId: string;
  outputs: FeatureCollection[];
  metadata: {
    executionTime: number;
    featureCount: number;
    timestamp: string;
  };
  runMeta?: ToolRunMeta;
  error?: string;
}

function computeBbox(outputs: FeatureCollection[]): [number, number, number, number] | undefined {
  const allFeatures: GeoJSON.Feature[] = outputs.flatMap(fc => fc.features);
  if (allFeatures.length === 0) return undefined;
  try {
    const combined: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: allFeatures };
    const box = turf.bbox(combined);
    return [box[0], box[1], box[2], box[3]];
  } catch {
    return undefined;
  }
}

/**
 * Pure analysis engine - knows nothing about UI
 */
export class AnalysisEngine {
  async execute(request: AnalysisRequest): Promise<AnalysisResult> {
    const startTime = Date.now();

    try {
      // Backend execution path
      if (request.mode === 'backend') {
        let backendData = request.data;
        const backendOptions = { ...request.options };

        if (request.toolId === 'stkde') {
          if (typeof backendOptions.temporalBandwidthMinutes === 'number') {
            backendOptions.temporalBandwidth = backendOptions.temporalBandwidthMinutes * 60;
            delete backendOptions.temporalBandwidthMinutes;
          }
          if (backendOptions.densityMeasure !== 'time_weighted') {
            delete backendOptions.maxGapMinutes;
            delete backendOptions.singlePerson;
          }
          if (backendOptions.timeSliceMethod !== 'fixed_duration') {
            delete backendOptions.sliceAnchor;
            delete backendOptions.sliceDurationHours;
          }
        }
        if (request.toolId === 'time-geography' && typeof backendOptions.timeWindow === 'number') {
          // The form uses hours. The API's timeWindow is in milliseconds.
          backendOptions.timeWindow = Math.round(backendOptions.timeWindow * 3_600_000);
        }

        const execute = (samples?: ExposureSamples) => backendApiService.executeTool(
          request.toolId, backendData, backendOptions, request.attributes,
          request.sourceDatasetIds, request.researchArea, request.signal,
          ...(samples ? [samples] : []),
        );
        const cube = request.toolId === 'space-time-cube';
        const dynamic = cube && backendOptions.cubeMeasure === 'dynamic_exposure';
        let samples: ExposureSamples | undefined;
        if (cube && (dynamic || backendOptions.envDataset || backendOptions.envDatasetData)) {
          // Both joins keep the source grid local. The dynamic plan is generated
          // from the exact same eligible intervals as the final allocation.
          const source = {
            datasetId: backendOptions.envDataset,
            environment: backendOptions.envDatasetData,
            indicator: backendOptions.envField,
          };
          delete backendOptions.envDatasetData;
          delete backendOptions.envDataset;
          if (dynamic) {
            if (!source.indicator || (!source.datasetId && !source.environment)) {
              throw new Error('Choose an environment dataset and indicator for dynamic exposure.');
            }
            const initial = await execute();
            const plan: ExposurePlan | undefined = initial?.runMeta?.exposurePlan;
            if (!plan) throw new Error(initial?.error ?? 'The server did not return an exposure sampling plan.');
            samples = await sampleCubeExposure({ ...source, plan }, request.signal);
            request.signal?.throwIfAborted();
          } else {
            backendData = await joinCubeExposure({
              ...source, trajectory: request.data, timeField: request.attributes?.time ?? 'date_logged',
            }, request.signal);
            backendOptions.envField = 'env_exposure';
          }
        }
        const raw = await execute(samples);
        if (!raw || !raw.success) {
          return {
            success: false,
            toolId: request.toolId,
            outputs: [],
            error: raw?.error || 'Backend execution failed',
            metadata: {
              executionTime: Date.now() - startTime,
              featureCount: 0,
              timestamp: new Date().toISOString(),
            },
          };
        }
        const result = normalizeBackendResponse(raw, request.toolId);
        if (request.toolId === 'stkde' && !result.outputs.some(o => o.features.length)) {
          throw new Error(result.runMeta?.warnings?.join(' ') ||
            'No hotspots in this area. Check the time windows, grid size and spatial bandwidth.');
        }
        if (dynamic) {
          if (!result.runMeta?.dynamicExposure) throw new Error('Missing dynamic exposure summary.');
          result.metadata.executionTime = Date.now() - startTime;
        }
        if (cube && !dynamic && backendOptions.envField &&
            !result.outputs[0]?.features.some(f => Number.isFinite(f.properties?.env_value))) {
          throw new Error('No exposure values in the result. Check the research area, indicator and UTC times.');
        }
        return result;
      }

      // Frontend execution path
      const tool = toolRegistry.getTool(request.toolId);
      if (!tool) {
        throw new Error(`Tool not found: ${request.toolId}`);
      }

      // Execute analysis
      const outputs = await tool.analyze(
        request.data,
        request.options,
        request.attributes
      );

      // Calculate metadata
      const featureCount = outputs.reduce(
        (sum, fc) => sum + fc.features.length,
        0
      );

      const runMeta: ToolRunMeta = {
        toolName: tool.name,
        toolVersion: tool.version,
        runAt: startTime,
        sourceDatasetIds: request.sourceDatasetIds ?? [],
        params: { ...request.options },
        summary: {
          inputCount: request.data.features.length,
          outputCount: featureCount,
          bbox: computeBbox(outputs),
        },
      };

      return {
        success: true,
        toolId: request.toolId,
        outputs,
        metadata: {
          executionTime: Date.now() - startTime,
          featureCount,
          timestamp: new Date().toISOString()
        },
        runMeta,
      };

    } catch (error) {
      return {
        success: false,
        toolId: request.toolId,
        outputs: [],
        metadata: {
          executionTime: Date.now() - startTime,
          featureCount: 0,
          timestamp: new Date().toISOString()
        },
        error: error instanceof Error ? error.message : 'Unknown error'
      };
    }
  }

  /**
   * Get all available tools (for UI)
   */
  getAvailableTools(): SimpleTool[] {
    return toolRegistry.getAllTools();
  }

  /**
   * Check if tool can process given data
   */
  canProcessData(toolId: string, data: FeatureCollection): boolean {
    const tool = toolRegistry.getTool(toolId);
    if (!tool) return false;

    // Basic validation
    return data.type === 'FeatureCollection' &&
           data.features.length > 0;
  }
}

export const createAnalysisEngine = () => new AnalysisEngine();
