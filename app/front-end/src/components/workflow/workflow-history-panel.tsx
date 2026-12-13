import React, { useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { RootState } from '../../stores/store';
import { rerunFromHistory, clearHistory, setSelectedDataSource, setExecutionMode, proceedToVisualization } from '../../stores/workflow-slice';
import { Button } from '../ui/button';
import { History, Play, Trash2, ChevronDown, ChevronUp } from 'lucide-react';
import { resolveToolCapabilities } from '@/services/execution-resolver';
import { ToolIcon } from '../toolbox/tool-icon';
import { toolRegistry } from '@/utils/tool-registry';
import type { WorkflowHistoryEntry } from '../../stores/workflow-slice';
import type { ExecutionMode } from '@/interfaces/simple-tool';
import type { DataSource } from '../../stores/data-slice';

const WorkflowHistoryPanel: React.FC = () => {
    const dispatch = useDispatch();
    const history = useSelector((state: RootState) => state.workflow.history);
    const dataSources = useSelector((state: RootState) => state.data.dataSources);
    const { backendAvailable, backendTools } = useSelector((state: RootState) => state.settings);
    const [isExpanded, setIsExpanded] = useState(false);

    const handleRerun = (entry: WorkflowHistoryEntry, source: DataSource, mode: ExecutionMode) => {
        dispatch(rerunFromHistory(entry.id));
        dispatch(setSelectedDataSource({ dataSourceId: source.id, data: source.data }));
        dispatch(setExecutionMode(mode));
        dispatch(proceedToVisualization());
        setIsExpanded(false);
    };

    const handleClearHistory = () => {
        if (confirm('Clear all workflow history?')) {
            dispatch(clearHistory());
        }
    };

    const formatTimestamp = (timestamp: number) => {
        const date = new Date(timestamp);
        const now = new Date();
        const diffMs = now.getTime() - date.getTime();
        const diffMins = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMs / 3600000);
        const diffDays = Math.floor(diffMs / 86400000);

        if (diffMins < 1) return 'Just now';
        if (diffMins < 60) return `${diffMins}m ago`;
        if (diffHours < 24) return `${diffHours}h ago`;
        if (diffDays < 7) return `${diffDays}d ago`;
        return date.toLocaleDateString();
    };

    if (history.length === 0) {
        return null;
    }

    return (
        <div className="shrink-0 border-b">
            <div className="flex items-center justify-between gap-2 px-4 py-1">
                <button type="button" className="flex min-h-8 flex-1 items-center gap-2 rounded-md text-label font-medium"
                    aria-expanded={isExpanded} onClick={() => setIsExpanded(!isExpanded)}>
                    <History className="size-4" /> Workflow History ({history.length})
                    {isExpanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
                </button>
                {isExpanded && <Button variant="ghost" size="sm" onClick={handleClearHistory} className="text-xs text-destructive">
                    <Trash2 /> Clear
                </Button>}
            </div>
            {isExpanded && (
                <div className="max-h-[25dvh] divide-y overflow-auto bg-sidebar">
                    {history.map(entry => {
                        const tool = toolRegistry.getTool(entry.toolId);
                        if (!tool) return null;
                        const source = dataSources[entry.dataSourceId];
                        const caps = resolveToolCapabilities(entry.toolId, backendAvailable, backendTools);
                        const mode = entry.executionMode ?? caps.defaultMode;
                        const available = mode === 'backend' ? caps.canRunBackend : caps.canRunFrontend;
                        return (
                            <div key={entry.id} className="flex items-center gap-2 px-4 py-2">
                                <ToolIcon id={entry.toolId} className="size-4 shrink-0 text-primary" />
                                <div className="min-w-0 flex-1">
                                    <p className="text-label font-medium">{tool.name}</p>
                                    {entry.toolOptions.focusId && <p className="truncate text-xs text-body">
                                        {entry.toolOptions.userIdField} = {entry.toolOptions.focusId}
                                    </p>}
                                    <p className="truncate text-xs text-muted-foreground">{source?.name ?? 'Dataset missing'} · {formatTimestamp(entry.timestamp)}</p>
                                    {!available && <p className="text-xs text-warning">{mode === 'backend' ? 'Server' : 'Browser'} execution unavailable</p>}
                                </div>
                                <Button variant="outline" size="sm" disabled={!source || !available}
                                    onClick={() => handleRerun(entry, source, mode)}><Play /> Rerun</Button>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default WorkflowHistoryPanel;
