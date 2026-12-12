/** Offline renderer for SDK and notebook scenes. No network, Redux store or running studio. */
import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import DeckGL from '@deck.gl/react';
import { WebMercatorViewport } from '@deck.gl/core';
import { normalizeBackendResponse } from '@/services/backend-normalizer';
import { prepareVisualization } from '@/components/deck-adapter';
import { createDeckLayers } from '@/services/layer-factory';
import { makePrismResult, prismCamera, prismMapGroup } from '@/services/prism-result';
import { drawPrism } from '@/services/prism-geometry';
import { hexToRgb } from '@/services/color-schemes';
import { getTrajectoryTimeRange } from '@/services/trajectory-time-window';
import { PROCESSED_HEIGHT_FIELD, PROCESSED_TIME_FIELD } from '@/utils/constants';
import { getMapHoverInfo } from '@/utils/map-hover';
import type { DeckLayerDescriptor, MapDataset, MapViewState } from '@/interfaces/map-types';
import type { PrismView } from '@/interfaces/prism';
import type { PrismParams } from '@/stores/prism-explorer-slice';

type Style = {
  color?: string; domain?: number[]; palette?: string[]; minimum?: number;
  label?: string; opacity?: number; visible: boolean; fill: boolean;
};
type Group = {
  outputs: GeoJSON.FeatureCollection[]; tool?: string; style: Style; kind?: string;
  options?: Record<string, number | string>;
};
type Scene = { groups: Group[]; camera: Partial<MapViewState> & { title?: string; slice_index?: number } };
const { groups, camera }: Scene = JSON.parse(document.getElementById('scene')!.textContent!);
const palette = ['#19497b','#167da0','#50b9ae','#ffca60','#db582c'];
const prismView: PrismView = { mode: 'continuous', slice: 0, focus: false, scale: 1, trajectory: true, roadDetail: 'auto' };

function styleLayer(layer: DeckLayerDescriptor, dataset: MapDataset, style: Style) {
  layer.isVisible = style.visible;
  if (style.label) layer.label = style.label;
  if (style.opacity != null) layer.opacity = style.opacity;
  layer.config.filled = style.fill;
  const field = style.color === '_processed_height' ? PROCESSED_HEIGHT_FIELD
    : style.color === '_processed_time' ? PROCESSED_TIME_FIELD : style.color;
  if (!field) return;
  layer.config.overrideLineColor = layer.type === 'line' || layer.type === 'path'
    || dataset.data.features[0]?.geometry.type.endsWith('LineString') === true;
  if (field.startsWith('#')) {
    layer.color = hexToRgb(field);
    delete layer.config.colorField;
    delete layer.config.colorDomain;
    delete layer.config.colorRange;
    return;
  }
  let min = Infinity, max = -Infinity;
  for (const f of dataset.data.features) {
    const n = f.properties?.[field];
    if (Number.isFinite(n)) { min = Math.min(min,n); max = Math.max(max,n); }
  }
  layer.config.colorDomain = style.domain ?? (Number.isFinite(min) ? [min, max] : [0, 1]);
  layer.config.colorField = field;
  layer.config.colorRange = style.palette ?? palette;
}

function collections(group: Group) {
  return group.outputs.flatMap((data,index) => {
    const field = group.style.color;
    const minimum = group.style.minimum;
    const features = index === 0 && field && minimum != null
      ? data.features.filter(f => typeof f.properties?.[field] === 'number' && f.properties[field] >= minimum)
      : data.features;
    if (group.tool === 'stkde' && features[0]?.properties?.classification) {
      return [1,2,3].map(level => ({ ...data, features: features.filter(f => f.properties?.classification === level) }))
        .filter(fc => fc.features.length);
    }
    return [{ ...data, features }];
  });
}

