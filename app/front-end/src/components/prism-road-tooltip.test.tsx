import { render, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { prismDateAndZone } from '@/utils/prism-time';
import { PrismRoadTooltip } from './prism-road-tooltip';

describe('road endpoint time windows', () => {
  it('shows each endpoint’s available seconds from the unrounded arrival and departure', () => {
    const originMs = new Date(2025, 0, 15, 14, 40).getTime();
    const tooltip = render(<PrismRoadTooltip originMs={originMs} roadWindow={[25.1, 848.85, 21.4, 845.25, 225465]} />);
    expect(tooltip.getByRole('table', { name: /Road segment 225465/ })).toBeInTheDocument();
    const cells = (end: string) => within(tooltip.getByRole('row', { name: new RegExp('^' + end) }))
      .getAllByRole('cell').map(cell => cell.textContent);
    expect(cells('First')).toEqual(['14:40:25', '14:54:08', '823.75 s']);
    expect(cells('Last')).toEqual(['14:40:21', '14:54:05', '823.85 s']);
  });

  it('keeps the local date and zone with each time when an access window spans midnight', () => {
    const originMs = new Date(2025, 0, 15, 23, 59).getTime();
    const tooltip = render(<PrismRoadTooltip originMs={originMs} roadWindow={[30, 90, 20, 80, -1]} />);
    expect(tooltip.getByRole('table', { name: 'Anchor access' })).toBeInTheDocument();
    const row = tooltip.getByRole('row', { name: /^First/ });
    const [arrival, departure] = row.querySelectorAll('time');
    expect(arrival).toHaveTextContent(prismDateAndZone.format(originMs));
    expect(departure).toHaveTextContent(prismDateAndZone.format(originMs + 90000));
    expect(departure.dateTime).toBe(new Date(originMs + 90000).toISOString());
  });
});
