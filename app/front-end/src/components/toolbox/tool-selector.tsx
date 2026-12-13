import { useState } from 'react';
import { ChevronRight, Clock, Database, Monitor, Search, Server, ServerOff, Upload, X } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { selectTool } from '@/stores/workflow-slice';
import type { SimpleTool } from '@/interfaces/simple-tool';
import { toolRegistry } from '@/utils/tool-registry';
import { resolveToolCapabilities } from '@/services/execution-resolver';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { ToolIcon } from './tool-icon';
import { PresetLibrary } from '../analysis-presets/preset-library';
import { GroupAnalysisGuide } from '../group-analysis-guide';

const summaries: Record<string, string> = {
  'time-geography': 'Trace movement over time and identify stays along each path.',
  stkde: 'Find concentrations of activity across space and time.',
  'space-time-cube': 'Compare counts, person-minutes, individuals or exposure across space and time.',
};

export default function ToolSelector({ onUpload, onSettings, checking }: {
  onUpload: () => void; onSettings: () => void; checking: boolean;
}) {
  const dispatch = useAppDispatch();
  const history = useAppSelector(state => state.workflow.history);
  const { backendAvailable, backendTools } = useAppSelector(state => state.settings);
  const hasData = useAppSelector(state => Object.keys(state.data.dataSources).length > 0);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');

  const tools = toolRegistry.getAllTools();
  const categories = ['all', ...new Set(tools.map(tool => tool.category))];
  const query = search.trim().toLowerCase();
  const filtered = tools.filter(tool =>
    (category === 'all' || category === tool.category) &&
    [tool.name, tool.description, tool.category, summaries[tool.id]].some(text => text?.toLowerCase().includes(query)));
  const recent = query || category !== 'all' ? [] : [...new Set(history.map(entry => entry.toolId))]
    .flatMap(id => tools.filter(tool => tool.id === id)).slice(0, 3);
  const remaining = filtered.filter(tool => !recent.includes(tool));
  const needsServer = tools.some(tool => resolveToolCapabilities(tool.id, backendAvailable, backendTools).isDisabled);

  const row = (tool: SimpleTool) => {
    const caps = resolveToolCapabilities(tool.id, backendAvailable, backendTools);
    const location = caps.isDisabled
      ? checking ? 'Checking server…' : backendAvailable ? 'Unavailable on this server' : 'Server offline'
      : caps.canRunBackend ? caps.canRunFrontend ? 'Browser or server' : 'Server' : 'Browser';
    const LocationIcon = caps.isDisabled ? ServerOff : caps.canRunBackend ? Server : Monitor;
    return (
      <button key={tool.id} type="button" disabled={caps.isDisabled}
        onClick={() => dispatch(selectTool(tool.id))}
        className="group flex w-full items-start gap-3 px-4 py-4 text-left transition-colors enabled:hover:bg-accent disabled:cursor-not-allowed focus-visible:-outline-offset-2">
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-accent text-primary-hover group-disabled:bg-muted group-disabled:text-muted-foreground">
          <ToolIcon id={tool.id} className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-foreground group-enabled:group-hover:text-primary-hover">{tool.name}</span>
          <span className="mt-1 block text-label text-muted-foreground">{summaries[tool.id] ?? tool.description}</span>
          <span className={`mt-2 flex items-center gap-1.5 text-xs ${caps.isDisabled ? 'text-warning' : 'text-muted-foreground'}`}>
            <LocationIcon className="size-3.5" /> {location}
          </span>
        </span>
        {!caps.isDisabled && <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
      </button>
    );
  };

  return (
    <>
      <div className="panel-body">
        <div className="space-y-3 border-b p-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <input className="field w-full pr-10 pl-9" aria-label="Search tools" placeholder="Search tools"
              value={search} onChange={e => setSearch(e.target.value)} />
            {search && <IconButton title="Clear search" className="absolute top-0 right-0" onClick={() => setSearch('')}><X /></IconButton>}
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <div role="group" aria-label="Tool categories" className="flex flex-wrap gap-1">
              {categories.map(id => (
                <button key={id} type="button" aria-pressed={category === id} onClick={() => setCategory(id)}
                  className="min-h-8 rounded-md px-3 text-label font-medium text-muted-foreground hover:bg-muted aria-pressed:bg-accent aria-pressed:text-primary-hover aria-pressed:ring-1 aria-pressed:ring-primary/35 aria-pressed:ring-inset">
                  {id === 'all' ? 'All tools' : id[0].toUpperCase() + id.slice(1)}
                </button>
              ))}
            </div>
            <PresetLibrary />
          </div>
        </div>
        {needsServer && !checking && (
          <div role="status" className="flex items-center gap-2 bg-warning-surface px-4 py-3 text-xs text-warning">
            <ServerOff className="size-4 shrink-0" />
            <span>{backendAvailable ? 'Some tools are unavailable.' : 'GIS backend offline. You can still import data.'}</span>
            <Button variant="link" size="sm" className="ml-auto px-1 text-xs" onClick={onSettings}>Check connection</Button>
          </div>
        )}
        {recent.length > 0 && <>
          <h3 className="flex items-center gap-2 bg-sidebar px-4 py-2 text-xs font-semibold"><Clock className="size-4" /> Recently used</h3>
          <div className="divide-y">{recent.map(row)}</div>
          {remaining.length > 0 && <h3 className="bg-sidebar px-4 py-2 text-xs font-semibold">Other tools</h3>}
        </>}
        {remaining.length > 0 && <div className="divide-y border-b">{remaining.map(row)}</div>}
        {!search && category === 'all' && <GroupAnalysisGuide />}
        {!filtered.length && (
          <div className="px-4 py-6 text-center">
            <p role="status" className="text-muted-foreground">No tools match your search.</p>
            <Button variant="link" onClick={() => { setCategory('all'); setSearch(''); }}>Clear filters</Button>
          </div>
        )}
      </div>
      <div className="panel-actions">
        <Button className="w-full" variant={hasData ? 'outline' : 'default'} onClick={onUpload}>
          {hasData ? <><Database /> Manage data</> : <><Upload /> Add data</>}
        </Button>
      </div>
    </>
  );
}
