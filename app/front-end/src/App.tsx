import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Database, KeyRound, PanelRightClose, PanelRightOpen, Settings, Sparkles } from 'lucide-react';
import { useAppSelector } from './stores/store';
import { AppProvider } from './contexts/app-context';
import { AssistantPanel } from './components/assistant/assistant-panel';
import WorkflowContainer from './components/workflow/workflow-container';
import DataPanel from './components/data-panel/data-panel';
import ProgressDialog, { progressService } from './components/custom-components/progress-bar';
import { Button } from './components/ui/button';
import { IconButton } from './components/ui/icon-button';
import { TooltipProvider } from './components/ui/tooltip';
import { ErrorBoundary } from './components/error-boundary';
import { useKeyboardShortcuts } from './hooks/use-keyboard-shortcuts';
import { useBackendInit } from './hooks/use-backend-init';
import SettingsPanel from './components/settings/settings-panel';
import { DeckMapView } from './components/deck-map-view';
import { PrismExplorerPanel } from './components/prism-explorer-panel';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './components/ui/dialog';

function MapWorkspace() {
  const container = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    const element = container.current!;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element;
      if (width && height) setSize(prev =>
        prev.width === width && prev.height === height ? prev : { width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <section id="map-workspace" ref={container} aria-label="Map" className="relative isolate min-w-0 overflow-hidden">
      {size.width > 0 && <DeckMapView {...size} />}
    </section>
  );
}

function AppContent() {
  const count = useAppSelector(state => Object.keys(state.data.dataSources).length);
  const prismActive = useAppSelector(state => state.prismExplorer.mode !== 'idle');
  const [panelOpen, setPanelOpen] = useState(true);
  const [focusOpenRouter, setFocusOpenRouter] = useState(
    () => new URLSearchParams(window.location.search).get('assistant') === 'openrouter',
  );
  const [assistantOpen, setAssistantOpen] = useState(focusOpenRouter);
  const [dialog, setDialog] = useState<'data' | 'settings' | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const openedForData = useRef(false);
  const assistantActive = assistantOpen && !prismActive;
  const { checking, retry } = useBackendInit();
  useKeyboardShortcuts(panelOpen && !assistantActive && !prismActive);

  const openDialog = (name: 'data' | 'settings') => {
    const active = document.activeElement;
    trigger.current = active instanceof HTMLElement ? active : null;
    setDialog(name);
  };
  const restoreFocus = (event: Event, fallbackId: string) => {
    event.preventDefault();
    // The connection banner or empty-state button can disappear while the dialog is open.
    const target = trigger.current;
    if (!target) return;
    const available = target.isConnected && target !== document.body && !target.closest('[hidden]');
    (available ? target : document.getElementById(fallbackId))?.focus();
  };
  const openData = () => openDialog('data');
  const openSettings = () => openDialog('settings');
  const openKeySettings = () => {
    trigger.current = null;
    setDialog(null);
    setPanelOpen(true);
    setAssistantOpen(true);
    setFocusOpenRouter(true);
  };

  useEffect(() => () => progressService.reset(), []);
  useEffect(() => {
    if (count && !openedForData.current) {
      openedForData.current = true;
      setPanelOpen(true);
    }
  }, [count]);
  useEffect(() => {
    if (prismActive) setPanelOpen(true);
  }, [prismActive]);

  return (
    <TooltipProvider delayDuration={300}>
      <div className="workspace">
        <header className="workspace-header">
          <div className="hidden min-w-0 items-center gap-2 sm:flex">
            <img src="/mark.svg" width="28" height="28" alt="" />
            <h1 className="text-lg font-semibold tracking-tight">ChronoGeoLab</h1>
            <div className="ml-2 hidden items-center border-l border-white/30 pl-4 text-xs lg:flex">
              Created by <img src="/gispark.png" className="ml-1 h-8 brightness-0 invert" alt="GISPark" />
            </div>
          </div>
          <nav className="flex items-center gap-1" aria-label="Workspace">
            <Button id="workspace-data" variant="header" size="sm" onClick={openData} aria-haspopup="dialog">
              <Database /> Data
              {count > 0 && <span className="rounded-sm bg-white/20 px-1.5 text-xs tabular-nums">{count}</span>}
            </Button>
            <Button variant="header" size="sm" disabled={prismActive}
              aria-pressed={assistantActive && panelOpen}
              onClick={() => { setAssistantOpen(!assistantOpen || !panelOpen); setPanelOpen(true); }}>
              <Sparkles /> AI Assistant
            </Button>
            <Button variant="header" size="sm" disabled={prismActive} onClick={openKeySettings}
              title="Enter your OpenRouter API key" aria-label="OpenRouter key">
              <KeyRound /><span className="hidden sm:inline">OpenRouter key</span>
            </Button>
            <IconButton id="workspace-settings" variant="header" title="Settings" onClick={openSettings} aria-haspopup="dialog">
              <Settings />
            </IconButton>
            <span className="mx-1 h-5 border-l border-white/30" />
            <IconButton variant="header" title={panelOpen ? 'Hide side panel' : 'Show side panel'}
              aria-expanded={panelOpen} aria-controls="workspace-panel" onClick={() => setPanelOpen(!panelOpen)}>
              {panelOpen ? <PanelRightClose /> : <PanelRightOpen />}
            </IconButton>
          </nav>
        </header>

        <main className="workspace-content" data-collapsed={!panelOpen}>
          <MapWorkspace />
          <div id="workspace-panel" hidden={!panelOpen} className="min-h-0 min-w-0 overflow-hidden border-l bg-background text-body">
            {/* Keep the workflow mounted so reopening the panel never resubmits a run. */}
            <div hidden={assistantActive || prismActive} className="h-full">
              <WorkflowContainer onUpload={openData} onSettings={openSettings} checking={checking} />
            </div>
            <AssistantPanel active={assistantActive && panelOpen}
              focusOpenRouter={focusOpenRouter} onKeyFocused={() => setFocusOpenRouter(false)}
              onBack={() => setAssistantOpen(false)} onUpload={openData} />
            {prismActive && <PrismExplorerPanel onSettings={openSettings} />}
          </div>
        </main>
      </div>

      <ProgressDialog />
      <Dialog open={dialog === 'data'} onOpenChange={open => { if (!open) setDialog(null); }}>
        <DialogContent onCloseAutoFocus={event => restoreFocus(event, 'workspace-data')} className="flex h-[80dvh] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl">
          <DialogTitle className="sr-only">Data Sources</DialogTitle>
          <DialogDescription className="sr-only">Import datasets, manage research areas and save projects.</DialogDescription>
          <DataPanel className="min-h-0" />
        </DialogContent>
      </Dialog>
      <SettingsPanel open={dialog === 'settings'} onClose={() => setDialog(null)} onRestoreFocus={event => restoreFocus(event, 'workspace-settings')}
        onOpenRouter={prismActive ? undefined : openKeySettings} checking={checking} onRetry={retry} />
    </TooltipProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <AppContent />
      </AppProvider>
    </ErrorBoundary>
  );
}
