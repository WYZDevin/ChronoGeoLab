import { useAppDispatch, useAppSelector } from '@/stores/store';
import { toggleTrajectoryUser, updateLayer } from '@/stores/map-slice';
import { startExplorer } from '@/stores/prism-explorer-slice';
import {
  selectResearchAreaSources,
  selectResearchAreaVisible,
  setResearchAreaVisible,
} from '@/stores/research-area-slice';
import { IconButton } from './ui/icon-button';
import { Button } from './ui/button';
import { ColorPicker } from './ui/color-picker';
import { exportAnalysisGeoJSON } from '@/services/export-service';
import { Eye, EyeOff, ChevronDown, ChevronRight, Diamond, Download, Layers } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { DeckLayerDescriptor, MapDataset } from '@/interfaces/map-types';

const LINE_TYPES = new Set(['line', 'path', 'geojson']);

// Above this many trajectories the per-user list is collapsed behind a summary
// row by default (still expandable + searchable); at or below it the list shows
// inline, since a handful of distinct colors is readable at a glance.
const INLINE_USER_LIMIT = 12;
// Safety cap on how many user rows we mount at once when expanded, so a dataset
// with thousands of trajectories can't flood the DOM. The filter narrows it.
const MAX_RENDERED_USERS = 200;

const rgbaToCss = (rgba: number[] | undefined, fallback: string): string =>
  Array.isArray(rgba) ? `rgb(${rgba[0]}, ${rgba[1]}, ${rgba[2]})` : fallback;

// Preset sequential ramps for gradient-colored layers (low → high).
const COLOR_RAMPS: { name: string; colors: string[] }[] = [
  { name: 'Heat', colors: ['#FFF5EB', '#FDD49E', '#FDBB84', '#FC8D59', '#E34A33', '#B30000'] },
  { name: 'Viridis', colors: ['#440154', '#414487', '#2A788E', '#22A884', '#7AD151', '#FDE725'] },
  { name: 'Blue–Red', colors: ['#2166AC', '#4393C3', '#92C5DE', '#FDDBC7', '#F4A582', '#D6604D', '#B2182B'] },
  { name: 'Greens', colors: ['#EDF8FB', '#B2E2E2', '#66C2A4', '#2CA25F', '#006D2C'] },
  { name: 'Blues', colors: ['#F7FBFF', '#DEEBF7', '#C6DBEF', '#9ECAE1', '#6BAED6', '#3182BD', '#08519C'] },
  { name: 'Purple–Orange', colors: ['#542788', '#998EC3', '#D8DAEB', '#FEE0B6', '#F1A340', '#B35806'] },
];

const gradientCss = (colors: string[]): string =>
  `linear-gradient(90deg, ${colors.join(', ')})`;

const isColorRange = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(c => typeof c === 'string');

const sameRamp = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((c, i) => c.toLowerCase() === b[i].toLowerCase());

/**
 * Gradient editor for layers colored by a data field through a color ramp
 * (STKDE 2D density, space-time cube, PASTA surfaces, …). Shows the active
 * low→high gradient and lets the user pick a preset ramp or reverse it.
 */
