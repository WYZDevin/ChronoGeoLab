'use strict';

// This offline specimen uses no framework, browser storage, remote services or real trip data.
const $ = id => document.getElementById(id);
const all = q => [...document.querySelectorAll(q)];
const main = document.querySelector('main');
const map = document.querySelector('.map');
const compact = matchMedia('(max-width: 899px)');
const icons = {
  database:'<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14a8 3 0 0 0 16 0V5M4 12a8 3 0 0 0 16 0"/>',
  book:'<path d="M12 6Q8 3 2 5v15q6-2 10 1 4-3 10-1V5q-6-2-10 1v15"/>',
  settings:'<path d="m10 2-.7 2.5-2.1 1.2L4.6 5 2.5 9l1.8 1.9v2.2L2.5 15l2.1 4 2.6-.7 2.1 1.2L10 22h4l.7-2.5 2.1-1.2 2.6.7 2.1-4-1.8-1.9v-2.2L21.5 9l-2.1-4-2.6.7-2.1-1.2L14 2Z"/><circle cx="12" cy="12" r="3.5"/>',
  plus:'<path d="M4 12h16M12 4v16"/>',minus:'<path d="M4 12h16"/>',
  fit:'<path d="M3 9V4h5m8 0h5v5m0 6v5h-5m-8 0H3v-5"/><circle cx="12" cy="12" r="2.5"/>',
  compass:'<circle cx="12" cy="12" r="10" stroke-width="1.4"/><path d="m12 4 4 10-4-2-4 2Z" fill="#B91C1C" stroke="none"/><path d="m12 20-4-6 4-2 4 2Z" fill="currentColor" stroke="none"/>',
  map:'<path d="m2 6 7-3 6 3 7-3v15l-7 3-6-3-7 3ZM9 3v15m6-12v15"/>',
  layers:'<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
  chevron:'<path d="m6 9 6 6 6-6"/>',panel:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16m-5-11-3 3 3 3"/>',
  collapse:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16M8 9l3 3-3 3"/>',
  prism:'<path d="m12 2 9 6v8l-9 6-9-6V8Zm0 0L3 16l9-4 9 4Zm0 10V2m0 20L3 8l9 4 9-4Z" stroke-width="1.45"/>',
  check:'<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
  alert:'<path d="M10.3 4 2 18q-1 2 1.5 2h17q2 0 1-2l-8-14q-1.5-2-3.2 0ZM12 9v4m0 3h.01"/>',
  play:'<path d="M6 4v16l13-8Z" fill="currentColor"/>',pause:'<path d="M8 5v14m8-14v14" stroke-width="4"/>',
  tune:'<path d="M3 7h4m4 0h10M3 17h10m4 0h4"/><circle cx="9" cy="7" r="2.5"/><circle cx="15" cy="17" r="2.5"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',x:'<path d="m6 6 12 12M18 6 6 18"/>',
  eye:'<path d="M2 12Q6 5 12 5t10 7q-4 7-10 7T2 12Z"/><circle cx="12" cy="12" r="3"/>',
  hidden:'<path d="m3 3 18 18M5.5 7Q3 9 2 12q4 7 10 7 3 0 5-1.6M9 5.4Q10 5 12 5q6 0 10 7l-2.5 3.5M10 10a3 3 0 0 0 4 4"/>',
};
function icon(name) {
  return `<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
}
all('[data-i]').forEach(node => node.innerHTML=icon(node.dataset.i));
all('[data-open]').forEach(button => {
  button.setAttribute('aria-label',button.title);
  button.onclick=()=>{stop(); $(button.dataset.open).showModal()};
});
all('[data-close]').forEach(button => button.onclick=()=>button.closest('dialog').close());

const palette = {
  'ui-colors':{action:'Primary action',end:'Brand indigo',ink:'Headings and values',muted:'Secondary text',surface:'Surface',subtle:'Subtle background',selected:'Selected row',danger:'Error and danger'},
  'map-colors':{early:'Earliest arrival',late:'Latest departure',a:'Anchor A',b:'Anchor B'}
};
const paint = key=>getComputedStyle(document.documentElement).getPropertyValue('--'+key).trim();
for (const [id,items] of Object.entries(palette)) {
  $(id).innerHTML=Object.entries(items).map(([key,label])=>
    `<div><b style="background:var(--${key})"></b>${label}<code>${paint(key).toUpperCase()}</code></div>`).join('');
}
for (const [title,stops] of [
  ['Ground density', '#FFF5EB,#FDD49E,#FDBB84,#FC8D59,#E34A33,#B30000'],
  ['Cube count','#EDF8FB,#B2E2E2,#66C2A4,#2CA25F,#006D2C'],
  ['Exposure','#2166AC,#4393C3,#92C5DE,#FDDBC7,#F4A582,#D6604D,#B2182B']
]) $('ramps').innerHTML+=`<div><span>${title}</span>Low<b style="background:linear-gradient(90deg,${stops})"></b>High</div>`;

const state = {speed:5, cuts:10, mode:'volume', flat:false, north:false, zoom:1, dx:0, dy:0};
const layers = {prism:'Prism body',ground:'Ground projection',points:'Anchors',time:'Time axis'};
const show = {prism:true,ground:true,points:true,time:true};
const scene = $('scene');
const early=paint('early'), late=paint('late');
const minutes=45, halfDistance=1;
const formatTime = t => {
  const seconds = Math.round(minutes*60*t);
  const pad=n=>String(n).padStart(2,'0');
  return '08:'+pad(Math.floor(seconds/60))+(seconds%60 ? ':'+pad(seconds%60) : '');
};
function dial(id) {
  const slider=$(id);
  slider.style.setProperty('--progress',(slider.value-slider.min)/(slider.max-slider.min)*100+'%');
}
function updateLegend() {
  let items=[];
  if(show.prism && !state.flat) {
    items=state.mode==='volume' ? [['early','Earliest arrival'],['late','Latest departure']] :
      [['late',state.mode==='slices'?'Time slices':'Reachable at '+formatTime(+$('slice').value/(state.cuts-1))]];
  }
  if(show.ground) items.push(['ground','Ground projection']);
  if(show.points) items.push(['points','Anchors A / B']);
  if(show.time && !state.flat) items.push(['time','Time (UTC)']);
  $('key').innerHTML=items.map(([cls,label])=>`<div><span class="sample ${cls}"></span>${label}</div>`).join('') || 'No visible layers';
  $('visible').textContent=items.length ? Object.keys(show).filter(k=>show[k] && (!state.flat || !['prism','time'].includes(k))).length+' visible' : '0 visible';
}
for(const [id,label] of Object.entries(layers)) {
  const btn=document.createElement('button');
  btn.id='toggle-'+id;
  btn.innerHTML=`<span class="sample ${id}"></span>${label}<i></i>`;
  btn.onclick=()=>{
    show[id]=!show[id];
    if(id==='prism' && !show.prism) stop();
    render();
  };
  $('layer-list').append(btn);
}
function toggleLegend(open) {
  $('legend-button').setAttribute('aria-expanded',open);
  $('key').hidden=!open;
}
$('legend-button').onclick=()=>toggleLegend($('key').hidden);
toggleLegend(!compact.matches);
compact.onchange=()=>{main.classList.remove('tall');toggleLegend(!compact.matches);panelSize()};

// The two foci are at ±1 km. Sample the same feasibility inequalities used by
// the Classic model, in a simple local Euclidean frame. Z is elapsed time.
const point=([x,y])=>x.toFixed(2)+','+y.toFixed(2);
const poly=pts=>'M'+pts.map(point).join('L')+'Z';
const line=(a,b)=>'M'+point(a)+'L'+point(b);
function section(t,reach) {
  const r=t*reach, s=(1-t)*reach;
  const left=Math.max(-halfDistance-r,halfDistance-s);
  const right=Math.min(-halfDistance+r,halfDistance+s);
  const top=Array.from({length:81},(_,i)=>{
    const u=left+(right-left)*i/80;
    return [u,Math.sqrt(Math.max(0,Math.min(r*r-(u+halfDistance)**2,s*s-(u-halfDistance)**2)))];
  });
  return top.concat(top.slice().reverse().map(([u,v])=>[u,-v]));
}
function hull(points) {
  const half = ordered => {
    const out=[];
    for(const p of ordered) {
      while(out.length>1) {
        const a=out.at(-2), b=out.at(-1);
        if((b[0]-a[0])*(p[1]-a[1])>(b[1]-a[1])*(p[0]-a[0])) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0,-1);
  };
  points.sort((a,b)=>a[0]-b[0] || a[1]-b[1]);
  return half(points).concat(half(points.reverse()));
}
let mapUnit=1;
function render() {
  const reach=state.speed*minutes/60;
  const a=reach/2, b=Math.sqrt(a*a-halfDistance*halfDistance);
  $('activity').textContent=String(+(minutes-120*halfDistance/state.speed).toFixed(1));
  $('area').textContent=(Math.PI*a*b).toFixed(2);
  $('factor').value=Number($('height').value).toFixed(2)+'×';
  $('slice').max=state.cuts-1;
  const index=+$('slice').value;
  const clock=formatTime(index/(state.cuts-1))+' UTC';
  $('clock').textContent=clock;
  $('slice').setAttribute('aria-valuetext',clock);
  $('index').value=(index+1)+' / '+state.cuts;
  $('playback').hidden=state.mode!=='single'||state.flat||!show.prism;
  $('vertical').hidden=$('modes').hidden=state.flat;
  $('flat-note').hidden=!state.flat;
  for (const id of Object.keys(show)) {
    const btn=$('toggle-'+id);
    btn.hidden=state.flat && ['prism','time'].includes(id);
    btn.setAttribute('aria-pressed',show[id]);
    btn.querySelector('i').innerHTML=icon(show[id]?'eye':'hidden');
  }
  all('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.mode===state.mode));
  all('[data-view]').forEach(b=>b.setAttribute('aria-pressed',(b.dataset.view==='flat')===state.flat));
  dial('height');dial('slice');updateLegend();
  $('map-summary').textContent=`Sample trip from A at 08:00 to B at 08:45 UTC. Maximum activity ${$('activity').textContent} minutes. Ground area ${$('area').textContent} square kilometers. Use arrow keys to pan, plus and minus to zoom, and 0 to reset.`;
  const unit=154, rot=state.north ? 0 : -Math.PI/18, cs=Math.cos(rot),sn=Math.sin(rot);
  const pitch=state.flat ? .83 : .425;
  const z=state.flat ? 0 : 417*Number($('height').value);
  const base=570;
  const w=map.clientWidth, h=map.clientHeight;
  if(!w||!h) return;
  const wide=Math.max(970,a*unit*2+315);
  const top=Math.min(base-z-76,base-b*unit*pitch-70);
  const bottom=base+b*unit*pitch+68;
  const shortMap=compact.matches && h>=225 && h<400;
  const reserved=shortMap ? (h-152)/(z+56) : Infinity;
  const fit=Math.min(w/wide,h/(bottom-top+110),reserved);
  mapUnit=fit*state.zoom;
  const small=mapUnit<.8;
  const textScale=Math.max(1,12/(14*mapUnit));
  const cw=w/mapUnit,ch=h/mapUnit;
  const cx=472+state.dx;
  const cy=(shortMap ? base-z/2+9/mapUnit : (top+bottom)/2)+state.dy;
  scene.setAttribute('viewBox',[cx-cw/2,cy-ch/2,cw,ch].join(' '));
  const km=mapUnit*unit<65 ? 1 : mapUnit*unit<200 ? .5 : .25;
  $('scale-text').textContent=km<1?(km*1000)+' m':'1 km';
  $('scale-bar').style.width=(unit*km*mapUnit)+'px';
  $('city').querySelectorAll('text').forEach(node=>{
    const tiny=mapUnit*Number(node.getAttribute('font-size'))<11;
    node.setAttribute('display',tiny?'none':'inline');
  });
  const project=(u,v,t=0)=>[500+unit*(u*cs-v*sn*pitch), base+unit*(u*sn+v*cs*pitch)-z*t];
  const A=project(-halfDistance,0), B=project(halfDistance,0,1), foot=project(halfDistance,0);
  const ring=Array.from({length:144},(_,i)=>{
    const q=i*Math.PI/72;
    const x=a*Math.cos(q),y=b*Math.sin(q);
    return {x,y,t:Math.hypot(x+halfDistance,y)/reach};
  });
  const ground=ring.map(({x,y})=>project(x,y));
  const middle=ring.map(({x,y,t})=>project(x,y,t));
  const outline=poly(middle);
  const night=$('night').checked;
  const shade=night?'#e7f0ff':'#45546a',halo=night?'#192538':'#fff';
  const parts=[`<g font-family="Inter,Arial,sans-serif" stroke-linejoin="round" stroke-linecap="round">`];
  function path(d,stroke,width,style='') {
    parts.push(`<path d="${d}" stroke="${stroke}" stroke-width="${width}" ${style}/>`);
  }
  function label(x,y,text,align='start') {
    parts.push(`<text x="${x}" y="${y}" text-anchor="${align}" font-size="${14*textScale}" font-weight="550"
      stroke="${halo}" stroke-width="${4.5*textScale}" paint-order="stroke" fill="${shade}">${text}</text>`);
  }
  if (show.ground) {
    path(poly(ground),halo,4,'fill="none" opacity=".82"');
    path(poly(ground),early,2.3,`fill="${early}" fill-opacity=".14" stroke-dasharray="7 5"`);
  }
  if(!state.flat && show.time) {
    const x=small ? Math.max(500-a*unit-39,472-(w/2-49)/mapUnit) : 500-a*unit-39;
    path(`M${x} ${base}v-${z+18}m-4 6 4-6 4 6`,shade,1.5,'fill="none"');
    for(let i=0;i<=3;i++) {
      const y=base-i*z/3;
      path(`M${x-5} ${y}h10`,shade,1.5);
      if(!small || i===0 || i===3) label(x-8*textScale,y+5*textScale,formatTime(i/3),'end');
    }
    if(!small) label(x,base-z-32,'UTC','middle');
  }
  if (show.points && !state.flat) {
    path(line(foot,B),shade,1.6,'fill="none" stroke-dasharray="4 5" opacity=".85"');
    parts.push(`<ellipse cx="${foot[0]}" cy="${foot[1]}" rx="6" ry="3.5" fill="${late}" stroke="white" stroke-width="2"/>`);
  }
  if (show.prism && !state.flat) {
    if (state.mode==='volume') {
      // In orthographic projection each cone has a convex silhouette. Paint
      // each surface once, then draw generators and time contours separately.
      for (const [key,apex,color] of [['lower',A,early],['upper',B,late]]) {
        const [x,y]=apex;
        parts.push(`<defs><linearGradient id="${key}" gradientUnits="userSpaceOnUse"
          x1="${x}" y1="${y}" x2="${1000-x}" y2="${2*base-z-y}">
          <stop stop-color="${color}" stop-opacity=".58"/><stop offset="1" stop-color="${color}" stop-opacity=".10"/>
        </linearGradient></defs>`);
        const shape=poly(hull([...middle,apex]));
        if(night) path(shape,'#d8f7ff',3.5,'opacity=".78" fill="none"');
        path(shape,color,1.65,`fill="url(#${key})"`);
      }
      for(let i=0;i<middle.length;i+=9) {
        path(line(A,middle[i]),early,1,'opacity=".47"');
        path(line(B,middle[i]),late,1,'opacity=".48"');
      }
      path(outline,night?'#a8e8fa':early,2,'fill="none"');
      for(let i=1;i<13;i++) {
        const t=i/13;
        const cut=section(t,reach).map(([x,y])=>project(x,y,t));
        if(night) path(poly(cut),'#cffaff',2.2,'fill="none" opacity=".58"');
        path(poly(cut),t<.5?early:late,1.2,'fill="none" opacity=".78"');
      }
    } else {
      const single=state.mode==='single';
      for(let i=0;i<state.cuts;i++) {
        if(single && i!==index) continue;
        const t=i/(state.cuts-1);
        const cut=section(t,reach).map(([x,y])=>project(x,y,t));
        if(i===0 || i===state.cuts-1) {
          parts.push(`<circle cx="${cut[0][0]}" cy="${cut[0][1]}" r="6" fill="${late}" stroke="white" stroke-width="2"/>`);
        } else {
          if(night) path(poly(cut),'#bad7ff',3.8,'fill="none"');
          path(poly(cut),late,2,`fill="${late}" fill-opacity="${single ? .43 : .15}"`);
        }
        if(single) label(cut[40][0],cut[40][1]+32*textScale,clock,'middle');
      }
    }
  }
  if(show.points) {
    for(const [p,key,color,t] of [[A,'A',paint('a'),0],[B,'B',paint('b'),1]]) {
      const [x,y]=p;
      parts.push(`<circle cx="${x}" cy="${y}" r="${14*textScale}" fill="${color}" stroke="white" stroke-width="${2.5*textScale}"/>
        <text x="${x}" y="${y+5*textScale}" text-anchor="middle" fill="white" font-size="${15*textScale}" font-weight="650">${key}</text>`);
      if(!small) label(x+(t?23:-23),y+5,formatTime(t),t?'start':'end');
    }
  }
  $('model').innerHTML=parts.join('')+'</g>';
}

let timer;
function stop() {
  clearInterval(timer);timer=undefined;
  $('play').innerHTML=icon('play');
  $('play').setAttribute('aria-label','Play slices');
}
$('play').onclick=()=>{
  if(timer) return stop();
  if(+$('slice').value===state.cuts-1) $('slice').value=0;
  $('play').innerHTML=icon('pause');$('play').setAttribute('aria-label','Pause slices');
  render();
  timer=setInterval(()=>{
    $('slice').stepUp();
    if(+$('slice').value===state.cuts-1) stop();
    render();
  },740);
};
$('slice').oninput=()=>{stop();render()};
$('height').oninput=render;
all('[data-mode]').forEach(btn=>btn.onclick=()=>{
  stop();state.mode=btn.dataset.mode;show.prism=true;render();
});
function fit() {
  Object.assign(state,{zoom:1,dx:0,dy:0});render();
}
all('[data-view]').forEach(btn=>btn.onclick=()=>{
  stop();state.flat=btn.dataset.view==='flat';fit();
});
$('reset').onclick=()=>{
  stop();state.flat=false;state.mode='volume';$('height').value=1;
  $('slice').value=Math.floor((state.cuts-1)/2);
  for(const id in show) show[id]=true;
  fit();
};
function redraw() {
  const dark=$('night').checked;
  drawCity(dark,state.north);
  $('basemap').setAttribute('aria-pressed',dark);
  $('basemap').querySelector('span').textContent=dark?'Dark':'Light';
  $('north').querySelector('svg').style.transform=state.north?'none':'rotate(-10deg)';
  render();
}
$('night').onchange=redraw;
$('basemap').onclick=()=>{$('night').checked=!$('night').checked;redraw()};
$('north').onclick=()=>{
  state.north=!state.north;
  $('north').setAttribute('aria-pressed',state.north);
  redraw();
};
function zoom(factor) {
  state.zoom=Math.max(.72,Math.min(3,state.zoom*factor));render();
}
$('plus').onclick=()=>zoom(1.2);
$('minus').onclick=()=>zoom(1/1.2);
$('fit').onclick=fit;
function pan(dx,dy) {
  state.dx=Math.max(-430,Math.min(430,state.dx+dx/mapUnit));
  state.dy=Math.max(-350,Math.min(350,state.dy+dy/mapUnit));
  render();
}
scene.onkeydown=event=>{
  const keys={'+':$('plus').onclick,'=':$('plus').onclick,'-':$('minus').onclick,0:fit,
    ArrowLeft:()=>pan(-45,0),ArrowRight:()=>pan(45,0),ArrowDown:()=>pan(0,45),ArrowUp:()=>pan(0,-45)};
  if(!event.ctrlKey&&!event.metaKey && Object.hasOwn(keys,event.key)) {
    event.preventDefault();keys[event.key]();
  }
};
let drag;
scene.onpointerdown=e=>{
  if(!e.isPrimary) return;
  scene.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY];
};
scene.onpointermove=e=>{
  if(!drag || !scene.hasPointerCapture(e.pointerId)) return;
  pan(drag[0]-e.clientX,drag[1]-e.clientY);drag=[e.clientX,e.clientY];
};
scene.onlostpointercapture=()=>{drag=null};
function panelSize() {
  const tall=main.classList.contains('tall');
  $('expand').title=tall?'Reduce panel':'Expand panel';
  $('expand').setAttribute('aria-label',$('expand').title);
  $('close').innerHTML=icon(compact.matches?'chevron':'collapse');
}
$('expand').onclick=()=>{main.classList.toggle('tall');panelSize()};
$('close').onclick=()=>{
  stop();main.classList.add('closed');$('restore').hidden=false;$('restore').focus();
};
$('restore').onclick=()=>{
  main.classList.remove('closed');$('restore').hidden=true;$('close').focus();
};
function tab(id) {
  stop();
  all('[data-tab]').forEach(btn=>{
    const selected=btn.dataset.tab===id;
    $(btn.dataset.tab).hidden=!selected;
    btn.setAttribute('aria-pressed',selected);
    if(selected) btn.focus({preventScroll:true});
  });
  if(compact.matches) main.classList.toggle('tall',id==='inputs');
  panelSize();
}
all('[data-tab]').forEach(b=>b.onclick=()=>tab(b.dataset.tab));
$('edit').onclick=()=>tab('inputs');
function clearError() {
  $('error').hidden=true;$('speed').removeAttribute('aria-invalid');
}
$('cancel').onclick=()=>{
  $('speed').value=state.speed;$('cuts').value=state.cuts;clearError();tab('result');
};
$('speed').oninput=clearError;
function backend() {
  const offline=$('offline').checked;
  $('run').disabled=offline;
  $('service').classList.toggle('warn',offline);
  $('service').textContent=offline?'Server offline. Turn off the offline simulation in Preview settings to update this view. Your last result is still available.':
    'Sample data only. This local preview illustrates the shape of a classic prism. No GIS service is called.';
}
$('offline').onchange=backend;
$('parameters').onsubmit=event=>{
  event.preventDefault();
  if($('offline').checked) return;
  const speed=$('speed').valueAsNumber;
  if(!Number.isFinite(speed) || !$('speed').checkValidity() || speed*minutes/60<=2*halfDistance) {
    $('error').textContent=speed>0 && speed*minutes/60<=2*halfDistance ?
      'Too slow to reach B in 45 minutes. Choose at least 3 km/h for these anchors.':'Enter a speed from 1 to 12 in steps of 0.5 km/h.';
    $('speed').setAttribute('aria-invalid','true');$('error').hidden=false;$('speed').focus();return;
  }
  clearError();
  state.speed=speed;state.cuts=+$('cuts').value;
  $('slice').max=state.cuts-1;$('slice').value=Math.floor((state.cuts-1)/2);
  tab('result');fit();
};
$('export').onclick=()=>{
  const svg=scene.cloneNode(true);
  const [x,y,w,h]=scene.getAttribute('viewBox').split(' ').map(Number);
  const viewWidth=Math.round(w*mapUnit),viewHeight=Math.round(h*mapUnit);
  svg.setAttribute('width',viewWidth);svg.setAttribute('height',viewHeight);
  svg.removeAttribute('tabindex');
  const caption=document.createElementNS('http://www.w3.org/2000/svg','text');
  caption.setAttribute('x',x+14/mapUnit);caption.setAttribute('y',y+h-14/mapUnit);
  caption.setAttribute('font-size',12/mapUnit);caption.setAttribute('font-family','Arial,sans-serif');
  caption.setAttribute('fill',$('night').checked?'white':'#364153');
  caption.textContent='ChronoGeoLab · Illustrative sample · '+state.speed+' km/h · 08:00–08:45 UTC';
  svg.append(caption);
  const url=URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'}));
  const link=document.createElement('a');
  link.href=url;link.download='ChronoGeoLab-prism-illustration.svg';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
};
$('slice').value=4;
panelSize();backend();redraw();
let lastNarrow;
new ResizeObserver(()=>{
  const narrow=map.clientWidth<820 || map.clientHeight<690;
  if(narrow!==lastNarrow) toggleLegend(!narrow && !compact.matches);
  lastNarrow=narrow;
  render();
}).observe(map);
