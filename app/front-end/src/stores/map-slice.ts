import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { MapViewState, MapState, MapDataset, DeckLayerDescriptor, SelectedAnchor, PrismAnchorSlot, AnimationMode, TrajectoryTimeWindow } from '@/interfaces/map-types';

const initialState: MapState = {
  viewState: {
    // Default view: downtown Toronto
    longitude: -79.38,
    latitude: 43.65,
    zoom: 11,
    pitch: 45,
    bearing: 0,
  },
  mapStyle: 'positron',
  datasets: {},
  layers: [],
  selectedAnchors: [null, null],
  trajectoryTimeWindow: null,
  animation: {
    isPlaying: false,
    currentProgress: 1,
    speed: 1,
    sliceCount: 0,
    mode: 'progressive',
    loop: false,
  },
};

export interface MapGroup {
  datasets: MapDataset[];
  layers: DeckLayerDescriptor[];
}

const mapSlice = createSlice({
  name: 'map',
  initialState,
  reducers: {
    setViewState(state, action: PayloadAction<Partial<MapViewState>>) {
      Object.assign(state.viewState, action.payload);
    },

    setMapStyle(state, action: PayloadAction<MapState['mapStyle']>) {
      state.mapStyle = action.payload;
    },

    // A complete group swap is one observable change. Do not clear unrelated layers.
    replaceMapGroup(state, { payload }: PayloadAction<MapGroup & {
      removeIds: string[];
      view?: MapViewState;
      animation?: MapState['animation'];
      timeWindow?: TrajectoryTimeWindow | null;
    }>) {
      const removed = new Set(payload.removeIds);
      for (const id of removed) delete state.datasets[id];
      state.layers = state.layers.filter(l => !removed.has(l.datasetId));
      for (const ds of payload.datasets) state.datasets[ds.id] = ds;
      state.layers.push(...payload.layers);
      if (payload.view) state.viewState = payload.view;
      if (payload.animation) state.animation = payload.animation;
      if (payload.timeWindow !== undefined) state.trajectoryTimeWindow = payload.timeWindow;
    },

    addDatasets(state, action: PayloadAction<MapDataset[]>) {
      for (const ds of action.payload) {
        state.datasets[ds.id] = ds;
      }
    },

    removeDataset(state, action: PayloadAction<string>) {
      delete state.datasets[action.payload];
      state.layers = state.layers.filter(l => l.datasetId !== action.payload);
      if (state.trajectoryTimeWindow?.groupId === action.payload) {
        state.trajectoryTimeWindow = null;
      }
    },

    setLayers(state, action: PayloadAction<DeckLayerDescriptor[]>) {
      state.layers = action.payload;
    },

    addLayers(state, action: PayloadAction<DeckLayerDescriptor[]>) {
      state.layers.push(...action.payload);
    },

    updateLayer(state, action: PayloadAction<{ id: string; changes: Partial<DeckLayerDescriptor> }>) {
      const layer = state.layers.find(l => l.id === action.payload.id);
      if (layer) {
        Object.assign(layer, action.payload.changes);
      }
    },

    toggleTrajectoryUser(state, action: PayloadAction<{ groupId: string; userId: string }>) {
      const { groupId, userId } = action.payload;
      const layers = state.layers.filter(layer => layer.trajectoryGroupId === groupId);
      const hiddenUserIds = layers[0]?.hiddenUserIds ?? [];
      const next = hiddenUserIds.includes(userId)
        ? hiddenUserIds.filter(id => id !== userId)
        : [...hiddenUserIds, userId];
      for (const layer of layers) layer.hiddenUserIds = next;
    },

    removeLayers(state, action: PayloadAction<string[]>) {
      const ids = new Set(action.payload);
      state.layers = state.layers.filter(l => !ids.has(l.id));
    },

    clearAll(state) {
      state.datasets = {};
      state.layers = [];
      state.selectedAnchors = [null, null];
      state.trajectoryTimeWindow = null;
      state.animation = { isPlaying: false, currentProgress: 1, speed: 1, sliceCount: 0, mode: 'progressive', loop: false };
    },

    pushAnchor(state, action: PayloadAction<SelectedAnchor>) {
      const [anchorA, anchorB] = state.selectedAnchors;
      if (!anchorA) state.selectedAnchors[0] = action.payload;
      else if (!anchorB) state.selectedAnchors[1] = action.payload;
      else state.selectedAnchors = [action.payload, null];
    },

    setAnchors(state, action: PayloadAction<SelectedAnchor[]>) {
      state.selectedAnchors = [action.payload[0] ?? null, action.payload[1] ?? null];
    },

    clearSelectedAnchor(state, action: PayloadAction<PrismAnchorSlot>) {
      state.selectedAnchors[action.payload === 'A' ? 0 : 1] = null;
    },

    clearAnchors(state) {
      state.selectedAnchors = [null, null];
    },

    // Animation reducers
    setTrajectoryTimeWindow(state, action: PayloadAction<TrajectoryTimeWindow | null>) {
      state.trajectoryTimeWindow = action.payload;
      state.animation.isPlaying = false;
      state.animation.currentProgress = 1;
    },

    setAnimationPlaying(state, action: PayloadAction<boolean>) {
      state.animation.isPlaying = action.payload;
    },

    setAnimationProgress(state, action: PayloadAction<number>) {
      state.animation.currentProgress = Math.max(0, Math.min(1, action.payload));
    },

    setAnimationSpeed(state, action: PayloadAction<number>) {
      state.animation.speed = action.payload;
    },

    setSliceCount(state, action: PayloadAction<number>) {
      state.animation.sliceCount = Math.max(0, action.payload);
    },

    setAnimationMode(state, action: PayloadAction<AnimationMode>) {
      state.animation.mode = action.payload;
    },

    setAnimationLoop(state, action: PayloadAction<boolean>) {
      state.animation.loop = action.payload;
    },

    resetAnimation(state) {
      state.animation.isPlaying = false;
      state.animation.currentProgress = 1;
      state.animation.speed = 1;
      state.animation.sliceCount = 0;
      state.animation.mode = 'progressive';
      state.animation.loop = false;
    },
  },
});

export const {
  replaceMapGroup,
  setViewState,
  setMapStyle,
  addDatasets,
  removeDataset,
  setLayers,
  addLayers,
  updateLayer,
  toggleTrajectoryUser,
  removeLayers,
  clearAll,
  pushAnchor,
  setAnchors,
  clearSelectedAnchor,
  clearAnchors,
  setAnimationPlaying,
  setTrajectoryTimeWindow,
  setAnimationProgress,
  setAnimationSpeed,
  setSliceCount,
  setAnimationMode,
  setAnimationLoop,
  resetAnimation,
} = mapSlice.actions;

export default mapSlice.reducer;
