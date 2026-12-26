/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { addDatasets, addLayers, setLayers, clearAll, removeDataset, removeLayers, setViewState, setSliceCount } from '@/stores/map-slice';
import type { CubeTimeline, DeckLayerDescriptor, MapDataset, MapViewState, TrajectorySegment } from '@/interfaces/map-types';
import { AnalysisResult } from '@/services/analysis-engine';
import { createVisualizationService } from '@/services/visualization-service';
import { extractAxesContext, createSharedAxes } from '@/utils/axes-utils';
import { PROCESSED_HEIGHT_FIELD, COLORS } from '@/utils/constants';
import { STKDE_BANDS } from '@/utils/stkde';
import { cubeColorField, cubeLayerLabel } from '@/tools/space-time-cube-tool';
import { ToolUtils } from '@/tools/tool-utils';

interface DeckAdapterProps {
  result: AnalysisResult | null;
  onVisualizationComplete?: (view?: MapViewState) => void;
  appendMode?: boolean;
}

/**
 * Adapter component that converts AnalysisResult → deck.gl layers via Redux.
 * Translates tool _layer_config objects to DeckLayerDescriptor.
 */
export const DeckAdapter: React.FC<DeckAdapterProps> = ({
  result,
  onVisualizationComplete,
  appendMode = false,
}) => {
  const dispatch = useAppDispatch();
  const toolOptions = useAppSelector(s => s.workflow.toolOptions);

  useEffect(() => {
    if (!result || !result.success) return;

    const { datasets: newDatasets, layers: orderedLayers, sliceCount: autoSliceCount, view } =
      prepareVisualization(result, toolOptions, appendMode);

    // Dispatch to Redux
    if (appendMode) {
      // Remove old axes before appending new ones
      dispatch(removeDataset('shared-axes'));
      dispatch(removeDataset('shared-axes-labels'));
      dispatch(removeLayers(
        orderedLayers.filter(l => l.datasetId === 'shared-axes' || l.datasetId === 'shared-axes-labels').map(l => l.id),
      ));
      dispatch(addDatasets(newDatasets));
      dispatch(addLayers(orderedLayers));
    } else {
      dispatch(clearAll());
      dispatch(addDatasets(newDatasets));
      dispatch(setLayers(orderedLayers));
    }

    // Set auto-detected slice count (1 slice per hour)
    if (autoSliceCount > 0) {
      dispatch(setSliceCount(autoSliceCount));
    }

    // Auto-center map on new data
    if (view) dispatch(setViewState(view));

    onVisualizationComplete?.(view);
  }, [result, dispatch, toolOptions]); // eslint-disable-line react-hooks/exhaustive-deps

  return null; // Logic component, no UI
};

/** Both the wizard and assistant prepare the same serializable map data.
 * Assistant runs own their axes so updating them never removes a manual layer. */
