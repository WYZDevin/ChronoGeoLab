/**
 * Normalizes backend API responses into the frontend AnalysisResult format.
 *
 * Two jobs:
 * A) Field remapping per tool (backend uses different property names)
 * B) Layer config injection (backend doesn't embed layer configs)
 */
import { STKDE_BANDS } from '@/utils/stkde';
import { cubeColorField, cubeLayerLabel } from '@/tools/space-time-cube-tool';
import { isRoadBox, PRISM_MODEL } from '@/interfaces/prism';
import { AnalysisResult } from './analysis-engine';
import { FeatureCollection, GeoJSONFeature } from '@/interfaces/data-interfaces';
import {
  PROCESSED_TIME_FIELD,
  PROCESSED_HEIGHT_FIELD,
  PROCESSED_NEIGHBORS_FIELD,
  COLORS,
} from '@/utils/constants';

// Backend constant names (from chronogeolab-backend/app/constants.py)
const BACKEND_TIME_FIELD = '_processed_time';
const BACKEND_HEIGHT_FIELD = '_processed_height';
const BACKEND_NEIGHBORS_FIELD = '_processed_neighbors';

/**
 * Convert a raw backend response into a frontend AnalysisResult.
 */
export function normalizeBackendResponse(raw: any, toolId: string): AnalysisResult {
  // Legacy responses lack time_slice_count. Recover it once across all
  // bands, since the densest band may vanish well before the last sample.
  let slices = raw.runMeta?.stkde?.sliceCount ?? 0;
  if (toolId === 'stkde' && !slices) {
    for (const fc of (raw.outputs ?? []).slice(0, 3)) {
      for (const { properties: p } of fc?.features ?? []) {
        slices = Math.max(slices, p?.time_slice_count ?? 0, (p?.time_slice_index ?? 0) + 1);
      }
    }
  }
  const outputs: FeatureCollection[] = (raw.outputs ?? []).map(
    (fc: any, index: number) => normalizeFeatureCollection(fc, toolId, index, slices)
  );

  return {
    success: true,
    toolId: raw.toolId ?? toolId,
    outputs,
    metadata: {
      executionTime: raw.metadata?.executionTime ?? 0,
      featureCount: raw.metadata?.featureCount ?? 0,
      timestamp: raw.metadata?.timestamp ?? new Date().toISOString(),
    },
    runMeta: raw.runMeta,
  };
}

function normalizeFeatureCollection(
  fc: any,
  toolId: string,
  outputIndex: number,
  slices: number,
): FeatureCollection {
  if (!fc || !fc.features) {
    return { type: 'FeatureCollection', features: [] };
  }

  switch (toolId) {
    case 'time-geography':
      return normalizeTimeGeography(fc, outputIndex);
    case 'stkde':
      return normalizeStkde(fc, outputIndex, slices);
    case 'space-time-cube':
      return normalizeSpaceTimeCube(fc, outputIndex);
    case 'space-time-prism':
      return normalizeSpaceTimePrism(fc);
    default:
      throw new Error(`No normalizer for tool: ${toolId}`);
  }
}

// ---------------------------------------------------------------------------
// Time Geography
// ---------------------------------------------------------------------------

