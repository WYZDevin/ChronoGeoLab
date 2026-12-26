import { ArrowRight } from 'lucide-react';
import { addDataSource, type DataSource } from '@/stores/data-slice';
import { useAppDispatch } from '@/stores/store';
import { ToolUtils } from '@/tools/tool-utils';
import { Button } from '../ui/button';

// A synthetic walk with a stop in the middle. Two minutes between fixes.
const walk = [
  [-79.3999, 43.6482], [-79.3980, 43.6486], [-79.3961, 43.6490], [-79.3942, 43.6494],
  [-79.3947, 43.6507], [-79.3952, 43.6520], [-79.3957, 43.6533], [-79.3957, 43.6533],
  [-79.3957, 43.6533], [-79.3957, 43.6533], [-79.3938, 43.6537], [-79.3919, 43.6541],
  [-79.3900, 43.6545], [-79.3881, 43.6549], [-79.3876, 43.6536], [-79.3871, 43.6523],
];

export function SampleTrip({ onSelect, compact }: { onSelect: (source: DataSource) => void; compact?: boolean }) {
  const dispatch = useAppDispatch();
  function load() {
    const features: GeoJSON.Feature<GeoJSON.Point>[] = walk.map((coordinates, i) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates },
      properties: { timestamp: new Date(Date.UTC(2025, 5, 1, 12, i * 2)).toISOString() },
    }));
    const source: DataSource = {
      id: ToolUtils.generateId('sample'), name: 'Sample walk · 30 min', createdAt: new Date().toISOString(),
      data: { type: 'FeatureCollection', features }, featureCount: features.length,
      fieldNames: ['timestamp'], bounds: ToolUtils.getBounds(features) ?? undefined,
    };
    dispatch(addDataSource(source));
    onSelect(source);
  }

  if (compact) return <Button type="button" variant="outline" onClick={load}>Use sample trip</Button>;
  return (
    <button type="button" onClick={load}
      className="group flex w-full items-center gap-3 border-b bg-accent px-4 py-3 text-left hover:bg-blue-100 focus-visible:-outline-offset-2">
      <svg viewBox="0 0 84 72" aria-hidden="true" className="w-20 shrink-0" fill="none" strokeLinejoin="round">
        <path d="M3 48 41 30 81 48 43 67Z" fill="white" stroke="#93b9fc" />
        <path d="m16 42 40 19m-27-25 40 18M16 54l38-18M29 60l39-18" stroke="#dbeafe" />
        <path d="M16 50 37 55 47 46 68 50V12M47 46V22" stroke="#80a8ed" strokeDasharray="3 2" />
        <path d="m16 50 21-5 10-12V22l21-10" stroke="currentColor" className="text-primary" strokeWidth="3" />
        {[[16, 50], [37, 45], [47, 33], [47, 22], [68, 12]].map(([x, y]) =>
          <circle key={y} cx={x} cy={y} r="3" stroke="white" strokeWidth="1.5" fill="currentColor" className="text-primary-hover" />)}
      </svg>
      <span>
        <span className="flex items-center gap-2 font-semibold text-primary-hover group-hover:underline">
          Try a sample trip <ArrowRight className="size-4" />
        </span>
        <span className="mt-1 block text-label text-body">Explore a simulated 30-minute walk in 3D. No file needed.</span>
      </span>
    </button>
  );
}
