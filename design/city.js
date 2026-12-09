// An original schematic basemap. One local SVG, with no tiles, coordinates or private tracks.
function drawCity(dark, northUp) {
  const colors = dark
    ? ['#1d2939','#253345','#304154','#455569','#496077','#233f3d','#162333','#8796a8','#aec0d4','#526277','#223c46']
    : ['#f3f4f2','#e9eceb','#dce1e3','#ffffff','#fffdf8','#d9e9df','#c9dfe9','#83919a','#667687','#c5cdd0','#bddcda'];
  const [land,block,edge,street,artery,park,water,ink,names,rail,pond] = colors;
  const parts = [];
  let seed = 12;
  function random() {
    seed = seed * 16807 % 2147483647;
    return seed / 2147483647;
  }
  const path = (d, stroke, width, extra='') => parts.push(
    `<path d="${d}" stroke="${stroke}" stroke-width="${width}" fill="none" ${extra}/>`);
  function road(d, width = 5) {
    path(d,edge,width+1.6);
    path(d,artery,width);
  }
  function label(x,y,name,size=12,angle=0,area=false) {
    parts.push(`<text transform="translate(${x} ${y}) rotate(${angle})" text-anchor="middle"
      class="${area ? 'area-name' : 'road-name'}" font-size="${size}" font-weight="${area ? 550 : 450}" letter-spacing="${area ? 2.2 : .3}"
      fill="${area ? names : ink}" stroke="${land}" stroke-width="3" stroke-opacity=".8" paint-order="stroke">${name}</text>`);
  }
  const angle = northUp ? 0 : -10;
  parts.push(`<rect x="-1800" y="-1500" width="4700" height="3800" fill="${water}"/>
    <g transform="translate(500 468) rotate(${angle}) scale(1 .8)" stroke-linejoin="round">`);
  const shore = 'M-2200 -2300H2200V215L1070 283L824 234L723 262L661 310H618V270H560V291H510V271H485V333H454V285H409V316H385V284H323V305H308V268H262V333H214V289H191V330H165V295H148V345H116V318H79V359H52V308H26V342H13V311H-6V329H-37V293H-61V317H-89V306H-128V341H-153V333H-198L-216 313L-255 308V324H-289L-311 286L-376 275L-420 325L-503 333L-557 307L-577 262L-607 249L-682 200L-1045 75L-2200 230Z';
  parts.push(`<defs><clipPath id="coast"><path d="${shore}"/></clipPath></defs>
    <path d="${shore}" fill="${land}" stroke="${edge}" stroke-width="3"/><g clip-path="url(#coast)">`);
  // Vary parcel depth and alley spacing to avoid a repeated grid texture.
  const xs = [-1440,-1290,-1140,-1000,-903,-792,-704,-638,-560,-505,-438,-348,-277,-184,-122,-56,34,97,181,253,332,405,480,562,640,728,853,948,1043,1180,1320,1450];
  const ys = [-1570,-1400,-1210,-1030,-914,-805,-727,-634,-565,-501,-433,-367,-286,-229,-165,-111,-42,23,82,120,181,242,283,380];
  let parcels='', lanes='', gardens='';
  for (let i=0;i<xs.length-1;i++) for (let j=0;j<ys.length-1;j++) {
    const x=xs[i], y=ys[j], w=xs[i+1]-x, h=ys[j+1]-y;
    if (random()<.066 || x===-348 && y===-286 || x===34 && y===-433) {
      gardens+=`M${x+3} ${y+3}h${w-6}v${h-6}h-${w-6}Z`;
      lanes+=`M${x+3} ${y+3}l${w-6} ${h-6}M${x+w-3} ${y+3}l-${w-6} ${h-6}`;
      continue;
    }
    const mid=x+Math.round(w*(.32+random()*.36));
    const cut=y+Math.round(h*(.36+.28*random()));
    if (random()<.78) lanes+=`M${mid} ${y}v${h}`;
    if (random()<.89) lanes+=`M${x} ${cut}h${w}`;
    for (const [left,right] of [[x+5,mid-3],[mid+3,x+w-5]]) {
      for (const [top,bottom] of [[y+5,cut-3],[cut+3,y+h-5]]) {
        const width=right-left, height=bottom-top;
        if (width<5 || height<5) continue;
        const notch=Math.round(width*(.2+random()*.6));
        parcels+=`M${left} ${top}h${width}v${height-4}h-${notch}v4H${left}Z`;
      }
    }
  }
  parts.push(`<path fill="${block}" d="${parcels}"/><path fill="${park}" d="${gardens}"/>`);
  path(lanes,street,1.8);
  for (const x of xs) path(`M${x} -1540V380`,street,3.4);
  for (const y of ys) path(`M-1560 ${y}H1560`,street,3.4);
  parts.push(`<path fill="${park}" d="M-558 -430H-442V-287H-558ZM-57 -514H25L29 -439L-58 -431ZM-720 138L-633 169L-465 311L-494 340L-760 224Z"/>
    <path fill="${pond}" d="M-537 -385q32 -27 60 -6t-16 29q-52 18 -44 -23"/>`);
  for (const x of [-638,-438,-184,34,181,405,640]) road(`M${x} -1300V277`,x===-184?7:4.5);
  for (const y of [-565,-367,-165,-42,82,242]) road(`M-1510 ${y}H1540`);
  road('M-1145 168L-614 -102L-184 -367L34 -367L34 -1290',6);
  road('M-1170 -716L-850 -638L-253 -568L-198 -565L485 -565',5);
  const tracks='M-1440 -335C-866 -80 -706 225 -239 183S14 121 229 148S535 20 1050 61';
  path(tracks,edge,16);path(tracks,land,13);
  for(const dy of [-5,-2,2,5]) path(tracks,rail,1.2,`transform="translate(0 ${dy})"`);
  const hwy='M-1470 -88C-945 -25 -728 220 -425 225C-208 237 115 154 319 187S705 152 884 -85L1296 -592';
  road(hwy,11);path(hwy,edge,1.4);
  road('M-586 213C-472 237 -406 273 -340 246Q-305 231 -326 210T-394 229',2.4);
  road('M201 180C271 191 302 160 268 154C246 152 248 188 325 184',2.5);
  path('M-820 176Q-650 179 -509 301L-385 263Q-300 258 -223 293L-68 274L90 292L338 255L664 240',park,15);
  parts.push(`</g><path d="M-320 473L-68 391L-47 404L-88 426L-40 458L83 441L136 462L239 447L275 486L246 529L95 561L-112 522Z" fill="${park}" stroke="${land}" stroke-width="7"/>
    <path d="M325 453L393 420L534 401L466 467L386 471Z" fill="${park}" stroke="${land}" stroke-width="6"/>
    <path d="M-352 414L-305 386L-285 394L-182 390L-134 431L-303 463Z" fill="${land}"/></g>`);
  parts.push(`<g font-family="Inter,Arial,sans-serif" transform="rotate(${angle+10} 500 468)">`);
  for(const [x,y,name] of [[264,100,'LITTLE ITALY'],[488,112,'UNIVERSITY'],[818,175,'CABBAGETOWN'],
    [342,256,'KENSINGTON'],[746,354,'DOWNTOWN'],[79,390,'QUEEN WEST'],
    [827,428,'ST. LAWRENCE'],[486,650,'HARBOURFRONT']]) label(x,y,name,13,0,true);
  for(const [x,y,name] of [[-483,-165,'Queen St W'],[-390,-42,'King St W'],[321,82,'Front St E'],
    [-360,-367,'College St'],[338,-367,'Carlton St'],[391,-165,'Queen St E'],[273,242,'Queens Quay E'],[-334,-565,'Bloor St W']]) {
    label(500+.985*x+.139*y,468-.174*x+.788*y,name,12,-10);
  }
  label(286,179,'Spadina Ave',12,-100);label(720,515,'Yonge St',12,-100);

  parts.push(`<text x="748" y="744" fill="${ink}" text-anchor="middle" font-size="17" letter-spacing="4" font-style="italic" transform="rotate(-10 748 744)">Toronto Harbour</text></g>`);
  document.getElementById('city').innerHTML=parts.join('');
}
