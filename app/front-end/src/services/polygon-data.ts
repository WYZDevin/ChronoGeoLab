import type { ExposureSource, PolygonJob } from './polygon-exposure';

function numeric(value: unknown) {
  return (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
    Number.isFinite(Number(value));
}

export function describePolygons(data: GeoJSON.FeatureCollection) {
  if (data?.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length) {
    throw new Error('Choose a nonempty GeoJSON FeatureCollection of environmental polygons.');
  }
  const fields = new Set<string>();
  let hours = 0;
  for (const feature of data.features) {
    if (feature?.type !== 'Feature' || !['Polygon', 'MultiPolygon'].includes(feature.geometry?.type)) {
      throw new Error('Use only Polygon or MultiPolygon features for the environment.');
    }
    const props = feature.properties ?? {};
    if (Object.prototype.hasOwnProperty.call(props, 'hour')) {
      if (!numeric(props.hour) || !Number.isInteger(+props.hour) || +props.hour < 0 || +props.hour > 23) {
        throw new Error('Each hour must be an integer from 0 to 23 UTC.');
      }
      hours++;
    }
    for (const [key, value] of Object.entries(props)) {
      if (key.trim() && key !== 'hour' && key !== 'geometry' && numeric(value)) fields.add(key);
    }
  }
  if (hours && hours !== data.features.length) throw new Error('Provide hour for every polygon or omit it throughout.');
  if (!fields.size) throw new Error('The polygons need at least one numeric indicator besides hour.');
  return { fields: [...fields], hourly: hours > 0, count: data.features.length };
}

function trackFeature({ geometry, properties }: GeoJSON.Feature, kind: ExposureSource['kind']): GeoJSON.Feature {
  const p = properties ?? {};
  if (kind === 'path' && geometry.type === 'LineString') {
    const { time_value, duration_seconds, user_id } = p;
    return {
      type: 'Feature', geometry: { type: 'LineString', coordinates: geometry.coordinates.map(([x,y]) => [x,y]) },
      properties: { time_value, duration_seconds, user_id },
    };
  }
  if (kind === 'prism') {
    const { _dataset_type, _timestamp, time_slices, anchor_role, windows_sec } = p;
    if (_dataset_type === 'prism-anchors' && geometry.type === 'Point') {
      return {
        type: 'Feature', geometry: { type: 'Point', coordinates: geometry.coordinates.slice(0, 2) },
        properties: { _dataset_type, _timestamp, time_slices, anchor_role },
      };
    }
    if (_dataset_type === 'network-pna') {
      return { type: 'Feature', geometry, properties: { _dataset_type, windows_sec } };
    }
  }
  throw new Error('Run the analysis again to obtain a complete path or prism.');
}

// Strip unrelated fields before serialization, especially map metadata and input IDs.
export function encodePolygons(data: GeoJSON.FeatureCollection, job: Extract<PolygonJob, { action: 'encode' }>) {
  const { indicator, averaging, kind } = job;
  const environment = { type: 'FeatureCollection', features: data.features.map(({ properties, geometry }) => {
    const value = properties?.[indicator];
    const reading = numeric(value) ? Number(value) : null;
    return { type: 'Feature', geometry: { type: geometry.type, coordinates: 'coordinates' in geometry ? geometry.coordinates : [] },
      properties: { [indicator]: reading, hour: properties?.hour } };
  }) };
  const track = { type: 'FeatureCollection', features: job.track.features.map(f => trackFeature(f, kind)) };
  return new Blob([JSON.stringify({ kind, indicator, averaging, environment, track })], { type: 'application/json' });
}
