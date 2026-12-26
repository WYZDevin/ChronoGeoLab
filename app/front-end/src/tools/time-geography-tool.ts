import { SimpleTool, ToolOptionSchema } from '@/interfaces/simple-tool';
import { FeatureCollection, GeoJSONFeature } from '@/interfaces/data-interfaces';
import { AttributeMapping, getProperty } from '@/interfaces/attribute-mapping';
import { ToolUtils, ProgressReporter } from './tool-utils';
import { PROCESSED_TIME_FIELD, PROCESSED_NEIGHBORS_FIELD, PROCESSED_HEIGHT_FIELD, COLORS } from '@/utils/constants';

/**
 * 3D Trajectory Visualization Tool
 *
 * Converts trajectory point data (lat, lng, timestamp) into a 3D space-time path
 * where X = longitude, Y = latitude, Z = time. Features include:
 * - 3D trajectory lines connecting consecutive points elevated by time
 * - Optional stay point detection and visualization
 * - Optional 3D coordinate axes with time labels
 */
export class TimeGeographyTool implements SimpleTool {
  id = 'time-geography';
  name = '3D Trajectory';
  description = 'Visualize movement trajectories in 3D space-time (X=longitude, Y=latitude, Z=time)';
  icon = '🕐';
  category = 'visualization' as const;
  version = '2.0.0';
  capabilities = {
    // TEMPORARY: all computation moved to the backend; browser execution is
    // disabled. Restore 'frontend_only' to re-enable the analyze() path below.
    executionPolicy: 'backend_only' as const,
    recommendations: {
      frontendMaxRows: 100000,
      notes: ['Large trajectories (>50k points) may cause slower rendering'],
    },
  };

  attributeMapping: AttributeMapping = {
    time: 'timestamp'
  };

  getOptionSchema(): ToolOptionSchema[] {
    return [
      {
        key: 'showAxes',
        label: 'Show 3D Axis',
        description: 'Draw the X/Y/Z reference axes around the space-time path to help orient the view in space and time.',
        type: 'boolean',
        defaultValue: true,
        group: 'Display'
      },
      {
        key: 'show2D',
        label: 'Show 2D Ground Path',
        description: 'Also draw the trajectory flattened onto the map plane (Z=0) — the route as seen from above.',
        type: 'boolean',
        defaultValue: false,
        group: 'Display'
      },
      {
        key: 'timeBreaks',
        requires: 'showAxes',
        label: 'Z-Axis Time Labels Interval',
        description: 'How often to label the vertical time (Z) axis. "Auto" shows only the start and end times; the fixed intervals add evenly spaced tick labels.',
        type: 'select',
        defaultValue: 'auto',
        options: [
          { label: 'Auto (Min/Max Only)', value: 'auto' },
          { label: 'Every 1 Hour', value: '1h' },
          { label: 'Every 4 Hours', value: '4h' },
          { label: 'Every 12 Hours', value: '12h' },
          { label: 'Every 24 Hours', value: '24h' }
        ],
        group: 'Display'
      },
      {
        key: 'userIdField',
        label: 'User ID Column',
        note: 'Choose a column to map all IDs or focus on one.',
        description: 'Split the trajectory by this column — each user is drawn as its own distinctly-colored path',
        type: 'field',
        defaultValue: '',
        group: 'Trajectory & time alignment'
      },
      {
        key: 'alignUserTime',
        label: 'Align Users by First Day (UTC)',
        note: 'Only for multi-user trajectory data',
        requires: 'userIdField',
        description: 'Place midnight UTC of each user’s first recorded day at Day 1. This keeps each point’s UTC time of day and lets you compare tracks recorded on different dates.',
        type: 'boolean',
        defaultValue: false,
        group: 'Trajectory & time alignment'
      },
      {
        key: 'visualizeStay',
        label: 'Visualize Stay Points',
        description: 'Detect and highlight stay points — places where the subject lingered instead of moving — as separate markers on top of the trajectory.',
        type: 'boolean',
        defaultValue: false,
        group: 'Stay points'
      },
      {
        key: 'stayField',
        label: 'Stay Location Field',
        description: 'Leave blank for Trackintel sliding detection using GPS coordinates. Select a column to group consecutive points with the same non-empty label.',
        type: 'field',
        defaultValue: '',
        requires: 'visualizeStay',
        group: 'Stay points'
      },
      {
        key: 'stayDistanceThreshold',
        label: 'Departure Distance (meters)',
        description: 'The first GPS point at least this far from the starting point marks departure. Its time ends the stay and its position starts the next window.',
        type: 'number',
        defaultValue: 100,
        min: 1,
        step: 'any',
        requires: 'visualizeStay',
        visibleWhen: { key: 'stayField', oneOf: [''] },
        group: 'Stay points'
      },
      {
        key: 'includeLastStay',
        label: 'Include Last Stay',
        description: 'Keep a qualifying stay at the end of each user’s track even if no departure was recorded. The last GPS point sets the end time.',
        note: 'Off by default. GPS stays normally require a recorded departure.',
        type: 'boolean',
        defaultValue: false,
        requires: 'visualizeStay',
        visibleWhen: { key: 'stayField', oneOf: [''] },
        group: 'Stay points'
      },
      {
        key: 'timeWindow',
        label: 'Maximum Gap Between GPS Points (hours)',
        description: 'A longer gap discards an unconfirmed GPS stay. With labels, it closes the stay at the last matching point.',
        type: 'number',
        defaultValue: 0.25,
        min: 0.01,
        step: 'any',
        requires: 'visualizeStay',
        group: 'Stay points'
      },
      {
        key: 'minStayMinutes',
        label: 'Minimum Stay Duration (minutes)',
        description: 'Minimum time from the first point to departure, or to the last included point for a labeled or final stay.',
        type: 'number',
        defaultValue: 5,
        min: 1,
        requires: 'visualizeStay',
        group: 'Stay points'
      }
    ];
  }

