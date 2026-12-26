import { Box, ChartNoAxesCombined, Diamond, Layers, Route, type LucideIcon } from 'lucide-react';

const icons: Record<string, LucideIcon> = {
  'time-geography': Route,
  stkde: ChartNoAxesCombined,
  'space-time-cube': Box,
  'space-time-prism': Diamond,
};

export function ToolIcon({ id, className }: { id: string; className?: string }) {
  const Icon = icons[id] ?? Layers;
  return <Icon aria-hidden="true" className={className} />;
}