const GradientRampPicker: React.FC<{
  current: string[];
  onChange: (colors: string[]) => void;
}> = ({ current, onChange }) => {
  const setStop = (index: number, color: string) => {
    const next = [...current];
    next[index] = color;
    onChange(next);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="text-xs text-muted-foreground">Color gradient</label>
        <button
          onClick={() => onChange([...current].reverse())}
          className="text-xs text-blue-600 hover:text-blue-800 bg-transparent border-none cursor-pointer p-0"
          title="Flip the gradient direction"
        >
          Reverse
        </button>
      </div>
      <div
        className="h-3 rounded border border-gray-200 dark:border-gray-700"
        style={{ backgroundImage: gradientCss(current) }}
      />
      <div className="flex justify-between text-xs text-muted-foreground mb-1">
        <span>Low</span>
        <span>High</span>
      </div>
      <div className="grid gap-1 mb-2" style={{ gridTemplateColumns: `repeat(${current.length}, minmax(0, 1fr))` }}>
        {current.map((color, index) => (
          <input
            key={`${index}-${color}`}
            type="color"
            value={color}
            onChange={e => setStop(index, e.target.value)}
            className="h-8 w-full min-w-0 cursor-pointer rounded border border-gray-200 bg-transparent p-0"
            title={index === 0 ? 'Low color' : index === current.length - 1 ? 'High color' : `Color stop ${index + 1}`}
          />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {COLOR_RAMPS.map(ramp => {
          const selected = sameRamp(current, ramp.colors);
          return (
            <button
              key={ramp.name}
              onClick={() => onChange(ramp.colors)}
              className={`w-full h-8 rounded cursor-pointer border ${
                selected
                  ? 'border-blue-500 ring-1 ring-blue-400'
                  : 'border-gray-200 dark:border-gray-700 hover:border-gray-400'
              }`}
              style={{ backgroundImage: gradientCss(ramp.colors) }}
              aria-pressed={selected}
              aria-label={ramp.name}
              title={ramp.name}
            />
          );
        })}
      </div>
    </div>
  );
};

// Pick up to n evenly-spaced colors from the list, for the summary swatch.
function sampleColors(colors: string[], n: number): string[] {
  if (colors.length <= n) return colors;
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(colors[Math.round((i * (colors.length - 1)) / (n - 1))]);
  }
  return out;
}

function LayerRow({ label, visible, onToggle, expanded, onExpand, children, details }: {
  label: string;
  visible: boolean;
  onToggle: () => void;
  expanded?: boolean;
  onExpand?: () => void;
  children: React.ReactNode;
  details?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-9 items-center gap-1 rounded-md pl-2 hover:bg-sidebar">
      <div className="mr-1 flex w-4 shrink-0 items-center justify-center" style={{ opacity: visible ? 1 : 0.4 }}>
        {children}
      </div>
      <div className="min-w-0 flex-1 text-xs text-body">
        <span className="block truncate" title={label}>{label}</span>
        {details}
      </div>
      <IconButton title={`${visible ? 'Hide' : 'Show'} ${label}`} aria-label={`Show ${label}`}
        className="size-8 text-muted-foreground" aria-pressed={visible} onClick={onToggle}>
        {visible ? <Eye /> : <EyeOff />}
      </IconButton>
      {onExpand ? (
        <IconButton title={`${expanded ? 'Collapse' : 'Expand'} ${label}`} aria-expanded={expanded}
          className="size-8 text-muted-foreground" onClick={onExpand}>
          {expanded ? <ChevronDown /> : <ChevronRight />}
        </IconButton>
      ) : <span className="w-8" />}
    </div>
  );
}

function RampSummary({ layer }: { layer: DeckLayerDescriptor }) {
  const { colorField, colorDomain } = layer.config;
  if (!Array.isArray(colorDomain) || colorDomain.length !== 2 || !colorDomain.every(Number.isFinite)) return null;
  const format = (value: number) => value.toLocaleString(undefined, { maximumSignificantDigits: 4 });
  const field = typeof colorField === 'string' ? colorField.replace(/^_/, '').replace(/_/g, ' ') : 'Range';
  return (
    <span className="block text-xs break-words text-muted-foreground tabular-nums">
      {field} · {format(colorDomain[0])} – {format(colorDomain[1])}
    </span>
  );
}

/**
 * Legend entry for the 3D Trajectory layer when it is split by user.
 *
 * Few users  → inline list of colored "User N" rows (as before).
 * Many users → a single "Trajectories (N)" summary row with a multi-hue swatch
 *              and a visibility toggle; expanding reveals a searchable,
 *              height-capped list so a specific user can still be looked up.
 */
const TrajectoryLegendEntry: React.FC<{
  layer: DeckLayerDescriptor;
  dataset: MapDataset | undefined;
  onToggleVisible: () => void;
  onToggleUser: (userId: string) => void;
}> = ({ layer, dataset, onToggleVisible, onToggleUser }) => {
  const layerColor = `rgb(${layer.color[0]}, ${layer.color[1]}, ${layer.color[2]})`;

  const users = useMemo(() => {
    const seen = new Map<string, number[] | undefined>();
    for (const f of dataset?.data.features ?? []) {
      const userId = f.properties?._user_id as string | undefined;
      if (userId === undefined) continue;
      if (!seen.has(userId)) seen.set(userId, f.properties?.color_rgba as number[] | undefined);
    }
    return Array.from(seen, ([id, rgba]) => ({ id, color: rgbaToCss(rgba, layerColor) }));
  }, [dataset?.data.features, layerColor]);

  const many = users.length > INLINE_USER_LIMIT;
  const [expanded, setExpanded] = useState(!many);
  const [query, setQuery] = useState('');

  const swatchStyle = useMemo(() => {
    const sample = sampleColors(users.map(u => u.color), 6);
    return sample.length > 1
      ? { backgroundImage: `linear-gradient(90deg, ${sample.join(', ')})` }
      : { backgroundColor: sample[0] ?? layerColor };
  }, [users, layerColor]);

  if (users.length === 0) return null;

  const q = query.trim().toLowerCase();
  const filtered = q ? users.filter(u => u.id.toLowerCase().includes(q)) : users;
  const shown = filtered.slice(0, MAX_RENDERED_USERS);
  const dim = layer.isVisible ? 1 : 0.3;

  return (
    <div className="rounded">
      <LayerRow label={`Trajectories (${users.length})`} visible={layer.isVisible} onToggle={onToggleVisible}
        expanded={expanded} onExpand={() => setExpanded(!expanded)}>
        <span className="h-1 w-4 rounded-sm" style={swatchStyle} />
      </LayerRow>

      {/* Per-user breakdown */}
      {expanded && (
        <div className="ml-5 pr-1 pb-1">
          {many && (
            <input
              type="search" aria-label="Filter users"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Filter users…"
              className="field mb-1 w-full text-xs"
            />
          )}
          <div className="max-h-40 overflow-y-auto">
            {shown.map(u => {
              const hidden = layer.hiddenUserIds?.includes(u.id) ?? false;
              return (
                <div
                  key={u.id}
                  className="flex min-h-9 items-center gap-2 rounded-md px-1 hover:bg-sidebar"
                >
                  <div
                    className="w-3 h-3 rounded-sm border border-gray-300 flex-shrink-0"
                    style={{ backgroundColor: u.color, opacity: hidden ? 0.3 : dim }}
                  />
                  <span
                    className="text-xs text-gray-700 dark:text-gray-300 flex-1 truncate"
                    title={String(u.id)}
                  >
                    User {u.id}
                  </span>
                  <IconButton
                    className="size-8 text-muted-foreground"
                    aria-label={`Show trajectory for ${u.id}`}
                    aria-pressed={!hidden}
                    title={hidden ? `Show ${u.id}` : `Hide ${u.id}`}
                    onClick={() => onToggleUser(u.id)}
                  >
                    {hidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </IconButton>
                </div>
              );
            })}
            {filtered.length > shown.length && (
              <div className="px-1 py-1 text-xs text-muted-foreground">
                +{filtered.length - shown.length} more — refine the filter
              </div>
            )}
            {filtered.length === 0 && (
              <div className="px-1 py-1 text-xs text-muted-foreground">No users match “{query}”.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export function MapLegend({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState<boolean>();
  const expanded = open ?? !compact;
  const dispatch = useAppDispatch();
  const layers = useAppSelector(s => s.map.layers);
  const datasets = useAppSelector(s => s.map.datasets);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const prismMode = useAppSelector(s => s.prismExplorer.mode);
  const pinMode = useAppSelector(s => s.pin.pinMode);
  // The space-time prism is disabled while pin-point mode is active.
  const showPrismButton = prismMode === 'idle' && !pinMode;

  const researchSources = useAppSelector(selectResearchAreaSources);
  const researchVisible = useAppSelector(selectResearchAreaVisible);
  const hasResearchArea = researchSources.length > 0;

  const start = () => dispatch(startExplorer());
  if (layers.length === 0 && !hasResearchArea) {
    return showPrismButton ? (
      <Button variant="ghost" onClick={start} className="map-surface text-primary-hover" title="Open Space-Time Prism Explorer">
        <Diamond /> Start Prism Explorer
      </Button>
    ) : null;
  }

  return (
    <section aria-label="Map legend" className={`map-surface flex max-h-[min(45dvh,390px)] shrink-0 flex-col ${expanded ? 'w-[268px]' : ''}`}>
      <div className="flex items-center justify-between gap-1 p-1">
        <Button variant="ghost" size="sm" aria-expanded={expanded} aria-controls="layer-list" className="gap-1.5 px-2 text-label"
          onClick={() => setOpen(!expanded)}>
          <Layers /><span>Layers ({layers.length + Number(hasResearchArea)})</span>
          <ChevronDown className={expanded ? '' : '-rotate-90'} />
        </Button>
        {showPrismButton && (
          <Button variant="ghost" size="sm" onClick={start} className="gap-1 px-2 text-xs text-primary-hover"
            aria-label="Prism Explorer" title="Open Space-Time Prism Explorer">
            <Diamond />{expanded && 'Prism Explorer'}
          </Button>
        )}
      </div>
      <div id="layer-list" hidden={!expanded} className="min-h-0 overflow-y-auto overscroll-contain border-t p-1">
        {hasResearchArea && (
          <LayerRow label="Research Area" visible={researchVisible}
            onToggle={() => dispatch(setResearchAreaVisible(!researchVisible))}>
            <span className="size-3 rounded-sm border border-emerald-500 bg-emerald-500/25" />
          </LayerRow>
        )}

        {layers.map(layer => {
          const colorRange = isColorRange(layer.config.colorRange)
            ? layer.config.colorRange
            : null;
          // 3D Trajectory split by user: render a collapsible, searchable
          // per-user legend. Single-trajectory runs (no _user_id) fall through
          // to the normal layer row below.
          if (
            layer.datasetId === layer.trajectoryGroupId &&
            datasets[layer.datasetId]?.data.features[0]?.properties?._user_id !== undefined
          ) {
            return (
              <TrajectoryLegendEntry
                key={layer.id}
                layer={layer}
                dataset={datasets[layer.datasetId]}
                onToggleUser={userId => dispatch(toggleTrajectoryUser({ groupId: layer.datasetId, userId }))}
                onToggleVisible={() =>
                  dispatch(updateLayer({ id: layer.id, changes: { isVisible: !layer.isVisible } }))
                }
              />
            );
          }
          const isExpanded = expandedId === layer.id;
          return (
            <div key={layer.id}>
              <LayerRow label={layer.label} visible={layer.isVisible} expanded={isExpanded}
                onExpand={() => setExpandedId(isExpanded ? null : layer.id)}
                onToggle={() => dispatch(updateLayer({ id: layer.id, changes: { isVisible: !layer.isVisible } }))}
                details={colorRange && <RampSummary layer={layer} />}>
                <span className={LINE_TYPES.has(layer.type) ? 'h-1 w-4 rounded-sm' : 'size-3 rounded-sm border border-black/10'}
                  style={colorRange ? { backgroundImage: gradientCss(colorRange) } : { backgroundColor: rgbaToCss(layer.color, 'transparent') }} />
              </LayerRow>

              {/* Expanded controls */}
              {isExpanded && (
                <div className="mx-1 space-y-2 rounded-md bg-sidebar p-3">
                  {/* Opacity slider */}
                  <div>
                    <label className="text-xs text-muted-foreground block mb-0.5">
                      Opacity: {Math.round(layer.opacity * 100)}%
                    </label>
                    <input
                      type="range" aria-label={`Opacity of ${layer.label}`}
                      min="0"
                      max="100"
                      value={Math.round(layer.opacity * 100)}
                      onChange={e =>
                        dispatch(
                          updateLayer({
                            id: layer.id,
                            changes: { opacity: parseInt(e.target.value) / 100 },
                          }),
                        )
                      }
                      className="h-6 w-full cursor-pointer"
                    />
                  </div>

                  {/* Thickness — line / path / geojson only */}
                  {LINE_TYPES.has(layer.type) && (() => {
                    const thickness = (layer.config.thickness as number) ?? (layer.config.widthScale as number) ?? 2;
                    const setThickness = (val: number) => {
                      const clamped = Math.max(0.1, val);
                      dispatch(updateLayer({
                        id: layer.id,
                        changes: { config: { ...layer.config, thickness: clamped, widthScale: clamped } },
                      }));
                    };
                    return (
                      <div>
                        <div className="flex items-center justify-between mb-0.5">
                          <label className="text-xs text-muted-foreground">Thickness</label>
                          <div className="flex items-center gap-1">
                            <input
                              type="number" aria-label="Thickness in pixels"
                              min="0.1"
                              step="0.1"
                              value={thickness}
                              onChange={e => {
                                const val = parseFloat(e.target.value);
                                if (!isNaN(val)) setThickness(val);
                              }}
                              className="field w-20 text-right text-xs"
                            />
                            <span className="text-xs text-muted-foreground">px</span>
                          </div>
                        </div>
                        <input
                          type="range" aria-label="Thickness"
                          min="0.1"
                          max="10"
                          step="0.1"
                          value={thickness}
                          onChange={e => setThickness(parseFloat(e.target.value))}
                          className="h-6 w-full cursor-pointer"
                        />
                      </div>
                    );
                  })()}

                  {/* Color controls */}
                  {layer.type === 'prism' ? null : colorRange ? (
                    <GradientRampPicker
                      current={colorRange}
                      onChange={colors =>
                        dispatch(updateLayer({
                          id: layer.id,
                          changes: { config: { ...layer.config, colorRange: colors } },
                        }))
                      }
                    />
                  ) : (
                    <div className="flex items-center gap-2">
                      <label className="text-xs text-muted-foreground">Color</label>
                      <ColorPicker
                        color={layer.color}
                        onChange={color =>
                          dispatch(updateLayer({ id: layer.id, changes: { color } }))
                        }
                      />
                    </div>
                  )}

                  {/* Export — analysis-grade GeoJSON (2D, attribute table only)
                      for use in ArcGIS / Python / QGIS */}
                  {layer.type === 'prism' ? (
                    <p className="text-xs text-muted-foreground">Export all time windows in Prism Explorer.</p>
                  ) : (() => {
                    const dataset = datasets[layer.datasetId];
                    const featureCount = dataset?.data.features.length ?? 0;
                    return (
                      <button
                        disabled={featureCount === 0}
                        onClick={() => {
                          if (!dataset) return;
                          const safeName = layer.label.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'layer';
                          const date = new Date().toISOString().slice(0, 10);
                          exportAnalysisGeoJSON(dataset.data, `${safeName}-${date}.geojson`, {
                            label: layer.label,
                            datasetType: dataset.id,
                          });
                        }}
                        className="flex min-h-8 w-full items-center justify-center gap-2 rounded-md border border-input bg-background px-2 text-xs font-medium hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
                        title="Download this layer as a GeoJSON file"
                      >
                        <Download className="w-3 h-3" />
                        Export GeoJSON
                      </button>
                    );
                  })()}

                  {/* Layer info */}
                  <div className="text-xs text-muted-foreground">
                    Type: {layer.type}
                    {layer.config.extruded ? ' (3D)' : ''}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
