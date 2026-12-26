import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { useAppDispatch, useAppSelector } from '../../../stores/store';
import { Button } from '@/components/ui/button';
import { resetWorkflow, setCurrentStep, addToHistory } from '../../../stores/workflow-slice';
import { AnalysisResult, createAnalysisEngine } from '../../../services/analysis-engine';
import { DeckAdapter } from '../../deck-adapter';
import { toolRegistry } from '@/utils/tool-registry';
import { exportAnalysisGeoJSON } from '../../../services/export-service';
import { AlertTriangle, CheckCircle2, Download, LocateFixed, Plus, RotateCcw } from 'lucide-react';
import type { MapViewState } from '@/interfaces/map-types';
import { buildAnalysisRequest } from '@/services/analysis-request';
import { ensureLargeFile } from '@/services/large-file-cache';
import { isLargeFileStub } from '@/services/persistence-service';
import { selectActiveResearchArea } from '../../../stores/research-area-slice';
import { clearSelectedAnchor, setViewState } from '../../../stores/map-slice';
import { BackendProgress } from '../../custom-components/backend-progress';
import { PrismAnchorRow } from '../../prism-anchor-row';
import { SavePresetButtons } from '@/components/analysis-presets/preset-controls';
import { StkdeResults } from '@/components/stkde-summary';
import { STKDE_BANDS } from '@/utils/stkde';
import { QualityReport } from '@/components/cube-quality';
import { GroupAnalysisGuide } from '@/components/group-analysis-guide';
import { CubeExposureReport } from '@/components/cube-exposure-report';
import { PolygonExposure } from '@/components/polygon-exposure';
import { capturePreferences, captureToolPreset } from '@/services/analysis-presets';

