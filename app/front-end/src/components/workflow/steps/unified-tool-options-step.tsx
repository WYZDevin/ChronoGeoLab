import { useState, useEffect, useMemo } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { RootState } from '../../../stores/store';
import { setToolOptions, setSelectedDataSource, setFieldMapping, setExecutionMode, proceedToVisualization, setWorkflowPreset } from '../../../stores/workflow-slice';
import type { DataSource } from '../../../stores/data-slice';
import { useResolvedCapabilities } from '@/services/execution-resolver';
import { Button } from '../../ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '../../ui/dialog';
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from '../../ui/tooltip';
import { DatasetSelector } from '../../dataset-selector';
import type { ToolOptionSchema } from '../../../interfaces/simple-tool';
import type { AttributeMapping } from '../../../interfaces/attribute-mapping';
import { sourceFields } from '../../../utils/data-utils';
import { autoDetectFields } from '../../../utils/field-auto-detection';
import { toolRegistry } from '../../../utils/tool-registry';
import { estimateAutoCellSizeMeters } from '@/data-processors/stkde';
import { PresetControls } from '@/components/analysis-presets/preset-controls';
import { QualityPreview } from '@/components/cube-quality';
import { cubeMeasureHelp, isPresenceMeasure } from '@/tools/space-time-cube-tool';
import {
    applyToolPreset, bindPresetFields, capturePreferences, captureToolPreset, defaultToolOptions, preferField,
    type AnalysisPreset, type PresetPreferences,
} from '@/services/analysis-presets';
import {
    Settings,
    ArrowRight,
    FileText,
    Database,
    ChevronRight,
    Check,
    Monitor,
    Server,
    AlertTriangle,
    Clock,
    Info,
} from 'lucide-react';

const PRISM_PASTA_OPTIONS = new Set([
    'analysisMode',
    'speedMode',
    'customSpeed',
    'personIdField',
    'activityTypeField',
    'endTimeField',
    'modeField',
    'weightField',
    'scenarioName',
    'fixedActivityTypes',
    'flexibleActivityTypes',
    'minimumActivityMinutes',
    'spatialResolutionMeters',
    'temporalResolutionMinutes',
    'showVoxels',
    'maxVoxels',
    'showAxes',
    'timeBreaks',
]);

const PRISM_INTERACTIVE_OPTIONS = new Set([
    'analysisMode',
    'prismMode',
    'speedMode',
    'customSpeed',
    'timeSlices',
    'showPPA',
    'showAxes',
    'timeBreaks',
]);

// Info icon that reveals an option's description on hover/focus. Replaces the
// old helper-text paragraph so labels stay compact.
const InfoTooltip = ({ text }: { text: string }) => (
    <Tooltip>
        <TooltipTrigger asChild>
            <button
                type="button"
                aria-label="More information"
                onClick={(e) => e.preventDefault()}
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
                <Info className="w-3.5 h-3.5" />
            </button>
        </TooltipTrigger>
        <TooltipContent>{text}</TooltipContent>
    </Tooltip>
);

// Group options by their `group` field, preserving first-appearance order of
// both groups and the options within each. Untagged options collapse into a
// single leading headerless section.
const groupOptions = <T extends { group?: string }>(options: T[]) => {
    const order: string[] = [];
    const byGroup = new Map<string, T[]>();
    options.forEach(opt => {
        const group = opt.group ?? '';
        if (!byGroup.has(group)) {
            byGroup.set(group, []);
            order.push(group);
        }
        byGroup.get(group)!.push(opt);
    });
    return order.map(group => ({ group, items: byGroup.get(group)! }));
};

function detectTimeMapping(source: DataSource): AttributeMapping {
    const detected = autoDetectFields(sourceFields(source));
    return { time: detected?.time || '', value: '', category: '', id: '' };
}

