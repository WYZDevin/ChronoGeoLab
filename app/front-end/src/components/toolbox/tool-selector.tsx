import { useState } from 'react';
import { ChevronRight, Clock, Database, MapPin, Monitor, Search, Server, ServerOff, Upload, X } from 'lucide-react';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { selectTool, setSelectedDataSource } from '@/stores/workflow-slice';
import { openPrismExplorer } from '@/stores/prism-explorer-slice';
import { PRISM_TOOL_ID } from '@/interfaces/prism';
import type { SimpleTool } from '@/interfaces/simple-tool';
import { toolRegistry } from '@/utils/tool-registry';
import { resolveToolCapabilities } from '@/services/execution-resolver';
import { Button } from '@/components/ui/button';
import { IconButton } from '@/components/ui/icon-button';
import { ToolIcon } from './tool-icon';
import { SampleTrip } from './sample-trip';
import { PresetLibrary } from '../analysis-presets/preset-library';
import { GroupAnalysisGuide } from '../group-analysis-guide';

// Prism Explorer has its own two-point input flow, independent of file-based tools.
type ToolEntry = Pick<SimpleTool, 'id' | 'name' | 'description' | 'category'>;
const prismEntry: ToolEntry = {
  id: PRISM_TOOL_ID, name: 'Space-Time Prism', category: 'analysis',
  description: 'STP reachability between two timed points using latitude and longitude or map picks',
};

const summaries: Record<string, string> = {
  'time-geography': 'Follow a route over time and see where people stopped.',
  stkde: 'Find activity hotspots and see when they form.',
  'space-time-cube': 'Compare point counts, time spent or exposure across places and times.',
  [PRISM_TOOL_ID]: 'Find reachable roads between two points. Pick on the map or type coordinates.',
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

  const pinMode = useAppSelector(state => state.pin.pinMode);
  const tools: ToolEntry[] = [...toolRegistry.getAllTools(), prismEntry];
  const categories = ['all', ...new Set(tools.map(tool => tool.category))];
  const query = search.trim().toLowerCase();
  const filtered = tools.filter(tool =>
    (category === 'all' || category === tool.category) &&
    [tool.name, tool.description, tool.category, summaries[tool.id]].some(text => text?.toLowerCase().includes(query)));
  const recent = query || category !== 'all' ? [] : [...new Set(history.map(entry => entry.toolId))]
    .flatMap(id => tools.filter(tool => tool.id === id)).slice(0, 3);
  const remaining = filtered.filter(tool => !recent.includes(tool));
  const unavailable = (caps: ReturnType<typeof resolveToolCapabilities>) =>
    caps.isDisabled || (!caps.canRunBackend && !caps.canRunFrontend);
  const needsServer = tools.some(tool => unavailable(resolveToolCapabilities(tool.id, backendAvailable, backendTools)));
  const offerSample = !hasData && !query && category === 'all' &&
    !resolveToolCapabilities('time-geography', backendAvailable, backendTools).isDisabled;

  const row = (tool: ToolEntry) => {
    const caps = resolveToolCapabilities(tool.id, backendAvailable, backendTools);
    const prism = tool.id === PRISM_TOOL_ID;
    const disabled = unavailable(caps) || (prism && pinMode);
    const location = prism && pinMode ? 'Turn off pin mode to use this tool' : disabled
      ? checking ? 'Checking server…' : backendAvailable ? 'Unavailable on this server' : 'Server offline'
      : caps.canRunBackend ? caps.canRunFrontend ? 'Browser or server' : 'Server' : 'Browser';
    const LocationIcon = prism && pinMode ? MapPin : disabled ? ServerOff : caps.canRunBackend ? Server : Monitor;
    return (
      <button key={tool.id} type="button" disabled={disabled}
        onClick={() => prism ? dispatch(openPrismExplorer()) : dispatch(selectTool(tool.id))}
        className="group flex w-full items-start gap-3 px-4 py-4 text-left transition-colors enabled:hover:bg-accent disabled:cursor-not-allowed focus-visible:-outline-offset-2">
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-accent text-primary-hover group-disabled:bg-muted group-disabled:text-muted-foreground">
          <ToolIcon id={tool.id} className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-foreground group-enabled:group-hover:text-primary-hover">{tool.name}</span>
          <span className="mt-1 block text-label text-muted-foreground">{summaries[tool.id] ?? tool.description}</span>
          <span className={`mt-2 flex items-center gap-1.5 text-xs ${disabled ? 'text-warning' : 'text-muted-foreground'}`}>
            <LocationIcon className="size-3.5" /> {location}
          </span>
        </span>
        {!disabled && <ChevronRight className="mt-0.5 size-4 shrink-0 text-muted-foreground" />}
      </button>
    );
  };

  return (
    <>
      <div className="panel-body">
        {offerSample && <SampleTrip onSelect={source => {
          dispatch(selectTool('time-geography'));
          dispatch(setSelectedDataSource({ dataSourceId: source.id, data: source.data }));
        }} />}
        <div className="flex items-center gap-2 border-b px-4 py-3">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" />
            <input className="field w-full pr-10 pl-9" aria-label="Search tools" placeholder="Search tools"
              value={search} onChange={e => setSearch(e.target.value)} />
            {search && <IconButton title="Clear search" className="absolute top-0 right-0" onClick={() => setSearch('')}><X /></IconButton>}
          </div>
          <select aria-label="Tool categories" className="field text-label" value={category}
            onChange={e => setCategory(e.target.value)}>
            {categories.map(id => <option key={id} value={id}>
              {id === 'all' ? 'All tools' : id[0].toUpperCase() + id.slice(1)}
            </option>)}
          </select>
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
        <PresetLibrary />
        <Button className="h-8 flex-1" variant={hasData ? 'outline' : 'default'} onClick={onUpload}>
          {hasData ? <><Database /> Manage data</> : <><Upload /> Add data</>}
        </Button>
      </div>
    </>
  );
}