  async analyze(
    data: FeatureCollection,
    options: Record<string, unknown>,
    attributes?: AttributeMapping
  ): Promise<FeatureCollection[]> {
    const progress = new ProgressReporter(options.onProgress as ((progress: number, message?: string) => void) | undefined);

    try {
      progress.report(10, 'Preprocessing trajectory data...');

      if (!ToolUtils.isValidGeoJSON(data)) {
        console.error('Invalid GeoJSON data provided');
        return [ToolUtils.emptyResult()];
      }

      const timeField = attributes?.time || this.attributeMapping.time;
      const latField = 'latitude';
      const lngField = 'longitude';
      const userIdField = (options.userIdField as string || '').trim();
      const alignUserTime = options.alignUserTime === true;

      if (!timeField) {
        console.error('Time field mapping is required for trajectory visualization');
        return [ToolUtils.emptyResult()];
      }

      progress.report(30, 'Sorting and projecting trajectory to 3D...');

      const preprocessedData = this._preprocessData(data, timeField, latField, lngField, userIdField, alignUserTime);

      if (preprocessedData.features.length === 0) {
        console.error('No valid trajectory points found');
        return [ToolUtils.emptyResult()];
      }

      progress.report(60, 'Building visualization layers...');

      const results = this._createVisualizationDatasets(
        preprocessedData,
        options,
        latField,
        lngField
      );

      progress.report(100, 'Complete');
      return results;

    } catch (error) {
      console.error('3D Trajectory visualization error:', error);
      return [ToolUtils.emptyResult()];
    }
  }