const UnifiedToolOptionsStep = ({ onUpload, onSettings }: {
    onUpload: () => void;
    onSettings: () => void;
}) => {
    const dispatch = useDispatch();
    const { selectedToolId, selectedDataSourceId, toolOptions: savedOptions, fieldMapping, preset } = useSelector((state: RootState) => state.workflow);
    const selectedTool = selectedToolId ? toolRegistry.getTool(selectedToolId) : null;
    const rawToolOptions = selectedTool?.getOptionSchema() ?? [];
    const sources = useSelector((state: RootState) => state.data.dataSources);
    const dataSources = Object.values(sources);
    const selectedDataSource = useSelector((state: RootState) =>
        selectedDataSourceId ? state.data.dataSources[selectedDataSourceId] : null
    );
    const selectedAnchors = useSelector((state: RootState) => state.map.selectedAnchors);

    const caps = useResolvedCapabilities(selectedToolId);
    const executionMode = useSelector((state: RootState) => state.workflow.executionMode);

    const [dataSourceDialogOpen, setDataSourceDialogOpen] = useState(false);

    // STKDE/STC: what cell size (meters) auto-detection would pick for the
    // selected dataset, shown as a hint under the Grid Cell Size input.
    const autoCellSizeMeters = useMemo(() => {
        if ((selectedToolId !== 'stkde' && selectedToolId !== 'space-time-cube') || !selectedDataSource?.data) return null;
        try {
            return estimateAutoCellSizeMeters(selectedDataSource.data as GeoJSON.FeatureCollection);
        } catch {
            return null;
        }
    }, [selectedToolId, selectedDataSource]);

    // Reopening Configure from Results should restore the submitted parameters.
    const [options, setOptions] = useState<Record<string, unknown>>(() => {
        if (preset && !selectedDataSourceId) return applyToolPreset(rawToolOptions, preset.settings, {}, null, sources).options;
        return { ...defaultToolOptions(rawToolOptions), ...savedOptions };
    });
    const [appliedPreset, setAppliedPreset] = useState(preset);
    const [preferences, setPreferences] = useState<PresetPreferences | null>(preset?.settings.preferences ?? null);
    const mapping = fieldMapping ?? { time: '', value: '', category: '', id: '' };
    const [numberErrors, setNumberErrors] = useState<Record<string, string>>({});

    useEffect(() => {
        if (selectedDataSource && !fieldMapping && !preferences?.time) {
            dispatch(setFieldMapping(detectTimeMapping(selectedDataSource)));
        }
    }, [selectedDataSource, fieldMapping, preferences?.time, dispatch]);

    const handleOptionChange = (key: string, value: unknown) => {
        setOptions(prev => ({
            ...prev,
            [key]: value
        }));
    };

    const handleFieldMappingChange = (fieldType: keyof AttributeMapping, value: string) => {
        const newMapping = {
            ...mapping,
            [fieldType]: value
        };
        dispatch(setFieldMapping(newMapping));
        if (fieldType === 'time') {
            setPreferences(current => current && { ...current, time: preferField(value, selectedDataSource) });
        }
    };

    const chooseField = (key: string, value: string, source?: DataSource | null) => {
        handleOptionChange(key, value);
        setPreferences(current => {
            if (!current) return current;
            const fields = { ...current.fields };
            const field = preferField(value, source);
            if (field) fields[key] = field;
            else delete fields[key];
            const datasetKey = rawToolOptions.find(option => option.key === key)?.sourceDatasetOptionKey;
            const datasets = field && datasetKey && !current.datasets.includes(datasetKey)
                ? [...current.datasets, datasetKey] : current.datasets;
            return { ...current, fields, datasets };
        });
    };

    const chooseAuxiliaryDataset = (key: string, id: string) => {
        const next = { ...options, [key]: id };
        const dependentFields = rawToolOptions.filter(option => option.sourceDatasetOptionKey === key);
        const resolved = preferences && bindPresetFields(dependentFields, preferences, next, selectedDataSource, sources);
        for (const option of dependentFields) next[option.key] = resolved?.fields[option.key] ?? '';
        setOptions(next);
        setPreferences(current => {
            if (!current) return current;
            const datasets = current.datasets.filter(option => option !== key);
            const fields = { ...current.fields };
            if (id) datasets.push(key);
            else for (const option of dependentFields) delete fields[option.key];
            return { ...current, datasets, fields };
        });
    };

    const handleSelectDataSource = (ds: DataSource) => {
        if (ds.id !== selectedDataSourceId) {
            const detected = detectTimeMapping(ds);
            if (preferences) {
                const fields = rawToolOptions.filter(option => !option.sourceDatasetOptionKey);
                const resolved = bindPresetFields(fields, preferences, options, ds, sources);
                setOptions(current => ({ ...current, ...resolved.fields }));
                if (preferences.time) detected.time = resolved.time;
            }
            dispatch(setFieldMapping(detected));
        }
        dispatch(setSelectedDataSource({
            dataSourceId: ds.id,
            data: ds.data
        }));
        setDataSourceDialogOpen(false);
    };

    const applyPreset = (selected: AnalysisPreset) => {
        const resolved = applyToolPreset(rawToolOptions, selected.settings, options, selectedDataSource, sources);
        setOptions(resolved.options);
        setNumberErrors({});
        setAppliedPreset(selected);
        setPreferences(selected.settings.preferences);
        const time = selected.settings.preferences.time ? resolved.time : selectedDataSource && detectTimeMapping(selectedDataSource).time;
        dispatch(setFieldMapping({ time: time || '' }));
    };

    const presetSettings = () => {
        if (invalidNumber) throw new Error('Correct the highlighted values before saving the preset.');
        const preferred = preferences ?? capturePreferences(rawToolOptions, options, mapping.time ?? '', selectedDataSource, sources);
        return captureToolPreset(rawToolOptions, options, preferred);
    };

    const handleSubmit = () => {
        if (!selectedDataSource) {
            alert('Please select a data source');
            return;
        }

        if (caps.isDisabled) {
            alert('This tool requires the backend server, which is currently offline.');
            return;
        }

        const isSpaceTimePrism = selectedToolId === 'space-time-prism';
        const prismAnalysisMode = options.analysisMode as string | undefined;
        if (isSpaceTimePrism && prismAnalysisMode === 'interactive' && !selectedAnchors.every(Boolean)) {
            alert('Select two map anchors before running an individual prism.');
            return;
        }

        if (effectiveExecutionMode === 'backend' && !caps.canRunBackend) {
            alert('Backend execution is currently unavailable for this tool.');
            return;
        }
        dispatch(setExecutionMode(effectiveExecutionMode));

        dispatch(setToolOptions(options));
        dispatch(setWorkflowPreset(appliedPreset ? { ...appliedPreset, settings: presetSettings() } : null));
        dispatch(proceedToVisualization());
    };

    const renderOptionInput = (option: ToolOptionSchema) => {
        const value = options[option.key] ?? option.defaultValue;
        const stringValue = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
        // Hint shown when an unmet `requires` dependency disables this option
        // (null when the option is enabled).
        const requiresHint = requiresUnmet(option);
        const inputId = `option-${option.key}`;
        const label = (
            <div className="flex items-center gap-1">
                <label htmlFor={inputId} className="text-label font-medium text-body">{option.label}</label>
                {option.description && <InfoTooltip text={option.description} />}
            </div>
        );

        switch (option.type) {
            case 'boolean':
                return (
                    <div key={option.key} className="flex items-center justify-between gap-3 p-3 py-1">
                        <div>
                            {label}
                            {requiresHint ? (
                                <p className="text-xs text-warning mt-0.5">{requiresHint}</p>
                            ) : option.note && (
                                <p className="text-xs text-muted-foreground mt-0.5">{option.note}</p>
                            )}
                        </div>
                        <input
                            id={inputId}
                            type="checkbox"
                            checked={Boolean(value) && !requiresHint}
                            disabled={!!requiresHint}
                            onChange={(e) => handleOptionChange(option.key, e.target.checked)}
                            className="size-4 shrink-0 cursor-pointer disabled:cursor-not-allowed"
                        />
                    </div>
                );

            case 'number': {
                return (
                    <div key={option.key} className="p-3 pt-1">
                        {label}
                        {requiresHint && (
                            <p className="text-xs text-warning mb-2 -mt-1">{requiresHint}</p>
                        )}
                        <input
                            id={inputId}
                            type="number"
                            value={stringValue}
                            aria-invalid={!!numberErrors[option.key]}
                            aria-describedby={numberErrors[option.key] ? inputId + '-error' : undefined}
                            required={option.required !== false}
                            disabled={!!requiresHint}
                            onChange={(e) => {
                                const { value, valueAsNumber, validationMessage } = e.currentTarget;
                                handleOptionChange(option.key, value === '' ? '' : valueAsNumber);
                                setNumberErrors(prev => ({ ...prev, [option.key]: validationMessage }));
                            }}
                            className="field w-full"
                            min={option.min}
                            max={option.max}
                            step={option.step ?? 1}
                        />
                        {!requiresHint && numberErrors[option.key] && (
                            <p id={inputId + '-error'} className="mt-1 text-xs text-destructive" role="alert">
                                {numberErrors[option.key]}
                            </p>
                        )}
                        {option.key === 'cellSizeMeters' && autoCellSizeMeters != null && (
                            <p className="text-xs text-primary-hover mt-1">
                                Auto-detect (0) uses ≈ {autoCellSizeMeters >= 10
                                    ? Math.round(autoCellSizeMeters).toLocaleString()
                                    : autoCellSizeMeters.toFixed(1)} m for this dataset
                            </p>
                        )}
                    </div>
                );
            }

            case 'string':
                return (
                    <div key={option.key} className="p-3 pt-1">
                        {label}
                        <input
                            id={inputId}
                            type="text"
                            value={stringValue}
                            onChange={(e) => handleOptionChange(option.key, e.target.value)}
                            className="field w-full"
                        />
                    </div>
                );

            case 'datetime':
                // Native picker: no free-text date parsing, no format ambiguity.
                return (
                    <div key={option.key} className="p-3 pt-1">
                        {label}
                        <input
                            id={inputId}
                            type="datetime-local"
                            value={stringValue}
                            onChange={(e) => handleOptionChange(option.key, e.target.value)}
                            className="field w-full"
                        />
                    </div>
                );

            case 'select': {
                const hint = option.key === 'cubeMeasure'
                    ? cubeMeasureHelp(value, !!options.envDataset) : option.note;
                return (
                    <div key={option.key} className="p-3 pt-1">
                        {label}
                        <select
                            id={inputId}
                            aria-describedby={hint ? inputId + '-hint' : undefined}
                            value={stringValue}
                            onChange={(e) => handleOptionChange(option.key, e.target.value)}
                            className="field w-full"
                        >
                            {option.options?.map(opt => (
                                <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                </option>
                            ))}
                        </select>
                        {hint && <p id={inputId + '-hint'} className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
                    </div>
                );
            }

            case 'dataset': {
                const needsDataset = preferences?.datasets.includes(option.key) && !sources[stringValue];
                return (
                    <div key={option.key} className="p-3 pt-1">
                        {label}
                        <DatasetSelector
                            id={inputId}
                            value={typeof value === 'string' ? value : ''}
                            onChange={datasetId => chooseAuxiliaryDataset(option.key, datasetId)}
                            placeholder={`Select ${option.label.toLowerCase()}...`}
                            required={option.required}
                        />
                        {needsDataset && <div className="flex flex-wrap items-center gap-2 text-xs text-warning">
                            Choose a dataset for this preset.
                            <Button type="button" size="sm" variant="link" onClick={() => chooseAuxiliaryDataset(option.key, '')}>
                                Skip {option.label.toLowerCase()}
                            </Button>
                        </div>}
                    </div>
                );
            }

            case 'field': {
                // If sourceDatasetOptionKey is set, read columns from that secondary
                // dataset by ID. For large files the dataset stub has pre-extracted
                // fieldNames; for small files we fall back to extractFieldNames(data).
                const srcKey = option.sourceDatasetOptionKey;
                const source = srcKey ? dataSources.find(ds => ds.id === options[srcKey]) : selectedDataSource;
                const dataFields = sourceFields(source).filter(name => !name.startsWith('_') &&
                    !(dynamic && option.key === 'envField' && ['hour', 'timestamp'].includes(name)));
                const emptyMsg = srcKey ? 'Select an environment dataset first' : 'Select a data source first';
                const preferred = preferences?.fields[option.key];
                return (
                    <div key={option.key} className="p-3 pt-1">
                        {label}
                        {requiresHint ? (
                            <p className="text-xs text-warning mb-2 -mt-1">{requiresHint}</p>
                        ) : option.note && (
                            <p className="text-xs text-muted-foreground mb-2 -mt-1">{option.note}</p>
                        )}
                        {!source && preferences ? (
                            <input id={inputId} className="field w-full" type="text" value={preferred?.name ?? ''}
                                placeholder="Optional preferred column" disabled={!!requiresHint}
                                onChange={e => chooseField(option.key, e.currentTarget.value)} />
                        ) : dataFields.length === 0 ? (
                            <p className="text-xs text-muted-foreground">{emptyMsg}</p>
                        ) : (
                            <select
                                id={inputId}
                                value={stringValue}
                                disabled={!!requiresHint}
                                onChange={e => chooseField(option.key, e.target.value, source)}
                                className="field w-full"
                            >
                                <option value="">{dynamic && option.key === 'envField' ? 'Choose an indicator' : '-- None --'}</option>
                                {dataFields.map(name => (
                                    <option key={name} value={name}>{name}</option>
                                ))}
                            </select>
                        )}
                        {source && preferred && !dataFields.includes(stringValue) && !requiresHint && (
                            <div className="flex flex-wrap items-center gap-2 text-xs text-warning">
                                Choose a column for the saved preference “{preferred.name}”.
                                <Button type="button" size="sm" variant="link" onClick={() => chooseField(option.key, '', source)}>
                                    Skip {option.label.toLowerCase()}
                                </Button>
                            </div>
                        )}
                    </div>
                );
            }

            default:
                return null;
        }
    };

    if (!selectedTool) {
        return (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center">
                <Settings className="w-12 h-12 text-muted-foreground mb-4" />
                <h3 className="text-lg font-medium text-foreground mb-2">No Tool Selected</h3>
                <p className="text-muted-foreground">Please select a tool to configure its options.</p>
            </div>
        );
    }

    const prismAnalysisMode = selectedTool.id === 'space-time-prism'
        ? ((options.analysisMode as string | undefined) ?? 'pasta')
        : null;
    const presence = selectedTool.id === 'space-time-cube' && isPresenceMeasure(options.cubeMeasure);
    const dynamic = presence && options.cubeMeasure === 'dynamic_exposure';
    const exposureError = dynamic && (!sources[String(options.envDataset)] || !options.envField ||
        ['hour', 'timestamp'].includes(String(options.envField)))
        ? 'Choose an environment dataset and indicator.' : '';
    const presenceError = !presence ? '' :
        !options.userIdField && !options.singlePerson ? 'Choose a person ID or confirm a single person.' :
        Boolean(options.observationStart) !== Boolean(options.observationEnd) ? 'Provide both planned times or leave both blank.' :
        options.observationStart && String(options.observationStart) >= String(options.observationEnd) ?
            'Planned end must come after the start.' : '';
    // Schema-driven conditional visibility: hide options whose visibleWhen
    // condition doesn't match the current value (or default, before the
    // options state is initialized) of the option they depend on.
    const visibleWhenSatisfied = (option: (typeof rawToolOptions)[number]) => {
        if (presence && option.key === 'singlePerson' && options.userIdField) return false;
        const cond = option.visibleWhen;
        if (!cond) return true;
        const dep = rawToolOptions.find(o => o.key === cond.key);
        const current = options[cond.key] ?? dep?.defaultValue;
        return cond.oneOf.includes(current);
    };
    // Schema-driven enable/disable: an option with `requires` stays disabled
    // until the option it points at holds a truthy / non-empty value. Returns a
    // short hint to show while disabled, or null when the option is enabled.
    const requiresUnmet = (option: (typeof rawToolOptions)[number]) => {
        const reqKey = option.requires;
        if (!reqKey) return null;
        const dep = rawToolOptions.find(o => o.key === reqKey);
        const current = options[reqKey] ?? dep?.defaultValue;
        const satisfied = typeof current === 'string' ? current.trim() !== '' : Boolean(current);
        if (satisfied) return null;
        const label = dep?.label ?? reqKey;
        return dep?.type === 'boolean' ? `Enable "${label}" first` : `Select a ${label} first`;
    };
    const toolOptions = (selectedTool.id === 'space-time-prism'
        ? rawToolOptions.filter(option => {
            const visible = (prismAnalysisMode === 'interactive' ? PRISM_INTERACTIVE_OPTIONS : PRISM_PASTA_OPTIONS).has(option.key);
            if (!visible) return false;
            if (option.key === 'customSpeed' && options.speedMode !== 'custom') return false;
            if (option.key === 'maxVoxels' && options.showVoxels === false) return false;
            return true;
        })
        : rawToolOptions
    ).filter(visibleWhenSatisfied);
    const effectiveExecutionMode = caps.effectivePolicy === 'hybrid' ? executionMode ?? caps.defaultMode : caps.defaultMode;

    const blocked = caps.isDisabled || (effectiveExecutionMode === 'backend' && !caps.canRunBackend);
    const invalidNumber = toolOptions.some(option => !requiresUnmet(option) && numberErrors[option.key]);
    const needsTime = selectedTool.attributeMapping?.time != null && prismAnalysisMode !== 'interactive' && !mapping.time;
    const needsPresetInputs = !!preferences && toolOptions.some(option => {
        if (requiresUnmet(option)) return false;
        const value = options[option.key];
        if (option.type === 'dataset') return preferences.datasets.includes(option.key) && !sources[String(value)];
        if (option.type !== 'field' || !preferences.fields[option.key]) return false;
        const source = option.sourceDatasetOptionKey ? sources[String(options[option.sourceDatasetOptionKey])] : selectedDataSource;
        return !sourceFields(source).includes(String(value));
    });

    return (
        <TooltipProvider delayDuration={200}>
        <div className="panel-body">
            <div className="border-b p-4">
                <PresetControls toolId={selectedTool.id} selectedId={appliedPreset?.id} onApply={applyPreset} getSettings={presetSettings}
                    onSaved={saved => {
                        setAppliedPreset(saved);
                        setPreferences(saved.settings.preferences);
                    }} />
            </div>
            <section className="space-y-3 p-4">
            <h3 className="font-semibold text-foreground">Input data</h3>
            <Dialog open={dataSourceDialogOpen} onOpenChange={setDataSourceDialogOpen}>
            <DialogTrigger asChild>
            {/* Data Source — compact inline display with dialog picker */}
            <button
                type="button"
                className={`w-full flex items-center gap-3 p-3 rounded-lg border text-left transition-colors ${
                    selectedDataSource
                        ? 'bg-accent border-primary/40 hover:border-primary'
                        : 'bg-sidebar border-dashed border-input hover:bg-accent'
                }`}
            >
                <div className={`flex-shrink-0 w-8 h-8 rounded-md flex items-center justify-center ${
                    selectedDataSource ? 'bg-accent text-primary-hover' : 'bg-muted text-muted-foreground'
                }`}>
                    <Database className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                    {selectedDataSource ? (
                        <>
                            <p className="text-sm font-medium text-foreground truncate">
                                {selectedDataSource.name}
                            </p>
                            <p className="text-xs text-primary-hover">
                                {selectedDataSource.featureCount.toLocaleString()} features
                            </p>
                        </>
                    ) : (
                        <>
                            <p className="text-sm font-medium text-muted-foreground">No data source selected</p>
                            <p className="text-xs text-muted-foreground">Choose a dataset or import a file</p>
                        </>
                    )}
                </div>
                <ChevronRight className="w-4 h-4 text-muted-foreground flex-shrink-0" />
            </button>

            </DialogTrigger>
                <DialogContent className="sm:max-w-md">
                    <DialogHeader>
                        <DialogTitle>Select Data Source</DialogTitle>
                        <DialogDescription>
                            Choose a dataset to analyze with {selectedTool.name}
                        </DialogDescription>
                    </DialogHeader>
                    <div className="max-h-[60vh] overflow-y-auto -mx-2 px-2">
                        {dataSources.length === 0 ? (
                            <div className="text-center py-8 text-muted-foreground">
                                <Database className="w-10 h-10 mx-auto mb-3 text-gray-300" />
                                <p className="text-sm font-medium">No datasets available</p>
                                <Button className="mt-3" onClick={() => {
                                    setDataSourceDialogOpen(false);
                                    onUpload();
                                }}>Add data</Button>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                {dataSources.map((ds) => {
                                    const isSelected = ds.id === selectedDataSourceId;
                                    return (
                                        <button
                                            key={ds.id}
                                            type="button"
                                            onClick={() => handleSelectDataSource(ds)}
                                            className={`w-full flex items-center gap-3 p-3 rounded-lg border text-left transition-colors ${
                                                isSelected
                                                    ? 'bg-accent border-primary ring-1 ring-primary/30'
                                                    : 'bg-background border-border hover:bg-sidebar'
                                            }`}
                                        >
                                            <div className={`flex-shrink-0 w-8 h-8 rounded-md flex items-center justify-center ${
                                                isSelected ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                                            }`}>
                                                {isSelected ? <Check className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <p className={`text-sm font-medium truncate ${
                                                    isSelected ? 'text-primary-hover' : 'text-foreground'
                                                }`}>
                                                    {ds.name}
                                                </p>
                                                <p className="text-xs text-muted-foreground">
                                                    {ds.featureCount.toLocaleString()} features
                                                    {ds.createdBy && <span className="ml-2 text-muted-foreground">via {ds.createdBy}</span>}
                                                </p>
                                            </div>
                                            {isSelected && (
                                                <span className="text-xs font-medium text-primary-hover flex-shrink-0">Selected</span>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </DialogContent>
            </Dialog>

            {/* Datetime Column Selector — shown when the tool uses time attributes */}
            {!selectedDataSource && preferences && selectedTool.attributeMapping?.time != null && prismAnalysisMode !== 'interactive' && (
                <label className="block text-label font-medium">Preferred datetime column
                    <input type="text" value={preferences.time?.name ?? ''} className="field mt-1 w-full"
                        onChange={e => handleFieldMappingChange('time', e.currentTarget.value)} />
                </label>
            )}
            {selectedDataSource && selectedTool.attributeMapping?.time != null && prismAnalysisMode !== 'interactive' && (() => {
                const fieldNames = sourceFields(selectedDataSource);
                return (
                    <div className="space-y-1.5">
                        <label htmlFor="datetime-column" className="flex items-center gap-2 text-label font-medium">
                            <Clock className="w-4 h-4" />
                            Datetime Column
                        </label>
                        <select id="datetime-column"
                            value={mapping.time || ''}
                            onChange={(e) => handleFieldMappingChange('time', e.target.value)}
                            className="field w-full"
                        >
                            <option value="">-- Select datetime column --</option>
                            {fieldNames.map(name => (
                                <option key={name} value={name}>{name}</option>
                            ))}
                        </select>
                        {mapping.time && (
                            <p className="text-xs text-success flex items-center gap-1">
                                <Check className="w-3 h-3" />
                                Using &ldquo;{mapping.time}&rdquo; as the time reference
                            </p>
                        )}
                        {!mapping.time && preferences?.time && <p className="text-xs text-warning">
                            Choose a datetime column for the saved preference “{preferences.time.name}”.
                        </p>}
                    </div>
                );
            })()}

            </section>
            {caps.effectivePolicy === 'hybrid' && (
                <section className="space-y-2 border-t p-4">
                    <h3 className="font-semibold text-foreground">Execution mode</h3>
                    <div role="group" aria-label="Execution mode" className="flex gap-2">
                        {caps.canRunFrontend && (
                            <Button variant="outline" size="sm" aria-pressed={effectiveExecutionMode === 'frontend'}
                                className="aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary-hover"
                                onClick={() => dispatch(setExecutionMode('frontend'))}><Monitor /> Browser</Button>
                        )}
                        {caps.canRunBackend && (
                            <Button variant="outline" size="sm" aria-pressed={effectiveExecutionMode === 'backend'}
                                className="aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:text-primary-hover"
                                onClick={() => dispatch(setExecutionMode('backend'))}><Server /> Backend Server</Button>
                        )}
                    </div>
                </section>
            )}
            {groupOptions(toolOptions).map(({ group, items }) => (
                <section key={group || '_ungrouped'} className="border-t px-1 pb-2">
                    <h3 className="px-3 pt-3 pb-1 font-semibold text-foreground">{group || 'Tool options'}</h3>
                    {presence && group === 'Trajectory quality' ? <>
                        {items.filter(option => option.key === 'singlePerson').map(renderOptionInput)}
                        <details className="mx-3 mb-2" open={!!preferences?.fields.trackIdField}>
                            <summary className="cursor-pointer py-2 text-xs font-medium text-primary-hover">
                                {options.gapHandling === 'linear' ? 'Linear' : 'Strict'} · {String(options.maxGapMinutes)} min · Edit gap and time settings
                            </summary>
                            {items.filter(option => option.key !== 'singlePerson').map(renderOptionInput)}
                        </details>
                    </> : items.map(renderOptionInput)}
                    {presence && group === 'Trajectory quality' && selectedDataSource && (
                        <QualityPreview
                            key={JSON.stringify([selectedDataSource.id, mapping.time, options.userIdField,
                                options.cubeMeasure, ...items.map(item => options[item.key])])}
                            source={selectedDataSource} time={mapping.time ?? ''} options={options}
                            disabled={blocked || needsTime || invalidNumber || !!presenceError || needsPresetInputs} />
                    )}
                </section>
            ))}
        </div>
        <div className="panel-actions flex-col items-stretch">
            {blocked ? (
                <div role="status" className="flex items-center gap-2 rounded-md bg-warning-surface px-2 text-xs text-warning">
                    <AlertTriangle className="size-4 shrink-0" /> Server unavailable
                    <Button size="sm" variant="link" className="ml-auto text-xs" onClick={onSettings}>Check connection</Button>
                </div>
            ) : (
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {effectiveExecutionMode === 'backend' ? <><Server className="size-4" /> Runs on backend server</> :
                        <><Monitor className="size-4" /> Runs in browser</>}
                </div>
            )}
            {!blocked && (!selectedDataSource || needsTime || invalidNumber || needsPresetInputs) && (
                <p className="text-xs text-muted-foreground">
                    {!selectedDataSource ? 'Choose input data to continue.' : needsTime ? 'Choose a datetime column.'
                        : needsPresetInputs ? 'Review the preset’s input selections.' : 'Correct the highlighted values.'}
                </p>
            )}
            {selectedDataSource && presenceError && <p className="text-xs text-warning">{presenceError}</p>}
            {selectedDataSource && !presenceError && exposureError && <p className="text-xs text-warning">{exposureError}</p>}
            <Button onClick={handleSubmit} disabled={blocked || !selectedDataSource || needsTime || invalidNumber || needsPresetInputs || !!presenceError || !!exposureError}>
                    {selectedTool.id === 'space-time-prism' && prismAnalysisMode === 'pasta'
                        ? 'Compute PASTA Surface'
                        : selectedTool.id === 'space-time-prism'
                            ? 'Build Individual Prism'
                            : 'Run Analysis'}
                    <ArrowRight className="w-4 h-4" />
                </Button>
        </div>
        </TooltipProvider>
    );
};

export default UnifiedToolOptionsStep;
