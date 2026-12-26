import { useEffect, useRef, useState } from 'react';
import { ImageDown } from 'lucide-react';
import { mapImageDimensions, PNG_LONG_EDGES, type MapImageOptions } from '@/services/png-map-export';
import { Button } from './ui/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from './ui/dialog';

export function PngExportDialog({ width, height, disabled, savedBasemap, onExport }: {
  width: number; height: number; disabled: boolean; savedBasemap?: boolean;
  onExport: (options: MapImageOptions, signal: AbortSignal) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [longEdge, setLongEdge] = useState<MapImageOptions['longEdge']>(4096);
  const [legend, setLegend] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const job = useRef<AbortController | null>(null);
  useEffect(() => () => job.current?.abort(), []);
  const download = async () => {
    if (job.current) return;
    const controller = new AbortController();
    job.current = controller;
    setBusy(true);
    setError('');
    try {
      await onExport({ longEdge, legend }, controller.signal);
      if (!controller.signal.aborted) setOpen(false);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not export the image. Please try again.');
    } finally {
      job.current = null;
      setBusy(false);
    }
  };
  return <Dialog open={open} onOpenChange={next => {
    if (!next) job.current?.abort();
    setOpen(next);
    setError('');
  }}>
    <DialogTrigger asChild>
      <Button variant="ghost" disabled={disabled || busy} aria-label="Export PNG" title="Export a high-resolution PNG image"
        className="map-surface"><ImageDown />{width >= 680 && 'Export PNG'}</Button>
    </DialogTrigger>
    <DialogContent className="sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>Export high-resolution PNG</DialogTitle>
        <DialogDescription>{savedBasemap ? 'Data layers are redrawn at the selected size. The saved basemap retains its original detail.'
          : 'Save the current map view with its scale bar and basemap credits.'}</DialogDescription>
      </DialogHeader>
      <label className="grid gap-1.5 text-sm font-medium">
        Image dimensions
        <select className="field" value={longEdge} disabled={busy}
          onChange={event => setLongEdge(Number(event.target.value) as MapImageOptions['longEdge'])}>
          {PNG_LONG_EDGES.map(edge => {
            const size = mapImageDimensions(width, height, edge);
            return <option key={edge} value={edge}>{size.width} × {size.height} px</option>;
          })}
        </select>
      </label>
      <label className="flex min-h-8 items-center gap-2 text-sm">
        <input type="checkbox" className="size-4 accent-primary" checked={legend} disabled={busy}
          onChange={event => setLegend(event.target.checked)} /> Include legend
      </label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
        <Button onClick={download} disabled={busy || disabled} aria-busy={busy}>{busy ? 'Exporting…' : 'Download PNG'}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
