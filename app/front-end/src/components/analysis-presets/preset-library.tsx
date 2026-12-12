import { useState } from 'react';
import { Bookmark } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { loadAnalysisPresets } from '@/stores/analysis-presets-slice';
import { editWorkflowPreset } from '@/stores/workflow-slice';
import { startPlannedPrism } from '@/stores/prism-explorer-slice';
import { PRISM_TOOL_ID } from '@/interfaces/prism';
import { prismPresetParams, type AnalysisPreset } from '@/services/analysis-presets';
import { toolRegistry } from '@/utils/tool-registry';

export function PresetLibrary() {
  const dispatch = useAppDispatch();
  const { items, status } = useAppSelector(state => state.analysisPresets);
  const pinMode = useAppSelector(state => state.pin.pinMode);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');

  function edit(preset: AnalysisPreset) {
    if (preset.toolId === PRISM_TOOL_ID) {
      if (pinMode) { setError('Turn off Pin mode to edit a prism preset.'); return; }
      try {
        const params = prismPresetParams(preset);
        dispatch(startPlannedPrism({ params, anchors: [null, null], presetId: preset.id }));
      } catch {
        setError('This prism preset uses settings the current tool cannot read.');
        return;
      }
    } else {
      dispatch(editWorkflowPreset(preset));
    }
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={next => { setError(''); setOpen(next); }}>
      <DialogTrigger asChild><Button type="button" size="sm" variant="outline"><Bookmark /> My Presets</Button></DialogTrigger>
      <DialogContent>
        <DialogTitle>My Presets</DialogTitle>
        <DialogDescription>Open a saved preset in its analysis form.</DialogDescription>
        {status === 'loading' && <p role="status" className="text-label">Loading presets…</p>}
        {status === 'error' && <div role="alert" className="flex flex-wrap items-center gap-2 text-label text-destructive">
          Could not load your presets.
          <Button type="button" size="sm" variant="link" onClick={() => void dispatch(loadAnalysisPresets())}>Retry</Button>
        </div>}
        {status === 'ready' && !items.length && <p className="text-label">Save a preset from an analysis configuration or result.</p>}
        {items.length > 0 && <ul className="divide-y">
          {items.map(preset => {
            const name = preset.toolId === PRISM_TOOL_ID ? 'Space-Time Prism' : toolRegistry.getTool(preset.toolId)?.name;
            return <li key={preset.id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="break-words font-medium">{preset.name}</p>
                <p className="text-xs text-muted-foreground">{name ?? 'Tool unavailable'}</p>
              </div>
              <Button type="button" size="sm" variant="outline" disabled={!name} aria-label={`Edit ${preset.name}`}
                onClick={() => edit(preset)}>Edit</Button>
            </li>;
          })}
        </ul>}
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </DialogContent>
    </Dialog>
  );
}
