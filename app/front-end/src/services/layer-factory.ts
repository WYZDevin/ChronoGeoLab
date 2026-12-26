/* eslint-disable @typescript-eslint/no-explicit-any */
import type { FeatureCollection } from '@/interfaces/data-interfaces';
import type { Pin } from '@/stores/pin-slice';
import type { Mark, PrismDrawing, PrismPart } from '@/interfaces/prism';
import { SolidPolygonLayer, GeoJsonLayer, ScatterplotLayer, PathLayer, TextLayer, LineLayer, ColumnLayer, PolygonLayer } from '@deck.gl/layers';
import type { DeckLayerDescriptor, MapDataset, AnimationMode, PrismAnchorPair, TrajectorySegment, TrajectoryTimeWindow } from '@/interfaces/map-types';
import { clipCubePath, cubeSlice } from './cube-playback';
import { hexToRgb } from './color-schemes';
import { PROCESSED_HEIGHT_FIELD, PROCESSED_TIME_FIELD } from '@/utils/constants';
import { clipStay, clipTrajectorySegment, getTrajectoryTimeRange } from './trajectory-time-window';

const HIGHLIGHT_COLOR: [number, number, number, number] = [255, 255, 0, 128];

type UserFeature = { properties?: GeoJSON.GeoJsonProperties };
const userFilterCache = new WeakMap<
  UserFeature[], { hiddenUserIds: string[]; visible: UserFeature[] }
>();

function filterHiddenUsers<T extends UserFeature>(data: T[], hiddenUserIds?: string[]): T[] {
  if (!hiddenUserIds?.length) return data;
  const cached = userFilterCache.get(data);
  if (cached?.hiddenUserIds === hiddenUserIds) return cached.visible as T[];

  const hidden = new Set(hiddenUserIds);
  const visible = data.filter(item => !hidden.has(item.properties?._user_id));
  userFilterCache.set(data, { hiddenUserIds, visible });
  return visible;
}

export interface AnimationParams {
  progress: number;
  mode: AnimationMode;
  sliceCount: number;
}

/**
 * Build deck.gl Layer instances from declarative descriptors + datasets.
 * Called at render time — Layer objects are ephemeral, never stored in Redux.
 *
 * @param animationProgress — 0..1 time cutoff; only data with _time_order <= this value is shown.
 *                            Defaults to 1 (show everything).
 * @param animationMode — 'progressive' shows 0..T, 'window' shows only features at slice T
 * @param sliceCount — number of discrete slices (used for window half-width)
 */
export function createDeckLayers(
  descriptors: DeckLayerDescriptor[],
  datasets: Record<string, MapDataset>,
  animationProgress = 1,
  animationMode: AnimationMode = 'progressive',
  sliceCount = 0,
  timeWindow: TrajectoryTimeWindow | null = null,
  prism?: PrismDrawing,
) {
  const anim: AnimationParams = { progress: animationProgress, mode: animationMode, sliceCount };
  const layers: any[] = [];
  for (const descriptor of descriptors) {
    if (!descriptor.isVisible) continue;
    if (descriptor.type === 'prism') {
      if (prism) layers.push(...buildPrismLayers(descriptor, prism));
      continue;
    }
    const window = timeWindow && timeWindow.groupId === descriptor.trajectoryGroupId ? timeWindow : null;
    const layer = buildLayer(
      descriptor,
      datasets[descriptor.datasetId],
      timeWindow && !window ? { ...anim, progress: 1, mode: 'progressive' } : anim,
      window,
      window ? datasets[window.groupId] : undefined,
    );
    if (Array.isArray(layer)) {
      layers.push(...layer.filter(Boolean));
    } else if (layer) {
      layers.push(layer);
    }
  }
  return layers;
}

// Dropped pins: a head at the feature's elevation with a stem down to the
// ground (z = 0) and a ground contact dot. depthTest:false keeps them visible
// through 3D geometry (cubes, prisms) they may sit inside.
export function createPinLayers(pins: Pin[]) {
  if (pins.length === 0) return [];
  return [
    new LineLayer({
      id: 'pins-stem',
      data: pins,
      getSourcePosition: (d: Pin) => [d.lng, d.lat, d.alt ?? 0],
      getTargetPosition: (d: Pin) => [d.lng, d.lat, 0],
      updateTriggers: { getSourcePosition: [], getTargetPosition: [] },
      getColor: [16, 185, 129, 220],
      getWidth: 2.5,
      widthUnits: 'pixels' as const,
      widthMinPixels: 1.5,
      pickable: false,
      parameters: { depthTest: false },
    }),
    new ScatterplotLayer({
      id: 'pins-head',
      data: pins,
      getPosition: (d: Pin) => [d.lng, d.lat, d.alt ?? 0],
      updateTriggers: { getPosition: [] },
      getFillColor: [16, 185, 129, 240],
      getLineColor: [255, 255, 255, 255],
      getRadius: 55,
      radiusUnits: 'meters' as const,
      radiusMinPixels: 7,
      radiusMaxPixels: 18,
      filled: true,
      stroked: true,
      lineWidthUnits: 'pixels' as const,
      getLineWidth: 2.5,
      pickable: true,
      parameters: { depthTest: false },
    }),
    new ScatterplotLayer({
      id: 'pins-ground',
      data: pins,
      getPosition: (d: Pin) => [d.lng, d.lat, 0],
      updateTriggers: { getPosition: [] },
      getFillColor: [16, 185, 129, 120],
      getRadius: 28,
      radiusUnits: 'meters' as const,
      radiusMinPixels: 3,
      radiusMaxPixels: 9,
      filled: true,
      stroked: false,
      pickable: false,
    }),
  ];
}