  /**
   * Preprocess trajectory data - sort by time, calculate neighbors, and map time to Z-axis
   */
  private _preprocessData(
    data: FeatureCollection,
    timeField: string,
    latField: string,
    lngField: string,
    userIdField?: string,
    alignUserTime?: boolean
  ): FeatureCollection {
    const validFeatures = data.features
      .map((feature, index) => {
        const coords = (feature.geometry as any).coordinates;
        if (!coords) return null;

        const [lng, lat] = coords;
        const timeValue = getProperty(feature, timeField);

        if (timeValue == null || timeValue === '') return null;

        const timestamp = parseTimestamp(timeValue);
        if (isNaN(timestamp)) return null;

        const userId = userIdField
          ? String(getProperty(feature, userIdField) ?? 'unknown')
          : undefined;

        return {
          ...feature,
          properties: {
            ...feature.properties,
            _timestamp: timestamp,
            _original_index: index,
            _user_id: userId,
            [latField]: lat,
            [lngField]: lng
          }
        };
      })
      .filter(Boolean) as GeoJSONFeature[];

    // Sort so each user's points are contiguous and time-ordered. Without a
    // user column this is a plain chronological sort (single trajectory).
    validFeatures.sort((a, b) => {
      if (userIdField) {
        const ua = a!.properties!._user_id as string;
        const ub = b!.properties!._user_id as string;
        if (ua !== ub) return ua < ub ? -1 : 1;
      }
      return a!.properties!._timestamp - b!.properties!._timestamp;
    });

    // Time axis is shared across all users so trajectories are comparable.
    const timeExtent = [
      Math.min(...validFeatures.map(f => f.properties!._timestamp)),
      Math.max(...validFeatures.map(f => f.properties!._timestamp))
    ];
    const timeRange = timeExtent[1] - timeExtent[0];

    // Assign each distinct user a stable index (and therefore a distinct color),
    // in order of first appearance.
    const userIndex = new Map<string, number>();
    if (userIdField) {
      for (const f of validFeatures) {
        const uid = f.properties!._user_id as string;
        if (!userIndex.has(uid)) userIndex.set(uid, userIndex.size);
      }
    }

    // Per-user time alignment: when enabled and there is more than one user,
    // shift each trajectory by a whole number of days so every user starts on
    // the same date, while preserving the original clock time of each
    // observation. Elapsed time is measured from the midnight of each user's
    // first day, and the Z-axis spans the longest date range across all users.
    const align = !!userIdField && alignUserTime === true && userIndex.size > 1;
    const userStartDay = new Map<string, number>();
    let maxElapsed = 0;
    if (align) {
      for (const f of validFeatures) {
        const uid = f.properties!._user_id as string;
        const day = startOfDay(f.properties!._timestamp as number);
        const cur = userStartDay.get(uid);
        if (cur === undefined || day < cur) userStartDay.set(uid, day);
      }
      for (const f of validFeatures) {
        const uid = f.properties!._user_id as string;
        const e = (f.properties!._timestamp as number) - (userStartDay.get(uid) as number);
        if (e > maxElapsed) maxElapsed = e;
      }
    }

    // When aligning, the displayed/animated timeline is the normalized one:
    // every trajectory is re-anchored to the midnight of the earliest day, so
    // the time slider, time read-out and slice count all span the longest date
    // range (~elapsed) instead of the raw calendar spread. Time-of-day is kept
    // because the shift is a whole number of days.
    const alignAnchor = align ? startOfDay(timeExtent[0]) : 0;

    const bounds = ToolUtils.getBounds(validFeatures);
    let TOTAL_HEIGHT_METERS = 1000;
    if (bounds) {
      TOTAL_HEIGHT_METERS = ToolUtils.calculateOptimalZAxisHeight(bounds.minLng, bounds.maxLng, bounds.minLat, bounds.maxLat);
    }

    const processedFeatures = validFeatures.map((feature, index) => {
      let timeProgress: number;
      let elapsedMs: number | undefined;
      if (align) {
        const uid = feature.properties!._user_id as string;
        elapsedMs = (feature.properties!._timestamp as number) - (userStartDay.get(uid) as number);
        timeProgress = maxElapsed > 0 ? elapsedMs / maxElapsed : 0;
      } else {
        timeProgress = timeRange > 0
          ? (feature.properties!._timestamp - timeExtent[0]) / timeRange
          : 0;
      }
      const scaledHeight = timeProgress * TOTAL_HEIGHT_METERS;

      const geom = feature.geometry as any;
      const [lng, lat] = geom.coordinates;

      // Neighbors connect only points belonging to the same user, so distinct
      // users never get linked into one path.
      const uid = feature.properties!._user_id;
      const neighbors: number[] = [];
      if (index > 0 && validFeatures[index - 1].properties!._user_id === uid) {
        neighbors.push(index - 1);
      }
      if (index < validFeatures.length - 1 && validFeatures[index + 1].properties!._user_id === uid) {
        neighbors.push(index + 1);
      }

      const colorRgba = userIdField
        ? [...colorForUserIndex(userIndex.get(uid as string) ?? 0), 220]
        : undefined;

      return {
        ...feature,
        geometry: {
          ...feature.geometry,
          coordinates: [lng, lat, scaledHeight]
        },
        properties: {
          ...feature.properties,
          _original_timestamp_ms: feature.properties!._timestamp,
          [PROCESSED_TIME_FIELD]: timeProgress,
          [PROCESSED_HEIGHT_FIELD]: scaledHeight,
          [PROCESSED_NEIGHBORS_FIELD]: neighbors,
          ...(colorRgba ? { color_rgba: colorRgba } : {}),
          ...(elapsedMs !== undefined
            ? { _elapsed_ms: elapsedMs, _timestamp: alignAnchor + elapsedMs }
            : {}),
          _time_progress: timeProgress,
          _sequence: index
        }
      };
    });

    return {
      type: 'FeatureCollection',
      features: processedFeatures
    };
  }

