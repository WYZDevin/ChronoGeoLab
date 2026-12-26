import type { AppDispatch, RootState } from './store';
import { clearAnchors } from './map-slice';
import { createSelector, createSlice, PayloadAction } from '@reduxjs/toolkit';
import type { PrismView } from '@/interfaces/prism';
import type { FeatureCollection } from '@/interfaces/data-interfaces';
import type { PrismAnchorPair, PrismAnchorSlot, SelectedAnchor } from '@/interfaces/map-types';
import {
  anchorFields, budgetMilliseconds, hasAnchorTime, pointFromFields, recordedBudget, type AnchorFields,
} from '@/utils/prism-anchors';

export type PrismExplorerMode = 'idle' | 'selectingA' | 'selectingB' | 'ready' | 'computing';

export interface PrismParams {
  speedMode: string;
  customSpeed: number;
  timeSlices: number;
  minActivityMinutes: number;
  /**
   * Realistic-speed adjustment (road-network prism): 'off' = free-flow profile
   * speeds; 'auto' = calibrate from the GPS trajectory (fallback: time-of-day
   * congestion factor); 'manual' = multiply speeds by speedFactor.
   */
  speedAdjustment: 'off' | 'auto' | 'manual';
  /** Real speed = factor × profile speed (used when speedAdjustment='manual'). */
  speedFactor: number;
}

interface PrismExplorerState {
  mode: PrismExplorerMode;
  anchorA: SelectedAnchor | null;
  anchorB: SelectedAnchor | null;
  /** Null permits initial GPS inference. An empty string is a deliberately cleared input. */
  budgetMinutes: string | null;
  drafts: Partial<Record<PrismAnchorSlot, AnchorFields>>;
  roadBoundary: FeatureCollection | null;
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
  budgetMinutes: null,
  drafts: {},
  roadBoundary: null,
  view: DEFAULT_PRISM_VIEW,
  presetId: null,
  params: {
    speedMode: 'walking',
    customSpeed: 5,
    timeSlices: 15,
    minActivityMinutes: 0,
    speedAdjustment: 'off',
    speedFactor: 0.7,
  },
  ownedDatasetIds: [],
  ownedLayerIds: [],
};

function nextPoint(state: PrismExplorerState): PrismExplorerMode {
  return !state.anchorA ? 'selectingA' : !state.anchorB ? 'selectingB' : 'ready';
}

function updateArrival(state: PrismExplorerState) {
  const { anchorA: a, anchorB: b, budgetMinutes } = state;
  if (!b) return;
  if (budgetMinutes === null) {
    if (!a || state.drafts.A || state.drafts.B || !hasAnchorTime(a) || !hasAnchorTime(b)) return;
    // Preserve recorded instants and order a pair of trajectory picks once.
    if (b.timestamp < a.timestamp) {
      [state.anchorA, state.anchorB] = [b, a];
    }
    state.budgetMinutes = recordedBudget(a, b);
    return;
  }
  const duration = budgetMilliseconds(budgetMinutes);
  const end = a && hasAnchorTime(a) && duration !== null ? a.timestamp + duration : null;
  if (b.timestamp !== (end ?? 0) || !!b.manualTime !== (end !== null)) {
    state.anchorB = { ...b, timestamp: end ?? 0, manualTime: end !== null };
  }
}

function resetRecordedBudget(state: PrismExplorerState) {
  // A replacement GPS fix supplies a new interval. Keep any manually set budget.
  const { anchorA, anchorB, drafts } = state;
  if (anchorA && anchorB && !drafts.A && !drafts.B && !anchorB.manualTime && hasAnchorTime(anchorB)) {
    state.budgetMinutes = null;
  }
}

function startPair(state: PrismExplorerState, pair: PrismAnchorPair) {
  [state.anchorA, state.anchorB] = pair;
  state.drafts = {};
  state.budgetMinutes = null;
  if (state.anchorB && !hasAnchorTime(state.anchorB)) state.drafts.B = anchorFields(state.anchorB);
  updateArrival(state);
  state.mode = nextPoint(state);
}

function placePoint(state: PrismExplorerState, slot: PrismAnchorSlot, point: SelectedAnchor) {
  const key = slot === 'A' ? 'anchorA' : 'anchorB';
  if (!hasAnchorTime(point)) {
    // A ground click supplies only the position. The budget belongs to the trip.
    const time = slot === 'A' ? state.drafts.A?.time ?? anchorFields(state.anchorA).time : '';
    const fields = { ...anchorFields(point), time };
    state.drafts[slot] = fields;
    state[key] = pointFromFields(fields, point);
  } else {
    resetRecordedBudget(state);
    delete state.drafts[slot];
    state[key] = point;
  }
  updateArrival(state);
  state.mode = nextPoint(state);
}