export function createResearchAreaLayers(researchArea: FeatureCollection | null, active: boolean, pickable = false, roadSearch = false) {
  if (!researchArea?.features.length) return [];
  return [
    new GeoJsonLayer({
      id: 'research-area-boundary',
      data: researchArea,
      stroked: true,
      filled: true,
      getFillColor: roadSearch
        ? f => f.properties?.loading ? [39, 96, 242, 40] : [16, 185, 129, 25]
        : active ? [16, 185, 129, 25] : [120, 120, 120, 15],
      getLineColor: roadSearch
        ? f => f.properties?.loading ? [29, 78, 216, 240] : [5, 150, 105, 220]
        : active ? [16, 185, 129, 220] : [120, 120, 120, 160],
      updateTriggers: { getFillColor: [roadSearch, active], getLineColor: [roadSearch, active] },
      getLineWidth: 2,
      lineWidthUnits: 'pixels' as const,
      lineWidthMinPixels: 2,
      pickable,
      parameters: { depthTest: false },
    }),
  ];
}

/** Drop a line to ground level for each selected anchor above the basemap. */
export function createPrismAnchorStems(anchors: PrismAnchorPair) {
  const stems = anchors.flatMap((anchor, index) => {
    if (!anchor?.alt) return [];
    return [{
      ground: [anchor.lng, anchor.lat, 0] as [number, number, number],
      top: [anchor.lng, anchor.lat, anchor.alt] as [number, number, number],
      color: index === 0 ? [185, 28, 28, 190] : [29, 78, 216, 190],
    }];
  });
  if (!stems.length) return [];

  return [new LineLayer({
    id: 'prism-anchor-stems',
    data: stems,
    getSourcePosition: stem => stem.ground,
    getTargetPosition: stem => stem.top,
    getColor: stem => stem.color,
    getWidth: 2,
    widthUnits: 'pixels',
    pickable: false,
    parameters: { depthCompare: 'always', depthWriteEnabled: false },
    updateTriggers: { getSourcePosition: [], getTargetPosition: [], getColor: [] },
  })];
}

/**
 * Check whether a feature's _time_order passes the animation filter.
 */
function passesTimeFilter(timeOrder: number, anim: AnimationParams): boolean {
  if (anim.progress >= 1) return true;
  if (anim.mode === 'progressive') {
    return timeOrder <= anim.progress;
  }
  // Window mode: show features within half a slice of current progress
  const halfWindow = anim.sliceCount > 0 ? 0.5 / anim.sliceCount : 0.05;
  return Math.abs(timeOrder - anim.progress) <= halfWindow;
}