function prepare(group: Group, index: number) {
  const id = 'group-' + index;
  const outputs = collections(group);
  if (group.tool === 'space-time-prism') {
    const opts = group.options!;
    const params = {
      prismMode: 'network-hull',
      timeSlices: opts.time_slices, minActivityMinutes: opts.min_activity_minutes, speedMode: opts.speed_mode,
      speedAdjustment: opts.speed_adjustment, speedFactor: opts.speed_factor, customSpeed: opts.custom_speed,
    } as PrismParams;
    const result = makePrismResult(outputs, params, []);
    const { datasets,layers } = prismMapGroup(result,id);
    for (const layer of layers) {
      layer.isVisible = group.style.visible;
      layer.opacity = group.style.opacity ?? layer.opacity;
      if (group.style.label) layer.label = group.style.label + ' · ' + layer.label;
    }
    return { datasets, layers, result, count: params.timeSlices };
  }
  if (group.tool) {
    const result = normalizeBackendResponse({ outputs },group.tool);
    const { datasets, layers, sliceCount } = prepareVisualization(result,{ showAxes:false },true,id);
    let densityCount = 0;
    for (const layer of layers) {
      if (layer.cubeTimeline && !layer.cubeTimeline.count) delete layer.cubeTimeline;
      const ds = datasets.find(d => d.id === layer.datasetId)!;
      if (ds.id.startsWith('stkde-density-')) {
        for (const feature of ds.data.features) {
          densityCount = Math.max(densityCount, (feature.properties?.time_slice_index ?? 0)+1);
        }
      }
      if (ds === datasets[0] || ds.id.startsWith('stkde-density-')) styleLayer(layer,ds,group.style);
      else layer.isVisible = group.style.visible;
    }
    return { datasets, layers, count: densityCount || sliceCount };
  }
  const data = outputs[0];
  const cube = group.kind === 'cube';
  const points = group.kind === 'point' && data.features.every(f => f.geometry.type === 'Point');
  const ds: MapDataset = { id, label:group.kind!, data, fieldSummary:[] };
  const layer: DeckLayerDescriptor = {
    id, datasetId:id, label:group.kind!, color:[15,131,139], opacity:.86, isVisible:true,
    type: points ? 'scatterplot' : 'geojson',
    config:{ extruded:cube, heightField:'_processed_height', radiusMinPixels:4, thickness:2, stroked:!cube },
  };
  const first = data.features[0]?.properties;
  if (cube && first?.time_slice_count) {
    const ranges: Record<number,string> = {};
    for (const {properties:p} of data.features) if (p?.time_range) ranges[p.time_slice_index] = p.time_range;
    layer.cubeTimeline = { count:first.time_slice_count, height:first._processed_height, ranges };
  }
  styleLayer(layer,ds,group.style);
  return { layers:[layer], datasets:[ds], count:layer.cubeTimeline?.count ?? 0 };
}

