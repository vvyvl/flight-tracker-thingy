const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const D2R=Math.PI/180, R=1;
const POLL_MS=30000;           // OpenSky anonymous limits are strict; raise this if you see 429s
let country='', type='', trail=[], lastTr=0, apSel=null, lastTb=0;
const cache={};
const hidden=f=>(country&&f.country!==country)||(type&&f.cat!==type);
const grp=c=>[0,1,3,4,5,6,7].includes(c)?'jet':[2,9,10,11,12].includes(c)?'light':c===8?'heli':'other';
const km=(a,b,c,d)=>{const p=Math.PI/180,x=Math.sin((c-a)*p/2)**2+Math.cos(a*p)*Math.cos(c*p)*Math.sin((d-b)*p/2)**2;return 12742*Math.asin(Math.sqrt(x))};
let flights=[], selected=null, lastFetch=0, demo=false, autoRotate=true, retryAt=0;

/* ---------- scene ---------- */
const renderer=new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(devicePixelRatio,2));
renderer.setSize(innerWidth,innerHeight);
document.body.prepend(renderer.domElement);
const scene=new THREE.Scene();
const camera=new THREE.PerspectiveCamera(40,innerWidth/innerHeight,.01,100);
let dist=3.2, targetDist=3.2;
const globe=new THREE.Group(); scene.add(globe);
globe.rotation.set(.5,-Math.PI/2+.3,0);
let tRX=globe.rotation.x,tRY=globe.rotation.y;

// Earth texture drawn on a canvas (land from world-atlas, loaded at runtime)
const cv=document.createElement('canvas'); cv.width=4096; cv.height=2048;
const ctx=cv.getContext('2d');
const tex=new THREE.CanvasTexture(cv); tex.anisotropy=8;
function X(l){return (l+180)/360*cv.width} function Y(l){return (90-l)/180*cv.height}
function paintBase(){
  ctx.fillStyle='#0a1a30'; ctx.fillRect(0,0,cv.width,cv.height);
  ctx.strokeStyle='rgba(111,227,255,.07)'; ctx.lineWidth=1.5; ctx.beginPath();
  for(let l=-180;l<=180;l+=15){ctx.moveTo(X(l),0);ctx.lineTo(X(l),cv.height)}
  for(let l=-90;l<=90;l+=15){ctx.moveTo(0,Y(l));ctx.lineTo(cv.width,Y(l))}
  ctx.stroke(); tex.needsUpdate=true;
}
paintBase();
fetch('/vendor/countries-110m.json').then(r=>r.json()).then(w=>{
  const f=topojson.feature(w,w.objects.countries);
  ctx.fillStyle='#1b3a5a'; ctx.strokeStyle='#37618a'; ctx.lineWidth=1.4;
  const ring=r=>{r.forEach((p,i)=>i?ctx.lineTo(X(p[0]),Y(p[1])):ctx.moveTo(X(p[0]),Y(p[1])));ctx.closePath()};
  f.features.forEach(ft=>{
    const g=ft.geometry, polys=g.type==='Polygon'?[g.coordinates]:g.coordinates;
    polys.forEach(p=>{ctx.beginPath();p.forEach(ring);ctx.fill('evenodd');ctx.stroke()});
  });
  tex.needsUpdate=true;
}).catch(()=>note('Could not load country outlines (offline?). The globe will show a grid only.'));