export function prepareVisualization(
  result: AnalysisResult,
  toolOptions: Record<string, unknown>,
  appendMode: boolean,
  runId?: string,
) {
    const visualizationService = createVisualizationService();
    // Get layer configs (existing pipeline)
    const layerConfigs = visualizationService.createLayersFromToolOutput(
      result.toolId,
      result.outputs,
    );

    const newDatasets: MapDataset[] = [];
    const newLayers: DeckLayerDescriptor[] = [];
    const isTrajectory = result.toolId === 'time-geography';
    const isCube = result.toolId === 'space-time-cube';
    const isDensity = result.toolId === 'stkde';
    const datasetSuffix = appendMode && (isTrajectory || isCube || isDensity || runId) ? `-${runId ?? ToolUtils.generateId('run')}` : '';
    const axesSuffix = runId ? `-${runId}` : '';
    const trajectoryGroupId = `time-geography-trajectory${datasetSuffix}`;

    const firstCube = isDensity
      ? result.outputs.slice(0, 3).find(output => output.features.length)?.features[0].properties
      : isCube ? result.outputs[0]?.features[0]?.properties : null;
    const report = result.runMeta?.stkde;
    const cubeTimeline: CubeTimeline | undefined = firstCube ? {
      count: firstCube.time_slice_count,
      height: firstCube[PROCESSED_HEIGHT_FIELD],
      ranges: {},
      ...(isDensity ? { density: {
        times: report?.sliceTimesMs.slice() ?? [],
        occupied: Array(firstCube.time_slice_count).fill(false),
        alignedOrigin: report?.aligned ? report.sliceEdgesMs[0] : undefined,
      } } : {}),
    } : undefined;

    // Process each output FeatureCollection
    result.outputs.forEach((output, index) => {
      if (isDensity && !output.features.length) return;
      const layerConfig = layerConfigs[index];
      const dsType = output.features[0]?.properties?._dataset_type as string || '';
      const datasetId =
        (layerConfig?.config?.dataId || dsType || `${result.toolId}-${Date.now()}-${index}`) + datasetSuffix;
      const datasetLabel = dsType || `${result.toolId} Result ${index + 1}`;

      // Clean internal properties before storing
      const cleanedOutput: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: output.features.map(f => ({
          type: 'Feature' as const,
          geometry: f.geometry,
          properties: Object.fromEntries(
            Object.entries(f.properties || {}).filter(
              ([key]) => !key.startsWith('_layer_config') && key !== '_dataset_type',
            ),
          ),
        })),
      };

      // Build field summary from first feature
      const firstProps = output.features[0]?.properties || {};
      const fieldSummary = Object.entries(firstProps)
        .filter(([k]) => !k.startsWith('_layer_config') && k !== '_dataset_type')
        .map(([name, val]) => ({
          name,
          type: typeof val === 'number' ? 'real' : typeof val === 'boolean' ? 'boolean' : 'string',
        }));

      newDatasets.push({ id: datasetId, label: datasetLabel, data: cleanedOutput, fieldSummary });

      // Build DeckLayerDescriptor — use direct handlers for known dataset types,
      // fall back to generic layer config for legacy tools
      const descriptor = buildDescriptorForDataset(dsType, layerConfig, datasetId, datasetLabel, cleanedOutput);
      if (isTrajectory) descriptor.trajectoryGroupId = trajectoryGroupId;
      if (cubeTimeline?.density && (index < 3 || dsType === 'time-geography-trajectory')) {
        descriptor.cubeTimeline = cubeTimeline;
        if (index < 3) {
          for (const { properties } of cleanedOutput.features) {
            if (!properties) continue;
            const idx = properties.time_slice_index;
            cubeTimeline.density.times[idx] ??= properties._timestamp;
            cubeTimeline.density.occupied[idx] = true;
            if (properties.time_range) cubeTimeline.ranges[idx] = properties.time_range;
          }
        }
      } else if (cubeTimeline && (index === 0 || dsType === 'stc-trajectory')) {
        descriptor.cubeTimeline = cubeTimeline;
        if (index === 0) {
          for (const { properties } of cleanedOutput.features) {
            if (properties?.time_range) cubeTimeline.ranges[properties.time_slice_index] = properties.time_range;
          }
        }
      }
      newLayers.push(descriptor);
    });

    // Generate shared 3D axes if requested (prism has its own 3D geometry — skip)
    if (result.toolId !== 'space-time-prism' && toolOptions.showAxes !== false) {
      const axesContext = extractAxesContext(result.outputs);
      if (axesContext) {
        if (report && cubeTimeline?.density) {
          // Include empty leading/trailing slices in the time axis.
          axesContext.timestamps = report.sliceEdgesMs;
          axesContext.elapsedMs = report.aligned
            ? report.sliceEdgesMs.map(t => t - report.sliceEdgesMs[0]) : [];
          axesContext.totalAltitude = cubeTimeline.height * cubeTimeline.count;
          axesContext.sliceEdges = report.sliceEdgesMs;
        }
        const { axes, labels } = createSharedAxes(axesContext, {
          timeBreaks: toolOptions.timeBreaks as 'auto' | '1h' | '4h' | '12h' | '24h' | undefined,
        });

        // Axes lines dataset
        const axesClean: GeoJSON.FeatureCollection = {
          type: 'FeatureCollection',
          features: axes.features.map(f => ({
            type: 'Feature' as const,
            geometry: f.geometry,
            properties: Object.fromEntries(
              Object.entries(f.properties || {}).filter(
                ([k]) => !k.startsWith('_layer_config') && k !== '_dataset_type' && k !== '_geojson',
              ),
            ),
          })),
        };
        newDatasets.push({
          id: `shared-axes${axesSuffix}`,
          label: 'Coordinate Axes',
          data: axesClean,
          fieldSummary: [{ name: 'axis_type', type: 'string' }],
        });

        // Build line segments from axis LineStrings for true 3D rendering
        const axisSegments = buildLineSegmentsFromLineStrings(axesClean);

        newLayers.push({
          id: `shared-axes-layer-${runId ?? Date.now()}`,
          type: 'line',
          datasetId: `shared-axes${axesSuffix}`,
          label: 'Coordinate Axes',
          isVisible: true,
          opacity: 0.6,
          color: [150, 150, 150],
          config: {
            ...(isDensity && { densityAxis: true }),
            segmentData: axisSegments,
            widthScale: 1.5,
          },
        });

        // Labels dataset
        const labelsClean: GeoJSON.FeatureCollection = {
          type: 'FeatureCollection',
          features: labels.features.map(f => ({
            type: 'Feature' as const,
            geometry: f.geometry,
            properties: Object.fromEntries(
              Object.entries(f.properties || {}).filter(
                ([k]) => !k.startsWith('_layer_config') && k !== '_dataset_type' && k !== '_geojson',
              ),
            ),
          })),
        };
        newDatasets.push({
          id: `shared-axes-labels${axesSuffix}`,
          label: 'Axis Labels',
          data: labelsClean,
          fieldSummary: [
            { name: 'axis_type', type: 'string' },
            { name: 'axis_label_text', type: 'string' },
          ],
        });

        newLayers.push({
          id: `shared-axes-labels-layer-${runId ?? Date.now()}`,
          type: 'text',
          datasetId: `shared-axes-labels${axesSuffix}`,
          label: 'Axis Labels',
          isVisible: true,
          opacity: 1,
          color: [255, 255, 255],
          config: {
            ...(isDensity && { densityAxis: true }),
            textField: 'axis_label_text',
            textSize: 14,
            textColor: [0, 0, 0, 255],
            textAnchor: 'start',
            alignmentBaseline: 'center',
            outlineWidth: 2,
            outlineColor: [255, 255, 255, 255],
            fontFamily: 'Monaco, monospace',
            billboard: true,
          },
        });
      }
    }

    // Auto-compute time slice count from trajectory timestamps or grid time slices
    const ONE_HOUR_MS = 3_600_000;
    let autoSliceCount = cubeTimeline?.count ?? 0;
    for (const output of result.outputs) {
      if (cubeTimeline) break;
      const dsType = output.features[0]?.properties?._dataset_type as string || '';

      // Trajectory: 1 slice per hour
      if (dsType === 'time-geography-trajectory') {
        let minT = Infinity;
        let maxT = -Infinity;
        for (const f of output.features) {
          const t = f.properties?._timestamp as number | undefined;
          if (typeof t === 'number' && isFinite(t)) {
            if (t < minT) minT = t;
            if (t > maxT) maxT = t;
          }
        }
        if (isFinite(minT) && isFinite(maxT) && maxT > minT) {
          autoSliceCount = Math.max(1, Math.ceil((maxT - minT) / ONE_HOUR_MS));
        }
        break;
      }


    }

    return {
      datasets: newDatasets, layers: newLayers, sliceCount: autoSliceCount,
      view: viewForDatasets(newDatasets),
    };
}

