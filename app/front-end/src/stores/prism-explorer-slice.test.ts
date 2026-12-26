import { describe, expect, it } from 'vitest';
import { anchorFields, hasAnchorTime } from '@/utils/prism-anchors';
import reducer, {
  clearExplorerAnchor, editExplorerPoint, pickNewAnchors, setAnchorA, setAnchorB,
  setTimeBudget, startExplorer, swapAnchors,
} from './prism-explorer-slice';

const a = { lat: 43.65, lng: -79.38, alt: 100, label: 'Home', timestamp: Date.UTC(2025, 5, 17, 13) };
const b = { ...a, lng: -79.37, alt: 200, label: 'Work', timestamp: a.timestamp + 600000 };

describe('Prism time budget', () => {
  it('orders recorded fixes and infers the new interval after replacing a GPS fix', () => {
    let state = reducer(undefined, startExplorer([b, a]));
    expect(state).toMatchObject({ anchorA: a, anchorB: b, budgetMinutes: '10' });
    state = reducer(state, clearExplorerAnchor('A'));
    state = reducer(state, setAnchorA({ ...a, timestamp: a.timestamp + 60000 }));
    expect(state).toMatchObject({ anchorB: b, budgetMinutes: '9' });
    state = reducer(state, setTimeBudget('20'));
    state = reducer(state, setAnchorB(b));
    expect(state.anchorB?.timestamp).toBe(a.timestamp + 21 * 60000);
    expect(b.timestamp).toBe(a.timestamp + 600000);
  });

  it('accepts a budget before coordinates and keeps the departure and budget on swap', () => {
    let state = reducer(undefined, startExplorer());
    state = reducer(state, setTimeBudget('120'));
    state = reducer(state, setAnchorB({ ...b, timestamp: 0 }));
    expect(hasAnchorTime(state.anchorB)).toBe(false);
    state = reducer(state, setAnchorA(a));
    state = reducer(state, swapAnchors());
    expect(state.anchorA).toMatchObject({ label: 'Work', alt: b.alt, timestamp: a.timestamp });
    expect(state.anchorB).toMatchObject({ label: 'Home', alt: a.alt, timestamp: a.timestamp + 7200000 });
    expect(state.budgetMinutes).toBe('120');
    expect(reducer(state, pickNewAnchors()).budgetMinutes).toBeNull();
  });

  it('updates arrival when departure changes and clears stale arrival for missing inputs', () => {
    let state = reducer(undefined, startExplorer([a, b]));
    state = reducer(state, editExplorerPoint({ slot: 'A', fields: anchorFields(b) }));
    expect(state.anchorB?.timestamp).toBe(b.timestamp + 600000);
    state = reducer(state, clearExplorerAnchor('A'));
    expect(hasAnchorTime(state.anchorB)).toBe(false);
    state = reducer(state, setAnchorA(a));
    expect(state.anchorB?.timestamp).toBe(b.timestamp);
    state = reducer(state, setTimeBudget(''));
    state = reducer(state, setAnchorB(b));
    expect(state.budgetMinutes).toBe('');
    expect(hasAnchorTime(state.anchorB)).toBe(false);
  });
});