globe.add(new THREE.Mesh(new THREE.SphereGeometry(R,96,64),new THREE.MeshBasicMaterial({map:tex})));
// atmosphere glow
scene.add(new THREE.Mesh(new THREE.SphereGeometry(R*1.12,64,48),new THREE.ShaderMaterial({
  transparent:true,side:THREE.BackSide,blending:THREE.AdditiveBlending,depthWrite:false,
  vertexShader:'varying vec3 n;void main(){n=normalize(normalMatrix*normal);gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader:'varying vec3 n;void main(){float i=pow(.62-dot(n,vec3(0,0,1.)),3.);gl_FragColor=vec4(.25,.6,1.,1.)*i;}'})));
// stars
{const a=new Float32Array(1500*3);for(let i=0;i<a.length;i+=3){const v=new THREE.Vector3().randomDirection?.call(new THREE.Vector3())||new THREE.Vector3(Math.random()-.5,Math.random()-.5,Math.random()-.5).normalize();v.multiplyScalar(40);a[i]=v.x;a[i+1]=v.y;a[i+2]=v.z}
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(a,3));
 scene.add(new THREE.Points(g,new THREE.PointsMaterial({color:0x6d86a8,size:1.2,sizeAttenuation:false})));}

/* ---------- flights ---------- */
let pts=null;
const selGeo=new THREE.BufferGeometry(); selGeo.setAttribute('position',new THREE.BufferAttribute(new Float32Array(3),3));
const selPt=new THREE.Points(selGeo,new THREE.PointsMaterial({color:0xffffff,size:14,sizeAttenuation:false,transparent:true,opacity:.95,map:ringTex()}));
selPt.visible=false; selPt.renderOrder=2; globe.add(selPt);
function ringTex(){const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');x.strokeStyle='#fff';x.lineWidth=5;x.beginPath();x.arc(32,32,24,0,7);x.stroke();return new THREE.CanvasTexture(c)}
function toXYZ(lat,lon,alt,out,i){
  const r=R+Math.min(alt,15000)/6371000*6; // exaggerated slightly so planes sit above the surface
  const p=lat*D2R,l=lon*D2R;
  out[i]=r*Math.cos(p)*Math.cos(l); out[i+1]=r*Math.sin(p); out[i+2]=-r*Math.cos(p)*Math.sin(l);
}
function altColor(a,c){ // low = amber, high = blue
  const t=Math.max(0,Math.min(1,a/12000));
  c.setHSL(.09+t*.52,.9,.62);
}
function build(){
  if(pts){globe.remove(pts);pts.geometry.dispose()}
  const n=flights.length, pos=new Float32Array(n*3), col=new Float32Array(n*3), c=new THREE.Color();
  flights.forEach((f,i)=>{if(hidden(f))pos.fill(0,i*3,i*3+3);else toXYZ(f.lat,f.lon,f.alt,pos,i*3);altColor(f.alt,c);col.set([c.r,c.g,c.b],i*3)});
  const g=new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.BufferAttribute(pos,3));
  g.setAttribute('color',new THREE.BufferAttribute(col,3));
  pts=new THREE.Points(g,new THREE.PointsMaterial({size:2.6,sizeAttenuation:false,vertexColors:true}));
  globe.add(pts);
}
function advance(){ // dead-reckon positions between API updates
  if(!pts)return;
  const dt=(Date.now()-lastFetch)/1000, a=pts.geometry.attributes.position.array;
  flights.forEach((f,i)=>{
    const d=f.v*dt/111320, h=f.hdg*D2R;
    f.cLat=Math.max(-89,Math.min(89,f.lat+d*Math.cos(h)));
    f.cLon=f.lon+d*Math.sin(h)/Math.max(.05,Math.cos(f.lat*D2R));
    if(hidden(f)){a[i*3]=a[i*3+1]=a[i*3+2]=0}else toXYZ(f.cLat,f.cLon,f.alt,a,i*3);
  });
  pts.geometry.attributes.position.needsUpdate=true;
  if(selected){const s=selGeo.attributes.position.array;toXYZ(selected.cLat,selected.cLon,selected.alt,s,0);selGeo.attributes.position.needsUpdate=true;fillPanel();if(Date.now()-lastTr>5000){lastTr=Date.now();trail.push([selected.cLat,selected.cLon]);setLine(trailLine,trail)}}
  if(apSel&&Date.now()-lastTb>3000){lastTb=Date.now();showTraffic(apSel)}
}
async function poll(){
  if(Date.now()<retryAt)return;
  try{
    const r=await fetch('/api/states');
    if(r.status===429){retryAt=Date.now()+(+r.headers.get('X-Rate-Limit-Retry-After-Seconds')||120)*1000;throw new Error('Rate limited by OpenSky (429)')}
    if(!r.ok)throw new Error('OpenSky returned '+r.status);
    const j=await r.json();
    flights=(j.f||[]).map(s=>({id:s[0],call:s[1]||s[0].toUpperCase(),country:s[2],lon:s[3],lat:s[4],alt:s[5],v:s[6],hdg:s[7],vr:s[8],cat:grp(s[9]),cLat:s[4],cLon:s[3]}));
    demo=false; lastFetch=Date.now(); build(); reselect(); setStatus();
    note();
  }catch(e){
    if(!flights.length){makeDemo();note('Live data unavailable ('+e.message+'). Showing simulated demo flights; retrying automatically.')}
    else note('Update failed ('+e.message+'). Showing last known positions.');
  }
}
function makeDemo(){
  const cs=['BAW','DLH','UAL','AFR','UAE','QFA','SIA','KLM','ANA','DAL'],ctry=['United Kingdom','Germany','United States','France','UAE','Australia','Singapore','Netherlands','Japan','United States'];
  flights=Array.from({length:2500},(_,i)=>{const k=i%10;return{id:'demo'+i,call:cs[k]+(100+Math.floor(Math.random()*900)),country:ctry[k],
    lat:Math.asin(Math.random()*1.4-.7)/D2R*1.0,lon:Math.random()*360-180,alt:9000+Math.random()*3000,v:200+Math.random()*60,hdg:Math.random()*360,vr:0,cat:'jet',cLat:0,cLon:0}});
  flights.forEach(f=>{f.cLat=f.lat;f.cLon=f.lon}); demo=true; lastFetch=Date.now(); build(); setStatus();
}
function setStatus(){
  const s=$('status'); s.className='box stat '+(demo?'demo':'live');
  $('count').textContent=(demo?'Demo · ':'Live · ')+flights.filter(f=>!hidden(f)).length.toLocaleString()+' aircraft';
  const sel=$('cf'), cur=country, list=[...new Set(flights.map(f=>f.country))].filter(Boolean).sort();
  sel.innerHTML='<option value="">All countries</option>'+list.map(c=>`<option>${esc(c)}</option>`).join('');
  sel.value=cur;
}
$('cf').onchange=e=>{country=e.target.value;build();advance();setStatus();if(selected&&hidden(selected))closePanel()};
function note(t){const m=$('msg');m.hidden=!t;m.textContent=t||''}

/* ---------- route & trail lines ---------- */
function mkLine(col,op){const l=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({color:col,transparent:true,opacity:op}));l.frustumCulled=false;globe.add(l);return l}
const routeLine=mkLine(0x6fe3ff,.6), trailLine=mkLine(0xffffff,.9);
function setLine(l,p){
  const a=new Float32Array(Math.max(0,p.length-1)*6);
  for(let i=0;i<p.length-1;i++){toXYZ(p[i][0],p[i][1],11000,a,i*6);toXYZ(p[i+1][0],p[i+1][1],11000,a,i*6+3)}
  l.geometry.dispose(); l.geometry=new THREE.BufferGeometry(); l.geometry.setAttribute('position',new THREE.BufferAttribute(a,3));
}
function arc(a,b){ // great-circle path between two [lat,lon] points
  const v=p=>new THREE.Vector3(Math.cos(p[0]*D2R)*Math.cos(p[1]*D2R),Math.sin(p[0]*D2R),-Math.cos(p[0]*D2R)*Math.sin(p[1]*D2R));
  const A=v(a),B=v(b),om=A.angleTo(B),s=Math.sin(om)||1,out=[];
  for(let i=0;i<=64;i++){const t=i/64,P=A.clone().multiplyScalar(Math.sin((1-t)*om)/s).add(B.clone().multiplyScalar(Math.sin(t*om)/s));out.push([Math.asin(P.y)/D2R,Math.atan2(-P.z,P.x)/D2R])}
  return out;
}

/* ---------- aircraft details (adsbdb.com, free, no key) ---------- */
async function details(f){
  const j=u=>fetch(u).then(r=>r.json()).catch(()=>null), c=cache[f.id]||(cache[f.id]={});
  if(!c.ac)c.ac=await j('/api/aircraft?hex='+encodeURIComponent(f.id));
  if(!c.rt)c.rt=await j('/api/route?callsign='+encodeURIComponent(f.call));
  const rt=c.rt?.response?.flightroute;
  if(selected?.id===f.id&&rt?.origin&&rt?.destination)setLine(routeLine,arc([rt.origin.latitude,rt.origin.longitude],[rt.destination.latitude,rt.destination.longitude]));
}
function extra(f){
  const c=cache[f.id]||{}, ac=c.ac?.response?.aircraft, rt=c.rt?.response?.flightroute, r=[], ph=$('ph');
  if(/^https:\/\//.test(ac?.url_photo_thumbnail||'')){if(ph.src!==ac.url_photo_thumbnail)ph.src=ac.url_photo_thumbnail;ph.hidden=false}else ph.hidden=true;
  $('pco').textContent=(rt?.airline?.name||f.country)+' · '+f.id.toUpperCase();
  if(ac)r.push(['Aircraft',[ac.manufacturer,ac.type].filter(Boolean).join(' ')||'–'],['Registration',ac.registration||'–'],['Operator',ac.registered_owner||'–']);
  const o=rt?.origin,d=rt?.destination;
  if(o&&d){
    const tot=km(o.latitude,o.longitude,d.latitude,d.longitude),rem=km(f.cLat,f.cLon,d.latitude,d.longitude),m=Math.round(rem*1000/Math.max(f.v,50)/60);
    r.push(['Route',o.iata_code+' → '+d.iata_code],['From',o.municipality||o.name],['To',d.municipality||d.name],
      ['Progress',Math.max(0,Math.min(100,Math.round((1-rem/tot)*100)))+'%'],['Est. arrival',m>=60?Math.floor(m/60)+'h '+m%60+'m':m+' min']);
  }
  return r;
}

/* ---------- airports: markers, live traffic board, METAR ---------- */
const airports='ATL:KATL:33.64:-84.43;ORD:KORD:41.98:-87.90;DFW:KDFW:32.90:-97.04;DEN:KDEN:39.86:-104.67;LAX:KLAX:33.94:-118.41;JFK:KJFK:40.64:-73.78;SFO:KSFO:37.62:-122.38;SEA:KSEA:47.45:-122.31;MIA:KMIA:25.79:-80.29;BOS:KBOS:42.36:-71.01;YYZ:CYYZ:43.68:-79.63;MEX:MMMX:19.44:-99.07;GRU:SBGR:-23.43:-46.47;EZE:SAEZ:-34.82:-58.54;BOG:SKBO:4.70:-74.15;LHR:EGLL:51.47:-0.46;BHX:EGBB:52.45:-1.75;MAN:EGCC:53.35:-2.27;DUB:EIDW:53.43:-6.27;CDG:LFPG:49.01:2.55;AMS:EHAM:52.31:4.76;FRA:EDDF:50.03:8.57;MAD:LEMD:40.47:-3.57;BCN:LEBL:41.30:2.08;FCO:LIRF:41.80:12.25;MUC:EDDM:48.35:11.79;ZRH:LSZH:47.46:8.55;IST:LTFM:41.26:28.74;DXB:OMDB:25.25:55.36;DOH:OTHH:25.27:51.61;CAI:HECA:30.12:31.41;LOS:DNMM:6.58:3.32;NBO:HKJK:-1.32:36.93;JNB:FAOR:-26.14:28.25;DEL:VIDP:28.56:77.10;BOM:VABB:19.09:72.87;BKK:VTBS:13.69:100.75;SIN:WSSS:1.36:103.99;HKG:VHHH:22.31:113.91;PEK:ZBAA:40.08:116.59;PVG:ZSPD:31.14:121.81;ICN:RKSI:37.46:126.44;HND:RJTT:35.55:139.78;SYD:YSSY:-33.95:151.18;MEL:YMML:-37.67:144.84;AKL:NZAA:-37.01:174.79'
  .split(';').map(s=>{const[i,c,la,lo]=s.split(':'),a={iata:i,icao:c,lat:+la,lon:+lo},t=[0,0,0];toXYZ(a.lat,a.lon,0,t,0);a.p=new THREE.Vector3(t[0],t[1],t[2]);return a});
globe.add(new THREE.Points(new THREE.BufferGeometry().setFromPoints(airports.map(a=>a.p)),
  new THREE.PointsMaterial({color:0x6fe3ff,size:8,sizeAttenuation:false,map:ringTex(),transparent:true,depthWrite:false})));
function showTraffic(a){
  const near=flights.map(f=>({f,d:km(f.cLat,f.cLon,a.lat,a.lon)})).filter(x=>x.d<150&&x.f.alt<9000&&!hidden(x.f));
  const list=(t,arr)=>`<div class="hd">${t} (${arr.length})</div>`+arr.sort((x,y)=>x.d-y.d).slice(0,8)
    .map(x=>`<div class="r" data-id="${esc(x.f.id)}"><b>${esc(x.f.call)}</b><span>${Math.round(x.f.alt*3.281).toLocaleString()} ft</span><span>${Math.round(x.d)} km</span></div>`).join('');
  $('ex').innerHTML=list('Descending',near.filter(x=>x.f.vr<-1))+list('Climbing',near.filter(x=>x.f.vr>1));
}
function openAirport(a){
  closePanel(); apSel=a; $('panel').style.display='block'; $('ph').hidden=true; $('pd').innerHTML=''; $('mt').textContent='';
  $('pc').textContent=a.iata; $('pco').textContent=a.icao+' · live traffic below 30,000 ft within 150 km';
  $('pl').href='https://www.flightaware.com/live/airport/'+a.icao; $('pl').textContent='Open airport on FlightAware';
  showTraffic(a); tRX=a.lat*D2R; tRY=-Math.PI/2-a.lon*D2R; autoRotate=false; $('spin').textContent='Auto-rotate: off'; targetDist=Math.min(targetDist,2);
  fetch('/api/metar?id='+encodeURIComponent(a.icao)).then(r=>r.json())
    .then(j=>{if(apSel===a&&j[0])$('mt').textContent='METAR '+j[0].rawOb}).catch(()=>{});
}
$('ex').onclick=e=>{const r=e.target.closest('[data-id]'),f=r&&flights.find(x=>x.id===r.dataset.id);if(f)select(f,true)};
$('tf').onchange=e=>{type=e.target.value;build();advance();setStatus();if(selected&&hidden(selected))closePanel()};

/* ---------- selection & search ---------- */
function reselect(){if(selected){const f=flights.find(x=>x.id===selected.id);if(f){selected=f}else closePanel()}}
function select(f,fly){
  closePanel(); selected=f; trail=[[f.cLat,f.cLon]]; selPt.visible=true; $('panel').style.display='block';
  $('mt').textContent=''; $('ex').innerHTML=''; $('pl').textContent='Open on FlightAware';
  advance(); fillPanel(); details(f);
  if(fly){tRX=f.cLat*D2R; tRY=-Math.PI/2-f.cLon*D2R; autoRotate=false; $('spin').textContent='Auto-rotate: off'; targetDist=Math.min(targetDist,1.9)}
}
function closePanel(){selected=null;apSel=null;selPt.visible=false;$('panel').style.display='none';setLine(routeLine,[]);setLine(trailLine,[])}
function fillPanel(){
  const f=selected; if(!f)return;
  $('pc').textContent=f.call; $('pco').textContent=f.country+' · ICAO '+f.id;
  const rows=[...extra(f),['Altitude',Math.round(f.alt*3.281).toLocaleString()+' ft'],['Speed',Math.round(f.v*1.944)+' kt'],['Heading',Math.round(f.hdg)+'°'],
    ['Vertical rate',(f.vr>0?'+':'')+Math.round(f.vr*196.85).toLocaleString()+' ft/min'],['Position',f.cLat.toFixed(2)+', '+(((f.cLon+540)%360)-180).toFixed(2)]];
  $('pd').innerHTML=rows.map(r=>`<dt>${esc(r[0])}</dt><dd>${esc(r[1])}</dd>`).join('');
  $('pl').href='https://www.flightaware.com/live/flight/'+encodeURIComponent(f.call);
}
function search(){
  const q=$('q').value.trim().toUpperCase(); if(!q)return;
  const f=flights.find(x=>x.call===q)||flights.find(x=>x.call.startsWith(q))||flights.find(x=>x.call.includes(q));
  if(f){select(f,true);note()}else note('No aircraft matching “'+q+'” right now. Callsigns use ICAO codes (BAW123, not BA123).');
}
$('go').onclick=search; $('q').onkeydown=e=>{if(e.key==='Enter')search()};
$('x').onclick=closePanel;
$('spin').onclick=()=>{autoRotate=!autoRotate;$('spin').textContent='Auto-rotate: '+(autoRotate?'on':'off')};
$('in').onclick=()=>targetDist=Math.max(1.4,targetDist-.5); $('out').onclick=()=>targetDist=Math.min(6,targetDist+.5);

/* ---------- interaction ---------- */
const cvs=renderer.domElement; let drag=null;
cvs.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY,sx:e.clientX,sy:e.clientY};cvs.setPointerCapture(e.pointerId)});
cvs.addEventListener('pointermove',e=>{
  if(!drag)return; const k=.005*dist/3.2;
  tRY+=(e.clientX-drag.x)*k; tRX=Math.max(-1.4,Math.min(1.4,tRX+(e.clientY-drag.y)*k));
  drag.x=e.clientX; drag.y=e.clientY;
});
cvs.addEventListener('pointerup',e=>{
  if(drag&&Math.hypot(e.clientX-drag.sx,e.clientY-drag.sy)<5)pick(e.clientX,e.clientY);
  drag=null;
});
cvs.addEventListener('wheel',e=>{e.preventDefault();targetDist=Math.max(1.4,Math.min(6,targetDist*(1+e.deltaY*.001)))},{passive:false});
function pick(mx,my){
  if(!pts)return; globe.updateMatrixWorld(); const a=pts.geometry.attributes.position.array, v=new THREE.Vector3();
  let best=null,bd=14;
  for(let i=0;i<flights.length;i++){
    v.set(a[i*3],a[i*3+1],a[i*3+2]).applyMatrix4(globe.matrixWorld);
    if(hidden(flights[i])||v.dot(camera.position)<R*R)continue; // filtered out or far side of the globe
    v.project(camera); const d=Math.hypot((v.x+1)/2*innerWidth-mx,(1-v.y)/2*innerHeight-my);
    if(d<bd){bd=d;best=flights[i]}
  }
  let bestA=null;
  if(!best)airports.forEach(a=>{v.copy(a.p).applyMatrix4(globe.matrixWorld);if(v.dot(camera.position)<R*R)return;v.project(camera);
    const d=Math.hypot((v.x+1)/2*innerWidth-mx,(1-v.y)/2*innerHeight-my);if(d<18&&(!bestA||d<bestA.d))bestA={a,d}});
  best?select(best,false):bestA?openAirport(bestA.a):closePanel();
}
addEventListener('resize',()=>{renderer.setSize(innerWidth,innerHeight);camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix()});

