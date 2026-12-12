import type { RootState } from './store';
import { createSelector, createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { PrismView } from '@/interfaces/prism';
import type { PrismAnchorPair, PrismAnchorSlot, SelectedAnchor } from '@/interfaces/map-types';

export type PrismExplorerMode = 'idle' | 'selectingA' | 'selectingB' | 'ready' | 'computing';

export interface PrismParams {
  prismMode: string;
  speedMode: string;
  customSpeed: number;
  durationMinutes: number;
  bufferMeters: number;
  timeSlices: number;
  showPPA: boolean;
  showAxes: boolean;
  timeBreaks: string;
  roadNetworkDatasetId: string;
  h3Resolution: number;
  minActivityMinutes: number;
  /**
   * Realistic-speed adjustment (road-network prism): 'off' = free-flow profile
   * speeds; 'auto' = calibrate from the GPS trajectory (fallback: time-of-day
   * congestion factor); 'manual' = multiply speeds by speedFactor.
   */
  speedAdjustment: 'off' | 'auto' | 'manual';
  /** Real speed = factor × profile speed (used when speedAdjustment='manual'). */
  speedFactor: number;
  /**
   * Optional total-time-budget override (minutes) for the road-network prism.
   * When set, it replaces the default T = t_B − t_A derived from the two
   * anchor timestamps.
   */
  totalBudgetMinutes: number;
}

interface PrismExplorerState {
  mode: PrismExplorerMode;
  anchorA: SelectedAnchor | null;
  anchorB: SelectedAnchor | null;
  params: PrismParams;
  presetId: string | null;
  view: PrismView;
  /** Dataset/layer IDs owned by the explorer — removed on recompute or close */
  ownedDatasetIds: string[];
  ownedLayerIds: string[];
}

export const DEFAULT_PRISM_VIEW: PrismView = {
  mode: 'continuous', slice: 0, focus: false, scale: 1, trajectory: true, roadDetail: 'auto',
};

const initialState: PrismExplorerState = {
  mode: 'idle',
  anchorA: null,
  anchorB: null,
  view: DEFAULT_PRISM_VIEW,
  presetId: null,
  params: {
    prismMode: 'classic',
    speedMode: 'walking',
    customSpeed: 5,
    durationMinutes: 45,
    bufferMeters: 100,
    timeSlices: 15,
    showPPA: true,
    showAxes: true,
    timeBreaks: 'auto',
    roadNetworkDatasetId: '',
    h3Resolution: 9,
    minActivityMinutes: 0,
    speedAdjustment: 'off',
    speedFactor: 0.7,
    totalBudgetMinutes: 30,
  },
  ownedDatasetIds: [],
  ownedLayerIds: [],
};

const prismExplorerSlice = createSlice({
  name: 'prismExplorer',
  initialState,
  reducers: {
    startExplorer(state) {
      state.mode = 'selectingA';
      state.anchorA = null;
      state.anchorB = null;
    },

    startPlannedPrism(state, action: PayloadAction<{ params: Partial<PrismParams>; anchors: PrismAnchorPair; presetId?: string }>) {
      const { params, anchors: [a, b], presetId } = action.payload;
      state.params = { ...initialState.params, ...params, prismMode: 'network-hull' };
      state.presetId = presetId ?? null;
      state.anchorA = a;
      state.anchorB = b;
      state.mode = a ? (b ? 'ready' : 'selectingB') : 'selectingA';
    },

    setAnchorA(state, action: PayloadAction<SelectedAnchor>) {
      state.anchorA = action.payload;
      state.mode = state.anchorB ? 'ready' : 'selectingB';
    },

    setAnchorB(state, action: PayloadAction<SelectedAnchor>) {
      state.anchorB = action.payload;
      state.mode = state.anchorA ? 'ready' : 'selectingA';
    },

    swapAnchors(state) {
      const tmp = state.anchorA;
      state.anchorA = state.anchorB;
      state.anchorB = tmp;
    },

    clearExplorerAnchor(state, action: PayloadAction<PrismAnchorSlot>) {
      if (action.payload === 'A') state.anchorA = null;
      else state.anchorB = null;
      state.mode = state.anchorA ? 'selectingB' : 'selectingA';
    },

    pickNewAnchors(state) {
      state.anchorA = null;
      state.anchorB = null;
      state.mode = 'selectingA';
    },

    updateParams(state, action: PayloadAction<Partial<PrismParams>>) {
      Object.assign(state.params, action.payload);
    },

    setPrismPreset(state, action: PayloadAction<{ id: string; params: Partial<PrismParams> }>) {
      state.presetId = action.payload.id;
      Object.assign(state.params, action.payload.params);
    },

    updatePrismView(state, action: PayloadAction<Partial<PrismView>>) {
      Object.assign(state.view, action.payload);
    },

    setComputing(state) {
      state.view = initialState.view;
      state.mode = 'computing';
    },

    setReady(state) {
      state.mode = 'ready';
    },

    setOwnedIds(state, action: PayloadAction<{ datasetIds: string[]; layerIds: string[] }>) {
      state.ownedDatasetIds = action.payload.datasetIds;
      state.ownedLayerIds = action.payload.layerIds;
    },

    closeExplorer() {
      return initialState;
    },
  },
});

export const {
  startExplorer,
  startPlannedPrism,
  setAnchorA,
  setAnchorB,
  swapAnchors,
  clearExplorerAnchor,
  pickNewAnchors,
  updateParams,
  setPrismPreset,
  updatePrismView,
  setComputing,
  setReady,
  setOwnedIds,
  closeExplorer,
} = prismExplorerSlice.actions;

export const DEFAULT_PRISM_PARAMS = initialState.params;
export default prismExplorerSlice.reducer;

/** Reassemble the normalized collection without duplicating its coordinates in Redux. */
export const selectPrismResult = createSelector(
  [(state: RootState) => state.map.datasets[state.prismExplorer.ownedDatasetIds[0]]],
  ds => ds?.prism ? { ...ds.prism, data: ds.data } : undefined,
);