  /**
   * Create visualization datasets based on enabled options
   */
  private _createVisualizationDatasets(
    preprocessedData: FeatureCollection,
    options: Record<string, unknown>,
    latField: string,
    lngField: string
  ): FeatureCollection[] {
    const results: FeatureCollection[] = [];

    const heightScale = options.heightScale as number | undefined;

    // 1. Main trajectory dataset (always produced)
    const trajectoryData: FeatureCollection = {
      ...preprocessedData,
      features: preprocessedData.features.map(f => ({
        ...f,
        properties: {
          ...f.properties,
          _dataset_type: 'time-geography-trajectory',
          _layer_config: this._createTrajectoryLayerConfig(latField, lngField, heightScale)
        }
      }))
    };
    results.push(trajectoryData);

    // 2. Optional flat 2D ground path — the same trajectory projected onto the
    // map plane (Z=0), so the route can be read from above alongside the 3D
    // space-time path. Reuses the per-user colors and animation order.
    if (options.show2D) {
      const groundData: FeatureCollection = {
        ...preprocessedData,
        features: preprocessedData.features.map(f => {
          const [lng, lat] = (f.geometry as any).coordinates;
          return {
            ...f,
            geometry: { ...f.geometry, coordinates: [lng, lat, 0] },
            properties: {
              ...f.properties,
              [PROCESSED_HEIGHT_FIELD]: 0,
              _dataset_type: 'time-geography-trajectory-2d',
              _layer_config: this._create2DTrajectoryLayerConfig(latField, lngField),
            },
          };
        }),
      };
      results.push(groundData);
    }

    if (options.visualizeStay) {
      const stays = this._detectStays(preprocessedData.features, options, latField, lngField);
      if (stays.features.length) results.push(stays);
    }

    return results;
  }

