// Estimated Japanese statutory limits when explicit OSM limits are absent.
function mtNavLimit(t={},w=6,info={}){
 const common=info.common??parseSpeedLimit(t.maxspeed),f=info.forward??parseSpeedLimit(t['maxspeed:forward']),b=info.backward??parseSpeedLimit(t['maxspeed:backward']);
 const fallback=t.highway==='motorway'?100:t.highway==='living_street'||t.highway==='service'||t.highway==='track'?30:(w<5.5&&!t.lanes?30:60);
 return Math.min(f??common??fallback,b??common??fallback)/3.6;
}
// Destination routing and driving for MT DRIVING LAB. No prerecorded routes.
// Length includes the trailer rear overhang measured from the tractor centre.
function mtProfile(v,setup,avoid=true){
 const length=v.semi?v.l/2+1.65+4.9+11.6/2:v.l;
 const size=Math.max(0,(length-4)/9,(v.w-1.6)/1.1,(v.wb-2.5)/5);
 return {width:v.w,height:v.h,length,size,semi:v.semi,heavy:v.truck&&setup.mass>3500,tons:setup.mass/1000,avoid};
}
function mtMeasure(x,unit='m'){
 const m=String(x??'').trim().match(/^(\d+(?:\.\d+)?)\s*(m|t|kg)?$/i);
 if(!m||+m[1]<=0)return Infinity;
 const u=m[2]?.toLowerCase()||unit;
 return u===unit?+m[1]:u==='kg'&&unit==='t'?+m[1]/1000:Infinity;
}
function mtRoadCost(e,p){
 const t=e.tags||{},w=mtMeasure(t.width),type=t.highway||e.type;
 if([t.motor_vehicle??t.vehicle??t.access].some(x=>x==='no'||x==='private')||
    (p.semi&&t.trailer==='no')||(p.heavy&&t.hgv==='no')||
    p.width>Math.min(w,mtMeasure(t.maxwidth),mtMeasure(t['maxwidth:physical']))||
    p.height>Math.min(mtMeasure(t.maxheight),mtMeasure(t['maxheight:physical']))||
    p.length>mtMeasure(t.maxlength)||p.tons>mtMeasure(t.maxweight,'t'))return Infinity;
 const width=Number.isFinite(w)?w:e.w||6;
 const desired=p.width+(e.dir?.85:1.9)+p.size*(e.dir?.4:1.8);
 const tight=Math.max(0,desired-width);
 const minor=/^(track|service|living_street)$/.test(type)?1:/^(residential|unclassified)$/.test(type)?.35:0;
 return 1+tight*tight*(.32+.38*p.size)+minor*(.07+.86*p.size);
}
// Count junction manoeuvres, ignoring ordinary bends and artificial goal links.
function mtTurn(a,b,n,p){
 if(!a||b.l<.01)return null;
 const angle=Math.acos(Math.max(-1,Math.min(1,Math.cos(a.angle-b.angle))));
 if(angle<.61)return null;
 const reverse=a.e===b.e&&angle>2.9;
 if(!reverse&&n.degree<3)return null;
 const narrow=Math.max(0,6.5-Math.min(a.e.w||6,b.e.w||6));
 const sharp=angle/(Math.PI/2);
 return (reverse?450*(1+p.size):0)+(p.avoid?65+45*p.size:0)*sharp+
    p.size*(22+18*narrow+(p.semi?45:0))*sharp*sharp;
}
function mtFindRoute(edges,start,goal,heading,profile){
 const graph=new Map(),nodes=[],key=(p,h)=>Math.round(p.x*10)+','+Math.round(p.y*10)+','+(h??'');
 function vertex(p,h){const k=key(p,h);let n=graph.get(k);if(!n){n={...p,links:[],degree:0,id:nodes.length};nodes.push(n);graph.set(k,n)}return n}
 const connect=(a,b,e)=>{let l=Math.hypot(b.x-a.x,b.y-a.y);if(l>.00001)a.links.push({b,l,e})};
 function projection(e,p){const dx=e.b.x-e.a.x,dy=e.b.y-e.a.y,t=Math.max(0,Math.min(1,((p.x-e.a.x)*dx+(p.y-e.a.y)*dy)/(dx*dx+dy*dy||1)));return {x:e.a.x+t*dx,y:e.a.y+t*dy,t,d:Math.hypot(p.x-e.a.x-t*dx,p.y-e.a.y-t*dy)}}
 let begin=[],end=[],best=Infinity,blocked=Infinity;
 for(const e of edges){
  if(Math.hypot(e.a.x-e.b.x,e.a.y-e.b.y)<.05)continue;
  e.factor=mtRoadCost(e,profile);if(!Number.isFinite(e.factor)){blocked=Math.min(blocked,projection(e,goal).d);continue;}
  e.u=vertex(e.a,e.ha);e.v=vertex(e.b,e.hb);
  e.u.degree++;e.v.degree++;
  if(e.dir>=0)connect(e.u,e.v,e);if(e.dir<=0)connect(e.v,e.u,e);
  const p=projection(e,start),q=projection(e,goal),a=Math.atan2(e.b.x-e.a.x,e.a.y-e.b.y),dot=Math.cos(a-heading);
  if(p.d<Math.max(7,(e.w||6)/2+2)&&((dot>.2&&e.dir>=0)||(dot<-.2&&e.dir<=0)))begin.push({e,p,forward:dot>0});
  if(q.d<best){best=q.d;end=[{e,p:q}]}else if(q.d<=best+.001&&Math.hypot(q.x-end[0].p.x,q.y-end[0].p.y)<.01)end.push({e,p:q});
 }
 if(blocked+12<best)throw Error('目的地付近の道路は車両条件に合わないよ　別の道路を選んでね');
 if(!begin.length)throw Error('車両の進行方向に接続する道路が見つからないよ');
 if(!end.length||best>400)throw Error('目的地付近に道路がないよ　道路を拡大して選んでね');
 begin.sort((a,b)=>a.p.d-b.p.d);begin=begin.filter(z=>z.p.d<=begin[0].p.d+1.2).slice(0,6);
 const src={...start,id:nodes.length,links:[]},dst={...end[0].p,id:nodes.length+1,links:[]};
 for(const {e,p,forward} of begin){
  const next=forward?e.v:e.u;
  src.links.push({b:next,l:Math.hypot(next.x-p.x,next.y-p.y)+p.d*2,e});
  for(const z of end)if(z.e===e&&(forward?z.p.t>=p.t:z.p.t<=p.t))src.links.push({b:dst,l:Math.hypot(z.p.x-p.x,z.p.y-p.y)+p.d,e});
 }
 for(const {e,p} of end){if(e.dir>=0)e.u.links.push({b:dst,l:Math.hypot(p.x-e.u.x,p.y-e.u.y),e});if(e.dir<=0)e.v.links.push({b:dst,l:Math.hypot(p.x-e.v.x,p.y-e.v.y),e})}
 const heap=[],push=x=>{let i=heap.length;heap.push(x);while(i){let j=(i-1)>>1;if(heap[j].f<=x.f)break;heap[i]=heap[j];i=j}heap[i]=x},pop=()=>{let a=heap[0],b=heap.pop();if(heap.length){let i=0;while(i*2+1<heap.length){let j=i*2+1;if(j+1<heap.length&&heap[j+1].f<heap[j].f)j++;if(heap[j].f>=b.f)break;heap[i]=heap[j];i=j}heap[i]=b}return a};
 // A state ends on a directed link. Different approaches to a junction
 // must remain candidates until the cost of leaving it is known.
 const bestCost=new Map(),heur=n=>Math.hypot(n.x-dst.x,n.y-dst.y);
 push({n:src,g:0,f:0,via:null,prev:null,turns:0});
 while(heap.length){
  const state=pop(),{n,g,via}=state;
  if(via&&g!==bestCost.get(via))continue;
  if(n===dst){
   const path=[];
   for(let s=state;s.via;s=s.prev){
    const e=s.via.e;
    path.push({x:s.n.x,y:s.n.y,w:e.w||6,dir:e.dir,limit:e.limit||14});
   }
   path.push({...start,w:path.at(-1).w,limit:path.at(-1).limit});
   path.turns=state.turns;
   return path.reverse();
  }
  for(const l of n.links){
   if(l.angle==null)l.angle=n===src?heading:Math.atan2(l.b.y-n.y,l.b.x-n.x)+Math.PI/2;
   const turn=mtTurn(via,l,n,profile);
   const c=g+l.l*l.e.factor+(turn??0);
   if(c>=(bestCost.get(l)??Infinity))continue;
   bestCost.set(l,c);
   push({n:l.b,g:c,f:c+heur(l.b),via:l,prev:state,turns:state.turns+Number(turn!==null)});
  }
 }
 throw Error('車両条件と一方通行を満たす経路が見つからないよ');
}
// Build a lane-centred route with corner rounding that respects the available width.
function mtRouteSamples(path){
 const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),lerp=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,limit:Math.min(a.limit||14,b.limit||14),w:Math.min(a.w||6,b.w||6)});
 const raw=[];
 for(const p of path){if(raw.length&&dist(raw.at(-1),p)<.08)continue;raw.push(p)}
 // Remove redundant nearly collinear map vertices. Keep changes in road width or speed limit.
 const simple=[];
 for(const p of raw){while(simple.length>=2){
  const a=simple.at(-2),b=simple.at(-1),l=dist(a,b),r=dist(b,p);
  const dot=((b.x-a.x)*(p.x-b.x)+(b.y-a.y)*(p.y-b.y))/(l*r||1);
  const cross=Math.abs((p.x-a.x)*(b.y-a.y)-(p.y-a.y)*(b.x-a.x))/(dist(a,p)||1);
  if(dot<.997||cross>.17||Math.abs((p.w||6)-(b.w||6))>.5||(p.limit||14)!==(b.limit||14))break;
  simple.pop();
 }simple.push(p)}
 if(simple.length<2)return simple.map((p,i)=>({...p,s:i,v:0}));
 const unit=(a,b)=>{const l=dist(a,b)||1;return {x:(b.x-a.x)/l,y:(b.y-a.y)/l}};
 const lane=simple.map((p,i)=>{
  if(!i)return p;
  const a=unit(simple[i-1],p),b=i+1<simple.length?unit(p,simple[i+1]):a;
  const dot=a.x*b.x+a.y*b.y,offset=Math.min(1.55,Math.max(0,(p.w||6)*.23)),m=offset/Math.max(.75,1+dot);
  return {...p,x:p.x+(a.y+b.y)*m,y:p.y-(a.x+b.x)*m};
 });
 const pts=[lane[0]];
 for(let i=1;i<lane.length-1;i++){
  const a=lane[i-1],b=lane[i],c=lane[i+1],l=dist(a,b),r=dist(b,c);
  if(l<.08||r<.08)continue;
  const v1=unit(a,b),v2=unit(b,c),angle=Math.acos(Math.max(-1,Math.min(1,v1.x*v2.x+v1.y*v2.y)));
  if(angle<.045){pts.push(b);continue}
  const width=Math.min(a.w||6,b.w||6,c.w||6),cut=Math.min(9,width*.9,l*.43,r*.43,Math.max(6.5*Math.tan(angle/2),Math.min(9,0.22/Math.max(.001,Math.sin(angle/2)))));
  const u=lerp(b,a,cut/l),v=lerp(b,c,cut/r),n=Math.max(4,Math.ceil(cut*2));
  pts.push(u);
  for(let j=1;j<=n;j++){const t=j/n;pts.push(lerp(lerp(u,b,t),lerp(b,v,t),t))}
 }
 pts.push(lane.at(-1));const out=[{...pts[0],s:0,v:pts[0].limit||14}];
 for(let i=1;i<pts.length;i++){const a=pts[i-1],b=pts[i],l=dist(a,b);if(l<.02)continue;const n=Math.ceil(l/1.3);for(let j=1;j<=n;j++){const p=lerp(a,b,j/n);out.push({...p,s:out.at(-1).s+l/n,v:p.limit||14})}}
 // Estimate curvature over physical distance rather than individual OSM vertices.
 const sampleAt=(distance)=>{let lo=0,hi=out.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(out[m].s<distance)lo=m;else hi=m}const a=out[lo],b=out[hi];return lerp(a,b,Math.max(0,Math.min(1,(distance-a.s)/(b.s-a.s||1))))};
 for(let i=1;i<out.length-1;i++){
  const b=out[i],span=Math.min(5,b.s,out.at(-1).s-b.s);if(span<.4)continue;
  const a=sampleAt(b.s-span),c=sampleAt(b.s+span),ab=dist(a,b),bc=dist(b,c),ac=dist(a,c);
  const curvature=2*Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))/Math.max(.001,ab*bc*ac);
  // Maintain the speed limit whenever the predicted lateral acceleration is acceptable.
  if(curvature*b.v*b.v>2.4)b.v=Math.min(b.v,Math.sqrt(2.4/curvature));
 }
 out.at(-1).v=0;
 for(let i=out.length-2;i>=0;i--)out[i].v=Math.min(out[i].v,Math.sqrt(out[i+1].v**2+2*1.65*(out[i+1].s-out[i].s)));
 return out;
}
// Continuous segment projection, not nearest discrete point. Limit the forward search
// to avoid skipping nearby branches of a hairpin or successive intersection.
function mtNavTrack(F,loc,c,s,v){
 let best=null,bd=Infinity,score=Infinity;
 const progress=s.progress||0,stop=progress+Math.max(15,v*2.1);
 let start=s.i;while(start>0&&F[start].s>progress-9)start--;
 for(let i=start;i<F.length-1;i++){
  if(F[i].s>stop&&best)break;
  const a=loc(F[i]),b=loc(F[i+1]),dx=b.x-a.x,dy=b.y-a.y,l2=dx*dx+dy*dy;
  if(l2<1e-8)continue;
  const t=Math.max(0,Math.min(1,((c.x-a.x)*dx+(c.y-a.y)*dy)/l2)),x=a.x+t*dx,y=a.y+t*dy,along=F[i].s+(F[i+1].s-F[i].s)*t,d2=(x-c.x)**2+(y-c.y)**2;
  const r=d2+.012*Math.max(0,along-progress-4)**2+.12*Math.max(0,progress-along-1)**2;
  if(r<score){score=r;bd=d2;best={i,t,along,x,y,dx,dy}}
 }
 if(!best)return null;
 s.progress=Math.max(progress,best.along);while(s.i<F.length-2&&F[s.i+1].s<=s.progress)s.i++;
 const at=distance=>{
  let i=s.i;while(i<F.length-2&&F[i+1].s<distance)i++;
  const f=F[i],g=F[i+1],t=Math.max(0,Math.min(1,(distance-f.s)/(g.s-f.s||1))),a=loc(f),b=loc(g);
  return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,v:f.v+(g.v-f.v)*t,w:Math.min(f.w||6,g.w||6)};
 };
 return {...best,bd,at};
}
// Road-width-aware deviation monitor. Temporary excursions trigger recovery;
// only a sustained, unrecoverable deviation ends navigation.
function mtNavDeparture(s,offset,roadWidth,elapsed){
 const soft=Math.max(9,roadWidth*.5+4.5),hard=soft+7;
 if(offset>2.7)s.recovering=true;
 else if(offset<1.6)s.recovering=false;
 if(s.recovering){
  if(offset<(s.recoverBest??Infinity)-.4){
   s.recoverBest=offset;s.lastProgress=s.time;
  }
 }else s.recoverBest=Infinity;
 if(offset>soft){
  s.offTime=(s.offTime||0)+elapsed;
  if(offset<(s.offBest??Infinity)-.4){
   s.offBest=offset;s.offStall=0;
  }else s.offStall=(s.offStall||0)+elapsed;
 }else if(offset<soft-1.2){
  s.offTime=0;s.offStall=0;s.offBest=Infinity;
 }else{
  s.offTime=Math.max(0,(s.offTime||0)-elapsed);s.offStall=Math.max(0,(s.offStall||0)-elapsed);
 }
 s.hardTime=offset>hard?(s.hardTime||0)+elapsed:Math.max(0,(s.hardTime||0)-elapsed*2);
 return s.hardTime>.8||(s.offTime>4&&s.offStall>3.5)||s.offTime>8;
}
function createMTNavigation(){
 let manualRoute=null,selecting=false,busy=false,token=0,restore=null,drawAt=0;
 const dialog=$('navDialog'),status=$('navStatus'),button=$('navOpen'),host=$('navMapHost'),cv=$('courseMap'),card=cv.closest('.mapCard');
 const world=(d,x,y)=>d.jp?jpGlobal(d.jp.o,x,y):{x,y};
 const local=(d,p)=>d.jp?{x:(p.x-d.jp.o.x)*d.jp.o.s,y:p.y-d.jp.o.y}:p;
 const sleep=()=>new Promise(r=>setTimeout(r,0));
 function open(){if(mapLoading||garagePaused||settingsPaused)return;if(autoSession)autoEnd('目的地を変更');if(Math.hypot(car.v,car.u)>.3){say('停車してから目的地を設定してね',true);return}if(!courses[mode]?.segments?.length){say('道路のあるコースを選んでね',true);return}
  $('navTurns').disabled=$('navSearch').disabled=false;clearControls();selecting=true;busy=false;token++;restore={parent:card.parentNode,next:card.nextSibling,w:cv.width,h:cv.height,follow:overviewFollow};overviewFollow=false;host.append(card);dialog.showModal();size();status.textContent='地図をクリックして目的地を指定　ホイールで拡大縮小・ドラッグで移動';$('navCancel').focus();drawAt=0;
 }
 function size(){if(!selecting)return;const r=cv.parentNode.getBoundingClientRect(),fallback=host.getBoundingClientRect();cv.width=Math.max(320,Math.floor(r.width||fallback.width));cv.height=Math.max(220,Math.floor(r.height||fallback.height-76));miniBackground=null;}
 function close(){token++;busy=false;selecting=false;if(restore){restore.parent.insertBefore(card,restore.next);cv.width=restore.w;cv.height=restore.h;overviewFollow=restore.follow;restore=null;miniBackground=null;}if(dialog.open)dialog.close();clearControls();last=performance.now();accumulator=0;}
 button.onclick=open;$('navCancel').onclick=close;dialog.addEventListener('cancel',e=>{e.preventDefault();close()});window.addEventListener('resize',size);
 async function nationalEdges(d,goal,alive){
  const start=world(d,car.x,car.y),a=d.jp.a,dx=goal.x-start.x,dy=goal.y-start.y,L=Math.hypot(dx,dy);
  if(L>50000)throw Error('現在は直線距離50km以内の目的地に対応しているよ');
  const pad=Math.min(6500,Math.max(2200,L*.22)),minX=Math.floor((Math.min(start.x,goal.x)-pad)/1000),maxX=Math.floor((Math.max(start.x,goal.x)+pad)/1000),minY=Math.floor((Math.min(start.y,goal.y)-pad)/1000),maxY=Math.floor((Math.max(start.y,goal.y)+pad)/1000);
  const tiles=[];for(let i=minX;i<=maxX;i++)for(let j=minY;j<=maxY;j++){const x=i*1000+500,y=j*1000+500,t=clamp(((x-start.x)*dx+(y-start.y)*dy)/(L*L||1),0,1);if(Math.hypot(x-start.x-dx*t,y-start.y-dy*t)<=pad+800)tiles.push([i,j])}
  if(tiles.length>900)throw Error('探索区画が多すぎるよ　近い目的地を選んでね');
  const seen=new Set(),edges=[],decoder=new TextDecoder();
  for(let i=0;i<tiles.length;i+=6){
   if(!alive())throw Error('中止');
   status.textContent='道路データを取得中 '+Math.min(i+6,tiles.length)+' / '+tiles.length;
   const bodies=await Promise.all(tiles.slice(i,i+6).map(([x,y])=>jpBody(a,x,y,alive)));
   for(const b of bodies){if(!b)continue;const lines=decoder.decode(await jpInflate(b.buf,b.raw)).split('\n');for(const line of lines){
    if(!line)continue;const [kind,id,t,pts]=JSON.parse(line);
    if(!t||!Array.isArray(pts)||pts.length<2||! /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|track|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$/.test(t.highway)||['no','private'].includes(t.motor_vehicle||t.vehicle||t.access)||t.area==='yes'||['parking_aisle','driveway'].includes(t.service)||seen.has(id))continue;
    seen.add(id);const p=pts.map(q=>local(d,jpWorld(q[1]/1e7,q[0]/1e7))),dir=signedOneWay({signTags:t,highway:t.highway}),w=Number(t.width)||(/motorway|trunk/.test(t.highway)?10:Math.max(4,Number(t.lanes||2)*3));
    for(let j=1;j<p.length;j++){edges.push({a:p[j-1],b:p[j],w,dir,tags:t,limit:mtNavLimit(t,w)});if(edges.length>650000)throw Error('道路数が上限に達したよ　近い目的地を選んでね')}
   }}
   await sleep();
  }
  return edges;
 }
 async function choose(e){if(!selecting||busy||mapDragged)return;const t=overviewTransform(),q=overviewPoint(e,t);return choosePoint({x:t.o.cx+(q.x-t.w/2)/t.scale,y:t.o.cy+(q.y-t.h/2)/t.scale});}
 async function choosePoint(goal){if(!selecting||busy)return;const t=overviewTransform(),d=t.d,id=++token,original=car,k=mode;
  if(goal.x<t.b.minX||goal.x>t.b.maxX||goal.y<t.b.minY||goal.y>t.b.maxY)return;
  busy=true;$('navTurns').disabled=$('navSearch').disabled=true;status.textContent='経路探索中…';await sleep();
  const alive=()=>selecting&&id===token&&car===original&&mode===k&&courses[k]===d;
  try{
   const edges=d.jp?await nationalEdges(d,goal,alive):d.segments.map(z=>({a:{x:z.x,y:z.y},b:{x:z.x2,y:z.y2},tags:z.osm?.signTags||z.osm,type:z.osm?.highway,ha:z.a?.h,hb:z.b?.h,w:z.w||d.width,dir:signedOneWay(z.osm),limit:mtNavLimit(z.osm?.signTags||z.osm||{},z.w||d.width,z.speedInfo||{})}));
   if(!alive())return;status.textContent='A*で道路経路を探索中…';await sleep();if(!alive())return;
   const path=mtFindRoute(edges,{x:car.x,y:car.y},local(d,goal),car.a,mtProfile(vehicle,garageConfig,$("navTurns").checked)),samples=mtRouteSamples(path);
   if(samples.length<2||samples.at(-1).s<3)throw Error('目的地が近すぎるよ');
   const route=samples.map(p=>({...world(d,p.x,p.y),s:p.s,v:p.v,w:p.w}));
   $('navSummary').textContent=vehicle.name+' ／ '+formatDistance(samples.at(-1).s)+' ／ 右左折 約'+path.turns+'回';
   const choice=$('navChoice');choice.returnValue='cancel';choice.showModal();await new Promise(resolve=>choice.addEventListener('close',resolve,{once:true}));if(!alive()||choice.returnValue==='cancel'||!['manual','auto'].includes(choice.returnValue))return;
   close();clearControls();manualRoute=null;if(choice.returnValue==='manual'){manualRoute={route,mode:k,vehicle,setup:garageConfig};say('目的地への経路を表示');return;}autoSession={navigation:true,car,mode,vehicle,setup:garageConfig,route,i:0,time:0,clock:0};
   car.parking=false;car.clutch=1;car.gear=1;if(!car.running&&(car.engineDamage||0)<1){car.running=true;car.ignitionOff=false;car.omega=1500*rpmToRad;car.stallTime=0}
   $('autoBadge').hidden=false;$('autoOpen')?.classList.add('active');say('目的地への自動運転を開始');
  }catch(err){if(alive())status.textContent=err.message;}finally{if(id===token){busy=false;$('navTurns').disabled=$('navSearch').disabled=false;status.textContent=status.textContent.startsWith('A*')?'地図で目的地を選択':status.textContent;}}
 }
 function overlay(t){if(manualRoute&&(manualRoute.vehicle!==vehicle||manualRoute.setup!==garageConfig||manualRoute.mode!==mode))manualRoute=null;const s=autoSession?.navigation?autoSession:manualRoute;if(!s||s.mode!==mode)return;const g=t.cv.getContext('2d'),F=s.route;g.save();g.strokeStyle='#48d5ff';g.lineWidth=3;g.lineJoin='round';g.beginPath();const stride=Math.max(1,Math.floor(F.length/15000));for(let i=0;i<F.length;i+=stride){const p=F[i];if(i===0)g.moveTo(t.X(p.x),t.Y(p.y));else g.lineTo(t.X(p.x),t.Y(p.y))}const p=F.at(-1);g.lineTo(t.X(p.x),t.Y(p.y));g.stroke();g.fillStyle='#ffb95a';g.beginPath();g.arc(t.X(p.x),t.Y(p.y),6,0,Math.PI*2);g.fill();g.restore();}
 function frame(now){if(now-drawAt>70){drawAt=now;drawCourseMini();}return selecting}
 function telemetry(s){$('autoStatus').textContent='目的地へ / 残り '+formatDistance(Math.max(0,s.route.at(-1).s-(s.progress||0)))+' / '+Math.round(Math.hypot(car.v,car.u)*3.6)+' km/h'+(s.stopping?' / 停止中':s.recovering?' / 経路へ復帰中':'')}
 function end(reason,park=false){const same=car===autoSession?.car;autoSession=null;clearControls();if(same){car.throttle=0;car.brake=0;}if(park&&same){car.gear=0;car.parking=true;car.clutch=1}$('autoBadge').hidden=true;$('autoOpen')?.classList.remove('active');say(reason,false,5)}
 function step(dt,s){
  if(car!==s.car||mode!==s.mode||vehicle!==s.vehicle||garageConfig!==s.setup){end('車両またはコースが変更された');return}
  const c=car,d=courses[mode],F=s.route,v=Math.hypot(c.v,c.u);s.time+=dt;s.clock+=dt;
  if(s.clock>.045||!s.cmd){
   const elapsed=s.clock;s.clock=0;const T=mtNavTrack(F,p=>local(d,p),c,s,v);
   if(!T){end('経路データ異常',true);return}
   const q=T.at(s.progress),remain=F.at(-1).s-s.progress,finish=local(d,F.at(-1)),goalDist=Math.hypot(c.x-finish.x,c.y-finish.y),offset=Math.sqrt(T.bd);
   if(s.progress>(s.progressMark||0)+.7){s.progressMark=s.progress;s.lastProgress=s.time}
   const departed=mtNavDeparture(s,offset,q.w,elapsed);
   const look=s.recovering?clamp(Math.max(4.5+v*.35,offset*.85+3),5,12):clamp(3.5+v*.43,3.5,9.5),p=T.at(s.progress+look),L=Math.max(1.8,Math.hypot(p.x-c.x,p.y-c.y));
   const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x)),err=wrap(Math.atan2(p.x-c.x,c.y-p.y)-c.a);
   // A bend can put the look-ahead point far to the side. Slow down and steer through
   // it; only sustained severe departure or a genuine lack of progress ends the run.
   let target=Math.min(q.v,Math.sqrt(2*1.7*Math.max(0,remain+.65)));
   const upcoming=T.at(s.progress+Math.max(2,v*.5));
   target=Math.min(target,Math.sqrt(upcoming.v**2+2*1.65*Math.max(2,v*.5)));
   if(Math.abs(err)>.75)target=Math.min(target,Math.max(1.5,6.0-Math.abs(err)*2.5));
   if(s.recovering)target=Math.min(target,2.6);
   if(remain<5&&goalDist<2.35)s.stopping='目的地に到着';
   else if(remain<5)target=Math.max(target,1.35);
   if(departed)s.stopping='経路逸脱から復帰できないため停止';
   if(c.engineDamage>=1||c.v<-1.5)s.stopping='車両異常で停止';
   const waiting=d.jp&&Math.max(Math.abs(c.x-d.jp.x),Math.abs(c.y-d.jp.y))>650;
   if(waiting){target=0;s.lastProgress=s.time;s.waitTime=(s.waitTime||0)+elapsed;if(s.waitTime>45)s.stopping='周辺地図の読み込み待ちで停止'}
   else s.waitTime=0;
   if(s.time-(s.lastProgress||0)>22)s.stopping='走行が進まないため停止';
   if(s.stopping&&v<.3){end(s.stopping,true);return}
   // Sequential upshifts, synchronise to wheel speed and finish clutch re-engagement
   // before accepting another request. Downshifts remain RPM-limited.
   let gear=Math.max(1,c.gear),rpm=c.omega*radToRPM;
   const wheel=Math.max(0,c.v)/radius,gearRPM=g=>wheel*ratio[g]*finalDrive*radToRPM;
   if(s.shift!=null&&c.gear===s.shift){s.shift=null;s.shiftReady=s.time+.8;}
   if(!s.stopping&&s.shift==null&&s.time>=(s.shiftReady||0)){
    if(gear<5&&rpm>4750&&gearRPM(gear+1)>1750&&target>v-.35&&c.clutch<.18&&Math.abs(err)<.34)gear++;
    else if(gear>1&&(v<3.3||rpm<1450||target<4&&v<5)&&gearRPM(gear-1)<4450)gear--;
    if(gear!==c.gear)s.shift=gear>c.gear?Math.min(gear,Math.max(1,c.gear+1)):gear;
   }
   if(s.shift!=null&&c.clutch>.88)c.gear=s.shift;
   target=Math.max(0,target-.22);
   let throttle=clamp((target-v)*.35+.06,0,1),brake=clamp((v-target-.08)*.45,0,.9),clutch=0;
   if(v<4&&target>.8){
    clutch=clamp(.68-v*.17+(1700-rpm)/3500,.05,.86);
    if(v<target-.15)throttle=Math.max(throttle,.35);
   }
   if(s.shift!=null){clutch=1;throttle=0}
   if(brake>.05){throttle=0;if(v<3)clutch=1}
   if(target<.4){throttle=0;brake=.6;clutch=1}
   if(!c.running&&c.engineDamage<1&&v<2&&!s.stopping){c.running=true;c.ignitionOff=false;c.omega=1500*rpmToRad;c.stallTime=0}
   if(s.stopping){throttle=0;brake=.9;clutch=1}
   const pursuit=Math.abs(err)>1.25?Math.sign(err)*Math.max(Math.abs(Math.atan(wheelbase*2*Math.sin(err)/L)),.49):Math.atan(wheelbase*2*Math.sin(err)/L);
   const steer=clamp((pursuit+Math.atan2(c.u,Math.max(1,c.v))*.6-c.yaw*.09)/(.51/(1+Math.abs(c.v)*.025)),-1,1);
   s.cmd={throttle,brake,clutch,steer,turn:s.recovering||Math.abs(err)>.3};
  }
  const q=s.cmd;c.parking=false;c.steer=approach(c.steer,q.steer,dt*(q.turn?Math.max(steerRate,Math.min(rapidSteerRate,1.9)):steerRate));c.throttle=approach(c.throttle,q.throttle,dt*2);c.brake=approach(c.brake,q.brake,dt*4);c.clutch=approach(c.clutch,q.clutch,dt*4);
 }
 return {get selecting(){return selecting},choose,choosePoint,overlay,frame,step,telemetry,end};
}
