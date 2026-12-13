import { useState, useEffect, useMemo } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { RootState } from '../../../stores/store';
import { setToolOptions, setSelectedDataSource, setFieldMapping, setExecutionMode, proceedToVisualization, setWorkflowPreset } from '../../../stores/workflow-slice';
import type { DataSource } from '../../../stores/data-slice';
import { useResolvedCapabilities } from '@/services/execution-resolver';
import { Button } from '../../ui/button';
import { SettingsGroup } from '../../ui/settings-group';
import { SampleTrip } from '../../toolbox/sample-trip';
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
    type LucideIcon,
    Settings,
    ArrowRight,
    FileText,
    Database,
    ChevronRight,
    Check,
    Monitor,
    Server,
    AlertTriangle,
    Upload,
    Grid2X2,
    Layers,
    Timer,
    Leaf,
    MapPin,
    SlidersHorizontal,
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

// Keep inputs that determine what is analyzed together. The schema remains
// the source of defaults, dependencies and the options shown in Results.
function sectionFor(option: ToolOptionSchema, dynamic: boolean) {
    if (['cubeMeasure', 'userIdField', 'alignUserTime', 'singlePerson'].includes(option.key)) return 'Inputs';
    if (option.key === 'showTrajectory') return 'Display';
    if (option.group === 'Grid' || option.group === 'Time slicing') return 'Grid and time';
    if (dynamic && ['envDataset', 'envField', 'exposureUnit'].includes(option.key)) return 'Inputs';
    if (dynamic && option.group === 'Environmental exposure') return 'Exposure sampling';
    return option.group || 'Tool options';
}

// Only nest dependent fields under a control in the same section. A cube
// measure can affect whole sections without making them part of its input.
function optionRows(items: ToolOptionSchema[]) {
    const rows = new Map(items.map(option => [option.key, { option, children: [] as ToolOptionSchema[] }]));
    for (const option of items) {
        const owner = option.requires ?? option.sourceDatasetOptionKey ??
            (option.key === 'exposureUnit' ? 'envDataset' :
                option.visibleWhen?.key === 'timeSliceMethod' ? 'timeSliceMethod' : undefined);
        const parent = owner && rows.get(owner);
        if (parent) {
            parent.children.push(option);
            rows.delete(option.key);
        }
    }
    return Array.from(rows.values());
}

function gridSummary(options: Record<string, unknown>) {
    const grid = options.cellSizeMeters === 0 ? 'Auto grid' : `${options.cellSizeMeters} m cells`;
    const count = options.timeSlices ?? options.nTimeSlices;
    if (options.timeSliceMethod === 'fixed_duration') return `${grid} · ${options.sliceDurationHours} h per slice`;
    if (count === 1) return `${grid} · 1 time slice`;
    return `${grid} · ${count} ${options.timeSliceMethod === 'equal_count' ? 'equal-count slices' : 'equal intervals'}`;
}