function buildLayer(
  desc: DeckLayerDescriptor,
  dataset: MapDataset | undefined,
  anim: AnimationParams,
  window: TrajectoryTimeWindow | null,
  trajectory: MapDataset | undefined,
) {
  if (!dataset) return null;

  switch (desc.type) {
    case 'geojson':
      return buildGeoJsonLayer(desc, dataset, anim);
    case 'scatterplot':
      return buildScatterplotLayer(desc, dataset);
    case 'path':
      return buildPathLayer(desc);
    case 'line':
      return buildLineLayer(desc, anim, window);
    case 'column':
      return buildColumnLayer(desc, dataset, anim, window, trajectory);
    case 'text':
      return buildTextLayer(desc, dataset);
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// GeoJsonLayer — polygons, lines, points (2D and 3D extruded)
// ---------------------------------------------------------------------------

function buildGeoJsonLayer(desc: DeckLayerDescriptor, dataset: MapDataset, anim: AnimationParams) {
  const cfg = desc.config;
  if (cfg.renderAs === 'polygon') {
    return buildPolygonLayerFromGeoJson(desc, dataset, anim);
  }

  const extruded = cfg.extruded === true;
  const animateByTime = cfg.animateByTime === true;
  let featureCollection = cfg.zBaseField
    ? liftPolygonFeaturesToZ(dataset.data, cfg.zBaseField as string)
    : dataset.data;

  if (desc.cubeTimeline && (anim.mode === 'window' || anim.progress < 1)) {
    const slice = cubeSlice(anim.progress, desc.cubeTimeline.count);
    featureCollection = {
      ...featureCollection,
      features: featureCollection.features.filter(f => {
        const index = f.properties?.time_slice_index;
        return anim.mode === 'window' ? index === slice : index <= slice;
      }),
    };
  } else if (animateByTime && anim.progress < 1) {
    featureCollection = {
      ...featureCollection,
      features: featureCollection.features.filter(
        f => passesTimeFilter(f.properties?.[PROCESSED_TIME_FIELD] ?? 0, anim),
      ),
    };
  }

  const colorAccessor = buildColorAccessor(desc);

  const solidLayer = new GeoJsonLayer({
    id: desc.id,
    data: featureCollection as any,
    pickable: true,
    autoHighlight: true,
    highlightColor: HIGHLIGHT_COLOR,
    opacity: desc.opacity,

    // Fill
    filled: (cfg.filled as boolean) !== false,
    getFillColor: colorAccessor as any,

    // Stroke
    stroked: (cfg.stroked as boolean) !== false,
    getLineColor: cfg.overrideLineColor ? colorAccessor : cfg.strokeColor
      ? (cfg.strokeColor as [number, number, number, number])
      : [...desc.color, 200] as [number, number, number, number],
    getLineWidth: (cfg.thickness as number) ?? 1,
    lineWidthUnits: 'pixels' as const,

    // 3D extrusion
    extruded,
    wireframe: cfg.wireframe === true,
    getElevation: extruded && cfg.heightField
      ? ((d: any) => d.properties?.[cfg.heightField as string] ?? 0)
      : 0,
    elevationScale: (cfg.elevationScale as number) ?? 1,
    material: cfg.material ?? true,
    parameters: cfg.parameters as any,
    _full3d: cfg.full3d === true,

    updateTriggers: {
      getFillColor: [desc.color, cfg.colorField, cfg.colorRange],
      getLineColor: [desc.color, cfg.overrideLineColor, cfg.colorField, cfg.colorRange, cfg.colorDomain],
      getElevation: [cfg.heightField, cfg.elevationScale, anim.progress],
    },
  } as any);

  if (cfg.prismWireframe === true) {
    const wireframeSegments = buildPrismWireframeSegments(featureCollection, cfg.zBaseField as string | undefined);
    const wireframeLayer = new LineLayer({
      id: `${desc.id}-wireframe`,
      data: wireframeSegments as any,
      pickable: false,
      opacity: Math.min(1, desc.opacity + 0.35),
      getSourcePosition: (d: any) => d.source as [number, number, number],
      getTargetPosition: (d: any) => d.target as [number, number, number],
      getColor: (d: any) => d.color as [number, number, number, number],
      getWidth: 1.6,
      widthUnits: 'pixels' as const,
      widthMinPixels: 1,
      parameters: { depthTest: false },
    });
    return [solidLayer, wireframeLayer];
  }

  return solidLayer;
}

// ---------------------------------------------------------------------------
// ScatterplotLayer — point features (stay points, etc.)
// ---------------------------------------------------------------------------

function buildScatterplotLayer(desc: DeckLayerDescriptor, dataset: MapDataset) {
  const cfg = desc.config;

  return new ScatterplotLayer({
    id: desc.id,
    data: dataset.data.features as any,
    pickable: true,
    autoHighlight: true,
    highlightColor: HIGHLIGHT_COLOR,
    opacity: desc.opacity,
    filled: true,
    stroked: (cfg.stroked as boolean) !== false,

    getPosition: ((d: any) => (d.geometry as GeoJSON.Point).coordinates) as any,
    getRadius: cfg.radiusField
      ? ((d: any) => d.properties?.[cfg.radiusField as string] ?? 10)
      : (cfg.radius as number) ?? 10,
    radiusUnits: 'meters' as const,
    radiusMinPixels: (cfg.radiusMinPixels as number) ?? 2,
    radiusMaxPixels: (cfg.radiusMaxPixels as number) ?? 50,

    getFillColor: buildColorAccessor(desc) as any,
    getLineColor: [255, 255, 255, 200] as [number, number, number, number],
    getLineWidth: 1,
    lineWidthUnits: 'pixels' as const,

    updateTriggers: {
      getFillColor: [desc.color, cfg.colorField, cfg.colorRange],
      getRadius: [cfg.radiusField],
    },
  });
}

// ---------------------------------------------------------------------------
// PathLayer — trajectories, axes lines
// ---------------------------------------------------------------------------

function buildPathLayer(desc: DeckLayerDescriptor) {
  const cfg = desc.config;

  // PathLayer expects data as array of path objects with a `path` property
  // (array of [lng, lat, z] coordinates). The deck-adapter prepares this.
  const pathData = (cfg.pathData ?? []) as any[];

  const layerProps: any = {
    id: desc.id,
    data: pathData,
    pickable: true,
    autoHighlight: true,
    highlightColor: HIGHLIGHT_COLOR,
    opacity: desc.opacity,

    getPath: (d: any) => d.path as [number, number, number][],
    getColor: cfg.overrideLineColor ? buildColorAccessor(desc)
      : (d: any) => d.properties?.color_rgba ?? [...desc.color, 220] as [number, number, number, number],
    getWidth: (cfg.widthScale as number) ?? 2,
    widthUnits: 'pixels' as const,
    widthMinPixels: (cfg.widthMinPixels as number) ?? 1,

    jointRounded: true,
    capRounded: true,

    parameters: cfg.depthTest === false ? { depthTest: false } : undefined,

    updateTriggers: {
      getColor: [desc.color, cfg.overrideLineColor, cfg.colorField, cfg.colorRange, cfg.colorDomain],
    },
  };

  return new PathLayer(layerProps);
}

// ---------------------------------------------------------------------------
// LineLayer — true 3D line segments (trajectories)
// ---------------------------------------------------------------------------

function playbackBounds(window: TrajectoryTimeWindow, anim: AnimationParams) {
  if (anim.progress >= 1) return window;
  const duration = window.endMs - window.startMs;
  const time = window.startMs + duration * anim.progress;
  const halfSlice = duration * (anim.sliceCount > 0 ? 0.5 / anim.sliceCount : 0.05);
  return anim.mode === 'progressive'
    ? { startMs: window.startMs, endMs: time }
    : {
      startMs: Math.max(window.startMs, time - halfSlice),
      endMs: Math.min(window.endMs, time + halfSlice),
    };
}

const segmentWindowCache = new WeakMap<TrajectorySegment[], {
  window: TrajectoryTimeWindow;
  segments: TrajectorySegment[];
}>();

function segmentsInWindow(segments: TrajectorySegment[], window: TrajectoryTimeWindow) {
  const cached = segmentWindowCache.get(segments);
  if (cached?.window === window) return cached.segments;
  const clipped: TrajectorySegment[] = [];
  for (const segment of segments) {
    const visible = clipTrajectorySegment(segment, window);
    if (visible) clipped.push(visible);
  }
  segmentWindowCache.set(segments, { window, segments: clipped });
  return clipped;
}

function buildLineLayer(
  desc: DeckLayerDescriptor,
  anim: AnimationParams,
  window: TrajectoryTimeWindow | null,
) {
  const cfg = desc.config;

  // LineLayer data: array of { source, target, properties } segments
  let segmentData = filterHiddenUsers((cfg.segmentData ?? []) as TrajectorySegment[], desc.hiddenUserIds);

  if (window) {
    segmentData = segmentsInWindow(segmentData, window);
    if (anim.progress < 1) {
      const bounds = playbackBounds(window, anim);
      segmentData = segmentData.flatMap(segment => clipTrajectorySegment(segment, bounds) ?? []);
    }
  } else if (desc.cubeTimeline) {
    segmentData = clipCubePath(segmentData, desc.cubeTimeline, anim.progress, anim.mode);
    if (cfg.flatSlice) {
      segmentData = segmentData.map(s => ({
        ...s, source: [s.source[0], s.source[1], 0], target: [s.target[0], s.target[1], 0],
      }));
    }
  } else if (anim.progress < 1 && !desc.datasetId.startsWith('shared-axes')) {
    segmentData = segmentData.filter(
      (s: any) => passesTimeFilter(s.properties?.[PROCESSED_TIME_FIELD] ?? 0, anim),
    );
  }

  return new LineLayer({
    id: desc.id,
    data: segmentData,
    pickable: true,
    autoHighlight: true,
    highlightColor: HIGHLIGHT_COLOR,
    opacity: desc.opacity,

    getSourcePosition: (d: any) => d.source as [number, number, number],
    getTargetPosition: (d: any) => d.target as [number, number, number],
    getColor: cfg.overrideLineColor ? buildColorAccessor(desc)
      : (d: any) => d.properties?.color_rgba ?? [...desc.color, 220] as [number, number, number, number],
    getWidth: (cfg.widthScale as number) ?? 2,
    widthUnits: 'pixels' as const,
    widthMinPixels: (cfg.widthMinPixels as number) ?? 1,

    // depthTest:false draws the line over solid geometry — needed for the STC
    // exposure path, which runs inside the cube columns and would otherwise be
    // occluded by the (semi-opaque) cube faces.
    parameters: cfg.depthTest === false ? { depthTest: false } : undefined,

    updateTriggers: {
      getColor: [desc.color, cfg.overrideLineColor, cfg.colorField, cfg.colorRange, cfg.colorDomain],
    },
  });
}

// ---------------------------------------------------------------------------
// ColumnLayer — 3D boxes/cylinders (stay points, anchors)
// ---------------------------------------------------------------------------

function buildColumnLayer(
  desc: DeckLayerDescriptor,
  dataset: MapDataset,
  anim: AnimationParams,
  window: TrajectoryTimeWindow | null,
  trajectory: MapDataset | undefined,
) {
  const cfg = desc.config;
  let features = filterHiddenUsers(dataset.data.features, desc.hiddenUserIds);

  const range = window && trajectory ? getTrajectoryTimeRange(trajectory) : null;
  if (window && range) {
    const bounds = playbackBounds(window, anim);
    features = features.flatMap(feature => clipStay(feature, bounds, range) ?? []);
  } else if (anim.progress < 1) {
    features = features.filter(
      f => passesTimeFilter(f.properties?.[PROCESSED_TIME_FIELD] ?? 0, anim),
    );
  }

  // When elevatedBase is true the column floats at the feature's Z height
  // (cube in the air) instead of rising from the ground.
  const elevatedBase = cfg.elevatedBase === true;
  const colorByAnchorRole = cfg.colorByAnchorRole === true;

  return new ColumnLayer({
    id: desc.id,
    data: features as any,
    pickable: true,
    autoHighlight: true,
    highlightColor: HIGHLIGHT_COLOR,
    opacity: desc.opacity,

    getPosition: ((d: any) => {
      const geom = d.geometry as GeoJSON.Point;
      if (elevatedBase) {
        const z = d.properties?.[PROCESSED_HEIGHT_FIELD] ?? 0;
        return [geom.coordinates[0], geom.coordinates[1], z];
      }
      return [geom.coordinates[0], geom.coordinates[1]];
    }) as any,
    getElevation: elevatedBase
      ? (cfg.cubeHeight as number) ?? 100
      : (d: any) => d.properties?.[PROCESSED_HEIGHT_FIELD] ?? 100,
    diskResolution: (cfg.diskResolution as number) ?? 6,
    radius: (cfg.radius as number) ?? 30,
    extruded: true,
    elevationScale: 1,
    flatShading: elevatedBase,
    getFillColor: colorByAnchorRole
      ? ((d: any) => d.properties?.anchor_role === 'end_anchor'
        ? [33, 113, 181, 225]
        : [220, 50, 47, 225]) as any
      : cfg.colorField ? buildColorAccessor(desc) : [...desc.color, 200] as [number, number, number, number],

    updateTriggers: {
      getFillColor: [desc.color, colorByAnchorRole, cfg.colorField, cfg.colorRange, cfg.colorDomain],
      getElevation: [PROCESSED_HEIGHT_FIELD, elevatedBase],
      getPosition: [PROCESSED_HEIGHT_FIELD, elevatedBase],
    },
  });
}

// ---------------------------------------------------------------------------
// TextLayer — axis labels, annotations
// ---------------------------------------------------------------------------

function buildTextLayer(desc: DeckLayerDescriptor, dataset: MapDataset) {
  const cfg = desc.config;

  return new TextLayer({
    id: desc.id,
    data: dataset.data.features as any,
    pickable: false,
    opacity: desc.opacity,

    getPosition: ((d: any) => (d.geometry as GeoJSON.Point).coordinates) as any,
    getText: (d: any) => String(d.properties?.[cfg.textField as string] ?? ''),
    getSize: (cfg.textSize as number) ?? 16,
    sizeScale: 1,
    sizeUnits: 'pixels' as const,
    sizeMinPixels: 10,
    sizeMaxPixels: 32,
    getColor: cfg.textColor
      ? (cfg.textColor as [number, number, number, number])
      : [0, 0, 0, 255],
    getTextAnchor: (cfg.textAnchor as 'start' | 'middle' | 'end') ?? 'start',
    getAlignmentBaseline: (cfg.alignmentBaseline as 'top' | 'center' | 'bottom') ?? 'center',
    getPixelOffset: [10, 0] as [number, number],

    outlineWidth: (cfg.outlineWidth as number) ?? 3,
    outlineColor: (cfg.outlineColor as [number, number, number, number]) ?? [255, 255, 255, 255],
    fontFamily: (cfg.fontFamily as string) ?? 'Monaco, monospace',
    fontWeight: 'bold',
    billboard: true,

    updateTriggers: {
      getText: [cfg.textField],
      getColor: [cfg.textColor],
    },
  });
}

// ---------------------------------------------------------------------------
// PolygonLayer — explicit XYZ polygons for elevated prism cross-sections
// ---------------------------------------------------------------------------

function buildPolygonLayerFromGeoJson(desc: DeckLayerDescriptor, dataset: MapDataset, anim: AnimationParams) {
  const cfg = desc.config;
  let data = dataset.data;
  if (desc.cubeTimeline && (anim.mode === 'window' || anim.progress < 1)) {
    const slice = cubeSlice(anim.progress, desc.cubeTimeline.count);
    data = { ...data, features: data.features.filter(f => {
      const index = f.properties?.time_slice_index;
      return anim.mode === 'window' ? index === slice : index <= slice;
    }) };
  }
  let polygonData = extractPolygonObjects(data, cfg.zBaseField as string | undefined, cfg.flatSlice === true);

  if (!desc.cubeTimeline && cfg.animateByTime === true && anim.progress < 1) {
    polygonData = polygonData.filter(
      d => passesTimeFilter(Number(d.properties?.[PROCESSED_TIME_FIELD] ?? 0), anim),
    );
  }

  const colorAccessor = buildColorAccessor(desc);

  const polygonLayer = new PolygonLayer({
    id: desc.id,
    data: polygonData as any,
    pickable: true,
    autoHighlight: true,
    highlightColor: HIGHLIGHT_COLOR,
    opacity: desc.opacity,

    getPolygon: (d: any) => d.polygon,
    filled: (cfg.filled as boolean) !== false,
    getFillColor: ((d: any) => typeof colorAccessor === 'function' ? colorAccessor({ properties: d.properties }) : colorAccessor) as any,

    stroked: false,
    extruded: cfg.extruded === true,
    wireframe: false,
    getElevation: cfg.extruded === true && cfg.heightField
      ? ((d: any) => d.properties?.[cfg.heightField as string] ?? 0)
      : 0,
    elevationScale: (cfg.elevationScale as number) ?? 1,
    material: cfg.material ?? true,
    parameters: cfg.parameters as any,
    _full3d: cfg.full3d === true,

    updateTriggers: {
      getFillColor: [desc.color, cfg.colorField, cfg.colorRange],
      getElevation: [cfg.heightField, cfg.elevationScale, anim.progress],
    },
  } as any);

  if (cfg.prismWireframe === true) {
    const wireframeLayer = new LineLayer({
      id: `${desc.id}-wireframe`,
      data: buildPrismWireframeSegmentsFromPolygons(polygonData) as any,
      pickable: false,
      opacity: Math.min(1, desc.opacity + 0.45),
      getSourcePosition: (d: any) => d.source as [number, number, number],
      getTargetPosition: (d: any) => d.target as [number, number, number],
      getColor: (d: any) => d.color as [number, number, number, number],
      getWidth: 1.8,
      widthUnits: 'pixels' as const,
      widthMinPixels: 1,
      parameters: { depthTest: false },
    });
    return [polygonLayer, wireframeLayer];
  }

  return polygonLayer;
}

// ---------------------------------------------------------------------------
// Prism geometry helpers
// ---------------------------------------------------------------------------

function extractPolygonObjects(
  featureCollection: GeoJSON.FeatureCollection,
  zBaseField?: string,
  flat = false,
): { polygon: [number, number, number][][]; properties: Record<string, unknown> }[] {
  const objects: { polygon: [number, number, number][][]; properties: Record<string, unknown> }[] = [];

  for (const feature of featureCollection.features) {
    if (!feature.geometry) continue;
    const properties = feature.properties ?? {};
    const z = getFeatureZ(feature, zBaseField);

    if (feature.geometry.type === 'Polygon') {
      objects.push({
        polygon: liftPolygonForLayer(feature.geometry.coordinates as number[][][], z, flat),
        properties,
      });
    } else if (feature.geometry.type === 'MultiPolygon') {
      for (const poly of feature.geometry.coordinates as number[][][][]) {
        objects.push({
          polygon: liftPolygonForLayer(poly, z, flat),
          properties,
        });
      }
    }
  }

  return objects;
}

function liftPolygonForLayer(poly: number[][][], z: number, flat = false): [number, number, number][][] {
  return poly.map(ring => {
    const lifted = ring.map(coord => [
      coord[0],
      coord[1],
      flat ? 0 : typeof coord[2] === 'number' ? coord[2] : z,
    ] as [number, number, number]);
    return ensureClosedRing(lifted);
  });
}

function ensureClosedRing(ring: [number, number, number][]): [number, number, number][] {
  if (ring.length === 0) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1] && first[2] === last[2]) return ring;
  return [...ring, first];
}