function normalizeTimeGeography(fc: any, outputIndex: number): FeatureCollection {
  // Output kinds are detected by the backend's _dataset_type tag: the 2D
  // ground path is optional and shifts the ordering, so index alone is only
  // a fallback for older backends that don't tag the trajectory output.
  const dsType = fc.features[0]?.properties?._dataset_type;
  const is2D = dsType === 'time-geography-trajectory-2d';
  const isStayPoints = !is2D && (
    dsType === 'stay-point' ||
    (dsType == null && outputIndex > 0) ||
    fc.features.some((f: any) => f.properties?._dataset_type === 'stay-point')
  );

  const features: GeoJSONFeature[] = fc.features.map((f: any) => {
    const props = { ...f.properties };

    // Remap backend field names to frontend field names
    if (BACKEND_TIME_FIELD in props) {
      props[PROCESSED_TIME_FIELD] = props[BACKEND_TIME_FIELD];
      delete props[BACKEND_TIME_FIELD];
    }
    if (BACKEND_HEIGHT_FIELD in props) {
      props[PROCESSED_HEIGHT_FIELD] = props[BACKEND_HEIGHT_FIELD];
      delete props[BACKEND_HEIGHT_FIELD];
    }
    if (props._time_progress != null && props[PROCESSED_TIME_FIELD] == null) {
      props[PROCESSED_TIME_FIELD] = props._time_progress;
    }
    if (BACKEND_NEIGHBORS_FIELD in props) {
      props[PROCESSED_NEIGHBORS_FIELD] = props[BACKEND_NEIGHBORS_FIELD];
      delete props[BACKEND_NEIGHBORS_FIELD];
    }

    for (const field of ['_timestamp', '_original_timestamp_ms', '_elapsed_ms']) {
      if (typeof props[field] === 'string' && props[field].trim()) {
        const parsed = Number(props[field]);
        if (Number.isFinite(parsed)) props[field] = parsed;
      }
    }

    // Remap dataset type — backend sends "stay-point" (singular),
    // deck-adapter expects "stay-points" (plural)
    if (isStayPoints) {
      props._dataset_type = 'stay-points';
      props._layer_config = createStayPointsLayerConfig();
    } else if (is2D) {
      props._dataset_type = 'time-geography-trajectory-2d';
      props._layer_config = create2DTrajectoryLayerConfig();
    } else {
      props._dataset_type = 'time-geography-trajectory';
      props._layer_config = createTrajectoryLayerConfig();
    }

    return { type: 'Feature' as const, geometry: f.geometry, properties: props };
  });

  return { type: 'FeatureCollection', features };
}

// ---------------------------------------------------------------------------
// STKDE
// ---------------------------------------------------------------------------

function normalizeStkde(fc: any, outputIndex: number, slices: number): FeatureCollection {
  const first = fc.features[0];

  // Optional 3D trajectory overlay output — same shape as a time-geography run
  if (first?.properties?._dataset_type === 'time-geography-trajectory') {
    return normalizeTimeGeography(fc, 0);
  }

  // Optional flat 2D KDE ground projection — gradient-colored by density
  if (first?.properties?.ground_projection === true) {
    return normalizeStkdeGround(fc);
  }

  // Percentile band comes from the per-class classification value (1..3):
  // outputIndex is unreliable once ground/trajectory outputs extend the list.
  const classification = first?.properties?.classification;
  const levelIndex = typeof classification === 'number'
    ? Math.min(Math.max(classification - 1, 0), 2)
    : Math.min(outputIndex, 2);
  const level = STKDE_BANDS[levelIndex] ?? STKDE_BANDS[0];
  const dataId = `stkde-density-${levelIndex + 1}`;

  const features: GeoJSONFeature[] = fc.features.map((f: any) => {
    const props = { ...f.properties };

    // Backend now uses _processed_height for cellHeight (same semantics as frontend _height).
    if (BACKEND_HEIGHT_FIELD in props) {
      props[PROCESSED_HEIGHT_FIELD] = props[BACKEND_HEIGHT_FIELD];
      delete props[BACKEND_HEIGHT_FIELD];
    }

    // Compute normalized time order from time_slice_index
    const sliceIdx = props.time_slice_index;
    if (typeof sliceIdx === 'number') {
      props.time_slice_count = slices;
      props[PROCESSED_TIME_FIELD] = slices > 1 ? sliceIdx / (slices - 1) : 0;
    }

    // Ensure _timestamp is a number (from time_value ISO string)
    if (props._timestamp == null && props.time_value) {
      const parsed = new Date(props.time_value).getTime();
      if (isFinite(parsed)) props._timestamp = parsed;
    }

    // Set dataset type to per-level id (matching frontend stkde-tool.ts enrichment)
    props._dataset_type = dataId;
    props.density_band = level.label;

    // Inject _geojson string for layer data
    if (!props._geojson && f.geometry) {
      props._geojson = JSON.stringify(f.geometry);
    }

    // Inject layer config object (backend doesn't embed these)
    props._layer_config = createStkdeLayerConfig(dataId, level.label, level.color, level.opacity);

    return { type: 'Feature' as const, geometry: f.geometry, properties: props };
  });

  return { type: 'FeatureCollection', features };
}

