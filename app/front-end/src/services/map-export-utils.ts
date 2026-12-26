import type { Map as Basemap } from 'maplibre-gl';
import type { MapSnapshot } from '@/html-map/snapshot';

export function captureCanvas(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not capture the map image.')), type);
  });
}

export function captureAttribution(map?: Basemap): MapSnapshot['attribution'] {
  const element = map?.getContainer().querySelector('.maplibregl-ctrl-attrib-inner');
  if (!element) return [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const parts: MapSnapshot['attribution'] = [];
  while (walker.nextNode()) {
    const text = walker.currentNode.textContent ?? '';
    const link = walker.currentNode.parentElement?.closest('a');
    // Copy public credit links. Provider-specific query strings can carry tokens.
    const href = link && /^https?:$/.test(link.protocol) && !link.search && !link.username && !link.password
      ? link.href : undefined;
    parts.push({ text, href });
  }
  return parts;
}

export function downloadMapFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