function buildPrismWireframeSegmentsFromPolygons(
  polygonData: { polygon: [number, number, number][][]; properties: Record<string, unknown> }[],
): { source: [number, number, number]; target: [number, number, number]; color: [number, number, number, number] }[] {
  const segments: { source: [number, number, number]; target: [number, number, number]; color: [number, number, number, number] }[] = [];
  const outerRings = [...polygonData]
    .sort((a, b) => getPolygonObjectZ(a) - getPolygonObjectZ(b))
    .map(d => normalizeClosedRing(d.polygon[0] ?? []))
    .filter(ring => ring.length >= 3);

  for (const ring of outerRings) {
    for (let i = 0; i < ring.length; i++) {
      segments.push({
        source: ring[i],
        target: ring[(i + 1) % ring.length],
        color: [18, 44, 72, 235],
      });
    }
  }

  const ribsPerPair = 24;
  for (let i = 0; i < outerRings.length - 1; i++) {
    const a = outerRings[i];
    const b = outerRings[i + 1];
    for (let j = 0; j < ribsPerPair; j++) {
      const ai = Math.floor((j / ribsPerPair) * a.length) % a.length;
      const bi = Math.floor((j / ribsPerPair) * b.length) % b.length;
      segments.push({
        source: a[ai],
        target: b[bi],
        color: [17, 84, 143, 200],
      });
    }
  }

  return segments;
}