// Flat 2D spatial KDE of all points (time ignored): one collection of cells
// gradient-colored by their raw density value, ArcGIS-style.
function normalizeStkdeGround(fc: any): FeatureCollection {
  const dataId = 'stkde-ground';

  const features: GeoJSONFeature[] = fc.features.map((f: any) => {
    const props = { ...f.properties };

    if (BACKEND_HEIGHT_FIELD in props) {
      props[PROCESSED_HEIGHT_FIELD] = props[BACKEND_HEIGHT_FIELD];
      delete props[BACKEND_HEIGHT_FIELD];
    }

    props._dataset_type = dataId;
    if (!props._geojson && f.geometry) {
      props._geojson = JSON.stringify(f.geometry);
    }
    props._layer_config = createStkdeGroundLayerConfig(dataId);

    return { type: 'Feature' as const, geometry: f.geometry, properties: props };
  });

  return { type: 'FeatureCollection', features };
}

// ---------------------------------------------------------------------------
// Space-Time Cube
// ---------------------------------------------------------------------------

function normalizeSpaceTimeCube(fc: any, _outputIndex: number): FeatureCollection {
  // Output kinds are detected by content, not index: the ground projection is
  // optional and shifts the ordering. Trajectory = LineStrings; ground = flat
  // polygons tagged `ground_projection`; everything else = the cube stack.
  const first = fc.features?.[0];
  if (first?.geometry?.type === 'LineString') return _normalizeStcTrajectory(fc);
  if (first?.properties?.ground_projection) return _normalizeStcGround(fc);

  const dataId = 'space-time-cube-0';
  // Older responses only have indices. New responses retain the full
  // timeline even when a research area removes the last occupied slice.
  const sliceCount = fc.features[0]?.properties?.time_slice_count ??
    fc.features.reduce((n: number, f: GeoJSONFeature) => Math.max(n, (f.properties?.time_slice_index ?? 0) + 1), 1);

  const colorField = cubeColorField(fc.features);
  const label = cubeLayerLabel(fc.features);

  const features: GeoJSONFeature[] = fc.features.map((f: any) => {
    const props = { ...f.properties };

    if (BACKEND_HEIGHT_FIELD in props) {
      props[PROCESSED_HEIGHT_FIELD] = props[BACKEND_HEIGHT_FIELD];
      delete props[BACKEND_HEIGHT_FIELD];
    }

    if (BACKEND_TIME_FIELD in props) {
      props[PROCESSED_TIME_FIELD] = props[BACKEND_TIME_FIELD];
      delete props[BACKEND_TIME_FIELD];
    }

    if (props._timestamp == null && props.time_value != null) {
      const tv = new Date(props.time_value).getTime();
      if (!isNaN(tv)) props._timestamp = tv;
    }

    if (props.z == null && f.geometry?.type === 'Polygon') {
      const firstCoord = f.geometry.coordinates?.[0]?.[0];
      if (Array.isArray(firstCoord) && firstCoord.length >= 3) {
        props.z = firstCoord[2];
      }
    }

    props.time_slice_count = sliceCount;
    props._dataset_type = dataId;

    if (!props._geojson && f.geometry) {
      props._geojson = JSON.stringify(f.geometry);
    }

    props._layer_config = createSpaceTimeCubeLayerConfig(dataId, colorField, label);

    return { type: 'Feature' as const, geometry: f.geometry, properties: props };
  });

  return { type: 'FeatureCollection', features };
}

