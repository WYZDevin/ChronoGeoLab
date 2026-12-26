import { SimpleTool, ToolOptionSchema } from '@/interfaces/simple-tool';
import { FeatureCollection } from '@/interfaces/data-interfaces';
import { AttributeMapping } from '@/interfaces/attribute-mapping';

const presence = { key: 'cubeMeasure', oneOf: ['person_minutes', 'unique_individuals', 'dynamic_exposure'] };
const points = { key: 'cubeMeasure', oneOf: ['point_count'] };
const environment = { key: 'cubeMeasure', oneOf: ['point_count', 'dynamic_exposure'] };
const dynamic = { key: 'cubeMeasure', oneOf: ['dynamic_exposure'] };

export function isPresenceMeasure(value: unknown) {
  return presence.oneOf.some(measure => measure === value);
}

export function cubeMeasureHelp(measure: unknown, hasEnvironment: boolean) {
  if (measure === 'dynamic_exposure') {
    return 'Color shows the time-weighted environmental mean along the path. Results include matched time, cumulative exposure and a summary for each person.';
  }
  if (measure === 'person_minutes') {
    return 'Color shows total time in this cell during the slice. Two people spending 10 minutes each contribute 20 person-minutes.';
  }
  if (measure === 'unique_individuals') {
    return 'Color shows how many people spent time in this cell during the slice. Each person counts once, even if they return.';
  }
  return hasEnvironment
    ? 'Color shows the average environmental reading at matched GPS points in this cell and time slice. Each matched point has equal weight.'
    : 'Color shows how many GPS points fall in this cell and time slice. Add an environment dataset to show the mean reading instead.';
}

export function cubeColorField(features: GeoJSON.Feature[]) {
  const measure = features[0]?.properties?.cube_measure;
  if (measure === 'dynamic_exposure') return 'env_value';
  if (measure === 'person_minutes' || measure === 'unique_individuals') return measure;
  return features.some(f => f.properties?.env_value != null) ? 'env_value' : 'count';
}

export function cubeLayerLabel(features: GeoJSON.Feature[], ground = false) {
  const props = features[0]?.properties;
  if (props?.cube_measure === 'dynamic_exposure' && props.env_field) {
    const title = ground ? 'Ground mean' : 'Time-weighted mean';
    return `${title} · ${props.env_field} (${props.env_unit})`;
  }
  return ground ? 'Space-Time Cube (Ground)' : 'Space-Time Cube';
}

/**
 * The backend builds the cube. The browser matches environmental readings
 * locally for point averages and dynamic exposure.
 */
export class SpaceTimeCubeTool implements SimpleTool {
  id = 'space-time-cube';
  name = 'Space-Time Cube';
  description = 'Visualize spatio-temporal data as 3D cubes representing raster cells through time';
  icon = '🧊';
  category = 'analysis' as const;
  version = '1.0.0';
  capabilities = {
    executionPolicy: 'backend_only' as const,
  };

  attributeMapping: AttributeMapping = {
    time: 'timestamp',
  };

