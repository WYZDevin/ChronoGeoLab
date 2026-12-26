import type { DeckLayerDescriptor, MapDataset } from '@/interfaces/map-types';
import { hexToRgb } from '@/services/color-schemes';

export const rgbaToCss = (rgba: number[] | undefined, fallback: string): string =>
  Array.isArray(rgba) && rgba.length >= 3 && rgba.slice(0, 3).every(Number.isFinite)
    ? `rgb(${rgba[0]}, ${rgba[1]}, ${rgba[2]})` : fallback;

export const gradientCss = (colors: string[]): string =>
  `linear-gradient(90deg, ${colors.join(', ')})`;

export const isColorRange = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(c => typeof c === 'string');

// Pick up to n evenly-spaced colors from the list, for the summary swatch.
function sampleColors(colors: string[], n: number): string[] {
  if (colors.length <= n) return colors;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(colors[Math.round((i * (colors.length - 1)) / (n - 1))]);
  }
  return out;
}

type UserColor = { id: string; color: string };
// Studio legend, offline legend and PNG can share the scan of an immutable feature array.
const userColors = new WeakMap<GeoJSON.Feature[], { fallback: string; users: UserColor[] }>();

export function trajectoryUsers(dataset: MapDataset | undefined, layerColor: string): UserColor[] {
  if (!dataset) return [];
  const features = dataset.data.features;
  const cached = userColors.get(features);
  if (cached?.fallback === layerColor) return cached.users;
  const seen = new Map<string, string>();
  for (const f of features) {
    const userId = f.properties?._user_id;
    if (userId == null) continue;
    const id = String(userId);
    if (!seen.has(id)) seen.set(id, rgbaToCss(f.properties?.color_rgba, layerColor));
  }
  const users = Array.from(seen, ([id, color]) => ({ id, color }));
  userColors.set(features, { fallback: layerColor, users });
  return users;
}

export function trajectorySwatch(users: ReturnType<typeof trajectoryUsers>, layerColor: string) {
  const sample = sampleColors(users.map(user => user.color), 6);
  return sample.length > 1
    ? { backgroundImage: gradientCss(sample) }
    : { backgroundColor: sample[0] ?? layerColor };
}

export type LegendSymbol = { shape: 'text' | 'line' | 'point' | 'area'; colors: string[] };

export function layerSymbol(layer: DeckLayerDescriptor, dataset?: MapDataset): LegendSymbol {
  const color = rgbaToCss(layer.color, 'transparent');
  const ramp = layer.config.colorRange;
  let colors = layer.config.colorField && isColorRange(ramp) && ramp.length > 1
    ? ramp.map(stop => stop.startsWith('#') ? rgbaToCss(hexToRgb(stop), color) : color) : [color];
  if (layer.type === 'line' && layer.trajectoryGroupId) {
    const hidden = new Set(layer.hiddenUserIds);
    const users = trajectoryUsers(dataset, color).filter(user => !hidden.has(user.id));
    colors = users.length ? sampleColors(users.map(user => user.color), 6) : [color];
  }
  const geometry = layer.type === 'geojson' ? dataset?.data.features[0]?.geometry?.type : undefined;
  if (layer.type === 'text') return { shape: 'text', colors };
  if (layer.type === 'line' || layer.type === 'path' || geometry?.includes('LineString')
    || ['ground', 'body', 'axes'].includes(String(layer.config.prismPart))) return { shape: 'line', colors };
  return { shape: layer.type === 'scatterplot' || geometry?.includes('Point') ? 'point' : 'area', colors };
}

export function legendRange(layer: DeckLayerDescriptor) {
  const { colorField, colorDomain } = layer.config;
  if (!Array.isArray(colorDomain) || colorDomain.length !== 2 || !colorDomain.every(Number.isFinite)) return '';
  const format = (value: number) => value.toLocaleString(undefined, { maximumSignificantDigits: 4 });
  const field = typeof colorField === 'string' ? colorField.replace(/^_/, '').replace(/_/g, ' ') : 'Range';
  return `${field} · ${format(colorDomain[0])} – ${format(colorDomain[1])}`;
}