/* ---------- weather radar (RainViewer, free) ---------- */
const rcv=document.createElement('canvas'); rcv.width=2048; rcv.height=1024;
const rctx=rcv.getContext('2d'), rtex=new THREE.CanvasTexture(rcv);
const radar=new THREE.Mesh(new THREE.SphereGeometry(R*1.003,96,64),new THREE.MeshBasicMaterial({map:rtex,transparent:true,depthWrite:false}));
radar.visible=false; globe.add(radar);
let radarLoaded=false, radarOn=false;
async function loadRadar(){
  const meta=await (await fetch('https://api.rainviewer.com/public/weather-maps.json')).json();
  const frame=meta.radar.past[meta.radar.past.length-1], Z=2, N=1<<Z, T=256;
  const src=document.createElement('canvas'); src.width=src.height=N*T; const sx=src.getContext('2d');
  await Promise.all(Array.from({length:N*N},(_,k)=>new Promise(res=>{
    const x=k%N,y=Math.floor(k/N), im=new Image(); im.crossOrigin='anonymous';
    im.onload=()=>{sx.drawImage(im,x*T,y*T);res()}; im.onerror=res;
    im.src=`${meta.host}${frame.path}/${T}/${Z}/${x}/${y}/2/1_1.png`;
  })));
  rctx.clearRect(0,0,rcv.width,rcv.height);
  for(let row=0;row<rcv.height;row++){ // re-project Web Mercator tiles onto an equirectangular texture
    const lat=90-(row+.5)/rcv.height*180; if(Math.abs(lat)>85)continue;
    const my=(1-Math.log(Math.tan(Math.PI/4+lat*D2R/2))/Math.PI)/2;
    rctx.drawImage(src,0,Math.floor(my*src.height),src.width,1,0,row,rcv.width,1);
  }
  rtex.needsUpdate=true; radarLoaded=true;
}
$('rad').onclick=async()=>{
  radarOn=!radarOn; $('rad').textContent='Radar: '+(radarOn?'on':'off');
  if(radarOn&&!radarLoaded){
    try{note('Loading weather radar…');await loadRadar();note()}
    catch(e){radarOn=false;$('rad').textContent='Radar: off';note('Radar failed to load: '+e.message)}
  }
  radar.visible=radarOn;
};

/* ---------- loop ---------- */
let lastAdv=0;
function frame(t){
  requestAnimationFrame(frame);
  if(autoRotate&&!drag)tRY-=.0012;
  globe.rotation.x+=(tRX-globe.rotation.x)*.1; globe.rotation.y+=(tRY-globe.rotation.y)*.1;
  dist+=(targetDist-dist)*.1; camera.position.set(0,0,dist);
  if(t-lastAdv>500){advance();lastAdv=t}
  renderer.render(scene,camera);
}
requestAnimationFrame(frame);
poll(); setInterval(poll,POLL_MS);
