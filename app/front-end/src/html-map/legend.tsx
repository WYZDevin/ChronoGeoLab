import { memo, useState, type ReactNode } from 'react';
import { ChevronDown, Layers, Map as MapIcon } from 'lucide-react';
import { isColorRange } from '@/utils/legend';
import { LayerSymbol, RampSummary } from '@/components/legend-symbols';
import type { DeckLayerDescriptor } from '@/interfaces/map-types';
import type { MapSnapshot } from './snapshot';

export interface OverlayVisibility {
  basemap: boolean;
  area: boolean;
  pins: boolean;
  anchors: boolean;
}

function LegendRow({ label, checked, symbol, detail, onChange }: {
  label: string; checked: boolean; symbol: ReactNode; detail?: ReactNode; onChange: (checked: boolean) => void;
}) {
  return <label className="flex min-h-8 cursor-pointer items-center gap-2 rounded-md px-2 py-1 hover:bg-muted">
    <span aria-hidden="true" className="flex w-4 shrink-0 justify-center" style={{ opacity: checked ? 1 : 0.4 }}>{symbol}</span>
    <span className="min-w-0 flex-1 text-xs break-words">{label}{detail}</span>
    <input type="checkbox" aria-label={label} checked={checked} onChange={event => onChange(event.target.checked)}
      className="size-4 shrink-0 accent-primary" />
  </label>;
}

export const ExportLegend = memo(function ExportLegend({ map, layers, overlay, hasBasemap, disabled, onLayer, onOverlay }: {
  map: MapSnapshot; layers: DeckLayerDescriptor[]; overlay: OverlayVisibility; hasBasemap: boolean; disabled: boolean;
  onLayer: (id: string, checked: boolean) => void;
  onOverlay: (key: keyof OverlayVisibility, checked: boolean) => void;
}) {
  const [open, setOpen] = useState(true);
  const areaColor = map.researchAreaEnabled ? 'border-emerald-600 bg-emerald-500/20' : 'border-gray-500 bg-gray-500/20';
  return <section aria-label="Map legend" className={`map-surface absolute bottom-6 left-3 z-10 flex max-h-[46%] max-w-[calc(100%-1.5rem)] flex-col ${open ? 'w-56' : ''}`}>
    <button type="button" aria-expanded={open} aria-controls="legend-layers" onClick={() => setOpen(!open)}
      className="flex min-h-9 shrink-0 items-center gap-2 px-3 text-sm font-semibold">
      <Layers size={15} aria-hidden="true" /> Legend
      <ChevronDown size={15} aria-hidden="true" className={`ml-auto ${open ? '' : '-rotate-90'}`} />
    </button>
    <fieldset id="legend-layers" aria-label="Layer visibility" hidden={!open} disabled={disabled}
      className="min-h-0 overflow-y-auto overscroll-contain border-t p-1 disabled:opacity-60">
      {layers.map(layer => <LegendRow key={layer.id} label={layer.label} checked={layer.isVisible}
        symbol={<LayerSymbol layer={layer} dataset={map.datasets[layer.datasetId]} />}
        detail={isColorRange(layer.config.colorRange) && <RampSummary layer={layer} />}
        onChange={checked => onLayer(layer.id, checked)} />)}
      {!!map.researchArea?.features.length && <LegendRow label="Research area" checked={overlay.area}
        symbol={<span className={`h-3 w-4 rounded-sm border ${areaColor}`} />} onChange={checked => onOverlay('area', checked)} />}
      {map.pins.length > 0 && <LegendRow label="Pins" checked={overlay.pins}
        symbol={<span className="size-3 rounded-full bg-emerald-500 ring-1 ring-emerald-700" />} onChange={checked => onOverlay('pins', checked)} />}
      {!map.drawing && map.anchors.some(Boolean) && <LegendRow label="Anchors" checked={overlay.anchors}
        symbol={<span className="flex"><span className="size-2 rounded-full bg-[#B91C1C]" /><span className="size-2 rounded-full bg-[#1D4ED8]" /></span>}
        onChange={checked => onOverlay('anchors', checked)} />}
      {hasBasemap && <LegendRow label="Basemap" checked={overlay.basemap}
        symbol={<MapIcon size={15} />} onChange={checked => onOverlay('basemap', checked)} />}
    </fieldset>
  </section>;
});