const prismExplorerSlice = createSlice({
  name: 'prismExplorer',
  initialState,
  reducers: {
    startExplorer(state, action: PayloadAction<PrismAnchorPair | undefined>) {
      startPair(state, action.payload ?? [null, null]);
    },

    startPlannedPrism(state, action: PayloadAction<{ params: PrismParams; anchors: PrismAnchorPair; presetId?: string }>) {
      const { params, anchors, presetId } = action.payload;
      state.params = params;
      state.presetId = presetId ?? null;
      startPair(state, anchors);
    },

    setAnchorA(state, action: PayloadAction<SelectedAnchor>) {
      placePoint(state, 'A', action.payload);
    },

    setAnchorB(state, action: PayloadAction<SelectedAnchor>) {
      placePoint(state, 'B', action.payload);
    },

    pickExplorerPoint(state, action: PayloadAction<PrismAnchorSlot>) {
      const mode = action.payload === 'A' ? 'selectingA' : 'selectingB';
      state.mode = state.mode === mode && state.anchorA && state.anchorB ? 'ready' : mode;
    },

    editExplorerPoint(state, action: PayloadAction<{ slot: PrismAnchorSlot; fields: AnchorFields }>) {
      const { slot, fields } = action.payload;
      const key = slot === 'A' ? 'anchorA' : 'anchorB';
      state.drafts[slot] = fields;
      state[key] = pointFromFields(fields, state[key]);
      updateArrival(state);
      state.mode = state[key] ? nextPoint(state) : slot === 'A' ? 'selectingA' : 'selectingB';
    },

    setTimeBudget(state, action: PayloadAction<string>) {
      state.budgetMinutes = action.payload;
      updateArrival(state);
    },

    swapAnchors(state) {
      const { anchorA: a, anchorB: b } = state;
      if (!a || !b) return;
      // Reverse the route while keeping departure and duration fixed.
      state.anchorA = { ...b, timestamp: a.timestamp, manualTime: a.manualTime };
      state.anchorB = { ...a, timestamp: b.timestamp, manualTime: b.manualTime };
      const from = state.drafts.A ?? anchorFields(a);
      const to = state.drafts.B ?? anchorFields(b);
      state.drafts = { A: { ...to, time: from.time }, B: { ...from, time: '' } };
      state.mode = 'ready';
    },

    clearExplorerAnchor(state, action: PayloadAction<PrismAnchorSlot>) {
      resetRecordedBudget(state);
      if (action.payload === 'A') state.anchorA = null;
      else state.anchorB = null;
      delete state.drafts[action.payload];
      updateArrival(state);
      state.mode = action.payload === 'A' ? 'selectingA' : 'selectingB';
    },

    pickNewAnchors(state) {
      startPair(state, [null, null]);
    },

    updateParams(state, action: PayloadAction<Partial<PrismParams>>) {
      Object.assign(state.params, action.payload);
    },

    setRoadBoundary(state, action: PayloadAction<FeatureCollection | null>) {
      state.roadBoundary = action.payload;
    },

    setPrismPreset(state, action: PayloadAction<{ id: string; params: PrismParams }>) {
      state.presetId = action.payload.id;
      state.params = action.payload.params;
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
  pickExplorerPoint,
  editExplorerPoint,
  setTimeBudget,
  swapAnchors,
  clearExplorerAnchor,
  pickNewAnchors,
  updateParams,
  setRoadBoundary,
  setPrismPreset,
  updatePrismView,
  setComputing,
  setReady,
  setOwnedIds,
  closeExplorer,
} = prismExplorerSlice.actions;

export const DEFAULT_PRISM_PARAMS = initialState.params;
export default prismExplorerSlice.reducer;

/** All entry points can continue from zero, one or two trajectory picks. */
export const openPrismExplorer = () => (dispatch: AppDispatch, getState: () => RootState) => {
  const { map, prismExplorer, pin } = getState();
  if (pin.pinMode || prismExplorer.mode !== 'idle') return;
  dispatch(startExplorer(map.selectedAnchors));
  dispatch(clearAnchors());
};

/** Reassemble the normalized collection without duplicating its coordinates in Redux. */
export const selectPrismResult = createSelector(
  [(state: RootState) => state.map.datasets[state.prismExplorer.ownedDatasetIds[0]]],
  ds => ds?.prism ? { ...ds.prism, data: ds.data } : undefined,
);