function _normalizeStcTrajectory(fc: any): FeatureCollection {
  const dataId = 'stc-trajectory';

  const features: GeoJSONFeature[] = fc.features.map((f: any) => {
    const props = { ...f.properties };
    props._dataset_type = dataId;

    if (!props._geojson && f.geometry) {
      props._geojson = JSON.stringify(f.geometry);
    }

    props._layer_config = createStcTrajectoryLayerConfig();
    return { type: 'Feature' as const, geometry: f.geometry, properties: props };
  });

  return { type: 'FeatureCollection', features };
}

function _normalizeStcGround(fc: any): FeatureCollection {
  const dataId = 'stc-ground';
  const colorField = cubeColorField(fc.features);
  const label = cubeLayerLabel(fc.features, true);

  const features: GeoJSONFeature[] = fc.features.map((f: any) => {
    const props = { ...f.properties };

    if (BACKEND_HEIGHT_FIELD in props) {
      props[PROCESSED_HEIGHT_FIELD] = props[BACKEND_HEIGHT_FIELD];
      delete props[BACKEND_HEIGHT_FIELD];
    }

    props._dataset_type = dataId;
    if (!props._geojson && f.geometry) {
      props._geojson = JSON.stringify(f.geometry);
    }
    props._layer_config = createStcGroundLayerConfig(dataId, colorField, label);

    return { type: 'Feature' as const, geometry: f.geometry, properties: props };
  });

  return { type: 'FeatureCollection', features };
}

// ---------------------------------------------------------------------------
// Space-Time Prism
// ---------------------------------------------------------------------------

function normalizeSpaceTimePrism(fc: FeatureCollection): FeatureCollection {
  const features = fc.features.map(f => {
    const props = { ...f.properties };
    if (BACKEND_HEIGHT_FIELD in props) {
      props[PROCESSED_HEIGHT_FIELD] = props[BACKEND_HEIGHT_FIELD];
      delete props[BACKEND_HEIGHT_FIELD];
    }
    if (props._time_progress != null) props[PROCESSED_TIME_FIELD] ??= props._time_progress;
    if (props._dataset_type === 'network-pna') {
      const geometry = f.geometry;
      const count = geometry.type === 'Point' ? 1 :
        geometry.type === 'MultiLineString' ? geometry.coordinates.length : 0;
      if (!count || !Array.isArray(props.windows_sec) || props.windows_sec.length !== count) {
        throw new Error('Prism geometry does not match its time windows.');
      }
      if (props.road_tiers != null && (!Array.isArray(props.road_tiers) || props.road_tiers.length !== count)) {
        throw new Error('Prism geometry does not match its road tiers.');
      }
    } else if (props._dataset_type !== 'prism-anchors' || props.prism_model !== PRISM_MODEL) {
      throw new Error('Expected Network + Hull road or anchor features.');
    } else if (props.road_search === 'adaptive' || props.coverage_status != null) {
      const boxes = props.coverage_boxes;
      if (props.road_search !== 'adaptive' || props.coverage_status !== 'complete'
        || !Number.isFinite(props.coverage_area_km2) || props.coverage_area_km2 <= 0
        || !Number.isInteger(props.coverage_rounds) || props.coverage_rounds < 1
        || !Array.isArray(boxes) || boxes.length < props.coverage_rounds || !boxes.every(isRoadBox)) {
        throw new Error('Adaptive road coverage is incomplete. Retry or choose a custom research area.');
      }
    }
    return { ...f, properties: props };
  });
  return { type: 'FeatureCollection', features };
}

// ---------------------------------------------------------------------------
// Layer Config Factories (matching frontend tool implementations)
// ---------------------------------------------------------------------------