  /** Mirror the backend's Trackintel sliding windows and explicit label runs. */
  private _detectStays(
    features: GeoJSONFeature[],
    options: Record<string, unknown>,
    latField: string,
    lngField: string
  ): FeatureCollection {
    const stayField = String(options.stayField ?? '').trim();
    const rows = features.map(f => f.properties!);
    const labeled = !!stayField && rows.some(p => Object.prototype.hasOwnProperty.call(p, stayField));
    const maxGap = Math.round(Number(options.timeWindow ?? 0.25) * 3_600_000);
    const minDuration = Number(options.minStayMinutes ?? 5) * 60_000;
    const distance = Number(options.stayDistanceThreshold ?? 100);
    const stays: GeoJSONFeature[] = [];

    // Only equal-time fixes in the same sorted track can be duplicates.
    const seen = new Set<string>();
    const fixes = labeled ? rows : rows.filter((p, i) => {
      const prev = rows[i - 1];
      if (!prev || prev._user_id !== p._user_id || prev._original_timestamp_ms !== p._original_timestamp_ms) {
        seen.clear();
      }
      const key = p[lngField] + ',' + p[latField];
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    // A departing fix provides the end time but is outside [start, stop).
    const addStay = (start: number, stop: number, end: number) => {
      const first = fixes[start];
      const last = fixes[end];
      const duration = last._original_timestamp_ms - first._original_timestamp_ms;
      const label = String(first[stayField] ?? '').trim();
      if (duration < minDuration || (labeled && !label)) return;

      const positions = new Set<string>();
      let sumLat = 0, sumLng = 0, sin = 0, cos = 0;
      for (let i = start; i < stop; i++) {
        const x = fixes[i][lngField], y = fixes[i][latField];
        if (labeled) {
          sumLng += x;
        } else {
          const key = x + ',' + y;
          if (positions.has(key)) continue;
          positions.add(key);
          sin += Math.sin(x * Math.PI / 180);
          cos += Math.cos(x * Math.PI / 180);
        }
        sumLat += y;
      }
      const count = stop - start;
      const lon = labeled ? sumLng / count : Math.atan2(sin, cos) * 180 / Math.PI;
      const lat = sumLat / (labeled ? count : positions.size);
      const midpoint = (key: string) => (first[key] + last[key]) / 2;
      const height = midpoint(PROCESSED_HEIGHT_FIELD);
      stays.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lon, lat, height] },
        properties: {
          [latField]: lat, [lngField]: lon,
          [PROCESSED_HEIGHT_FIELD]: height,
          [PROCESSED_TIME_FIELD]: midpoint(PROCESSED_TIME_FIELD),
          _dataset_type: 'stay-points',
          _layer_config: this._createStayPointsLayerConfig(),
          _timestamp: midpoint('_timestamp'),
          _original_timestamp_ms: midpoint('_original_timestamp_ms'),
          ...(first._elapsed_ms !== undefined ? { _elapsed_ms: midpoint('_elapsed_ms') } : {}),
          ...(first._user_id !== undefined ? { _user_id: first._user_id } : {}),
          ...(labeled ? { _stay_label: label } : {}),
          _is_stay_point: true,
          _stay_id: stays.length,
          _stay_start_ms: first._original_timestamp_ms,
          _stay_end_ms: last._original_timestamp_ms,
          _stay_duration: duration / 1000,
          _stay_point_count: count,
        },
      });
    };

    let start = 0;
    for (let i = 1; i <= fixes.length; i++) {
      const first = fixes[start], prev = fixes[i - 1], current = fixes[i];
      if (!current || current._user_id !== prev._user_id) {
        if (labeled || options.includeLastStay) addStay(start, i, i - 1);
      } else {
        const gap = current._original_timestamp_ms - prev._original_timestamp_ms;
        if (labeled) {
          const label = String(first[stayField] ?? '').trim();
          if (gap <= maxGap && String(current[stayField] ?? '').trim() === label) continue;
          addStay(start, i, i - 1);
        } else if (gap <= maxGap) {
          const offset = this._calculateDistance(
            first[latField], first[lngField], current[latField], current[lngField],
          );
          if (offset < distance) continue;
          addStay(start, i, i);
        }
      }
      start = i;
    }
    return { type: 'FeatureCollection', features: stays };
  }

  /**
   * Calculate Haversine distance between two points
   */
  private _calculateDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const R = 6371e3;
    const φ1 = lat1 * Math.PI / 180;
    const φ2 = lat2 * Math.PI / 180;
    const Δφ = (lat2 - lat1) * Math.PI / 180;
    const Δλ = (lng2 - lng1) * Math.PI / 180;

    const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) *
      Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));

    return R * c;
  }

  // ========================================
  // Layer Configuration Templates
  // ========================================

  private _createTrajectoryLayerConfig(latField: string, lngField: string, heightScale?: number): any {
    const timestamp = Date.now();
    const elevationScale = Math.max(1, Math.round(heightScale || 1));

    return {
      id: `time-geography-trajectory-layer-${timestamp}`,
      type: 'line',
      config: {
        dataId: 'time-geography-trajectory',
        label: '3D Trajectory',
        columnMode: 'neighbors',
        color: COLORS.LINE,
        columns: {
          lat: latField,
          lng: lngField,
          neighbors: PROCESSED_NEIGHBORS_FIELD,
          alt: PROCESSED_HEIGHT_FIELD
        },
        isVisible: true,
        visConfig: {
          opacity: 0.8,
          thickness: 2,
          elevationScale,
          enable3d: true
        }
      }
    };
  }

  private _create2DTrajectoryLayerConfig(latField: string, lngField: string): any {
    const timestamp = Date.now();

    return {
      id: `time-geography-trajectory-2d-layer-${timestamp}`,
      type: 'line',
      config: {
        dataId: 'time-geography-trajectory-2d',
        label: '2D Trajectory',
        columnMode: 'neighbors',
        color: COLORS.LINE,
        columns: {
          lat: latField,
          lng: lngField,
          neighbors: PROCESSED_NEIGHBORS_FIELD
        },
        isVisible: true,
        visConfig: {
          opacity: 0.9,
          thickness: 2,
          enable3d: false
        }
      }
    };
  }

  private _createStayPointsLayerConfig(): any {
    const timestamp = Date.now();

    return {
      id: `stay-points-layer-${timestamp}`,
      type: 'point',
      config: {
        dataId: 'stay-points',
        label: 'Stay Points',
        color: COLORS.ACTIVITY_SPACE,
        columns: {
          lat: 'latitude',
          lng: 'longitude'
        },
        isVisible: true,
        visConfig: {
          opacity: 0.8,
          radius: 20,
          radiusRange: [5, 50],
          filled: true,
          stroked: true,
          strokeColor: [255, 255, 255],
          thickness: 2
        }
      },
      visualChannels: {
        sizeField: { name: '_stay_duration', type: 'real' },
        sizeScale: 'linear',
        colorField: { name: '_stay_id', type: 'integer' },
        colorScale: 'quantile'
      }
    };
  }
}

