import { z } from 'zod';
import type { DataSource } from '@/stores/data-slice';
import { extractFieldNames } from '@/utils/data-utils';
import { toolRegistry } from '@/utils/tool-registry';
import { ToolUtils } from '@/tools/tool-utils';
import { PRISM_TOOL_ID } from '@/interfaces/prism';
import { prismSettingsSchema } from '../prism-settings';

export const TRAJECTORY = 'time-geography';
export const PRISM = PRISM_TOOL_ID;
export const ASSISTANT_TOOLS = [TRAJECTORY, 'stkde', 'space-time-cube', PRISM] as const;
const toolIdSchema = z.enum(ASSISTANT_TOOLS);
export type AssistantToolId = z.infer<typeof toolIdSchema>;
const toolList = z.array(toolIdSchema).min(1).max(ASSISTANT_TOOLS.length)
  .refine(ids => new Set(ids).size === ids.length);

const ref = z.string().regex(/^(f[1-9]\d{0,2})?$/);
const display = z.object({
  showAxes: z.boolean(),
  timeBreaks: z.enum(['auto', '1h', '4h', '12h', '24h']),
  userIdField: ref,
  alignUserTime: z.boolean(),
});
const optionsSchema = display.extend({
  show2D: z.boolean(),
  visualizeStay: z.boolean(),
  stayField: ref,
  stayDistanceThreshold: z.number().finite().min(1).default(100),
  includeLastStay: z.boolean().default(false),
  timeWindow: z.number().finite().min(0.01).max(8760),
  minStayMinutes: z.number().finite().min(1).max(525600),
}).strict();

const gridOptions = display.extend({
  cellSizeMeters: z.number().finite().min(0).max(100000),
  timeSlices: z.number().int().min(1).max(240),
  timeSliceMethod: z.enum(['equal_interval', 'equal_count', 'fixed_duration']),
  sliceDurationHours: z.number().finite().min(0.01).max(8760),
  groundProjection: z.boolean(),
}).strict();

const baseAction = z.object({
  name: z.literal('run_tool'),
  datasetRef: z.literal('d1'),
  attributes: z.object({ time: ref }).strict(),
}).strict();
const trajectoryAction = baseAction.extend({
  toolId: z.literal(TRAJECTORY),
  options: optionsSchema,
});
const gridAction = baseAction.extend({
  toolId: z.literal('stkde'),
  options: gridOptions,
});
const cubeAction = baseAction.extend({
  toolId: z.literal('space-time-cube'),
  options: gridOptions.extend({
    cubeMeasure: z.enum(['point_count', 'person_minutes', 'unique_individuals', 'dynamic_exposure']).optional(),
    gapHandling: z.enum(['strict','linear']).optional(),
    maxGapMinutes: z.number().positive().finite().optional(),
    exposureThreshold: z.number().finite().nullable().optional(),
    maxMatchMeters: z.number().positive().finite().optional(),
  }),
});
const prismAction = z.object({
  name: z.literal('run_tool'),
  toolId: z.literal(PRISM),
  options: prismSettingsSchema.strict(),
}).strict();
export const actionSchema = z.discriminatedUnion('toolId', [trajectoryAction, gridAction, cubeAction, prismAction]);
export type Action = z.infer<typeof actionSchema>;
export type TrajectoryAction = z.infer<typeof trajectoryAction>;
export type GridAction = z.infer<typeof gridAction> | z.infer<typeof cubeAction>;
export type DataAction = TrajectoryAction | GridAction;
export type PrismAction = z.infer<typeof prismAction>;
export type Options = TrajectoryAction['options'];

export const capabilitiesSchema = z.object({
  version: z.literal(1),
  enabled: z.literal(true),
  provider: z.string().min(1),
  model: z.string().min(1),
  target: z.string().min(1),
  requiresToken: z.boolean(),
  availableTools: toolList,
}).strict();
export type Capabilities = z.infer<typeof capabilitiesSchema>;

const envelope = { version: z.literal(1), requestId: z.string() };
const replySchema = z.union([
  z.object({ ...envelope, kind: z.literal('plan'), action: actionSchema }).strict(),
  z.object({ ...envelope, kind: z.enum(['clarify', 'unsupported']), message: z.string().min(1).max(500) }).strict(),
]);

export interface Column {
  ref: string;
  name: string;
  role: 'time' | 'trajectory_id' | 'stay_label' | 'other';
  kind: 'datetime' | 'number' | 'category' | 'unknown';
}

export interface AssistantRequest {
  version: 1;
  requestId: string;
  question: string;
  availableTools: AssistantToolId[];
  datasets: [] | [{ ref: 'd1'; fields: Omit<Column, 'name'>[] }];
  previous: Action | null;
}

