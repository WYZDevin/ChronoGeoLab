/// <reference lib="webworker" />
import type { HTMLExportJob } from './snapshot';

self.onmessage = ({ data }: MessageEvent<HTMLExportJob>) => {
  const { jobId, snapshot, basemap, overlay, script, css } = data;
  // In a script data block the HTML parser still recognizes a closing tag.
  // Escaping every '<' keeps arbitrary feature attributes inside the JSON.
  const json = JSON.stringify(snapshot).replace(/</g, '\\u003c');
  const readImage = (blob: Blob) => new FileReaderSync().readAsDataURL(blob);
  const blob = new Blob([
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>ChronoGeoLab map</title><style>', css, '</style></head><body>',
    '<div id="root"></div><div hidden>',
    basemap ? '<img id="saved-basemap" alt="" src="' + readImage(basemap) + '">' : '',
    '<img id="saved-overlay" alt="" src="', readImage(overlay), '"></div>',
    '<script type="application/json" id="map-data">', json, '</script>',
    '<script>', script.replace(/<\/script/gi, '<\\/script'), '</script></body></html>',
  ], { type: 'text/html;charset=utf-8' });
  self.postMessage({ jobId, blob });
};
