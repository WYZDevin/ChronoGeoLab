import { SimpleTool, ToolRunMeta, ExecutionMode } from '@/interfaces/simple-tool';
import { FeatureCollection } from '@/interfaces/data-interfaces';
import { AttributeMapping } from '@/interfaces/attribute-mapping';
import { toolRegistry } from '@/utils/tool-registry';
import { backendApiService } from './backend-api-service';
import { normalizeBackendResponse } from './backend-normalizer';
import { joinCubeExposure } from './cube-exposure-join';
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

        if (request.toolId === 'time-geography' && typeof backendOptions.timeWindow === 'number') {
          // The form uses hours. The API's timeWindow is in milliseconds.
          backendOptions.timeWindow = Math.round(backendOptions.timeWindow * 3_600_000);
        }

        // Keep the grid local. Only the enriched trajectory goes to the API.
        if (request.toolId === 'space-time-cube' && (backendOptions.envDataset || backendOptions.envDatasetData)) {
          backendData = await joinCubeExposure({
            trajectory: request.data,
            timeField: request.attributes?.time ?? 'date_logged',
            datasetId: backendOptions.envDataset,
            environment: backendOptions.envDatasetData,
            indicator: backendOptions.envField,
          }, request.signal);
          delete backendOptions.envDatasetData;
          delete backendOptions.envDataset;
          backendOptions.envField = 'env_exposure';
        }

        const raw = await backendApiService.executeTool(
          request.toolId,
          backendData,
          backendOptions,
          request.attributes as Record<string, any> | undefined,
          request.sourceDatasetIds,
          request.researchArea,
          request.signal,
        );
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
        if (request.toolId === 'space-time-cube' && backendOptions.envField &&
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