function createTrajectoryLayerConfig(): any {
  return {
    id: `time-geography-trajectory-layer-${Date.now()}`,
    type: 'line',
    config: {
      dataId: 'time-geography-trajectory',
      label: '3D Trajectory',
      columnMode: 'neighbors',
      color: COLORS.LINE,
      columns: {
        lat: 'latitude',
        lng: 'longitude',
        neighbors: PROCESSED_NEIGHBORS_FIELD,
        alt: PROCESSED_HEIGHT_FIELD,
      },
      isVisible: true,
      visConfig: {
        opacity: 0.8,
        thickness: 2,
        elevationScale: 1,
        enable3d: true,
      },
    },
  };
}

function create2DTrajectoryLayerConfig(): any {
  return {
    id: `time-geography-trajectory-2d-layer-${Date.now()}`,
    type: 'line',
    config: {
      dataId: 'time-geography-trajectory-2d',
      label: '2D Trajectory',
      columnMode: 'neighbors',
      color: COLORS.LINE,
      columns: {
        lat: 'latitude',
        lng: 'longitude',
        neighbors: PROCESSED_NEIGHBORS_FIELD,
      },
      isVisible: true,
      visConfig: {
        opacity: 0.9,
        thickness: 2,
        enable3d: false,
      },
    },
  };
}

function createStayPointsLayerConfig(): any {
  return {
    id: `stay-points-layer-${Date.now()}`,
    type: 'point',
    config: {
      dataId: 'stay-points',
      label: 'Stay Points',
      color: COLORS.ACTIVITY_SPACE,
      columns: {
        lat: 'latitude',
        lng: 'longitude',
      },
      isVisible: true,
      visConfig: {
        opacity: 0.8,
        radius: 20,
        radiusRange: [5, 50],
        filled: true,
        stroked: true,
        strokeColor: [255, 255, 255],
        thickness: 2,
      },
    },
    visualChannels: {
      sizeField: { name: '_stay_duration', type: 'real' },
      sizeScale: 'linear',
      colorField: { name: '_stay_id', type: 'integer' },
      colorScale: 'quantile',
    },
  };
}

function createStkdeLayerConfig(
  dataId: string,
  label: string,
  color: number[],
  opacity: number,
): any {
  return {
    type: 'geojson',
    config: {
      dataId,
      columnMode: 'geojson',
      label,
      columns: { geojson: '_geojson' },
      isVisible: true,
      color,
      visConfig: {
        opacity,
        strokeOpacity: 0.8,
        thickness: 0.5,
        radius: 10,
        sizeRange: [0, 10],
        radiusRange: [0, 50],
        heightRange: [0, 500],
        elevationScale: 1,
        stroked: true,
        filled: true,
        enable3d: true,
        wireframe: false,
        fixedHeight: true,
      },
      hidden: false,
      heightField: { name: PROCESSED_HEIGHT_FIELD, type: 'float' },
    },
    visualChannels: {
      heightScale: 'linear',
      colorField: null,
      colorScale: 'quantile',
      strokeColorField: null,
      strokeColorScale: 'quantile',
      sizeField: null,
    },
  };
}

function createStkdeGroundLayerConfig(dataId: string): any {
  return {
    type: 'geojson',
    config: {
      dataId,
      columnMode: 'geojson',
      label: 'STKDE 2D Density (Ground)',
      columns: { geojson: '_geojson' },
      isVisible: true,
      color: COLORS.STKDE_95,
      // Low → high density: pale yellow → dark red, the classic KDE heat ramp
      colorRange: {
        name: 'Density',
        type: 'sequential',
        category: 'Uber',
        colors: ['#FFF5EB', '#FDD49E', '#FDBB84', '#FC8D59', '#E34A33', '#B30000'],
      },
      visConfig: {
        opacity: 0.7,
        strokeOpacity: 0,
        thickness: 0.5,
        stroked: false,
        filled: true,
        enable3d: false,
        wireframe: false,
      },
      hidden: false,
    },
    visualChannels: {
      colorField: { name: 'density', type: 'real' },
      colorScale: 'quantize',
      strokeColorField: null,
      strokeColorScale: 'quantile',
      sizeField: null,
    },
  };
}