// ---------------------------------------------------------------------------
// Floor a timestamp to the UTC midnight of its day. Per-user alignment shifts
// trajectories by whole days using this, so each observation keeps its
// original time-of-day while only its date changes.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

function startOfDay(ts: number): number {
  return Math.floor(ts / DAY_MS) * DAY_MS;
}

// ---------------------------------------------------------------------------
// Per-user color assignment — distinct hues via the golden-angle sequence so
// adjacent user indices stay visually well-separated.
// ---------------------------------------------------------------------------

function colorForUserIndex(index: number): [number, number, number] {
  const hue = (index * 137.508) % 360;
  return hslToRgb(hue, 0.65, 0.5);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255)
  ];
}

// ---------------------------------------------------------------------------
// Robust timestamp parser — handles ISO strings, Unix seconds, and Unix ms
// ---------------------------------------------------------------------------

function parseTimestamp(value: unknown): number {
  if (typeof value === 'number') {
    // Distinguish Unix seconds from milliseconds:
    // Unix ms timestamps are >= 1e12 (Sep 2001+); anything smaller is likely seconds.
    if (value > 0 && value < 1e12) {
      return value * 1000; // seconds → ms
    }
    return value; // already milliseconds (or negative/zero edge case)
  }

  if (typeof value === 'string') {
    // Try as number first (CSV sometimes stores numbers as strings)
    const num = Number(value);
    if (!isNaN(num) && value.trim() !== '') {
      return parseTimestamp(num);
    }
    // Fall through to Date constructor for ISO / human-readable strings
    return new Date(value).getTime();
  }

  return NaN;
}