// Deliberately conservative. In particular, avoid partial matches on "t".
function roleOf(name: string): Column['role'] {
  const key = name.toLowerCase().replace(/[\s_-]/g, '');
  if (/^(t|time|timestamp(ms)?|date(time)?|datatime|datelogged|(utc|start|end|event|gps)time|datetimeutc|recordedat|createdat|时间|时间戳|日期时间)$/.test(key)) return 'time';
  if (/^(user|uid|userid|deviceid|personid|participantid|trajectoryid|trackid|tripid|用户编号|用户id|轨迹id)$/.test(key)) return 'trajectory_id';
  if (/^(staylabel|staylocation|placelabel|停留地点|停留标签)$/.test(key)) return 'stay_label';
  return 'other';
}

export function describeDataset(source: DataSource): Column[] {
  const props = source.data.features[0]?.properties;
  const fields = source.fieldNames?.length ? source.fieldNames : extractFieldNames(source.data);
  return [...new Set(fields)].filter(name => name.trim() && !/^_(longitude|latitude|altitude)$/.test(name))
    .map((name, index) => {
      const role = roleOf(name);
      const value = props?.[name];
      return {
        ref: 'f' + (index + 1), name, role,
        kind: role === 'time' ? 'datetime' : typeof value === 'number' ? 'number'
          : value == null ? 'unknown' : 'category',
      };
    });
}

export function describeTool() {
  const tool = toolRegistry.getTool(TRAJECTORY);
  if (!tool) throw new Error('The trajectory tool is not registered.');
  return tool.getOptionSchema().filter(option => Object.prototype.hasOwnProperty.call(optionsSchema.shape, option.key));
}

export function preset(fields: Column[], stays: boolean): TrajectoryAction {
  const unique = (role: Column['role']) => {
    const matches = fields.filter(f => f.role === role);
    return matches.length === 1 ? matches[0].ref : '';
  };
  const defaults = Object.fromEntries(describeTool().map(opt => [opt.key, opt.defaultValue]));
  return trajectoryAction.parse({
    name: 'run_tool', toolId: TRAJECTORY, datasetRef: 'd1',
    attributes: { time: unique('time') },
    options: {
      ...defaults, userIdField: unique('trajectory_id'), visualizeStay: stays,
      stayField: stays ? unique('stay_label') : '', show2D: stays,
    },
  });
}

function checkRefs(action: DataAction, fields: Column[]) {
  const refs = [action.attributes.time, action.options.userIdField,
    action.toolId === TRAJECTORY ? action.options.stayField : ''].filter(Boolean);
  if (!refs.every(r => fields.some(f => f.ref === r)) || new Set(refs).size !== refs.length) {
    throw new Error('Choose distinct columns from the selected dataset.');
  }
}

export function validateAction(input: unknown, fields: Column[]) {
  const parsed = actionSchema.safeParse(input);
  if (!parsed.success) throw new Error('Check the plan settings and numeric limits.');
  const action = parsed.data;
  if (action.toolId === PRISM) return action;
  checkRefs(action, fields);
  if (!action.attributes.time) throw new Error('Choose a timestamp column to continue.');
  if (action.options.alignUserTime && !action.options.userIdField) throw new Error('Alignment requires a user ID column.');
  return action;
}

export function makeRequest(
  question: string, fields: Column[], previous: Action | null, availableTools: AssistantToolId[] = [TRAJECTORY],
): AssistantRequest {
  const text = question.trim();
  if (!text || text.length > 2000) throw new Error('Enter a question of up to 2,000 characters.');
  const tools = toolList.parse(availableTools);
  if (fields.length > 128 || (!fields.length && tools.some(tool => tool !== PRISM))) {
    throw new Error('Choose a dataset with 1–128 columns.');
  }
  // Construct this by allowlist. Never spread the dataset, field names, metadata or previous result.
  return {
    version: 1, requestId: ToolUtils.generateId('ask'), question: text,
    availableTools: tools,
    datasets: fields.length ? [{ ref: 'd1', fields: fields.map(({ ref, role, kind }) => ({ ref, role, kind })) }] : [],
    previous: previous && availableTools.includes(previous.toolId) ? validateAction(previous, fields) : null,
  };
}

export function readReply(
  raw: unknown, expectedId: string, fields: Column[], availableTools: AssistantToolId[] = [TRAJECTORY],
) {
  const reply = replySchema.safeParse(raw);
  if (!reply.success || reply.data.requestId !== expectedId) throw new Error('Invalid or outdated plan. Please retry.');
  if (reply.data.kind === 'plan') {
    if (!availableTools.includes(reply.data.action.toolId)) throw new Error('The model chose an unavailable analysis tool.');
    if (reply.data.action.toolId !== PRISM) checkRefs(reply.data.action, fields);
  }
  return reply.data;
}
