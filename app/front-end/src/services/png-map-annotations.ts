import type { Viewport } from '@deck.gl/core';
import { distance } from '@turf/turf';
import type { MapScene } from '@/html-map/snapshot';
import { projectAnchorMarkers } from '@/utils/anchor-markers';
import { isColorRange, layerSymbol, legendRange, rgbaToCss, trajectoryUsers, type LegendSymbol } from '@/utils/legend';

type Row = { label: string; symbol: LegendSymbol };
const ink = '#172333';
const paper = 'rgba(255,255,255,0.94)';

function legendRows(scene: MapScene) {
  const rows: Row[] = [];
  const userRows: Row[] = [];
  const groups = new Set<string>();
  for (const layer of scene.layers.filter(layer => layer.isVisible)) {
    const dataset = scene.datasets[layer.datasetId];
    const range = isColorRange(layer.config.colorRange) ? legendRange(layer) : '';
    rows.push({ label: range ? `${layer.label} · ${range}` : layer.label, symbol: layerSymbol(layer, dataset) });
    if (layer.type === 'line' && layer.trajectoryGroupId && !groups.has(layer.trajectoryGroupId)) {
      groups.add(layer.trajectoryGroupId);
      const hidden = new Set(layer.hiddenUserIds);
      const users = trajectoryUsers(dataset, rgbaToCss(layer.color, ink)).filter(user => !hidden.has(user.id));
      for (const user of users) userRows.push({ label: user.id, symbol: { shape: 'line', colors: [user.color] } });
    }
  }
  if (scene.researchAreaVisible && scene.researchArea?.features.length) {
    rows.push({ label: 'Research area', symbol: { shape: 'area', colors: [scene.researchAreaEnabled ? '#10b981' : '#787878'] } });
  }
  if (scene.pins.length) rows.push({ label: 'Pins', symbol: { shape: 'point', colors: ['#10b981'] } });
  if (!scene.drawing && scene.anchors.some(Boolean)) rows.push({ label: 'Anchors', symbol: { shape: 'point', colors: ['#b91c1c', '#1d4ed8'] } });
  return rows.concat(userRows);
}

function drawLegend(ctx: CanvasRenderingContext2D, rows: Row[], width: number, bottom: number) {
  if (!rows.length || bottom < 50) return;
  const line = 18;
  const perColumn = Math.min(rows.length, Math.max(1, Math.floor((bottom * .6 - 28) / line)));
  const capacity = perColumn * Math.max(1, Math.floor((width - 32) / 140));
  if (rows.length > capacity) {
    const extra = rows.length - capacity + 1;
    rows = [...rows.slice(0, capacity - 1), { label: `+ ${extra} more`, symbol: { shape: 'area', colors: ['#e5e7eb'] } }];
  }
  const columns = Math.ceil(rows.length / perColumn);
  ctx.font = '12px system-ui, sans-serif';
  const longest = rows.reduce((max, row) => Math.max(max, ctx.measureText(row.label).width), 0);
  const colWidth = Math.min(longest + 34, (width - 32) / columns);
  const top = bottom - 29 - perColumn * line;
  ctx.fillStyle = paper;
  ctx.fillRect(10, top, columns * colWidth + 10, bottom - top);
  ctx.fillStyle = ink;
  ctx.font = '600 12px system-ui, sans-serif';
  ctx.fillText('Legend', 18, top + 17);
  ctx.font = '12px system-ui, sans-serif';
  rows.forEach(({ label, symbol }, i) => {
    const x = 18 + Math.floor(i / perColumn) * colWidth;
    const y = top + 34 + (i % perColumn) * line;
    const { colors, shape } = symbol;
    ctx.fillStyle = colors[0];
    if (colors.length > 1) {
      const gradient = ctx.createLinearGradient(x, y, x + 14, y);
      colors.forEach((color, j) => gradient.addColorStop(j / (colors.length - 1), color));
      ctx.fillStyle = gradient;
    }
    if (shape === 'text') {
      ctx.fillStyle = ink;
      ctx.fillText('T', x + 2, y);
    } else if (shape === 'point') {
      ctx.beginPath();
      ctx.arc(x + 7, y - 4, 5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(x, y - (shape === 'line' ? 6 : 9), 14, shape === 'line' ? 3 : 10);
    }
    ctx.fillStyle = ink;
    ctx.fillText(label, x + 20, y, Math.max(1, colWidth - 25));
  });
}

export function drawMapAnnotations(ctx: CanvasRenderingContext2D, viewport: Viewport, credit: string, scene: MapScene, legend: boolean) {
  const { width, height } = viewport;
  ctx.save();
  ctx.scale(ctx.canvas.width / width, ctx.canvas.height / height);
  for (const { slot, x, y, offset } of projectAnchorMarkers(scene.anchors, viewport)) {
    if (offset) {
      ctx.fillStyle = ink;
      ctx.fillRect(Math.min(x, x + offset), y, Math.abs(offset), 1);
      ctx.beginPath();
      ctx.arc(x, y, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(x + offset, y, 12, 0, Math.PI * 2);
    ctx.fillStyle = slot === 'A' ? '#b91c1c' : '#1d4ed8';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'white';
    ctx.stroke();
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'white';
    ctx.fillText(slot, x + offset, y + 4);
  }
  ctx.textAlign = 'left';
  ctx.font = '11px system-ui, sans-serif';
  const creditWidth = Math.min(width, ctx.measureText(credit).width + 8);
  if (credit) {
    ctx.fillStyle = paper;
    ctx.fillRect(width - creditWidth, height - 17, creditWidth, 17);
    ctx.fillStyle = ink;
    ctx.fillText(credit, width - creditWidth + 4, height - 4, Math.max(1, creditWidth - 8));
  }
  // Match the map's metric scale at the vertical center of the current viewport.
  const scaleWidth = Math.min(100, width / 3);
  const meters = distance(viewport.unproject([0, height / 2]), viewport.unproject([scaleWidth, height / 2]), { units: 'meters' });
  let bottom = height - 8;
  if (meters > 0 && Number.isFinite(meters)) {
    const magnitude = 10 ** Math.floor(Math.log10(meters));
    const step = ([5, 3, 2, 1].find(n => n * magnitude <= meters) ?? 1) * magnitude;
    const length = scaleWidth * step / meters;
    if (credit && length + 20 > width - creditWidth) bottom -= 17;
    ctx.fillStyle = paper;
    ctx.fillRect(10, bottom - 17, length, 17);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(10, bottom - 5);
    ctx.lineTo(10, bottom);
    ctx.lineTo(10 + length, bottom);
    ctx.lineTo(10 + length, bottom - 5);
    ctx.stroke();
    ctx.fillStyle = ink;
    ctx.fillText(step >= 1000 ? `${step / 1000} km` : `${step} m`, 13, bottom - 4);
    bottom -= 23;
  } else if (credit) bottom -= 17;
  if (legend) drawLegend(ctx, legendRows(scene), width, bottom);
  ctx.restore();
}