// ===========================================================================
// Auto-center map on data bounds
// ===========================================================================

function viewForDatasets(datasets: MapDataset[]) {
  let minLng = Infinity, maxLng = -Infinity;
  let minLat = Infinity, maxLat = -Infinity;

  for (const ds of datasets) {
    // Skip axes datasets
    if (ds.id.startsWith('shared-axes')) continue;

    for (const f of ds.data.features) {
      const geom = f.geometry;
      if (!geom) continue;
      const coords = extractAllCoords(geom);
      for (const [lng, lat] of coords) {
        if (typeof lng === 'number' && typeof lat === 'number') {
          minLng = Math.min(minLng, lng);
          maxLng = Math.max(maxLng, lng);
          minLat = Math.min(minLat, lat);
          maxLat = Math.max(maxLat, lat);
        }
      }
    }
  }

  if (minLng === Infinity) return;

  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;

  // Estimate zoom from extent (rough heuristic)
  const latExtent = maxLat - minLat;
  const lngExtent = maxLng - minLng;
  const maxExtent = Math.max(latExtent, lngExtent, 0.001);
  const zoom = Math.min(18, Math.max(1, Math.floor(Math.log2(360 / maxExtent))));

  return { longitude: centerLng, latitude: centerLat, zoom, pitch: 45, bearing: 0 };
}