const VisualizationStep = () => {
    const dispatch = useAppDispatch();
    const { selectedToolId, selectedData, selectedDataSourceId, fieldMapping, toolOptions, executionMode } = useAppSelector(state => state.workflow);
    const { sideLength, heightScale } = useAppSelector(state => state.metadata);
    const dataSourcesById = useAppSelector(state => state.data.dataSources);
    const selectedTool = selectedToolId ? toolRegistry.getTool(selectedToolId) : null;
    const analysisEngine = useMemo(() => createAnalysisEngine(), []);
    const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [resultView, setResultView] = useState<MapViewState>();
    const requestController = useRef<AbortController>();
    const hasRunAnalysis = useRef(false);

    const deckDatasets = useAppSelector(state => state.map.datasets);
    const selectedAnchors = useAppSelector(state => state.map.selectedAnchors);
    const [anchorA, anchorB] = selectedAnchors;
    const activeResearchArea = useAppSelector(selectActiveResearchArea);
    const hasExistingData = useMemo(() => {
        return Object.keys(deckDatasets).length > 0;
    }, [deckDatasets]);

    const [mapActionChoice, setMapActionChoice] = useState<'none' | 'pending' | 'overwrite' | 'append'>('none');

    const runAnalysis = useCallback(async () => {
        if (!selectedData || !selectedToolId) {
            return;
        }

        // Prevent running analysis multiple times
        if (hasRunAnalysis.current) {
            return;
        }

        hasRunAnalysis.current = true;
        setIsAnalyzing(true);
        const controller = new AbortController();
        requestController.current = controller;

        try {
            const source = selectedDataSourceId ? dataSourcesById[selectedDataSourceId] : undefined;
            let data = selectedData;
            if (source && isLargeFileStub(source)) {
                const fullData = await ensureLargeFile(source.id);
                if (controller.signal.aborted) return;
                if (!fullData) throw new Error(`The full data for "${source.name}" is missing. Upload the original file again.`);
                data = fullData;
            }
            const request = buildAnalysisRequest({
                toolId: selectedToolId,
                signal: controller.signal,
                data,
                dataSourceId: selectedDataSourceId,
                attributes: fieldMapping ?? undefined,
                mode: executionMode ?? 'frontend',
                researchArea: activeResearchArea ?? undefined,
                options: toolOptions,
            }, { sideLength, heightScale, selectedAnchors, dataSourcesById });

            const result = await analysisEngine.execute(request);

            if (controller.signal.aborted) return;
            setAnalysisResult(result);

            if (result.success) {
                // Add to history on successful analysis
                dispatch(addToHistory({}));
                if (hasExistingData) {
                    setMapActionChoice('pending');
                } else {
                    setMapActionChoice('overwrite');
                }
            } else {
                console.error("Analysis failed:", result.error);
            }
        } catch (error) {
            if (controller.signal.aborted) return;
            console.error('Analysis execution error:', error);
            console.error('Error stack:', error instanceof Error ? error.stack : 'No stack trace');

            const errorResult: AnalysisResult = {
                success: false,
                toolId: selectedToolId,
                outputs: [],
                error: `Analysis failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
                metadata: {
                    executionTime: 0,
                    featureCount: 0,
                    timestamp: new Date().toISOString()
                }
            };

            setAnalysisResult(errorResult);
        } finally {
            if (!controller.signal.aborted) setIsAnalyzing(false);
        }
    }, [selectedData, selectedDataSourceId, selectedToolId, executionMode, fieldMapping, toolOptions, sideLength, heightScale, analysisEngine, dispatch, hasExistingData, selectedAnchors, dataSourcesById, activeResearchArea]);

    const isInteractivePrism = selectedToolId === 'space-time-prism';
    const hasAnchorPair = Boolean(anchorA && anchorB);
    const prismReady = !isInteractivePrism || hasAnchorPair;

    // Reset hasRunAnalysis when anchors change so prism can re-run
    useEffect(() => {
        if (isInteractivePrism && hasAnchorPair) {
            hasRunAnalysis.current = false;
            setAnalysisResult(null);
            setMapActionChoice('none');
        }
    }, [isInteractivePrism, hasAnchorPair]);

    useEffect(() => {
        if (selectedData && selectedToolId && !hasRunAnalysis.current && prismReady) {
            runAnalysis();
        }
    }, [selectedData, selectedToolId, runAnalysis, prismReady]);

    const handleExportGeoJSON = () => {
        if (!analysisResult?.success || analysisResult.outputs.length === 0) {
            return;
        }
        // One analysis-grade file per output: each output has its own geometry
        // type and attribute schema, and ArcGIS / geopandas expect a single
        // schema per file — a merged mixed-geometry collection does not
        // convert cleanly. Downloads are staggered so the browser does not
        // swallow all but the first.
        const date = new Date().toISOString().slice(0, 10);
        analysisResult.outputs.forEach((output, index) => {
            if (output.features.length === 0) return;
            const dsType = (output.features[0]?.properties?._dataset_type as string)
                || `output-${index + 1}`;
            window.setTimeout(() => {
                exportAnalysisGeoJSON(output, `${analysisResult.toolId}-${dsType}-${date}.geojson`, {
                    label: dsType,
                    datasetType: dsType,
                    tool: analysisResult.toolId,
                });
            }, index * 300);
        });
    };

    const handleNewAnalysis = () => {
        hasRunAnalysis.current = false;
        setAnalysisResult(null);
        setMapActionChoice('none');
        dispatch(resetWorkflow());
    };

    // Reset analysis state when going back to options
    useEffect(() => {
        return () => {
            requestController.current?.abort();
            hasRunAnalysis.current = false;
        };
    }, []);

    // Tool options echo — only the options the user actually set, labelled and
    // grouped by the schema's functional groups (same grouping as the options
    // step), so the configuration recap stays compact instead of dumping every
    // toggle as Yes/No.
    const groupedConfigOptions = useMemo(() => {
        const schema = selectedTool?.getOptionSchema?.() ?? [];
        const metaByKey = new Map(schema.map(o => [o.key, o]));
        const order: string[] = [];
        const byGroup = new Map<string, { key: string; label: string; value: unknown }[]>();
        Object.entries(toolOptions || {}).forEach(([key, value]) => {
            if (key === 'focusId' || key.endsWith('Data') || key.startsWith('_')) return;
            if (value === null || value === undefined) return;
            if (typeof value === 'object') return;
            if (typeof value === 'string' && value.trim() === '') return;     // unset field/text
            if (value === false) return;                                      // disabled toggle — omit
            const meta = metaByKey.get(key);
            const group = meta?.group ?? 'Other';
            const label = meta?.label ?? key.replace(/([A-Z])/g, ' $1').trim();
            if (!byGroup.has(group)) { byGroup.set(group, []); order.push(group); }
            byGroup.get(group)!.push({ key, label, value });
        });
        return order.map(group => ({ group, items: byGroup.get(group)! }));
    }, [selectedTool, toolOptions]);

    const hasFieldMapping = !!fieldMapping && Object.values(fieldMapping).some(Boolean);
    const hasConfig = hasFieldMapping || groupedConfigOptions.length > 0;

    const edit = () => dispatch(setCurrentStep('options'));
    const noHotspots = analysisResult?.toolId === 'stkde' && !analysisResult.outputs.slice(0, 3).some(o => o.features.length);
    const warnings = analysisResult?.runMeta?.warnings ?? [];
    const source = selectedDataSourceId ? dataSourcesById[selectedDataSourceId] : undefined;
    const segments = analysisResult?.success && analysisResult.toolId === 'space-time-cube'
        ? analysisResult.outputs.find(({ features: [first] }) =>
            first?.geometry.type === 'LineString' && Number.isFinite(first.properties?.duration_seconds))
        : undefined;

    return (
        <>
            <div className="panel-body divide-y">
                {isAnalyzing && (
                    <section className="space-y-3 p-4">
                        <h3 role="status" className="font-semibold">Analysis in progress</h3>
                        <BackendProgress label={executionMode === 'backend' ? 'Running on the GIS backend' : 'Processing in the browser'} />
                        {executionMode === 'backend' && (
                            <Button variant="outline" size="sm" onClick={() => {
                                requestController.current?.abort();
                                edit();
                            }}>Cancel request</Button>
                        )}
                    </section>
                )}

                {isInteractivePrism && !prismReady && (
                    <section className="space-y-2 p-4">
                        <h3 className="font-semibold">Select two points on the map</h3>
                        <PrismAnchorRow slot="A" anchor={anchorA} active={!anchorA} onClear={() => dispatch(clearSelectedAnchor('A'))} />
                        <PrismAnchorRow slot="B" anchor={anchorB} active={!!anchorA && !anchorB} onClear={() => dispatch(clearSelectedAnchor('B'))} />
                    </section>
                )}

                {analysisResult?.success && (
                    <section className="space-y-4 p-4">
                        {noHotspots ? (
                            <h3 role="status" className="flex items-center gap-2 font-semibold text-warning">
                                <AlertTriangle className="size-4" /> No 3D hotspots in this area
                            </h3>
                        ) : <h3 role="status" className="flex items-center gap-2 font-semibold text-success">
                            <CheckCircle2 className="size-4" /> Analysis completed successfully
                        </h3>}
                        {toolOptions.focusId && <p className="break-words text-label font-medium">
                            Selected ID · {toolOptions.userIdField} = {toolOptions.focusId}
                        </p>}
                        <dl className="grid grid-cols-2 gap-3">
                            <div>
                                <dt className="text-xs text-muted-foreground">Features generated</dt>
                                <dd className="text-metric font-semibold text-foreground">{analysisResult.metadata.featureCount.toLocaleString()}</dd>
                            </div>
                            <div>
                                <dt className="text-xs text-muted-foreground">Processing time</dt>
                                <dd className="text-metric font-semibold text-foreground">{analysisResult.metadata.executionTime.toLocaleString()} <span className="text-label">ms</span></dd>
                            </div>
                        </dl>
                        <p className="text-xs text-muted-foreground">
                            Completed at <time dateTime={analysisResult.metadata.timestamp}>{new Date(analysisResult.metadata.timestamp).toLocaleTimeString()}</time> local time
                        </p>
                        {warnings.length > 0 && (
                            <div className="rounded-md bg-warning-surface p-3 text-warning">
                                <h4 className="flex items-center gap-2 font-semibold"><AlertTriangle className="size-4" /> Warnings</h4>
                                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs">
                                    {warnings.map((warning, i) => <li key={i}>{warning}</li>)}
                                </ul>
                            </div>
                        )}
                    </section>
                )}

                {analysisResult?.runMeta?.stkde && (
                    <StkdeResults report={analysisResult.runMeta.stkde} outputs={analysisResult.outputs}
                        onMap={!!resultView && !noHotspots} />
                )}
                {analysisResult?.runMeta?.dynamicExposure && (
                    <CubeExposureReport report={analysisResult.runMeta.dynamicExposure} />
                )}
                {segments && (
                    <div className="px-4">
                        <PolygonExposure key={analysisResult?.metadata.timestamp} source={{ kind: 'path', segments }} />
                    </div>
                )}
                {analysisResult?.runMeta?.trajectoryQuality && (
                    <section className="p-4">
                        <QualityReport report={analysisResult.runMeta.trajectoryQuality} />
                    </section>
                )}
                {(analysisResult?.runMeta?.trajectoryQuality?.people.length ?? 0) > 1 && <GroupAnalysisGuide />}

                {mapActionChoice === 'pending' && (
                    <section className="space-y-3 bg-sidebar p-4">
                        <h3 className="font-semibold">How should the result appear?</h3>
                        <p className="text-label">Append to keep current layers. Overwriting removes them from the map.</p>
                        <div className="grid gap-2">
                            <Button onClick={() => setMapActionChoice('append')}><Plus /> Append to existing map</Button>
                            <Button variant="outline" onClick={() => setMapActionChoice('overwrite')}><RotateCcw /> Overwrite previous map</Button>
                        </div>
                    </section>
                )}

                {analysisResult && !analysisResult.success && (
                    <section className="space-y-3 p-4">
                        <div role="alert" className="space-y-2 rounded-md bg-danger-surface p-3 text-destructive">
                            <h3 className="flex items-center gap-2 font-semibold"><AlertTriangle className="size-4" /> Analysis failed</h3>
                            <p className="text-label">{analysisResult.error || 'The analysis returned no result.'}</p>
                        </div>
                        <p className="text-label">Check the dataset, datetime column and parameters. Existing map layers are unchanged.</p>
                        <Button onClick={edit}>Edit configuration</Button>
                    </section>
                )}

                {analysisResult?.success && (
                    <section className="space-y-2 p-4">
                        <h3 className="font-semibold">Output datasets ({analysisResult.outputs.length})</h3>
                        {analysisResult.outputs.map((output, i) => (
                            <div key={i} className="flex items-center justify-between gap-2 text-label">
                                <span>{analysisResult.toolId !== 'stkde' ? 'GeoJSON ' + (i + 1)
                                    : STKDE_BANDS[i]?.label ?? (output.features[0]?.properties?.ground_projection
                                        ? 'All-time density' : 'Trajectory')}</span>
                                <span className="tabular-nums text-muted-foreground">{output.features.length.toLocaleString()} features</span>
                            </div>
                        ))}
                        <div className="flex flex-wrap gap-2 pt-2">
                            {resultView && <Button size="sm" variant="outline" onClick={() => dispatch(setViewState(resultView))}>
                                <LocateFixed /> Locate
                            </Button>}
                            <Button size="sm" variant="outline" disabled={!analysisResult.outputs.some(o => o.features.length)}
                                onClick={handleExportGeoJSON}><Download /> Export GeoJSON</Button>
                            {selectedTool && <SavePresetButtons toolId={selectedTool.id} getSettings={() => {
                                const schema = selectedTool.getOptionSchema();
                                const preferences = capturePreferences(
                                    schema, toolOptions, fieldMapping?.time ?? '', source, dataSourcesById,
                                );
                                return captureToolPreset(schema, toolOptions, preferences);
                            }} />}
                        </div>
                    </section>
                )}

                {(hasConfig || source) && (
                    <details open={!analysisResult?.success} className="p-4">
                        <summary className="font-semibold">Configuration</summary>
                        {source && <p className="mt-3 text-label text-muted-foreground">{source.name}</p>}
                        {hasFieldMapping && (
                            <dl className="mt-3 space-y-2">
                                {Object.entries(fieldMapping ?? {}).map(([key, value]) => value && (
                                    <div key={key} className="flex justify-between gap-3 text-label">
                                        <dt className="capitalize">{key} column</dt><dd className="text-right font-medium">{value}</dd>
                                    </div>
                                ))}
                            </dl>
                        )}
                        {groupedConfigOptions.map(({ group, items }) => (
                            <div key={group} className="mt-4">
                                <h4 className="mb-2 font-semibold">{group}</h4>
                                <dl className="space-y-2">
                                    {items.map(({ key, label, value }) => (
                                        <div key={key} className="flex justify-between gap-3 text-label">
                                            <dt>{label}</dt><dd className="text-right font-medium">{typeof value === 'boolean' ? 'Yes' : String(value)}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </div>
                        ))}
                    </details>
                )}
            </div>
            {!isAnalyzing && (
                <div className="panel-actions justify-end">
                    {analysisResult?.success && <Button variant="ghost" onClick={edit}>Edit settings</Button>}
                    <Button variant={mapActionChoice === 'pending' || !analysisResult?.success ? 'outline' : 'default'}
                        onClick={handleNewAnalysis}>New Analysis</Button>
                </div>
            )}
            {(mapActionChoice === 'append' || mapActionChoice === 'overwrite') && (
                <DeckAdapter result={analysisResult} appendMode={mapActionChoice === 'append'} onVisualizationComplete={setResultView} />
            )}
        </>
    );
};

export default VisualizationStep;