const models = groups.map(prepare);
const count = Math.min(10000, Math.max(1,...models.map(m => m.count)));
// Fit the vertical time dimension as well as the geographic extent.
function initialCamera() {
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  let bottom = Infinity, top = -Infinity, thickness = 0;
  function visit(coord: GeoJSON.Position | GeoJSON.Position[] | GeoJSON.Position[][] | GeoJSON.Position[][][]) {
    if (Array.isArray(coord[0])) {
      for (const c of coord) if (Array.isArray(c)) visit(c);
    } else {
      const [x,y,z = 0] = coord as number[];
      bottom = Math.min(bottom,z);
      top = Math.max(top,z+thickness);
      west = Math.min(west,x); east = Math.max(east,x);
      south = Math.min(south,y); north = Math.max(north,y);
    }
  }
  for (const group of groups) for (const fc of group.outputs) for (const f of fc.features) {
    thickness = f.geometry.type.endsWith('Polygon') && (group.tool || group.kind === 'cube')
      ? Number(f.properties?._processed_height) || 0 : 0;
    if ('coordinates' in f.geometry) visit(f.geometry.coordinates);
  }
  const prism = models.length === 1 && models[0].result;
  const padding = { left: innerWidth >= 720 ? 230 : 0, top: 0, right: 0, bottom: count > 1 ? 68 : 12 };
  if (prism) {
    const view = prismCamera(prism,prismView);
    return { ...view, padding, longitude:camera.longitude ?? view.longitude, latitude:camera.latitude ?? view.latitude,
      zoom:camera.zoom ?? view.zoom, pitch:camera.pitch ?? view.pitch, bearing:camera.bearing ?? view.bearing };
  }
  const view = {
    longitude: camera.longitude ?? (west+east)/2, latitude: camera.latitude ?? (south+north)/2,
    position: [0,0,(bottom+top)/2], pitch:camera.pitch ?? 42, bearing:camera.bearing ?? 0, padding,
  };
  const corners = [west,east].flatMap(x => [south,north].flatMap(y => [bottom,top].map(z => [x,y,z])));
  let lo = 0, hi = 18;
  for (let i=0; i<14; i++) {
    const zoom = (lo+hi)/2;
    const viewport = new WebMercatorViewport({ ...view, zoom, width:innerWidth, height:innerHeight });
    const fits = corners.every(c => {
      const [x,y,z] = viewport.project(c);
      return z >= -1 && z <= 1 && x > padding.left+24 && x < innerWidth-24
        && y > 24 && y < innerHeight-padding.bottom-24;
    });
    if (fits) lo = zoom;
    else hi = zoom;
  }
  return { ...view, zoom: camera.zoom ?? lo };
}
const initial = initialCamera();
const descriptors = models.flatMap(m => m.layers);
const names: Record<string,string> = {
  'time-geography':'Space-time paths', 'stkde':'Space-time density',
  'space-time-prism':'Space-time prism', 'space-time-cube':'Space-time cube',
};
const title = camera.title ?? (groups.length === 1 ? names[groups[0].tool ?? ''] : null) ?? 'Research map';
const timeline = descriptors.find(l => l.cubeTimeline?.count === count)?.cubeTimeline;
const missing = new Set(models.flatMap(m => m.layers.filter(l => l.config.colorField === 'env_value'
  && m.datasets.find(ds => ds.id === l.datasetId)?.data.features.some(f => f.properties?.env_value == null))
  .map(l => l.id)));
