import { useRef, useState, type FormEvent } from 'react';
import { v4 as uuid } from 'uuid';
import { BookmarkPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { loadAnalysisPresets, saveAnalysisPreset } from '@/stores/analysis-presets-slice';
import type { AnalysisPreset, PresetSettings } from '@/services/analysis-presets';

interface SaveProps {
  toolId: string;
  disabled?: boolean;
  getSettings: () => PresetSettings;
  onSaved?: (preset: AnalysisPreset) => void;
}

export function SavePresetButtons({ toolId, existing, disabled, getSettings, onSaved }: SaveProps & {
  existing?: AnalysisPreset;
}) {
  const dispatch = useAppDispatch();
  const { items, status } = useAppSelector(state => state.analysisPresets);
  const [dialog, setDialog] = useState<{ existing?: AnalysisPreset; settings: PresetSettings }>();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const trigger = useRef<HTMLElement>();

  function open(update?: AnalysisPreset) {
    setError('');
    try {
      setDialog({ existing: update, settings: getSettings() });
      setName(update?.name ?? '');
      trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Check the analysis settings.');
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    const trimmed = name.trim();
    if (!dialog || saving || !trimmed) return;
    if (items.some(preset => preset.toolId === toolId && preset.id !== dialog.existing?.id &&
      preset.name.toLowerCase() === trimmed.toLowerCase())) {
      setError('A preset with this name already exists for this tool.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const preset = await dispatch(saveAnalysisPreset({
        version: 1, id: dialog.existing?.id ?? uuid(), toolId, name: trimmed,
        settings: dialog.settings, updatedAt: Date.now(),
      })).unwrap();
      onSaved?.(preset);
      setDialog(undefined);
      setName(preset.name);
    } catch {
      setError('Could not save the preset. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const unavailable = disabled || saving || status !== 'ready';
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {existing && <Button type="button" size="sm" disabled={unavailable} onClick={() => open(existing)}>Update preset</Button>}
        <Button type="button" size="sm" variant="outline" disabled={unavailable} onClick={() => open()}>
          <BookmarkPlus /> {existing ? 'Save as new preset' : 'Save as preset'}
        </Button>
      </div>
      {status === 'error' && <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
        Could not load your presets.
        <Button type="button" size="sm" variant="link" onClick={() => void dispatch(loadAnalysisPresets())}>Retry</Button>
      </div>}
      {!dialog && error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {!dialog && name && !error && <p role="status" className="text-xs text-success">Saved {name}.</p>}
      <Dialog open={!!dialog} onOpenChange={open => {
        if (!open && !saving) { setDialog(undefined); setName(''); setError(''); }
      }}>
        <DialogContent onCloseAutoFocus={event => {
          event.preventDefault();
          trigger.current?.focus();
        }}>
          <DialogTitle>{dialog?.existing ? 'Update preset' : 'Save as preset'}</DialogTitle>
          <DialogDescription>Save these settings for another analysis.</DialogDescription>
          <form className="space-y-3" onSubmit={save}>
            <label className="block text-label font-medium">Preset name
              <input autoFocus value={name} className="field mt-1 w-full" maxLength={80} required disabled={saving}
                onChange={event => { setName(event.currentTarget.value); setError(''); }} />
            </label>
            {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={saving} onClick={() => {
                setDialog(undefined); setError(''); setName('');
              }}>Cancel</Button>
              <Button type="submit" disabled={saving || !name.trim()}>{dialog?.existing ? 'Update' : 'Save preset'}</Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function PresetControls({ toolId, selectedId, onApply, ...save }: SaveProps & {
  selectedId?: string | null;
  onApply: (preset: AnalysisPreset) => void;
}) {
  const items = useAppSelector(state => state.analysisPresets.items);
  const presets = items.filter(item => item.toolId === toolId);
  const existing = presets.find(preset => preset.id === selectedId);
  return (
    <section className="space-y-2" aria-label="Analysis presets">
      {presets.length > 0 && <label className="block text-label font-medium">Presets
        <select className="field mt-1 w-full" value={existing?.id ?? ''} disabled={save.disabled}
          onChange={event => {
            const preset = presets.find(item => item.id === event.currentTarget.value);
            if (preset) onApply(preset);
          }}>
          <option value="" disabled>Choose a preset</option>
          {presets.map(preset => <option value={preset.id} key={preset.id}>{preset.name}</option>)}
        </select>
      </label>}
      <SavePresetButtons toolId={toolId} existing={existing} {...save} />
    </section>
  );
}