function getPolygonObjectZ(d: { polygon: [number, number, number][][] }): number {
  return d.polygon[0]?.[0]?.[2] ?? 0;
}

function liftPolygonFeaturesToZ(
  featureCollection: GeoJSON.FeatureCollection,
  zBaseField: string,
): GeoJSON.FeatureCollection {
  return {
    ...featureCollection,
    features: featureCollection.features.map(feature => {
      const z = feature.properties?.[zBaseField] ?? feature.properties?.z;
      if (typeof z !== 'number' || !feature.geometry) return feature;

      if (feature.geometry.type === 'Polygon') {
        return {
          ...feature,
          geometry: {
            ...feature.geometry,
            coordinates: liftPolygonCoords(feature.geometry.coordinates as any, z),
          } as GeoJSON.Polygon,
        };
      }

      if (feature.geometry.type === 'MultiPolygon') {
        return {
          ...feature,
          geometry: {
            ...feature.geometry,
            coordinates: (feature.geometry.coordinates as any).map((poly: any) => liftPolygonCoords(poly, z)),
          } as GeoJSON.MultiPolygon,
        };
      }

      return feature;
    }),
  };
}

function liftPolygonCoords(poly: number[][][], z: number): number[][][] {
  return poly.map(ring => ring.map(coord => [coord[0], coord[1], z]));
}

