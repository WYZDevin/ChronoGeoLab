import { useState, type ReactNode } from 'react';
import { CheckCircle2, KeyRound, RefreshCw, RotateCcw, ServerOff, SlidersHorizontal } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { updateSettings, resetSettings, toggleDebugMode, toggleAutoSave } from '@/stores/settings-slice';
import { Button } from '../ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../ui/dialog';
import { Switch } from '../ui/switch';
import { NumberField } from '../ui/number-field';
import { SettingsGroup } from '../ui/settings-group';

interface SettingsPanelProps {
  open: boolean;
  onClose: () => void;
  onRestoreFocus: (event: Event) => void;
  onOpenRouter?: () => void;
  checking: boolean;
  onRetry: () => void;
}

function Setting({ id, label, hint, children }: {
  id: string; label: string; hint: string; children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-40 flex-1">
        <label htmlFor={id} className="text-label font-medium">{label}</label>
        <p id={id + '-hint'} className="mt-1 text-xs text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  );
}

export default function SettingsPanel({ open, onClose, onRestoreFocus, onOpenRouter, checking, onRetry }: SettingsPanelProps) {
  const dispatch = useAppDispatch();
  const settings = useAppSelector(state => state.settings);
  const { backendAvailable, backendTools } = settings;
  const [resetCount, setResetCount] = useState(0);

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <DialogContent onCloseAutoFocus={onRestoreFocus} className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
        onKeyDown={event => {
          // Focus can enter the dialog before its document-level Escape listener is active.
          if (event.key === 'Escape' && !event.defaultPrevented) {
            event.preventDefault();
            onClose();
          }
        }}>
        <DialogHeader className="border-b px-6 py-4">
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Changes apply immediately to this workspace.</DialogDescription>
        </DialogHeader>
        <div className="panel-body divide-y px-6">
          <section className="space-y-4 py-4">
            <h3 className="font-semibold">Connections</h3>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div role="status">
                <div className="flex items-center gap-2 text-label font-medium">
                  {checking ? <RefreshCw className="size-4 animate-spin" /> : backendAvailable
                    ? <CheckCircle2 className="size-4 text-success" /> : <ServerOff className="size-4 text-warning" />}
                  {checking ? 'Checking GIS backend…' : backendAvailable ? 'GIS backend connected' : 'GIS backend offline'}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {backendAvailable ? backendTools.length + ' server tools available.' : 'Check the server and your network connection.'}
                </p>
              </div>
              <Button variant="outline" size="sm" disabled={checking} onClick={onRetry}><RefreshCw /> Check again</Button>
            </div>
            <Setting id="open-key" label="AI Assistant" hint={onOpenRouter ? 'Set your personal API key and model.' : 'Close Prism Explorer to configure the assistant.'}>
              <Button id="open-key" size="sm" variant="outline" disabled={!onOpenRouter} onClick={onOpenRouter} aria-label="OpenRouter API key">
                <KeyRound /> OpenRouter API key
              </Button>
            </Setting>
          </section>
          <section className="space-y-4 py-4">
            <h3 className="font-semibold">Workspace</h3>
            <Setting id="map-style" label="Default Map Style" hint="Change the basemap without changing layer colors.">
              <select id="map-style" className="field w-32" value={settings.defaultMapStyle}
                onChange={e => dispatch(updateSettings({ defaultMapStyle: e.target.value as typeof settings.defaultMapStyle }))}>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
                <option value="satellite">Satellite</option>
              </select>
            </Setting>
            <Setting id="color-scheme" label="Default Color Scheme" hint="Choose a palette for new visualizations.">
              <select id="color-scheme" className="field w-32" value={settings.defaultColorScheme}
                onChange={e => dispatch(updateSettings({ defaultColorScheme: e.target.value }))}>
                {['Viridis', 'Plasma', 'Inferno', 'Blues', 'Greens', 'Reds'].map(name =>
                  <option key={name} value={name.toLowerCase()}>{name}</option>)}
              </select>
            </Setting>
            <Setting id="auto-save" label="Auto-save" hint="Save project data to browser storage.">
              <Switch id="auto-save" checked={settings.autoSaveEnabled} onCheckedChange={() => dispatch(toggleAutoSave())} />
            </Setting>
          </section>
          <SettingsGroup title="Advanced settings" icon={SlidersHorizontal}
            summary={[`Upload warning at ${settings.maxDatasetSizeMB} MB`, settings.debugMode ? 'Debug mode on' : 'Debug mode',
              settings.showPerformanceMetrics ? 'Performance metrics on' : 'Performance metrics'].join(' · ')}>
            <Setting id="max-dataset" label="Max Dataset Size (MB)" hint="Warn when an upload exceeds this size.">
              <div className="max-w-40 text-right">
                <NumberField key={resetCount} id="max-dataset" aria-describedby="max-dataset-hint" className="w-24" min={1} max={100}
                  value={settings.maxDatasetSizeMB} onValueChange={maxDatasetSizeMB => dispatch(updateSettings({ maxDatasetSizeMB }))} />
              </div>
            </Setting>
            <Setting id="debug" label="Debug Mode" hint="Show detailed console logs and error messages.">
              <Switch id="debug" checked={settings.debugMode} onCheckedChange={() => dispatch(toggleDebugMode())} />
            </Setting>
            <Setting id="metrics" label="Show Performance Metrics" hint="Display execution time and memory usage.">
              <Switch id="metrics" checked={settings.showPerformanceMetrics}
                onCheckedChange={checked => dispatch(updateSettings({ showPerformanceMetrics: checked }))} />
            </Setting>
          </SettingsGroup>
        </div>
        <div className="panel-actions justify-between px-6">
          <Button variant="outline" size="sm" onClick={() => {
            if (confirm('Reset all settings to defaults?')) {
              dispatch(resetSettings());
              setResetCount(count => count + 1);
              onRetry();
            }
          }}><RotateCcw /> Reset to Defaults</Button>
          <Button size="sm" onClick={onClose}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