function extractAllCoords(geom: GeoJSON.Geometry): number[][] {
  switch (geom.type) {
    case 'Point': return [geom.coordinates];
    case 'MultiPoint': return geom.coordinates;
    case 'LineString': return geom.coordinates;
    case 'MultiLineString': return geom.coordinates.flat();
    case 'Polygon': return geom.coordinates.flat();
    case 'MultiPolygon': return geom.coordinates.flat(2);
    default: return [];
  }
}

// ===========================================================================
// Direct descriptor builders for known dataset types
// ===========================================================================

export function buildDescriptorForDataset(
  dsType: string,
  _legacyConfig: any,
  datasetId: string,
  label: string,
  dataset: GeoJSON.FeatureCollection,
): DeckLayerDescriptor {
  const ts = Date.now();

  // --- Trajectories (LineLayer for true 3D lines) ---
  if (dsType === 'time-geography-trajectory') {
    return {
      id: `${datasetId}-layer-${ts}`,
      type: 'line',
      datasetId,
      label: '3D Trajectory',
      isVisible: true,
      opacity: 0.8,
      color: COLORS.LINE as [number, number, number],
      config: { segmentData: buildLineSegments(dataset), widthScale: 2 },
    };
  }

  // --- 2D ground projection of the trajectory (flat line on the map plane) ---
  // The dataset's points carry _processed_height = 0 and Z = 0, so the same
  // segment builder yields flat segments at ground level.
  if (dsType === 'time-geography-trajectory-2d') {
    return {
      id: `${datasetId}-layer-${ts}`,
      type: 'line',
      datasetId,
      label: '2D Trajectory',
      isVisible: true,
      opacity: 0.9,
      color: COLORS.LINE as [number, number, number],
      config: { segmentData: buildLineSegments(dataset), widthScale: 2 },
    };
  }

  // --- STKDE density (3D extruded polygons per density percentile band) ---
  if (dsType.startsWith('stkde-density-')) {
    const levelIndex = parseInt(dsType.split('-')[2] || '1', 10) - 1;
    const level = STKDE_BANDS[levelIndex] ?? STKDE_BANDS[0];
    return {
      id: `${datasetId}-layer-${ts}`,
      type: 'geojson',
      datasetId,
      label: level.label,
      isVisible: true,
      opacity: level.opacity,
      color: level.color as [number, number, number],
      config: {
        renderAs: 'polygon',
        extruded: true,
        animateByTime: true,
        filled: true,
        stroked: true,
        wireframe: false,
        heightField: PROCESSED_HEIGHT_FIELD,
        elevationScale: 1,
      },
    };
  }

  // --- STKDE 2D spatial KDE ground projection (flat cells at Z=0, gradient-
  //     coloured by raw density, ArcGIS-style) ---
  if (dsType === 'stkde-ground') {
    let lo = Infinity;
    let hi = -Infinity;
    for (const f of dataset.features) {
      const v = f.properties?.density;
      if (typeof v === 'number') {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (!isFinite(lo)) { lo = 0; hi = 1; }
    return {
      id: `${datasetId}-layer-${ts}`,
      type: 'geojson',
      datasetId,
      label: 'STKDE · All-time density',
      isVisible: true,
      opacity: 0.7,
      color: COLORS.STKDE_95 as [number, number, number],
      config: {
        extruded: false,
        filled: true,
        stroked: false,
        wireframe: false,
        colorField: 'density',
        colorDomain: [lo, hi],
        // Low → high density: pale yellow → dark red, the classic KDE heat ramp
        colorRange: ['#FFF5EB', '#FDD49E', '#FDBB84', '#FC8D59', '#E34A33', '#B30000'],
      },
    };
  }

  // --- Legacy STKDE per-band ground footprints (flat polygons at
  //     Z=0; produced by the currently-disabled browser implementation) ---
  if (dsType.startsWith('stkde-ground-')) {
    const levelIndex = parseInt(dsType.split('-')[2] || '1', 10) - 1;
    const band = STKDE_BANDS[levelIndex] ?? STKDE_BANDS[0];
    const level = { ...band, label: band.label + ' (Ground)' };
    return {
      id: `${datasetId}-layer-${ts}`,
      type: 'geojson',
      datasetId,
      label: level.label,
      isVisible: true,
      opacity: level.opacity,
      color: level.color as [number, number, number],
      config: {
        renderAs: 'polygon',
        extruded: false,
        filled: true,
        stroked: true,
        wireframe: false,
        // Coplanar fills at Z=0 across confidence levels would z-fight; disable
        // depth testing so draw order decides and the ground stays flicker-free.
        parameters: { depthTest: false },
      },
    };
  }

  // --- Space-Time Cube trajectory (true 3D line threading the cube stack;
  //     coloured per-segment by environmental exposure when env data is
  //     present, otherwise drawn in the default trajectory colour) ---
  if (dsType === 'stc-trajectory') {
    const hasExposure = dataset.features.some(f => f.properties?.env_exposure != null);
    return {
      id: `${datasetId}-layer-${ts}`,
      type: 'line',
      datasetId,
      label: hasExposure ? 'Trajectory Exposure' : '3D Trajectory',
      isVisible: true,
      opacity: 1,
      color: [255, 165, 0],
      config: {
        segmentData: buildLineSegmentsFromLineFeatures(dataset),
        widthScale: 4,
        widthMinPixels: 2.5,
        // Draw over the cube columns it threads through (otherwise occluded).
        depthTest: false,
      },
    };
  }

  // --- Space-Time Cube (3D extruded polygons with color field) ---
  if (dsType.startsWith('space-time-cube')) {
    const colorField = cubeColorField(dataset.features);
    const hasEnv = colorField === 'env_value';
    let lo = Infinity;
    let hi = -Infinity;
    for (const f of dataset.features) {
      const v = f.properties?.[colorField];
      if (typeof v === 'number') {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (!isFinite(lo)) { lo = 0; hi = 1; }
    return {
      id: `${datasetId}-layer-${ts}`,
      type: 'geojson',
      datasetId,
      label: cubeLayerLabel(dataset.features),
      isVisible: true,
      opacity: 0.6,
      color: COLORS.AQUARIUM as [number, number, number],
      config: {
        extruded: true,
        animateByTime: true,
        filled: true,
        stroked: true,
        wireframe: false,
        heightField: PROCESSED_HEIGHT_FIELD,
        elevationScale: 1,
        colorField,
        colorDomain: [lo, hi],
        colorRange: hasEnv
          ? ['#2166ac', '#4393c3', '#92c5de', '#fddbc7', '#f4a582', '#d6604d', '#b2182b']
          : ['#edf8fb', '#b2e2e2', '#66c2a4', '#2ca25f', '#006d2c'],
      },
    };
  }

  // Space-Time Cube ground projection aggregates the selected measure across all slices.
  if (dsType === 'stc-ground') {
    const colorField = cubeColorField(dataset.features);
    const hasEnv = colorField === 'env_value';
    let lo = Infinity;
    let hi = -Infinity;
    for (const f of dataset.features) {
      const v = f.properties?.[colorField];
      if (typeof v === 'number') {
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
    }
    if (!isFinite(lo)) { lo = 0; hi = 1; }
    return {
      id: `${datasetId}-layer-${ts}`,
      type: 'geojson',
      datasetId,
      label: cubeLayerLabel(dataset.features, true),
      isVisible: true,
      opacity: 0.7,
      color: COLORS.AQUARIUM as [number, number, number],
      config: {
        extruded: false,
        filled: true,
        stroked: true,
        wireframe: false,
        colorField,
        colorDomain: [lo, hi],
        colorRange: hasEnv
          ? ['#2166ac', '#4393c3', '#92c5de', '#fddbc7', '#f4a582', '#d6604d', '#b2182b']
          : ['#edf8fb', '#b2e2e2', '#66c2a4', '#2ca25f', '#006d2c'],
      },
    };
  }

  // --- Stay points (3D columns at their Z position) ---
  if (dsType === 'stay-points') {
    return {
      id: `${datasetId}-layer-${ts}`,
      type: 'column',
      datasetId,
      label: 'Stay Points',
      isVisible: true,
      opacity: 0.8,
      color: COLORS.ACTIVITY_SPACE as [number, number, number],
      config: { radius: 40, diskResolution: 4, elevatedBase: true, cubeHeight: 80 },
    };
  }

  // --- Fallback: generic GeoJsonLayer ---
  return {
    id: `${datasetId}-layer-${ts}`,
    type: 'geojson',
    datasetId,
    label,
    isVisible: true,
    opacity: 0.8,
    color: [18, 147, 154],
    config: { extruded: false, filled: true, stroked: true },
  };
}

// ===========================================================================
// Trajectory preprocessing: points → line segments for true 3D rendering
// ===========================================================================

/**
 * Build an array of {source, target} line segments from sorted Point features.
 * Each consecutive pair of points becomes one segment. LineLayer renders each
 * segment as a true 3D line between two positions — no flat-ribbon artifacts.
 */
export function buildLineSegments(
  dataset: GeoJSON.FeatureCollection,
): TrajectorySegment[] {
  const points = dataset.features.filter(f => f.geometry?.type === 'Point');
  if (points.length < 2) return [];

  const segments: TrajectorySegment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    // Don't connect points that belong to different users — each user is drawn
    // as its own path. (_user_id is undefined for both when no user column is
    // set, so single-trajectory rendering is unaffected.)
    if (points[i].properties?._user_id !== points[i + 1].properties?._user_id) continue;

    const cs = (points[i].geometry as GeoJSON.Point).coordinates;
    const ct = (points[i + 1].geometry as GeoJSON.Point).coordinates;
    const hs = points[i].properties?.[PROCESSED_HEIGHT_FIELD] ?? cs[2] ?? 0;
    const ht = points[i + 1].properties?.[PROCESSED_HEIGHT_FIELD] ?? ct[2] ?? 0;
    segments.push({
      source: [cs[0], cs[1], hs as number],
      target: [ct[0], ct[1], ht as number],
      properties: points[i].properties ?? {},
      endMs: points[i + 1].properties?._timestamp,
    });
  }
  return segments;
}

/**
 * Build line segments from LineString features (used for axes, tick marks).
 * Each LineString becomes one or more consecutive segments.
 */
function buildLineSegmentsFromLineStrings(
  dataset: GeoJSON.FeatureCollection,
): { source: [number, number, number]; target: [number, number, number] }[] {
  const segments: { source: [number, number, number]; target: [number, number, number] }[] = [];

  for (const f of dataset.features) {
    if (f.geometry?.type !== 'LineString') continue;
    const coords = (f.geometry as GeoJSON.LineString).coordinates;
    for (let i = 0; i < coords.length - 1; i++) {
      const s = coords[i];
      const t = coords[i + 1];
      segments.push({
        source: [s[0], s[1], s[2] ?? 0],
        target: [t[0], t[1], t[2] ?? 0],
      });
    }
  }

  return segments;
}

function buildLineSegmentsFromLineFeatures(
  dataset: GeoJSON.FeatureCollection,
): { source: [number, number, number]; target: [number, number, number]; properties: Record<string, unknown> }[] {
  const segments: { source: [number, number, number]; target: [number, number, number]; properties: Record<string, unknown> }[] = [];

  const addSegments = (coords: number[][], properties: Record<string, unknown>) => {
    // Prefer the _height property (same source the trajectory uses) over geometry Z.
    const z = (properties[PROCESSED_HEIGHT_FIELD] as number) ?? null;
    for (let i = 0; i < coords.length - 1; i++) {
      const s = coords[i];
      const t = coords[i + 1];
      segments.push({
        source: [s[0], s[1], z ?? s[2] ?? 0],
        target: [t[0], t[1], z ?? t[2] ?? 0],
        properties,
      });
    }
  };

  for (const f of dataset.features) {
    const properties = f.properties ?? {};
    if (f.geometry?.type === 'LineString') {
      addSegments((f.geometry as GeoJSON.LineString).coordinates, properties);
    } else if (f.geometry?.type === 'MultiLineString') {
      for (const coords of (f.geometry as GeoJSON.MultiLineString).coordinates) {
        addSegments(coords, properties);
      }
    }
  }

  return segments;
}