// Quiet (low) → loud (high): blue → red, matching noise/pollution scales
const EXPOSURE_COLOR_RANGE = {
  name: 'Exposure',
  type: 'sequential',
  category: 'Custom',
  colors: ['#2166ac', '#4393c3', '#92c5de', '#fddbc7', '#f4a582', '#d6604d', '#b2182b'],
};

function createSpaceTimeCubeLayerConfig(dataId: string, colorField: string, label: string): any {
  return {
    type: 'geojson',
    config: {
      dataId,
      columnMode: 'geojson',
      label,
      columns: { geojson: '_geojson' },
      isVisible: true,
      color: COLORS.AQUARIUM,
      colorRange: colorField === 'env_value' ? EXPOSURE_COLOR_RANGE : {
        name: colorField === 'count' ? 'Count' : colorField.replace(/_/g, ' '),
        type: 'sequential',
        category: 'Custom',
        colors: ['#edf8fb', '#b2e2e2', '#66c2a4', '#2ca25f', '#006d2c'],
      },
      visConfig: {
        opacity: 0.65,
        strokeOpacity: 0.8,
        thickness: 0.5,
        radius: 10,
        sizeRange: [0, 10],
        radiusRange: [0, 50],
        heightRange: [0, 500],
        elevationScale: 1,
        stroked: true,
        filled: true,
        enable3d: true,
        wireframe: false,
        fixedHeight: true,
      },
      hidden: false,
      heightField: { name: PROCESSED_HEIGHT_FIELD, type: 'float' },
    },
    visualChannels: {
      heightScale: 'linear',
      colorField: {
        name: colorField, type: ['env_value', 'person_minutes'].includes(colorField) ? 'real' : 'integer',
      },
      colorScale: 'quantize',
      strokeColorField: null,
      strokeColorScale: 'quantile',
      sizeField: null,
    },
  };
}

function createStcGroundLayerConfig(dataId: string, colorField: string, label: string): any {
  return {
    type: 'geojson',
    config: {
      dataId,
      columnMode: 'geojson',
      label,
      columns: { geojson: '_geojson' },
      isVisible: true,
      color: COLORS.AQUARIUM,
      colorRange: colorField === 'env_value' ? EXPOSURE_COLOR_RANGE : {
        name: colorField === 'count' ? 'Count' : colorField.replace(/_/g, ' '),
        type: 'sequential',
        category: 'Custom',
        colors: ['#edf8fb', '#b2e2e2', '#66c2a4', '#2ca25f', '#006d2c'],
      },
      visConfig: {
        opacity: 0.65,
        strokeOpacity: 0.8,
        thickness: 0.5,
        stroked: true,
        filled: true,
        enable3d: false,
        wireframe: false,
      },
      hidden: false,
    },
    visualChannels: {
      colorField: {
        name: colorField, type: ['env_value', 'person_minutes'].includes(colorField) ? 'real' : 'integer',
      },
      colorScale: 'quantize',
      strokeColorField: null,
      strokeColorScale: 'quantile',
      sizeField: null,
    },
  };
}

function createStcTrajectoryLayerConfig(): any {
  return {
    type: 'geojson',
    config: {
      dataId: 'stc-trajectory',
      columnMode: 'geojson',
      label: 'Trajectory Exposure',
      columns: { geojson: '_geojson' },
      isVisible: true,
      color: [255, 165, 0],
      colorRange: EXPOSURE_COLOR_RANGE,
      visConfig: {
        opacity: 0.9,
        thickness: 3,
        filled: false,
        stroked: true,
        enable3d: false,
        elevationScale: 1,
      },
      hidden: false,
    },
    visualChannels: {
      colorField: null,
      colorScale: 'quantize',
      sizeField: null,
      strokeColorField: { name: 'env_exposure', type: 'real' },
      strokeColorScale: 'quantize',
    },
  };
}