function fail() { document.body.dataset.render = 'error'; }
function ready() {
  if (!document.body.dataset.render) document.body.dataset.render = 'ready';
}
export function Viewer() {
  const [view,setView] = useState(initial);
  const [hidden,setHidden] = useState<string[]>(() => descriptors.filter(l => !l.isVisible).map(l => l.id));
  const [slice,setSlice] = useState(camera.slice_index == null ? 0 : Math.min(count, camera.slice_index+1));
  const [playing,setPlaying] = useState(false);
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setSlice(i => i%count+1),700);
    return () => clearInterval(t);
  },[playing]);
  const layers = useMemo(() => models.flatMap(m => {
    const datasets = Object.fromEntries(m.datasets.map(d => [d.id,d]));
    const visible = m.layers.filter(l => !hidden.includes(l.id)).map(l => ({ ...l, isVisible:true }));
    const localSlice = Math.ceil(slice*m.count/count-1e-9)-1;
    const drawing = m.result ? drawPrism(m.result, slice ? { ...prismView, mode:'single',
      slice: localSlice } : prismView) : undefined;
    // A density class can be absent in a slice. Use the original index across
    // all classes so the last frame never displays the complete time series.
    if (slice) for (const ds of m.datasets) {
      if (!ds.id.startsWith('stkde-density-')) continue;
      const features = ds.data.features.filter(f => f.properties?.time_slice_index === localSlice);
      datasets[ds.id] = { ...ds, data: { ...ds.data, features } };
    }
    const path = m.datasets.find(ds => ds.id.startsWith('time-geography-trajectory-'));
    const range = slice && path ? getTrajectoryTimeRange(path) : null;
    if (range && path && m.count && visible.some(l => l.trajectoryGroupId === path.id)) {
      const step = (range.endMs-range.startMs)/m.count;
      return createDeckLayers(visible,datasets,1,'progressive',m.count,{
        groupId:path.id, startMs:range.startMs+step*localSlice, endMs:range.startMs+step*(localSlice+1),
      });
    }
    const cut = slice && visible.some(l => l.cubeTimeline);
    return createDeckLayers(visible,datasets,cut ? slice/count : 1,cut ? 'window' : 'progressive',m.count,null,drawing);
  }),[hidden,slice]);
  return <>
    <DeckGL viewState={view} controller layers={layers} onAfterRender={ready} onError={fail}
      onViewStateChange={({viewState}) => setView({ ...initial, ...viewState as MapViewState })}
      getTooltip={info => {
        const hit = getMapHoverInfo(info);
        if (!hit || !('properties' in hit)) return null;
        return { text:Object.entries(hit.properties).slice(0,10).map(([k,v]) => k+'  '+String(v)).join('\n') };
      }} />
    <aside>
      <small>CHRONOGEOLAB</small><h1>{title}</h1>
      {descriptors.map(l => {
        const colors = l.config.colorRange as string[]|undefined;
        const domain = l.config.colorDomain as number[]|undefined;
        return <section key={l.id}><label>
          <input type="checkbox" checked={!hidden.includes(l.id)}
            onChange={() => setHidden(h => h.includes(l.id) ? h.filter(id => id!==l.id) : [...h,l.id])}/>
          {l.label}</label>
          {colors && domain && <div className="scale"><div style={{background:'linear-gradient(90deg,'+colors.join(',')+')'}}/>
            <span>{Number(domain[0].toPrecision(4))}</span><span>{Number(domain[1].toPrecision(4))}</span></div>}
          {missing.has(l.id) && <div className="missing">No matched reading</div>}
        </section>;
      })}
      {slice > 0 && timeline && <p>{timeline.ranges[slice-1] ?? 'No cells in this slice'}</p>}
      <button onClick={() => setView(initial)}>Reset view</button>
    </aside>
    {count>1 && <footer><button onClick={() => setPlaying(p => !p)}>{playing ? 'Pause':'Play'}</button>
      <input type="range" aria-label="Time slice" min={0} max={count} value={slice} onChange={e=>setSlice(+e.target.value)}/>
      <span>{slice ? slice+' / '+count : 'All slices'}</span></footer>}
    <address>WGS 84 · {view.latitude.toFixed(4)}°, {view.longitude.toFixed(4)}°</address>
  </>;
}
const style=document.createElement('style');
style.textContent=`
html,body,#root{height:100%;overflow:hidden}body{margin:0;background:#f3f6f8;color:#153247;font:13px system-ui,sans-serif}
aside,footer{position:absolute;box-shadow:0 2px 14px #25445621;background:#fffffff2;border:1px solid #dce3e5;border-radius:12px;padding:16px}
aside{left:14px;top:14px;width:min(215px,44vw);max-height:63vh;overflow:auto;overflow-wrap:anywhere}
small{font-size:10px;font-weight:700;color:#00786b;letter-spacing:1.6px}h1{font-size:16px;margin:7px 0 14px}
section{border-top:1px solid #e0e8ec;padding:8px 0}label,footer{display:flex;align-items:center;gap:8px}
input{accent-color:#097a71}button{background:#e7f2ef;color:#065f57;border:0;border-radius:6px;cursor:pointer;padding:6px 9px}
.missing{font-size:11px;margin:6px 0 4px 29px}.missing:before{content:'';display:inline-block;width:10px;height:10px;background:#9ca3af;margin-right:5px}
.scale{margin:6px 4px 0 29px;font-size:11px}.scale div{height:6px;border-radius:4px}.scale span:last-child{float:right}
footer{bottom:26px;left:50%;transform:translateX(-50%);padding:9px;white-space:nowrap}footer input{width:min(32vw,300px)}
address{position:absolute;bottom:5px;right:8px;font-size:10px;color:#455d6d;font-style:normal}`;
document.head.append(style);
createRoot(document.getElementById('root')!).render(<Viewer/>);