function buildPrismWireframeSegments(
  featureCollection: GeoJSON.FeatureCollection,
  zBaseField?: string,
): { source: [number, number, number]; target: [number, number, number]; color: [number, number, number, number] }[] {
  const segments: { source: [number, number, number]; target: [number, number, number]; color: [number, number, number, number] }[] = [];
  const sliceRings: [number, number, number][][] = [];

  const addRingSegments = (ring: number[][], zFallback: number) => {
    if (ring.length < 2) return;

    const liftedRing = ring.map(coord => [
      coord[0],
      coord[1],
      typeof coord[2] === 'number' ? coord[2] : zFallback,
    ] as [number, number, number]);

    for (let i = 0; i < liftedRing.length - 1; i++) {
      segments.push({
        source: liftedRing[i],
        target: liftedRing[i + 1],
        color: [18, 44, 72, 230],
      });
    }
    sliceRings.push(liftedRing);
  };

  const sortedFeatures = [...featureCollection.features].sort((a, b) => {
    const az = getFeatureZ(a, zBaseField);
    const bz = getFeatureZ(b, zBaseField);
    return az - bz;
  });

  for (const feature of sortedFeatures) {
    const z = getFeatureZ(feature, zBaseField);
    if (feature.geometry?.type === 'Polygon') {
      const rings = feature.geometry.coordinates as number[][][];
      addRingSegments(rings[0] ?? [], z);
    } else if (feature.geometry?.type === 'MultiPolygon') {
      const polys = feature.geometry.coordinates as number[][][][];
      for (const poly of polys) {
        addRingSegments(poly[0] ?? [], z);
      }
    }
  }

  const ribsPerPair = 18;
  for (let i = 0; i < sliceRings.length - 1; i++) {
    const a = normalizeClosedRing(sliceRings[i]);
    const b = normalizeClosedRing(sliceRings[i + 1]);
    if (a.length < 3 || b.length < 3) continue;

    for (let j = 0; j < ribsPerPair; j++) {
      const ai = Math.floor((j / ribsPerPair) * a.length) % a.length;
      const bi = Math.floor((j / ribsPerPair) * b.length) % b.length;
      segments.push({
        source: a[ai],
        target: b[bi],
        color: [17, 84, 143, 185],
      });
    }
  }

  return segments;
}

