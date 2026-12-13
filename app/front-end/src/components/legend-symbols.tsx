import { useMemo } from 'react';
import type { DeckLayerDescriptor, MapDataset } from '@/interfaces/map-types';
import { gradientCss, layerSymbol, legendRange } from '@/utils/legend';

export function LayerSymbol({ layer, dataset }: { layer: DeckLayerDescriptor; dataset?: MapDataset }) {
  const { shape, colors } = useMemo(() => layerSymbol(layer, dataset), [layer, dataset]);
  if (shape === 'text') return <span className="font-serif font-bold">T</span>;
  const size = shape === 'line' ? 'h-1 w-4 rounded-sm' : shape === 'point' ? 'size-3 rounded-full' : 'h-3 w-4 rounded-sm';
  return <span className={`${size} border border-black/10`}
    style={colors.length > 1 ? { backgroundImage: gradientCss(colors) } : { backgroundColor: colors[0] }} />;
}

export function RampSummary({ layer }: { layer: DeckLayerDescriptor }) {
  const range = legendRange(layer);
  return range ? <span className="block text-xs break-words text-muted-foreground tabular-nums">{range}</span> : null;
}
