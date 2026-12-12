import { z } from 'zod';
import type { ToolOptionSchema } from '@/interfaces/simple-tool';
import type { PrismParams } from '@/stores/prism-explorer-slice';
import type { DataSource } from '@/stores/data-slice';
import { sourceFields } from '@/utils/data-utils';
import { prismSettingsSchema } from './prism-settings';

const fieldSchema = z.object({
  name: z.string().min(1),
  kind: z.enum(['number', 'string', 'boolean']).optional(),
});
type FieldPreference = z.infer<typeof fieldSchema>;

const preferencesSchema = z.object({
  time: fieldSchema.optional(),
  fields: z.record(fieldSchema),
  datasets: z.array(z.string()),
});
export type PresetPreferences = z.infer<typeof preferencesSchema>;
const settingsSchema = z.object({
  options: z.record(z.union([z.boolean(), z.number().finite(), z.string()])),
  preferences: preferencesSchema,
});
export type PresetSettings = z.infer<typeof settingsSchema>;

export const analysisPresetSchema = z.object({
  version: z.literal(1),
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  toolId: z.string().min(1),
  settings: settingsSchema,
  updatedAt: z.number().finite(),
});
export type AnalysisPreset = z.infer<typeof analysisPresetSchema>;

type Options = Record<string, unknown>;
type Sources = Record<string, DataSource>;

export function defaultToolOptions(schema: ToolOptionSchema[]): Options {
  return Object.fromEntries(schema.map(option => [option.key, option.defaultValue ?? null]));
}

function portableValue(option: ToolOptionSchema, value: unknown): value is boolean | number | string {
  switch (option.type) {
    case 'boolean': return typeof value === 'boolean';
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value) ||
          (option.min !== undefined && value < option.min) || (option.max !== undefined && value > option.max)) return false;
      if (option.step === 'any') return true;
      const steps = (value - (option.min ?? 0)) / (option.step ?? 1);
      return Math.abs(steps - Math.round(steps)) < 1e-8;
    }
    case 'select': return typeof value === 'string' && !!option.options?.some(item => item.value === value);
    case 'string':
    case 'datetime': return typeof value === 'string';
    default: return false;
  }
}

function fieldSamples(source: DataSource, name: string) {
  return source.data.features.slice(0, 32).map(feature => feature.properties?.[name])
    .filter(value => value != null && value !== '') as unknown[];
}

function fieldKind(samples: unknown[]): FieldPreference['kind'] {
  const kind = typeof samples[0];
  if ((kind === 'number' || kind === 'string' || kind === 'boolean') &&
    samples.every(value => typeof value === kind)) return kind;
  return undefined;
}

export function preferField(name: string, source?: DataSource | null): FieldPreference | undefined {
  if (!name) return undefined;
  return { name, kind: source ? fieldKind(fieldSamples(source, name)) : undefined };
}

export function capturePreferences(
  schema: ToolOptionSchema[], options: Options, time: string, source: DataSource | null | undefined, sources: Sources,
): PresetPreferences {
  const fields: Array<[string, FieldPreference]> = [];
  const datasets: string[] = [];
  for (const option of schema) {
    const value = options[option.key];
    if (typeof value !== 'string' || !value) continue;
    if (option.type === 'dataset') datasets.push(option.key);
    if (option.type === 'field') {
      const fieldSource = option.sourceDatasetOptionKey ? sources[String(options[option.sourceDatasetOptionKey])] : source;
      const preference = preferField(value, fieldSource);
      if (preference) fields.push([option.key, preference]);
    }
  }
  return { time: preferField(time, source), fields: Object.fromEntries(fields), datasets };
}

export function captureToolPreset(schema: ToolOptionSchema[], options: Options, preferences: PresetPreferences): PresetSettings {
  const entries = schema.flatMap(option => {
    const value = options[option.key];
    return portableValue(option, value) ? [[option.key, value] as const] : [];
  });
  return { options: Object.fromEntries(entries), preferences };
}

function isTimestamp(value: unknown) {
  return typeof value === 'number' ? Number.isFinite(value)
    : typeof value === 'string' && value.trim() !== '' &&
      (Number.isFinite(Number(value)) || Number.isFinite(Date.parse(value)));
}

function matchField(preference: FieldPreference, source?: DataSource | null, time = false): string {
  if (!source || !sourceFields(source).includes(preference.name)) return '';
  const samples = fieldSamples(source, preference.name);
  if (!samples.length) return '';
  if (time) return samples.every(isTimestamp) ? preference.name : '';
  const kind = fieldKind(samples);
  return kind && (!preference.kind || kind === preference.kind) ? preference.name : '';
}

/** Resolve portable field names against the data chosen for this run. */
export function bindPresetFields(
  schema: ToolOptionSchema[], preferences: PresetPreferences, options: Options,
  source: DataSource | null | undefined, sources: Sources,
) {
  const fields: Options = {};
  for (const option of schema) {
    if (option.type !== 'field') continue;
    const preferred = preferences.fields[option.key];
    const datasetKey = option.sourceDatasetOptionKey;
    const fieldSource = datasetKey ? sources[String(options[datasetKey])] : source;
    fields[option.key] = preferred ? matchField(preferred, fieldSource) : '';
  }
  return { fields, time: preferences.time ? matchField(preferences.time, source, true) : '' };
}

export function applyToolPreset(
  schema: ToolOptionSchema[], settings: PresetSettings, current: Options,
  source: DataSource | null | undefined, sources: Sources,
) {
  const options = defaultToolOptions(schema);
  for (const option of schema) {
    const value = settings.options[option.key];
    if (portableValue(option, value)) options[option.key] = value;
    if (option.type === 'dataset' && settings.preferences.datasets.includes(option.key)) {
      const id = current[option.key];
      if (typeof id === 'string' && sources[id]) options[option.key] = id;
    }
  }
  const { fields, time } = bindPresetFields(schema, settings.preferences, options, source, sources);
  return { options: { ...options, ...fields }, time };
}

export function capturePrismPreset(params: Pick<PrismParams, keyof typeof prismSettingsSchema.shape>): PresetSettings {
  return { options: prismSettingsSchema.parse(params), preferences: { fields: {}, datasets: [] } };
}

export function prismPresetParams(preset: AnalysisPreset) {
  return prismSettingsSchema.parse(preset.settings.options);
}