function getFeatureZ(feature: GeoJSON.Feature, zBaseField?: string): number {
  const props = feature.properties ?? {};
  const z = zBaseField ? props[zBaseField] : props.z;
  if (typeof z === 'number') return z;
  if (typeof props.z === 'number') return props.z;

  const geom = feature.geometry;
  if (geom?.type === 'Polygon') {
    const coord = geom.coordinates?.[0]?.[0];
    return typeof coord?.[2] === 'number' ? coord[2] : 0;
  }
  if (geom?.type === 'MultiPolygon') {
    const coord = geom.coordinates?.[0]?.[0]?.[0];
    return typeof coord?.[2] === 'number' ? coord[2] : 0;
  }
  return 0;
}

function normalizeClosedRing(ring: [number, number, number][]): [number, number, number][] {
  if (ring.length <= 1) return ring;
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] === last[0] && first[1] === last[1] && first[2] === last[2]) {
    return ring.slice(0, -1);
  }
  return ring;
}

// ---------------------------------------------------------------------------
// Color accessor builder
// ---------------------------------------------------------------------------

type RGBAColor = [number, number, number, number];

function interpolateColor(palette: RGBAColor[], t: number): RGBAColor {
  if (palette.length === 1) return palette[0];

  const scaled = t * (palette.length - 1);
  const lowerIndex = Math.floor(scaled);
  const upperIndex = Math.min(lowerIndex + 1, palette.length - 1);
  const localT = scaled - lowerIndex;
  const lower = palette[lowerIndex];
  const upper = palette[upperIndex];

  return [
    Math.round(lower[0] + (upper[0] - lower[0]) * localT),
    Math.round(lower[1] + (upper[1] - lower[1]) * localT),
    Math.round(lower[2] + (upper[2] - lower[2]) * localT),
    Math.round(lower[3] + (upper[3] - lower[3]) * localT),
  ];
}

