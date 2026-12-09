import { useMemo, useRef } from 'react';
import { useAppDispatch, useAppSelector } from '@/stores/store';
import { removeDataset, setTrajectoryTimeWindow, setViewState } from '@/stores/map-slice';
import { setAnimationPlaying, setAnimationProgress, setAnimationSpeed, setAnimationMode, setAnimationLoop } from '@/stores/map-slice';
import { updateSettings } from '@/stores/settings-slice';
import { togglePinMode, clearPins } from '@/stores/pin-slice';
import { closeExplorer } from '@/stores/prism-explorer-slice';
import { Plus, Minus, Compass, Sun, Moon, Globe, Play, Pause, RotateCcw, Repeat, Layers, AlignStartVertical, MapPin, X } from 'lucide-react';
import type { AnimationMode } from '@/interfaces/map-types';
import { formatAlignedTime } from '@/utils/axes-utils';
import { getTrajectoryTimeRange } from '@/services/trajectory-time-window';
import { MapLegend } from './map-legend';
import { IconButton } from './ui/icon-button';
import { Button } from './ui/button';
import { TrajectoryTimeWindowControls } from './trajectory-time-window-controls';

const SPEED_OPTIONS = [0.25, 0.5, 1, 2, 4, 8] as const;

export function MapControls({ width }: { width: number }) {
  const dispatch = useAppDispatch();
  const viewState = useAppSelector(s => s.map.viewState);
  const mapStyle = useAppSelector(s => s.settings.defaultMapStyle);
  const animation = useAppSelector(s => s.map.animation);
  const datasets = useAppSelector(s => s.map.datasets);
  const layers = useAppSelector(s => s.map.layers);
  const timeWindow = useAppSelector(s => s.map.trajectoryTimeWindow);
  const prismIds = useAppSelector(s => s.prismExplorer.ownedDatasetIds);
  const pinMode = useAppSelector(s => s.pin.pinMode);
  const pinCount = useAppSelector(s => s.pin.pins.length);

  // Toggle pin-point mode. Entering it disables the space-time prism explorer.
  const togglePins = () => {
    if (!pinMode) {
      prismIds.forEach(id => dispatch(removeDataset(id)));
      dispatch(closeExplorer());
    }
    dispatch(togglePinMode());
  };

  // Show animation controls when ANY temporal data exists (trajectories, STKDE, prism).
  // Space-Time Cube is a static 3D view, so its layers are excluded — no animation player.
  const hasTemporalData = useAppSelector(s =>
    s.map.layers.some(l =>
      !l.datasetId.startsWith('space-time-cube') &&
      ((l.type === 'line' && l.config?.segmentData) ||
        l.config?.animateByTime === true)
    ),
  );

  // Derive min/max timestamps from all datasets
  const timeRange = useMemo(() => {
    let minT = Infinity;
    let maxT = -Infinity;
    let aligned = true;
    let alignedStart = Infinity;
    for (const ds of Object.values(datasets)) {
      // Analytical prisms have their own slice controls and timeline.
      if (ds.prism) continue;
      for (const f of ds.data.features) {
        const t = f.properties?._timestamp as number | undefined;
        if (typeof t === 'number' && isFinite(t)) {
          const elapsed = f.properties?._elapsed_ms;
          if (typeof elapsed === 'number' && Number.isFinite(elapsed)) {
            const start = t - elapsed;
            if (alignedStart !== Infinity && alignedStart !== start) aligned = false;
            alignedStart = start;
          } else {
            aligned = false;
          }
          if (t < minT) minT = t;
          if (t > maxT) maxT = t;
        }
      }
    }
    if (!isFinite(minT) || !isFinite(maxT)) return null;
    return { min: aligned ? alignedStart : minT, max: maxT, aligned };
  }, [datasets]);

  const timelines = useMemo(() => layers.flatMap(layer => {
    if (layer.datasetId !== layer.trajectoryGroupId) return [];
    const dataset = datasets[layer.datasetId];
    const range = dataset ? getTrajectoryTimeRange(dataset) : null;
    return range && range.endMs > range.startMs ? [{ groupId: dataset.id, range }] : [];
  }), [datasets, layers]);
  const windowRange = timeWindow
    ? timelines.find(timeline => timeline.groupId === timeWindow.groupId)?.range
    : undefined;
  const playbackRange = timeWindow && windowRange
    ? { min: timeWindow.startMs, max: timeWindow.endMs, aligned: windowRange.aligned, origin: windowRange.startMs }
    : timeRange && { ...timeRange, origin: timeRange.min };
  const formatPlaybackTime = (ms: number) => playbackRange?.aligned
    ? formatAlignedTime(ms - playbackRange.origin)
    : timeWindow ? new Date(ms).toISOString().replace('T', ' ').replace('Z', ' UTC') : formatTimestamp(ms);

  const slices = timeWindow ? 0 : animation.sliceCount;
  const sliderStep = slices > 0 ? 1 / slices : 0.002;

  // Current slice index (1-based)
  const currentSlice = slices > 0
    ? Math.min(slices, Math.max(1, Math.ceil(animation.currentProgress * slices)))
    : 0;

  const zoomIn = () => dispatch(setViewState({ zoom: Math.min(viewState.zoom + 1, 20) }));
  const zoomOut = () => dispatch(setViewState({ zoom: Math.max(viewState.zoom - 1, 0) }));
  const lastPitch = useRef(45);
  const setPerspective = (flat: boolean) => {
    if (viewState.pitch > 0) lastPitch.current = viewState.pitch;
    dispatch(setViewState({ pitch: flat ? 0 : lastPitch.current }));
  };
  const resetBearing = () => {
    if (viewState.pitch > 0) lastPitch.current = viewState.pitch;
    dispatch(setViewState({ bearing: 0, pitch: 0 }));
  };

  const cycleStyle = () => {
    const order: ('light' | 'dark' | 'satellite')[] = ['light', 'dark', 'satellite'];
    const next = order[(order.indexOf(mapStyle) + 1) % order.length];
    dispatch(updateSettings({ defaultMapStyle: next }));
  };

  const togglePlay = () => {
    if (animation.isPlaying) {
      dispatch(setAnimationPlaying(false));
    } else {
      if (animation.currentProgress >= 1) {
        dispatch(setAnimationProgress(0));
      }
      dispatch(setAnimationPlaying(true));
    }
  };

  const resetAnim = () => {
    dispatch(setAnimationPlaying(false));
    dispatch(setAnimationProgress(1));
  };

  const toggleMode = () => {
    const next: AnimationMode = animation.mode === 'progressive' ? 'window' : 'progressive';
    dispatch(setAnimationMode(next));
  };

  const toggleLoop = () => {
    dispatch(setAnimationLoop(!animation.loop));
  };

  // Current time label derived from progress + time range
  const currentTimeLabel = playbackRange
    ? formatPlaybackTime(playbackRange.min + animation.currentProgress * (playbackRange.max - playbackRange.min))
    : null;

  // Slice label — generic, not "Hour"
  const sliceLabel = slices > 0
    ? `Slice ${currentSlice} of ${slices}`
    : null;

  const styleIcon = mapStyle === 'dark'
    ? <Moon className="w-4 h-4" />
    : mapStyle === 'satellite'
      ? <Globe className="w-4 h-4" />
      : <Sun className="w-4 h-4" />;

  const compact = hasTemporalData && width < 720;
  const sliceMode = animation.mode === 'window';
  const pinHelp = pinMode
    ? 'Turn off pin mode to use Prism Explorer'
    : 'Pin mode: drop pins on features';

  return (
    <>
      <div role="group" aria-label="Map navigation" className="absolute top-4 left-4 z-10 flex flex-col gap-2">
        <div className="map-surface flex flex-col divide-y [&_svg]:size-[18px]">
          <IconButton onClick={zoomIn} title="Zoom in"><Plus /></IconButton>
          <IconButton onClick={zoomOut} title="Zoom out"><Minus /></IconButton>
          <IconButton onClick={resetBearing} title="Reset bearing & pitch">
            <Compass style={{ transform: `rotate(${-viewState.bearing}deg)` }} />
          </IconButton>
        </div>
        <div className="map-surface flex flex-col [&_svg]:size-[18px]">
          <IconButton onClick={togglePins} title={pinHelp} aria-label="Pin mode" aria-pressed={pinMode}
            className="aria-pressed:bg-accent aria-pressed:text-primary-hover aria-pressed:ring-1 aria-pressed:ring-primary">
            <MapPin />
          </IconButton>
          {pinCount > 0 && <IconButton onClick={() => dispatch(clearPins())}
            title={`Clear ${pinCount} pin${pinCount > 1 ? 's' : ''}`}><X /></IconButton>}
        </div>
      </div>
      {pinMode && <div role="status" className="map-surface pointer-events-none absolute top-4 left-16 z-10 max-w-60 p-2 text-xs">
        Click to place or remove pins. Turn off pin mode to use Prism Explorer.
      </div>}

      <div className="absolute top-4 right-4 z-10 flex gap-2">
        <Button variant="ghost" className="map-surface gap-2 text-label capitalize" onClick={cycleStyle}
          title={`Map style: ${mapStyle}`} aria-label={`Change basemap. Current style: ${mapStyle}`}>
          {styleIcon}{mapStyle}
        </Button>
        <div className="map-surface flex items-center gap-0.5 p-0.5" role="group" aria-label="Perspective">
          {['2D', '3D'].map(mode => (
            <button key={mode} type="button" aria-pressed={(viewState.pitch === 0) === (mode === '2D')}
              onClick={() => setPerspective(mode === '2D')}
              className="h-8 rounded-md px-3 text-label font-semibold hover:bg-muted aria-pressed:bg-accent aria-pressed:text-primary-hover aria-pressed:ring-1 aria-pressed:ring-primary/40 aria-pressed:ring-inset">
              {mode}
            </button>
          ))}
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-4 bottom-9 z-10 flex items-end justify-between gap-3 [&>*]:pointer-events-auto">
        <MapLegend compact={compact} />
        {hasTemporalData && (
          <section aria-label="Time player" className="map-surface max-h-[min(54dvh,440px)] min-w-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 py-2 tabular-nums max-w-[500px]">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <strong className="text-label text-foreground">{currentTimeLabel}</strong>
              <div className="flex items-center gap-2 text-xs">
                {sliceLabel && <span>{sliceLabel}</span>}
                <span className="rounded-sm bg-accent px-1.5 py-0.5 font-medium text-primary-hover">{sliceMode ? 'Slice' : 'Cumulative'}</span>
              </div>
            </div>
            {playbackRange && (
              <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                <span>{formatPlaybackTime(playbackRange.min)}</span>
                <span className="text-right">{formatPlaybackTime(playbackRange.max)}</span>
              </div>
            )}
            <div className="flex items-center gap-1">
              <IconButton onClick={togglePlay} title={animation.isPlaying ? 'Pause' : 'Play'} variant="default" className="size-8">
                {animation.isPlaying ? <Pause /> : <Play />}
              </IconButton>
              <input type="range" min={0} max={1} step={sliderStep} value={animation.currentProgress}
                aria-label="Playback time" aria-valuetext={currentTimeLabel ?? sliceLabel ?? undefined}
                onChange={e => {
                  dispatch(setAnimationPlaying(false));
                  dispatch(setAnimationProgress(e.target.valueAsNumber));
                }}
                className="mx-1 h-8 min-w-0 flex-1 cursor-pointer"
                title={sliceLabel ?? `Progress: ${Math.round(animation.currentProgress * 100)}%`} />
              <IconButton onClick={toggleMode} aria-pressed={sliceMode} aria-label="Slice mode"
                title={sliceMode ? 'Slice mode — switch to Cumulative mode' : 'Cumulative mode — switch to Slice mode'}
                className="size-8 aria-pressed:bg-accent aria-pressed:text-primary-hover">
                {sliceMode ? <Layers /> : <AlignStartVertical />}
              </IconButton>
              <IconButton onClick={toggleLoop} aria-pressed={animation.loop} aria-label="Loop playback"
                title={animation.loop ? 'Loop on — click to disable' : 'Loop off — click to enable'}
                className="size-8 aria-pressed:bg-accent aria-pressed:text-primary-hover"><Repeat /></IconButton>
              <IconButton onClick={resetAnim} title={timeWindow ? 'Reset (show time window)' : 'Reset (show all)'}
                className="size-8"><RotateCcw /></IconButton>
            </div>
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Playback speed">
              <span className="mr-1 text-xs text-muted-foreground">Speed</span>
              {SPEED_OPTIONS.map(speed => (
                <button key={speed} type="button" aria-pressed={animation.speed === speed}
                  onClick={() => dispatch(setAnimationSpeed(speed))}
                  className="h-8 min-w-8 rounded-md px-2 text-xs font-medium hover:bg-muted aria-pressed:bg-primary aria-pressed:text-primary-foreground">
                  {speed}x
                </button>
              ))}
            </div>
            {timelines.length > 0 && (
              <TrajectoryTimeWindowControls timelines={timelines} active={timeWindow}
                onChange={window => dispatch(setTrajectoryTimeWindow(window))} />
            )}
          </section>
        )}
      </div>
    </>
  );
}

/**
 * Format a timestamp for display — always includes year.
 */
function formatTimestamp(ms: number): string {
  const date = new Date(ms);
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZoneName: 'short',
  });
}