function displaySummary(options: Record<string, unknown>) {
    return [
        options.showAxes ? '3D axes' : 'No axes',
        options.showAxes && (options.timeBreaks === 'auto' ? 'Auto labels' : `Labels every ${options.timeBreaks}`),
        options.show2D && 'Ground path',
        options.groundProjection && 'Ground projection',
        options.showTrajectory && '3D trajectory',
    ].filter(Boolean).join(' · ');
}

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
            // Do not keep a previous file's invisible ID or stay column.
            const fields = rawToolOptions.filter(option => option.type === 'field' && !option.sourceDatasetOptionKey);
            const names = sourceFields(ds);
            const resolved = preferences && bindPresetFields(fields, preferences, options, ds, sources);
            const replacements = resolved?.fields ?? Object.fromEntries(fields
                .filter(field => !names.includes(String(options[field.key])))
                .map(field => [field.key, field.defaultValue ?? '']));
            setOptions(current => ({ ...current, ...replacements }));
            if (preferences?.time && resolved) detected.time = resolved.time;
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

        // An invalid draft can become inactive when a parent switch changes.
        // Keep it for editing, but never send an invalid number to the server.
        const submitted = { ...options };
        for (const option of rawToolOptions) {
            if (numberErrors[option.key]) submitted[option.key] = option.defaultValue;
        }
        dispatch(setToolOptions(submitted));
        dispatch(setWorkflowPreset(appliedPreset ? { ...appliedPreset, settings: presetSettings() } : null));
        dispatch(proceedToVisualization());
    };

    const renderOptionInput = (option: ToolOptionSchema, controls?: string) => {
        const value = options[option.key] ?? option.defaultValue;
        const stringValue = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
        const inputId = `option-${option.key}`;
        const label = (
            <div className="flex min-h-7 items-center gap-1">
                <label htmlFor={inputId} className={option.key === 'visualizeStay'
                    ? 'text-sm font-medium text-body' : 'text-label font-medium text-body'}>{option.label}</label>
                {option.description && <InfoTooltip text={option.description} />}
                {option.key === 'userIdField' && !presence && <span className="ml-auto text-xs text-muted-foreground">Optional</span>}
            </div>
        );

        switch (option.type) {
            case 'boolean':
                return (
                    <div key={option.key} className="flex items-center gap-3">
                        {option.key === 'visualizeStay' && <MapPin aria-hidden="true"
                            className={`size-4 shrink-0 ${value ? 'text-primary' : 'text-muted-foreground'}`} />}
                        <div className="flex-1">
                            {label}
                            {option.key === 'visualizeStay' && !value ? (
                                <p className="text-xs text-muted-foreground">Mark stops along the route</p>
                            ) : option.note && (
                                <p className="text-xs text-muted-foreground mt-0.5">{option.note}</p>
                            )}
                        </div>
                        <input
                            id={inputId}
                            type="checkbox"
                            aria-controls={controls}
                            checked={Boolean(value)}
                            onChange={(e) => handleOptionChange(option.key, e.target.checked)}
                            className="size-4 shrink-0 cursor-pointer"
                        />
                    </div>
                );

            case 'number': {
                return (
                    <div key={option.key}>
                        {label}
                        <input
                            id={inputId}
                            type="number"
                            value={stringValue}
                            aria-invalid={!!numberErrors[option.key]}
                            aria-describedby={numberErrors[option.key] ? inputId + '-error' : undefined}
                            required={option.required !== false}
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
                        {numberErrors[option.key] && (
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
                    <div key={option.key}>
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
                    <div key={option.key}>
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
                    <div key={option.key}>
                        {label}
                        <select
                            id={inputId}
                            aria-controls={controls}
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
                    <div key={option.key}>
                        {label}
                        <DatasetSelector
                            id={inputId}
                            aria-controls={controls}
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
                const emptyMsg = source ? 'No matching columns in this dataset.' :
                    srcKey ? 'Select an environment dataset first' : 'Select a data source first';
                const preferred = preferences?.fields[option.key];
                const placeholder = option.key === 'userIdField'
                    ? presence ? 'Choose a person ID' : selectedToolId === 'time-geography' ? 'One path' : 'All points'
                    : option.key === 'stayField' ? 'Detect stops from GPS points'
                    : option.key === 'envField' ? dynamic ? 'Choose an indicator' : 'Detect a numeric field'
                    : 'None';
                return (
                    <div key={option.key}>
                        {label}
                        {option.key !== 'userIdField' && option.note && (
                            <p className="text-xs text-muted-foreground mb-2 -mt-1">{option.note}</p>
                        )}
                        {!source && preferences ? (
                            <input id={inputId} className="field w-full" type="text" value={preferred?.name ?? ''}
                                placeholder="Optional preferred column"
                                onChange={e => chooseField(option.key, e.currentTarget.value)} />
                        ) : dataFields.length === 0 ? (
                            <p className="text-xs text-muted-foreground">{emptyMsg}</p>
                        ) : (
                            <select
                                id={inputId}
                                aria-controls={controls}
                                value={stringValue}
                                onChange={e => chooseField(option.key, e.target.value, source)}
                                className="field w-full"
                            >
                                <option value="">{placeholder}</option>
                                {dataFields.map(name => (
                                    <option key={name} value={name}>{name}</option>
                                ))}
                            </select>
                        )}
                        {option.key === 'userIdField' && source && !stringValue && !preferred && !presence && (
                            <p className="mt-1.5 text-xs text-muted-foreground">
                                Use an ID to keep people’s tracks separate.
                            </p>
                        )}
                        {source && preferred && !dataFields.includes(stringValue) && (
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
    const timeRangeError = !presence ? '' :
        Boolean(options.observationStart) !== Boolean(options.observationEnd) ? 'Provide both planned times or leave both blank.' :
        options.observationStart && String(options.observationStart) >= String(options.observationEnd) ?
            'Planned end must come after the start.' : '';
    const hasOtherColumns = sourceFields(selectedDataSource).some(name => !name.startsWith('_') && name !== mapping.time);
    const presenceError = presence && !options.userIdField && !options.singlePerson
        ? hasOtherColumns ? 'Choose a person ID or confirm a single person.' : 'Confirm that the data covers one person.'
        : timeRangeError;
    // Hide inactive dependencies without losing edits when they become relevant again.
    const toolOptions = (selectedTool.id === 'space-time-prism'
        ? rawToolOptions.filter(option => {
            const visible = (prismAnalysisMode === 'interactive' ? PRISM_INTERACTIVE_OPTIONS : PRISM_PASTA_OPTIONS).has(option.key);
            if (!visible) return false;
            if (option.key === 'customSpeed' && options.speedMode !== 'custom') return false;
            if (option.key === 'maxVoxels' && options.showVoxels === false) return false;
            return true;
        })
        : rawToolOptions
    ).filter(option => {
        if (presence && option.key === 'singlePerson' && options.userIdField) return false;
        if (option.requires) {
            const value = options[option.requires];
            if (typeof value === 'string' ? !value.trim() : !value) return false;
        }
        const cond = option.visibleWhen;
        return !cond || cond.oneOf.includes(options[cond.key]);
    });
    const effectiveExecutionMode = caps.effectivePolicy === 'hybrid' ? executionMode ?? caps.defaultMode : caps.defaultMode;

    const blocked = caps.isDisabled || (effectiveExecutionMode === 'backend' && !caps.canRunBackend);
    const invalidNumber = toolOptions.find(option => numberErrors[option.key]);
    const needsTime = selectedTool.attributeMapping?.time != null && prismAnalysisMode !== 'interactive' && !mapping.time;
    const missingPreference = (option: ToolOptionSchema) => {
        if (!preferences) return false;
        const value = options[option.key];
        if (option.type === 'dataset') return preferences.datasets.includes(option.key) && !sources[String(value)];
        if (option.type !== 'field' || !preferences.fields[option.key]) return false;
        const source = option.sourceDatasetOptionKey ? sources[String(options[option.sourceDatasetOptionKey])] : selectedDataSource;
        return !sourceFields(source).includes(String(value));
    };
    const needsPresetInputs = toolOptions.some(missingPreference);
    const nextStep = !selectedDataSource ? 'Choose input data to continue.' :
        needsTime ? 'Choose a datetime column.' :
        presenceError || exposureError ||
        (needsPresetInputs ? 'Review the preset’s input selections.' : invalidNumber ? `Check ${invalidNumber.label}.` : '');

    const sections = new Map<string, ToolOptionSchema[]>();
    for (const option of toolOptions) {
        if (option.key === 'exposureUnit' && !options.envDataset && !preferences) continue;
        if (option.type === 'field' && !preferences && !options[option.key]) {
            if (option.sourceDatasetOptionKey ? !options[option.sourceDatasetOptionKey] : !hasOtherColumns) continue;
        }
        const section = sectionFor(option, dynamic);
        if (!sections.has(section)) sections.set(section, []);
        sections.get(section)!.push(option);
    }
    const inputs = sections.get('Inputs');
    sections.delete('Inputs');
    const groupIssue = (items: ToolOptionSchema[]) => {
        const invalid = items.find(item => numberErrors[item.key]);
        const missing = items.find(missingPreference);
        return invalid ? `Check ${invalid.label}` : missing ? `Choose ${missing.label}` : '';
    };
    const renderFields = (items: ToolOptionSchema[]) => optionRows(items).map(({ option, children }) => {
        const stay = option.key === 'visualizeStay';
        const childId = children.length ? `option-${option.key}-settings` : undefined;
        const fields = children.map(child => renderOptionInput(child));
        return (
            <div key={option.key} role={stay ? 'group' : undefined} aria-label={stay ? 'Stay point settings' : undefined}>
                {renderOptionInput(option, childId)}
                {childId && (stay ? (
                    <SettingsGroup nestedId={childId} title="Stay detection" issue={groupIssue(children)}
                        summary={`At least ${options.minStayMinutes} min · ${options.stayField || `${options.stayDistanceThreshold} m threshold`}`}>
                        {fields}
                    </SettingsGroup>
                ) : (
                    <div id={childId} className="ml-2 mt-2 space-y-2 border-l-2 border-primary/35 pl-3">
                        {fields}
                    </div>
                ))}
            </div>
        );
    });
    const groupDetails: Record<string, { icon: LucideIcon; title: string; summary: string }> = {
        'Grid and time': { icon: Grid2X2, title: 'Grid and time', summary: gridSummary(options) },
        'Display': { icon: Layers, title: 'Map display', summary: displaySummary(options) },
        'Environmental exposure': { icon: Leaf, title: 'Environmental data',
            summary: sources[String(options.envDataset)]?.name ?? 'Add readings to color the cubes' },
        'Trajectory quality': { icon: Timer, title: 'Edit gap and time settings',
            summary: `${options.gapHandling === 'linear' ? 'Linear' : 'Strict'} · ${options.maxGapMinutes} min gap limit` },
        'Exposure sampling': { icon: SlidersHorizontal, title: 'Exposure settings',
            summary: `Match within ${options.maxMatchMeters} m · Steps up to ${options.sampleStepSeconds} s or ${options.sampleSpacingMeters} m` },
    };

    return (
        <TooltipProvider delayDuration={200}>
        <div className="panel-body">
            <section className="space-y-3 p-4">
                <h3 className="font-semibold text-foreground">Input data</h3>
                {dataSources.length === 0 ? (
                    <>
                        <p className="text-label text-muted-foreground">
                            Start with a CSV or GeoJSON file of points with timestamps.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <Button onClick={onUpload}><Upload /> Add data</Button>
                            <SampleTrip compact onSelect={handleSelectDataSource} />
                        </div>
                    </>
                ) : (
                    <Dialog open={dataSourceDialogOpen} onOpenChange={setDataSourceDialogOpen}>
                        <DialogTrigger asChild>
                            <button type="button"
                                className={`flex w-full items-center gap-3 rounded-md border p-3 text-left transition-colors ${
                                    selectedDataSource ? 'border-primary/40 bg-accent hover:border-primary'
                                        : 'border-dashed border-input bg-sidebar hover:bg-accent'
                                }`}>
                                <Database className="size-4 shrink-0 text-primary-hover" />
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate font-medium text-foreground" title={selectedDataSource?.name}>
                                        {selectedDataSource?.name ?? 'No data source selected'}
                                    </span>
                                    <span className="block text-xs text-muted-foreground">
                                        {selectedDataSource ? `${selectedDataSource.featureCount.toLocaleString()} features` : 'Choose a dataset'}
                                    </span>
                                </span>
                                {selectedDataSource && <span className="text-xs font-medium text-primary-hover">Change</span>}
                                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                            </button>
                        </DialogTrigger>
                        <DialogContent className="sm:max-w-md">
                            <DialogHeader>
                                <DialogTitle>Select Data Source</DialogTitle>
                                <DialogDescription>Choose a dataset to analyze with {selectedTool.name}.</DialogDescription>
                            </DialogHeader>
                            <div className="max-h-[60vh] space-y-2 overflow-y-auto -mx-2 px-2">
                                {dataSources.map(ds => {
                                    const selected = ds.id === selectedDataSourceId;
                                    return (
                                        <button key={ds.id} type="button" onClick={() => handleSelectDataSource(ds)}
                                            className={`flex w-full items-center gap-3 rounded-md border p-3 text-left ${
                                                selected ? 'border-primary bg-accent text-primary-hover' : 'hover:bg-sidebar'
                                            }`}>
                                            {selected ? <Check className="size-4 shrink-0" /> : <FileText className="size-4 shrink-0" />}
                                            <span className="min-w-0 flex-1">
                                                <span className="block font-medium break-words">{ds.name}</span>
                                                <span className="block text-xs text-muted-foreground">
                                                    {ds.featureCount.toLocaleString()} features{ds.createdBy && ` via ${ds.createdBy}`}
                                                </span>
                                            </span>
                                            {selected && <span className="text-xs font-medium">Selected</span>}
                                        </button>
                                    );
                                })}
                            </div>
                        </DialogContent>
                    </Dialog>
                )}

                {/* Datetime Column Selector — shown when the tool uses time attributes */}
                {!selectedDataSource && preferences && selectedTool.attributeMapping?.time != null && prismAnalysisMode !== 'interactive' && (
                    <label className="block text-label font-medium">Preferred datetime column
                        <input type="text" value={preferences.time?.name ?? ''} className="field mt-1 w-full"
                            onChange={e => handleFieldMappingChange('time', e.currentTarget.value)} />
                    </label>
                )}
                {selectedDataSource && selectedTool.attributeMapping?.time != null && prismAnalysisMode !== 'interactive' && (
                    <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                            <label htmlFor="datetime-column" className="text-label font-medium">Datetime Column</label>
                            {mapping.time && mapping.time === detectTimeMapping(selectedDataSource).time && (
                                <span className="flex items-center gap-1 text-xs text-success">
                                    <Check className="size-3.5" /> Auto-detected
                                </span>
                            )}
                        </div>
                        <select id="datetime-column" value={mapping.time || ''} className="field w-full"
                            onChange={e => handleFieldMappingChange('time', e.target.value)}>
                            <option value="">Choose the timestamp field</option>
                            {sourceFields(selectedDataSource).map(name => <option key={name} value={name}>{name}</option>)}
                        </select>
                        {!mapping.time && preferences?.time && <p className="text-xs text-warning">
                            Choose a datetime column for the saved preference “{preferences.time.name}”.
                        </p>}
                    </div>
                )}
                {inputs && renderFields(inputs)}
                {selectedToolId === 'time-geography' && selectedDataSource && mapping.time && !hasOtherColumns && (
                    <p className="text-label text-muted-foreground">
                        The path rises as time passes. Look for a vertical stretch where movement stopped.
                    </p>
                )}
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
            <section className="border-t px-4">
                <h3 className="pt-4 font-semibold text-foreground">Optional settings</h3>
                <div className="divide-y">
                    {Array.from(sections, ([group, items]) => {
                        const fields = renderFields(items);
                        const details = groupDetails[group];
                        if (!details) return (
                            <div key={group} className="space-y-3 py-3">
                                {group !== 'Stay points' && <h4 className="font-medium">{group}</h4>}
                                {fields}
                            </div>
                        );
                        const quality = group === 'Trajectory quality';
                        const issue = groupIssue(items) || (quality ? timeRangeError : '');
                        return (
                            <div key={group}>
                                <SettingsGroup {...details} issue={issue}>
                                    {fields}
                                </SettingsGroup>
                                {quality && selectedDataSource && (
                                    <QualityPreview
                                        key={JSON.stringify([selectedDataSource.id, mapping.time, options.userIdField,
                                            options.singlePerson, options.cubeMeasure, ...items.map(item => options[item.key])])}
                                        source={selectedDataSource} time={mapping.time ?? ''} options={options}
                                        disabled={blocked || needsTime || !!invalidNumber || !!presenceError || needsPresetInputs} />
                                )}
                            </div>
                        );
                    })}
                </div>
            </section>
            <div className="border-t p-4">
                <PresetControls toolId={selectedTool.id} selectedId={appliedPreset?.id} onApply={applyPreset} getSettings={presetSettings}
                    onSaved={saved => {
                        setAppliedPreset(saved);
                        setPreferences(saved.settings.preferences);
                    }} />
            </div>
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
            {!blocked && nextStep && (
                <p role="status" className={selectedDataSource ? 'text-xs text-warning' : 'text-xs text-muted-foreground'}>
                    {nextStep}
                </p>
            )}
            <Button onClick={handleSubmit} disabled={blocked || !!nextStep}>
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