function buildColorAccessor(
  desc: DeckLayerDescriptor,
): RGBAColor | ((d: any) => RGBAColor) {
  const cfg = desc.config;
  const baseColor: RGBAColor = [...desc.color, 255];

  // If no color field mapping, return flat color
  if (!cfg.colorField || !cfg.colorRange) {
    return baseColor;
  }

  const colorField = cfg.colorField as string;
  const colorRange = cfg.colorRange as string[];

  // Convert hex palette to RGB if needed
  const rgbPalette: RGBAColor[] = colorRange.map(c => {
    if (c.startsWith('#')) {
      const rgb = hexToRgb(c);
      return [...rgb, 255] as RGBAColor;
    }
    return baseColor;
  });

  if (rgbPalette.length === 0) return baseColor;

  // Build a continuous low-to-high gradient across every palette stop.
  return (d: any): RGBAColor => {
    const val = d.properties?.[colorField];
    if (val == null || typeof val !== 'number') {
      return colorField === 'env_value' ? [156, 163, 175, 255] : baseColor;
    }

    const domain = cfg.colorDomain as [number, number] | undefined;
    if (!domain) return rgbPalette[0];

    const t = Math.max(0, Math.min(1, (val - domain[0]) / (domain[1] - domain[0] || 1)));
    return interpolateColor(rgbPalette, t);
  };
}

function buildPrismLayers(desc: DeckLayerDescriptor, frame: PrismDrawing) {
  const role = desc.config.prismPart as PrismPart;
  const { faces, paths, points } = frame[role];
  const options = { opacity: desc.opacity, parameters: { depthWriteEnabled: false } };
  const out = [];
  if (faces.length) out.push(new SolidPolygonLayer<Mark>({
    ...options, id: desc.id + '-faces', data: faces, _full3d: true,
    getPolygon: d => d.coords, getFillColor: d => d.color, pickable: role === 'body',
    updateTriggers: { getPolygon: [], getFillColor: [] },
  }));
  if (paths.length && paths.every(p => p.coords.length === 2)) {
    out.push(new LineLayer<Mark>({
      ...options, id: desc.id + '-lines', data: paths,
      getSourcePosition: d => d.coords[0], getTargetPosition: d => d.coords[1], getColor: d => d.color,
      getWidth: role === 'ground' ? 1.5 : 2, widthUnits: 'pixels',
      pickable: role === 'body' || role === 'ground',
      updateTriggers: { getSourcePosition: [], getTargetPosition: [], getColor: [] },
    }));
  } else if (paths.length) out.push(new PathLayer<Mark>({
    ...options, id: desc.id + '-lines', data: paths,
    getPath: d => d.coords, getColor: d => d.color,
    getWidth: role === 'envelope' ? 1.2 : role === 'ground' ? 1.3 : 1.8, widthUnits: 'pixels',
    pickable: role === 'body' || role === 'ground',
    updateTriggers: { getPath: [], getColor: [] },
  }));
  if (points.length) out.push(new ScatterplotLayer<Mark>({
    ...options, id: desc.id + '-points', data: points,
    getPosition: d => d.coords[0], getFillColor: d => d.color,
    getRadius: role === 'anchors' ? 8 : role === 'axes' ? 2.5 : 4, radiusUnits: 'pixels', pickable: role === 'body',
    updateTriggers: { getPosition: [], getFillColor: [] },
  }));
  if (role === 'envelope' && frame.activeHull) out.push(new PolygonLayer({
    ...options, id: desc.id + '-active', data: [frame.activeHull],
    getPolygon: ring => ring, getFillColor: [70, 130, 220, 45], getLineColor: [40, 90, 200, 220],
    getLineWidth: 2.5, lineWidthUnits: 'pixels', pickable: false, updateTriggers: { getPolygon: [] },
  }));
  if (role === 'axes') out.push(new TextLayer({
    ...options, id: desc.id + '-ticks', data: frame.labels, getSize: 12, fontFamily: 'Arial, sans-serif',
    getAlignmentBaseline: 'center', getTextAnchor: 'end', getPixelOffset: [-6, 0],
    getColor: [36, 52, 73], background: true, getBackgroundColor: [255, 255, 255, 215],
    backgroundPadding: [3, 1], getText: d => d.text, getPosition: d => d.position,
    pickable: false, updateTriggers: { getPosition: [], getText: [] },
  }));
  return out;
}