  getOptionSchema(): ToolOptionSchema[] {
    return [
      {
        key: 'cubeMeasure', type: 'select', label: 'What should each cube show?', defaultValue: 'point_count',
        group: 'Analysis',
        options: [
          { label: 'GPS point count / environmental mean', value: 'point_count' },
          { label: 'Dynamic environmental exposure', value: 'dynamic_exposure' },
          { label: 'Estimated person-minutes', value: 'person_minutes' },
          { label: 'Unique individuals', value: 'unique_individuals' },
        ],
      },
      {
        key: 'userIdField', type: 'field', label: 'Person / Trajectory ID Column',
        note: 'Choose a column to map all IDs or focus on one.',
        description: 'Keep people separate. For presence measures choose a person ID and use a separate track ID for trips.',
        defaultValue: '', group: 'Analysis',
      },
      {
        key: 'singlePerson', type: 'boolean', label: 'This dataset covers one person',
        group: 'Trajectory quality', defaultValue: false, visibleWhen: presence,
      },
      {
        key: 'trackIdField', type: 'field', label: 'Track ID within person (optional)',
        description: 'Never connect separate trips or sessions.',
        group: 'Trajectory quality', defaultValue: '', visibleWhen: presence,
      },
      {
        key: 'gapHandling', type: 'select', label: 'Gap handling', defaultValue: 'strict',
        group: 'Trajectory quality', visibleWhen: presence,
        options: [
          { label: 'Strict · leave long gaps unknown', value: 'strict' },
          { label: 'Linear · interpolate across long gaps', value: 'linear' },
        ],
      },
      {
        key: 'maxGapMinutes', type: 'number', label: 'Gap limit (minutes)',
        description: 'Strict mode excludes the full interval above this limit. Linear mode includes it and reports the extra time separately.',
        min: 0.001, step: 'any', defaultValue: 15, group: 'Trajectory quality', visibleWhen: presence,
      },
      {
        key: 'observationStart', type: 'datetime', label: 'Planned start (UTC, optional)',
        defaultValue: '', group: 'Trajectory quality', visibleWhen: presence,
      },
      {
        key: 'observationEnd', type: 'datetime', label: 'Planned end (UTC, optional)',
        defaultValue: '', group: 'Trajectory quality', visibleWhen: presence,
      },
      {
        key: 'cellSizeMeters',
        type: 'number',
        label: 'Grid Cell Size (meters)',
        description: 'Side length of each grid cell, in meters on the ground. Leave at 0 to auto-detect from the data extent — the auto-detected size is shown below once a data source is selected. Very fine values are coarsened if the grid would exceed 250x250 cells.',
        defaultValue: 0,
        min: 0,
        step: 'any',
        group: 'Grid',
      },
      {
        key: 'timeSliceMethod',
        type: 'select',
        label: 'Time Slice Method',
        description: 'Equal interval: every slice covers the same amount of time. Equal count: each slice contains about the same number of points (slice durations vary, so the Z axis is no longer uniform in time). Fixed duration: slices of an exact length (e.g. 6 hours), aligned to an anchor time such as midnight.',
        defaultValue: 'equal_interval',
        options: [
          { label: 'Equal interval (same duration per slice)', value: 'equal_interval' },
          { label: 'Equal count (same # of points per slice)', value: 'equal_count' },
          { label: 'Fixed duration (anchored, e.g. daily)', value: 'fixed_duration' },
        ],
        group: 'Time slicing',
      },
      {
        key: 'timeSlices',
        type: 'number',
        label: 'Number of Time Slices',
        description: 'How many slices to stack the cubes into along the time (Z) axis.',
        defaultValue: 10,
        min: 1,
        step: 1,
        visibleWhen: { key: 'timeSliceMethod', oneOf: ['equal_interval', 'equal_count'] },
        group: 'Time slicing',
      },
      {
        key: 'sliceDurationHours',
        type: 'number',
        label: 'Slice Duration (hours)',
        description: 'Length of each slice in hours — e.g. 24 = one slice per day, 6 = four per day. The number of slices follows from the data\'s time span (capped at 240).',
        defaultValue: 24,
        min: 0,
        step: 'any',
        visibleWhen: { key: 'timeSliceMethod', oneOf: ['fixed_duration'] },
        group: 'Time slicing',
      },
      {
        key: 'sliceAnchor',
        type: 'datetime',
        label: 'Align Slices To (anchor time)',
        description: 'Slice boundaries line up with this date/time — e.g. pick any midnight to make slices follow calendar days. Leave empty to start slices at the first data point. Ignored when "Align Start Times" is enabled.',
        defaultValue: '',
        visibleWhen: { key: 'timeSliceMethod', oneOf: ['fixed_duration'] },
        group: 'Time slicing',
      },
      {
        key: 'showAxes',
        type: 'boolean',
        label: 'Show 3D Coordinate Axes',
        description: 'Draw the X/Y/Z reference axes and bounding box around the cube stack to help orient the view in space and time.',
        defaultValue: true,
        group: 'Display',
      },
      {
        key: 'timeBreaks',
        requires: 'showAxes',
        type: 'select',
        label: 'Z-Axis Time Labels Interval',
        description: 'How often to label the vertical time (Z) axis. "Auto" shows only the start and end times; the fixed intervals add evenly spaced tick labels.',
        defaultValue: 'auto',
        options: [
          { label: 'Auto (Min/Max Only)', value: 'auto' },
          { label: 'Every 1 Hour', value: '1h' },
          { label: 'Every 4 Hours', value: '4h' },
          { label: 'Every 12 Hours', value: '12h' },
          { label: 'Every 24 Hours', value: '24h' },
        ],
        group: 'Display',
      },
      {
        key: 'groundProjection',
        type: 'boolean',
        label: 'Show 2D Ground Projection',
        description: 'Aggregate the selected measure over all slices. Unique individuals are counted once per ground cell.',
        defaultValue: false,
        group: 'Display',
      },
      {
        key: 'alignUserTime',
        visibleWhen: points,
        type: 'boolean',
        label: 'Align Start Times (Normalize Time)',
        requires: 'userIdField',
        description: 'When a Trajectory ID column is set and multiple trajectories exist, measure each point as time elapsed from that trajectory\'s own first observation, so trajectories tracked over different date ranges overlay on a shared elapsed-time (Day 1…Day n) Z-axis.',
        defaultValue: false,
        group: 'Trajectory & time alignment',
      },
      {
        key: 'envDataset',
        visibleWhen: environment,
        type: 'dataset',
        label: 'Environment Dataset',
        description: 'Use a point grid with timestamp for dated UTC hours or hour (0–23) for a daily profile. Required for dynamic exposure.',
        required: false,
        defaultValue: null,
        group: 'Environmental exposure',
      },
      {
        key: 'envField',
        visibleWhen: environment,
        type: 'field',
        label: 'Environmental Indicator',
        description: 'Choose a numeric indicator such as pm25_ug_m3. Point mode can select the first numeric field automatically.',
        sourceDatasetOptionKey: 'envDataset',
        defaultValue: '',
        group: 'Environmental exposure',
      },
      {
        key: 'exposureUnit', type: 'select', label: 'Indicator unit', defaultValue: 'auto',
        group: 'Environmental exposure', visibleWhen: dynamic,
        options: [
          { label: 'Detect from field name', value: 'auto' },
          ...['µg/m³', 'mg/m³', 'ppm', 'ppb', '°C', 'dB', 'dBA', 'units'].map(value => ({ label: value, value })),
        ],
        note: 'Use dB or dBA only for comparable equivalent sound levels. These use an energy mean and omit the scalar integral.',
      },
      {
        key: 'exposureThreshold', type: 'number', label: 'Exposure threshold (optional)',
        group: 'Environmental exposure', visibleWhen: dynamic, defaultValue: '', step: 'any', required: false,
        description: 'Report time strictly above this value in the indicator’s unit. Leave blank to skip.',
      },
      {
        key: 'maxMatchMeters', type: 'number', label: 'Maximum match distance (m)',
        group: 'Environmental exposure', visibleWhen: dynamic, defaultValue: 2000, min: 1, step: 'any',
        description: 'Exclude time when the nearest valid reading in the same hour is farther away.',
      },
      {
        key: 'sampleStepSeconds', type: 'number', label: 'Maximum sampling interval (s)',
        group: 'Exposure sampling', visibleWhen: dynamic, defaultValue: 60, min: 1, step: 'any',
        description: 'Split each valid path interval at UTC hour changes and at least this frequently.',
      },
      {
        key: 'sampleSpacingMeters', type: 'number', label: 'Maximum sampling distance (m)',
        group: 'Exposure sampling', visibleWhen: dynamic, defaultValue: 100, min: 1, step: 'any',
        description: 'Sample once per subsegment at its midpoint. Halve both step limits to check sensitivity.',
      },
    ];
  }

  async analyze(): Promise<FeatureCollection[]> {
    throw new Error('This tool requires backend execution');
  }
}
