// Navigation revision 22 — use the generated lane boundaries at each station.
// Estimated Japanese statutory limits when explicit OSM limits are absent.
function mtNavLimit(t={},w=6,info={},direction=0){
 const common=info.common??parseSpeedLimit(t.maxspeed),f=info.forward??parseSpeedLimit(t['maxspeed:forward']),b=info.backward??parseSpeedLimit(t['maxspeed:backward']);
 const fallback=t.highway==='motorway'?100:t.highway==='living_street'||t.highway==='service'||t.highway==='track'?30:(w<5.5&&!t.lanes?30:60);
 return (direction>0?(f??common??fallback):direction<0?(b??common??fallback):Math.min(f??common??fallback,b??common??fallback))/3.6;
}
// Destination routing and driving for MT DRIVING LAB. No prerecorded routes.
// Length includes the trailer rear overhang measured from the tractor centre.
// Match the car's configured road-wheel lock. Leave a small steering margin
// for low-speed swept-path planning, as in the previous .48-radian model.
function mtNavMaxSteer(setup){const d=setup?.maxSteerDeg;return Number.isFinite(d)?Math.max(25,Math.min(50,d))*Math.PI/180:40*Math.PI/180;}
function mtNavPlanningLock(setup){return mtNavMaxSteer(setup)*(.48/.51);}
function mtProfile(v,setup,avoid=true,roadPreference="balanced"){
 const length=v.semi?v.l/2+1.65+4.9+11.6/2:v.l;
 const size=Math.max(0,(length-4)/9,(v.w-1.6)/1.1,(v.wb-2.5)/5);
 const grip=Math.max(.05,Math.min(setup.frontGrip||1,setup.rearGrip||1));
 const rollLimit=9.81*v.w*.36/Math.max(.25,setup.cgHeight||.5);
 const control={lateral:Math.max(.35,Math.min(2.4,2.4*grip,rollLimit*.65)/(1+.25*size)),brake:Math.max(.25,Math.min(1.65,1.65*grip,1.65*(setup.brake||1))/(1+.12*size)),range:320,width:v.w,turnRadius:v.wb/Math.tan(mtNavPlanningLock(setup))*(v.semi?1.35:1)};
 return {control,width:v.w,height:v.h,length,size,turnRadius:v.wb/Math.tan(mtNavPlanningLock(setup))*(v.semi?1.35:1),semi:v.semi,heavy:v.truck&&setup.mass>3500,tons:setup.mass/1000,avoid,roadPreference};
}
function mtMeasure(x,unit='m'){
 const m=String(x??'').trim().match(/^(\d+(?:\.\d+)?)\s*(m|t|kg)?$/i);
 if(!m||+m[1]<=0)return Infinity;
 const u=m[2]?.toLowerCase()||unit;
 return u===unit?+m[1]:u==='kg'&&unit==='t'?+m[1]/1000:Infinity;
}
// A road can be high-speed even when it is free; paid surface roads also count.
function mtNavExpress(e,p){
 const t=e.tags||{},type=t.highway||e.type||'';
 const paid=p.heavy?(t['toll:hgv']??t.toll):(t['toll:motorcar']??t.toll);
 return /^(motorway|motorway_link)$/.test(type)||t.motorroad==='yes'||/^(yes|true|1)$/i.test(String(paid??''));
}
// Controlled-access roads, not merely tolled surface streets.
function mtNavControlled(e){
 const t=e?.tags||e?.signTags||e?.osm?.signTags||{},type=t.highway||e?.highway||e?.osm?.highway||e?.type||'';
 return /^(motorway|motorway_link)$/.test(type)||t.motorroad==='yes';
}
function mtNavCurrentRoad(d,c){
 const hit=contactDeckAt(d,c.x,c.y,c.h+.25);
 if(hit?.z)return hit.z;
 let best=null,score=Infinity;
 for(const z of contactNeighbors(d,c.x,c.y)){
  if(z.l<.05)continue;
  const t=clamp(((c.x-z.x)*z.dx+(c.y-z.y)*z.dy)/(z.l*z.l),0,1);
  const distance=Math.hypot(c.x-z.x-z.dx*t,c.y-z.y-z.dy*t),dh=Math.abs(roadHeightAt(z,t)-c.h);
  if(distance>z.w*.5+.3||dh>1.05)continue;
  const rank=distance+dh*3;
  if(rank<score){score=rank;best=z;}
 }
 return best;
}
function mtNavMain(e){
 const t=e?.tags||e?.signTags||e?.osm?.signTags||{},type=t.highway||e?.highway||e?.osm?.highway||e?.type||'';
 return mtNavControlled(e)&&!/_link$/.test(type);
}
function mtNavForbiddenTurn(a,b,n){
 if(!a||b.l<.01)return false;
 const dot=Math.cos(a.angle-b.angle);
 const controlled=mtNavControlled(a.e)||mtNavControlled(b.e);
 if(dot<-.85&&[a.e.tags?.restriction,b.e.tags?.restriction].includes("no_u_turn"))return true;
 if(!controlled)return false;
 // Opposite directed edge, hairpin at a motorway junction, or an
 // almost-reversed carriageway transfer. Do not penalize: remove it.
 if(a.e===b.e&&dot<-.5)return true;
 if(dot<-.5&&(mtNavMain(a.e)||mtNavMain(b.e)||(a.e.way??a.e.wayId)!==(b.e.way??b.e.wayId)))return true;
 // A sharp actual bend within one ramp is allowed, unlike a reversal.
 if(dot<-.90&&(a.e.way??a.e.wayId)==null)return true;
 // Maintenance/service crossovers from a continuing motorway mainline.
 const minor=e=>/^(service|track|path)$/.test(e.type||e.tags?.highway||'');
 const other=mtNavMain(a.e)?b.e:mtNavMain(b.e)?a.e:null;
 if(other&&minor(other)&&n.degree>=3)return true;
 return false;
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
 const base=1+tight*tight*(.32+.38*p.size)+minor*(.07+.86*p.size);
 // Soft preference, not a prohibition: retain access roads and allow a
 // necessary expressway segment. All factors stay >=1 for the A* heuristic.
 const express=mtNavExpress(e,p);
 const preference=p.roadPreference==='express'?(express?1:1.85):p.roadPreference==='local'?(express?3.2:1):1;
 return base*preference;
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
    p.size*(22+18*narrow+(p.semi?45:0))*sharp*sharp+Math.max(0,(p.turnRadius||5)-4)*sharp*sharp*(2+narrow);
}
function mtFindRoute(edges,start,goal,heading,profile){
 const graph=new Map(),nodes=[],key=(p,h)=>Math.round(p.x*10)+','+Math.round(p.y*10)+','+(h??'');
 function vertex(p,h){const k=key(p,h);let n=graph.get(k);if(!n){n={...p,links:[],degree:0,id:nodes.length};nodes.push(n);graph.set(k,n)}return n}
 const connect=(a,b,e)=>{let l=Math.hypot(b.x-a.x,b.y-a.y);if(l>.00001)a.links.push({b,l,e})};
 function projection(e,p){const dx=e.b.x-e.a.x,dy=e.b.y-e.a.y,t=Math.max(0,Math.min(1,((p.x-e.a.x)*dx+(p.y-e.a.y)*dy)/(dx*dx+dy*dy||1)));return {x:e.a.x+t*dx,y:e.a.y+t*dy,t,d:Math.hypot(p.x-e.a.x-t*dx,p.y-e.a.y-t*dy)}}
 let begin=[],end=[],best=Infinity,blocked=Infinity;
 for(const e of edges){
  if(Math.hypot(e.a.x-e.b.x,e.a.y-e.b.y)<.05)continue;
  e.factor=mtRoadCost(e,profile);
  const denied=profile.blocked?.some(p=>(!p.way||p.way===e.way)&&projection(e,p).d<p.r&&(e.ha==null||Math.abs((e.ha+e.hb)*.5-p.h)<4));
  if(denied)e.factor=Infinity;if(!Number.isFinite(e.factor)){blocked=Math.min(blocked,projection(e,goal).d);continue;}
  e.u=vertex(e.a,e.ha);e.v=vertex(e.b,e.hb);
  e.u.degree++;e.v.degree++;
  if(e.dir>=0)connect(e.u,e.v,e);if(e.dir<=0)connect(e.v,e.u,e);
  const p=projection(e,start),q=projection(e,goal),a=Math.atan2(e.b.x-e.a.x,e.a.y-e.b.y);
  if(p.d<Math.max(7,(e.w||6)/2+2)&&(e.ha==null||start.h==null||Math.abs(e.ha+(e.hb-e.ha)*p.t-start.h)<2)){
   for(const forward of [true,false]){
    if(forward?e.dir<0:e.dir>0)continue;
    const angle=a+(forward?0:Math.PI),turn=Math.acos(Math.max(-1,Math.min(1,Math.cos(angle-heading))));
    const maxTurn=profile.semi?Math.PI*.32:profile.size>.45?Math.PI*.38:Math.PI*.47;
    if(turn>maxTurn||(start.controlled&&(!mtNavControlled(e)||start.way!=null&&e.way!==start.way)))continue;
    const length=Math.hypot(e.b.x-e.a.x,e.b.y-e.a.y)*(forward?1-p.t:p.t);
    const room=profile.turnRadius||5;
    const bias=turn*turn*(20+room*4)+p.d*(3+profile.size*2)+Math.max(0,room*Math.sin(turn)-length)*3+(start.way!=null&&e.way!==start.way?10:0);
    begin.push({e,p,forward,angle,bias,length,turn});
   }
  }
  if(q.d<best){best=q.d;end=[{e,p:q}]}else if(q.d<=best+.001&&Math.hypot(q.x-end[0].p.x,q.y-end[0].p.y)<.01)end.push({e,p:q});
 }
 if(blocked+12<best)throw Error('目的地付近の道路は車両条件に合わないよ　別の道路を選んでね');
 if(!begin.length)throw Error('車両の進行方向に接続する道路が見つからないよ');
 if(!end.length||best>400)throw Error('目的地付近に道路がないよ　道路を拡大して選んでね');
 // Keep a well-aligned road under the wheels, rather than starting from a
 // physically disconnected parallel road that merely shortens the route.
 if(start.way!=null&&begin.some(b=>b.e.way===start.way&&b.turn<.8&&b.p.d<(b.e.w||6)/2+1))
  begin=begin.filter(b=>b.e.way===start.way);
 begin.sort((a,b)=>a.bias-b.bias);begin=begin.slice(0,8);
 const src={...start,id:nodes.length,links:[]},dst={...end[0].p,id:nodes.length+1,links:[]};
 for(const {e,p,forward,angle,bias} of begin){
  const next=forward?e.v:e.u;
  src.links.push({b:next,l:Math.hypot(next.x-p.x,next.y-p.y)+p.d,e,angle,bias});
  for(const z of end)if(z.e===e&&(forward?z.p.t>=p.t:z.p.t<=p.t))src.links.push({b:dst,l:Math.hypot(z.p.x-p.x,z.p.y-p.y)+p.d,e,angle,bias});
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
    path.push({x:s.n.x,y:s.n.y,w:e.w||6,dir:e.dir,way:e.way,lanes:Number(e.tags?.lanes)||0,limit:((e.b.x-e.a.x)*Math.sin(s.via.angle)-(e.b.y-e.a.y)*Math.cos(s.via.angle)>=0?e.limitForward:e.limitBackward)??e.limit??14,junction:s.n.degree||0,controlled:mtNavControlled(e),roadType:e.type||e.tags?.highway,roadName:e.name||e.tags?.name||e.tags?.ref||""});
   }
   path.push({...start,w:path.at(-1).w,dir:path.at(-1).dir,way:path.at(-1).way,lanes:path.at(-1).lanes,roadType:path.at(-1).roadType,controlled:path.at(-1).controlled,limit:path.at(-1).limit});
   path.turns=state.turns;
   return path.reverse();
  }
  for(const l of n.links){
   if(l.angle==null)l.angle=Math.atan2(l.b.x-n.x,n.y-l.b.y);
   if(mtNavForbiddenTurn(via,l,n))continue;
   const turn=mtTurn(via,l,n,profile);
   const initialAngle=via&&state.prev?.n===src?Math.abs(Math.atan2(Math.sin(l.angle-via.angle),Math.cos(l.angle-via.angle))):0;
   // Do not leave the initial road in an immediate U-turn; seek a forward exit.
   if(initialAngle>2.65)continue;
   const early=initialAngle>0.45?initialAngle*initialAngle*(9+(profile.turnRadius||5)*3)/(1+via.l/8):0;
   const c=g+l.l*l.e.factor+(l.bias||0)+(turn??0)+early;
   if(c>=(bestCost.get(l)??Infinity))continue;
   bestCost.set(l,c);
   push({n:l.b,g:c,f:c+heur(l.b),via:l,prev:state,turns:state.turns+Number(turn!==null)});
  }
 }
 throw Error('車両条件と一方通行を満たす経路が見つからないよ');
}
function mtNavAnnotate(path){
 const out=path.map(p=>({...p}));
 for(let i=1;i<out.length-1;i++){
  const a=out[i-1],b=out[i],c=out[i+1],dx=b.x-a.x,dy=b.y-a.y,ex=c.x-b.x,ey=c.y-b.y;
  if(Math.hypot(dx,dy)<.1||Math.hypot(ex,ey)<.1)continue;
  // World Y runs south; positive rotation from north is a right turn.
  const turn=Math.atan2(dx*ey-dy*ex,dx*ex+dy*ey),angle=Math.abs(turn);
  const changed=b.way!=null&&c.way!=null&&b.way!==c.way;
  const ramp=/_link$/.test(c.roadType||"")&&!/_link$/.test(b.roadType||"");
  if(!(angle>2.65||b.junction>=3||changed&&angle>=.55||ramp))continue;
  if(angle<.21&&!ramp&&!changed)continue;
  // Straight-through intersections (including straight branches) are not guidance events.
  if(angle<.21)continue;
  const kind=angle>2.65&&!b.controlled&&!c.controlled?'uturn':angle>=.60?(turn>0?'right':'left'):(turn>0?'bearRight':'bearLeft');
  const label=ramp?(kind==='right'||kind==='bearRight'?'右側の分岐へ':kind==='uturn'?'折り返す':'左側の分岐へ'):
   ({uturn:'折り返す',right:'右折',left:'左折',bearRight:'右方向へ',bearLeft:'左方向へ'})[kind];
  b.cue={kind,label,road:c.roadName||''};
 }
 out.at(-1).cue={kind:'arrival',label:'目的地に到着',road:''};
 return out;
}
// Unlimited is a simulator-only driving profile. Road restrictions still
// affect graph access, but legal speed caps no longer set the driving target.
function mtNavPerformance(profile,setup){
 const gears=Object.values(gearMap).filter(g=>g>0&&ratio[g]>0),top=Math.min(...gears.map(g=>ratio[g]));
 const size=profile.size||0,grip=Math.min(setup.frontGrip||1,setup.rearGrip||1);
 const lateral=Math.max(.5,Math.min(3.6,3.2*grip/(1+.38*size),9.81*profile.width*.36/Math.max(.25,setup.cgHeight||.5)*.65));
 const brake=Math.max(.45,Math.min(3.2,2.8*grip,3.4*(setup.brake||1))/(1+.18*size));
 // The mechanical engine/gear range and the maximum sensed distance bound
 // the speed, not any maxspeed tag. Do not drive beyond the scanned corridor.
 const range=320,mechanical=6200*rpmToRad*radius/(Math.max(.01,top)*finalDrive);
 const maxSpeed=Math.min(mechanical,mtNavClearSpeed(range-18,brake,.65));
 return {maxSpeed,lateral,brake,range,width:profile.width};
}
function mtNavClearSpeed(distance,decel,delay=.65){
 const a=Math.max(.1,decel);
 return Math.max(0,Math.sqrt((a*delay)**2+2*a*Math.max(0,distance))-a*delay);
}
function mtNavScanDistance(v,policy=null){
 if(!policy)return clamp(v*v/5+v*.8+vehicle.l*.5+4,9,120);
 // Include acceleration headroom; otherwise the available visibility cap
 // would prevent acceleration before the next sensor refresh.
 const future=v+5;
 return clamp(future*future/(2*policy.brake)+future*.8+vehicle.l+12,35,policy.range);
}
function mtNavFreeConditions(c,policy){
 const mu=surfaceAt(c.x,c.y,c.h)?.mu??.95;
 const nominal=Math.max(.05,Math.min(garageConfig.frontGrip||1,garageConfig.rearGrip||1)*.95);
 const measured=[c.front?.mu,c.rear?.mu].filter(v=>Number.isFinite(v)&&v>.01);
 const actual=Math.min(mu*nominal/.95,...measured);
 const traction=clamp(actual/nominal,.08,1);
 const slope=slopeVector(c.x,c.y),downhill=Math.max(0,-(slope.x*Math.sin(c.a)-slope.y*Math.cos(c.a)));
 return {...policy,brake:Math.max(.18,policy.brake*traction-downhill*5),traction,delay:.65};
}
// Build a lane-centred route with corner rounding that respects the available width.
function mtRouteSamples(path,stopAtEnd=true,policy=null,control=null){
 const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),lerp=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,limit:Math.min(a.limit||14,b.limit||14),w:Math.min(a.w||6,b.w||6),way:t<.5?a.way:b.way,laneWay:b.laneWay??b.way,bx:(a.bx??a.x)+((b.bx??b.x)-(a.bx??a.x))*t,by:(a.by??a.y)+((b.by??b.y)-(a.by??a.y))*t,controlled:!!(a.controlled||b.controlled)});
 const raw=[];
 for(const p of path){if(raw.length&&dist(raw.at(-1),p)<.08)continue;raw.push(p)}
 // Remove redundant nearly collinear map vertices. Keep changes in road width or speed limit.
 const simple=[];
 for(const p of raw){while(simple.length>=2){
  const a=simple.at(-2),b=simple.at(-1),l=dist(a,b),r=dist(b,p);
  const dot=((b.x-a.x)*(p.x-b.x)+(b.y-a.y)*(p.y-b.y))/(l*r||1);
  const cross=Math.abs((p.x-a.x)*(b.y-a.y)-(p.y-a.y)*(b.x-a.x))/(dist(a,p)||1);
  if(b.cue||a.way!==b.way||b.way!==p.way||a.lanes!==b.lanes||b.lanes!==p.lanes||a.controlled!==b.controlled||b.controlled!==p.controlled||dot<.997||cross>.17||Math.abs((p.w||6)-(b.w||6))>.5||(p.limit||14)!==(b.limit||14))break;
  simple.pop();
 }simple.push(p)}
 if(simple.length<2)return simple.map((p,i)=>({...p,s:i,v:0}));
 const unit=(a,b)=>{const l=dist(a,b)||1;return {x:(b.x-a.x)/l,y:(b.y-a.y)/l}};
 const lane=simple.map((p,i)=>{
  if(!i&&stopAtEnd)return {...p,bx:p.x,by:p.y,laneWay:p.way};
  const a=i?unit(simple[i-1],p):unit(p,simple[1]),b=i+1<simple.length?unit(p,simple[i+1]):a;
  const dot=a.x*b.x+a.y*b.y,w=p.w||6,n=p.lanes||Math.max(1,Math.round(w/3.3));
  // Follow the centre of the left travel lane, leaving body clearance to
  // both the edge rail and median (especially on wide two-way roads).
  const vehicleWidth=control?.width||policy?.width||1.6;
  const halfLane=w/(2*n),edgeMargin=Math.max(halfLane,vehicleWidth*.5+.35);
  const defaultOffset=p.dir&&n===1?0:Math.min(1.55,w*.23);
  const offset=p.controlled||p.lanes>=3?Math.max(0,w*.5-edgeMargin):Math.min(defaultOffset,Math.max(0,w*.5-vehicleWidth*.5-.35));
  const m=offset/Math.max(.75,1+dot);
  return {...p,bx:p.x,by:p.y,laneWay:p.way,x:p.x+(a.y+b.y)*m,y:p.y-(a.x+b.x)*m};
 });
 const pts=[lane[0]];
 for(let i=1;i<lane.length-1;i++){
  const a=lane[i-1],b=lane[i],c=lane[i+1],l=dist(a,b),r=dist(b,c);
  if(l<.08||r<.08)continue;
  const v1=unit(a,b),v2=unit(b,c),angle=Math.acos(Math.max(-1,Math.min(1,v1.x*v2.x+v1.y*v2.y)));
  if(angle<.045){pts.push(b);continue}
  const width=Math.min(a.w||6,b.w||6,c.w||6),cut=Math.min(9,width*.9,l*.43,r*.43,Math.max(Math.max(6.5,control?.turnRadius||0)*Math.tan(angle/2),Math.min(9,0.22/Math.max(.001,Math.sin(angle/2)))));
  const u={...lerp(b,a,cut/l),laneWay:b.way},v=lerp(b,c,cut/r),n=Math.max(4,Math.ceil(cut*2));
  pts.push(u);
  for(let j=1;j<=n;j++){const t=j/n;pts.push({...lerp(lerp(u,b,t),lerp(b,v,t),t),laneWay:t<.5?b.way:c.way,...(b.cue&&j===Math.ceil(n/2)?{cue:b.cue}:{})})}
 }
 pts.push(lane.at(-1));const out=[{...pts[0],s:0,v:policy?policy.maxSpeed:pts[0].limit||14}];
 for(let i=1;i<pts.length;i++){const a=pts[i-1],b=pts[i],l=dist(a,b);if(l<.02)continue;const n=Math.ceil(l/1.3);for(let j=1;j<=n;j++){const p=lerp(a,b,j/n);out.push({...p,limit:b.limit??p.limit,s:out.at(-1).s+l/n,v:policy?policy.maxSpeed:b.limit??p.limit??14,...(j===n&&b.cue?{cue:b.cue}:{})})}}
 // Estimate curvature over physical distance rather than individual OSM vertices.
 const sampleAt=(distance)=>{let lo=0,hi=out.length-1;while(hi-lo>1){const m=(lo+hi)>>1;if(out[m].s<distance)lo=m;else hi=m}const a=out[lo],b=out[hi];return lerp(a,b,Math.max(0,Math.min(1,(distance-a.s)/(b.s-a.s||1))))};
 for(let i=1;i<out.length-1;i++){
  const b=out[i],span=Math.min(5,b.s,out.at(-1).s-b.s);if(span<.4)continue;
  const a=sampleAt(b.s-span),c=sampleAt(b.s+span),ab=dist(a,b),bc=dist(b,c),ac=dist(a,c);
  const curvature=2*Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))/Math.max(.001,ab*bc*ac);
  // Maintain the speed limit whenever the predicted lateral acceleration is acceptable.
  const lateral=policy?policy.lateral*Math.max(.55,Math.min(1,((b.w||6)-policy.width)/4)):(control?.lateral??2.4);
  if(curvature*b.v*b.v>lateral)b.v=Math.min(b.v,Math.sqrt(lateral/curvature));
 }
 if(stopAtEnd)out.at(-1).v=0;
 for(let i=out.length-2;i>=0;i--)out[i].v=Math.min(out[i].v,Math.sqrt(out[i+1].v**2+2*(policy?policy.brake:(control?.brake??1.65))*(out[i+1].s-out[i].s)));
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
// Lane guidance works on the route's distance axis; the original A* route is
// retained for replanning, guidance cues and recovery. Match the actual drawn
// segments by OSM way, not by the nearest (possibly opposite) carriageway.
function mtLaneSmooth(x){x=Math.max(0,Math.min(1,x));return x*x*(3-2*x);}
function mtLanePoint(d,z,t,offset){
 if(typeof roadCrossPoint==='function'){const p=roadCrossPoint(d,z,t,offset);return {x:p[0],y:p[1]};}
 return {x:z.x+z.dx*t-z.dy/z.l*offset,y:z.y+z.dy*t+z.dx/z.l*offset};
}
function mtLaneAux(z,side,t){const a=z.auxWidths?.[side<0?0:1];return a?Math.max(0,a[0]+(a[1]-a[0])*t):0;}
function mtLaneMatch(d,p,ux,uy,way,car,near){
 if(way==null||!d.grid||!d.cell)return null;
 const set=new Set(contactNeighbors(d,p.x,p.y));
 // Shifted motorway ramps may be outside the original map centreline's cell.
 for(const dx of [-24,0,24])for(const dy of [-24,0,24])if(dx||dy)
  for(const z of contactNeighbors(d,p.x+dx,p.y+dy))if(z.osm?.wayId===way)set.add(z);
 let best=null,score=Infinity;
 for(const z of set){
  if(z.osm?.wayId!==way||!z.laneModel?.lanes?.length||z.l<.1)continue;
  const dot=(z.dx*ux+z.dy*uy)/z.l,dir=dot>=0?1:-1,model=z.laneModel;
  if(Math.abs(dot)<.50||model.one&&model.one!==dir)continue;
  const raw=((p.x-z.x)*z.dx+(p.y-z.y)*z.dy)/(z.l*z.l),t=clamp(raw,0,1),over=Math.abs(raw-t)*z.l;
  const distance=Math.hypot(p.x-z.x-z.dx*t,p.y-z.y-z.dy*t);
  if(over>(z.rampAligned?8:4)||distance>z.w*.5+(z.rampAligned?27:4))continue;
  const h=roadHeightAt(z,t);
  if(near&&Number.isFinite(h)&&Math.abs(h-car.h)>Math.max(2,near*.16+1.4))continue;
  const rank=distance+over*3+(1-Math.abs(dot))*8+(near&&Number.isFinite(h)?Math.abs(h-car.h)*.6:0);
  if(rank<score){score=rank;best={z,t,dir,ux:z.dx/z.l*dir,uy:z.dy/z.l*dir};}
 }
 return best;
}
function mtLaneLegal(m,width){
 if(!m)return [];
 const model=m.z.laneModel;
 const lanes=typeof roadLanesAt==="function"?roadLanesAt(m.z,m.t):model.lanes;
 return lanes.filter(l=>(l.dir===m.dir||!model.one&&model.n===1)&&l.width>=width+.18)
  .sort((a,b)=>(a.offset-b.offset)*m.dir);
}
function mtLaneTurnTag(l,side){
 const tags=String(l.turn||'').split(';').map(t=>t.trim());
 if(!tags.some(t=>t&&t!=='none'))return 1;
 return tags.some(t=>side<0?/^(left|slight_left|sharp_left|merge_to_left)$/.test(t):side>0?/^(right|slight_right|sharp_right|merge_to_right)$/.test(t):t==='through')?2:0;
}
function mtLaneChoice(lanes,side,base,force=false){
 const matching=lanes.filter(l=>mtLaneTurnTag(l,side)>0);
 if(!matching.length&&!force)return base;
 const pool=matching.length?matching:lanes;
 if(side){const explicit=pool.filter(l=>mtLaneTurnTag(l,side)===2);
  const a=explicit.length?explicit:pool;return side<0?a[0]:a.at(-1);}
 return pool.reduce((a,b)=>Math.abs(b.offset-base.offset)<Math.abs(a.offset-base.offset)?b:a,pool[0]);
}
function mtLaneGuide(d,F,loc,c,s,v){
 const start=s.progress||0,end=F.at(-1).s,width=s.profile?.width||1.6;
 const old=s.laneGuide;
 if(old?.map===d&&old.route===F&&start>=old.from&&(old.to===end||start<old.to-20)&&s.time<old.next)return old;
 if(!d.grid||!d.cell||!F.some(p=>p.laneWay!=null||p.way!=null))return null;
 const from=Math.max(0,start-24),to=Math.min(end,start+Math.min(380,Math.max(100,mtNavScanDistance(v,s.profile?.performance||s.profile?.control)+55,v*8+55)));
 const points=[];let index=Math.max(0,s.i||0);
 while(index>0&&F[index].s>from)index--;
 function sample(at){
  while(index<F.length-2&&F[index+1].s<at)index++;
  while(index>0&&F[index].s>at)index--;
  const a=F[index],b=F[index+1],t=clamp((at-a.s)/(b.s-a.s||1),0,1),p=loc(a),q=loc(b),u=loc(a.base||a),w=loc(b.base||b);
  return {x:p.x+(q.x-p.x)*t,y:p.y+(q.y-p.y)*t,bx:u.x+(w.x-u.x)*t,by:u.y+(w.y-u.y)*t,way:b.laneWay??b.way,v:a.v+(b.v-a.v)*t,w:Math.min(a.w||6,b.w||6),ux:w.x-u.x,uy:w.y-u.y};
 }
 // Include true route way boundaries, so a long edge cannot shift its exit
 // to the midpoint of the preceding road.
 const stations=[];for(let at=from;at<to;at+=3)stations.push(at);
 stations.push(to);
 for(let i=index+1;i<F.length-1&&F[i].s<to;i++)
  if(F[i].s>from&&(F[i].laneWay??F[i].way)!==(F[i+1].laneWay??F[i+1].way))stations.push(F[i].s+.015);
 stations.sort((a,b)=>a-b);
 for(const at of stations){
  const p=sample(at),norm=Math.hypot(p.ux,p.uy),m=norm>.02?mtLaneMatch(d,{x:p.bx,y:p.by},p.ux/norm,p.uy/norm,p.way,c,Math.abs(at-start)<18?Math.max(1,Math.abs(at-start)):0):null;
  const lanes=mtLaneLegal(m,width);
  points.push({s:at,p,m,lanes,x:p.x,y:p.y,v:p.v,w:p.w});
 }
 if(!points.some(p=>p.lanes.length))return null;
 const runs=[];
 for(const row of points){
  const key=row.lanes.length?String(row.p.way)+':'+row.m.dir:null;
  let run=runs.at(-1);if(!run||run.key!==key){run={key,rows:[]};runs.push(run);}
  run.rows.push(row);
 }
 // Identify the actual fork side, including nearly parallel ramps. A normal
 // change of OSM way ID alone must never trigger a lane change.
 for(let i=0;i<runs.length-1;i++){
  const a=runs[i],b=runs[i+1];if(!a.key||!b.key)continue;
  const x=a.rows.at(-1),y=b.rows[Math.min(b.rows.length-1,5)],m=x.m,n=y.m;
  const ramp=typeof expressKind==='function'&&expressKind(m.z)==='main'&&expressKind(n.z)==='ramp';
  const dot=m.ux*n.ux+m.uy*n.uy,cross=m.ux*n.uy-m.uy*n.ux;
  const center=mtLanePoint(d,n.z,n.t,0),base=mtLanePoint(d,m.z,m.t,0);
  const sideDist=(center.y-base.y)*m.ux-(center.x-base.x)*m.uy;
  const junction=(m.dir>0?m.z.b:m.z.a)?.n>=3;
  const shallowFork=junction&&dot>.78&&Math.abs(sideDist)>1.15&&Math.abs(cross)>.045;
  let side=ramp&&Math.abs(sideDist)>.6?Math.sign(sideDist):(Math.abs(cross)>.24||shallowFork)&&dot>-.45?Math.sign(cross):0;
  // A shallow split can have essentially identical headings. Rendering has
  // already displaced the ramp lane to the correct side.
  if(!side&&ramp&&Math.abs(sideDist)>.15)side=Math.sign(sideDist);
  if(!side&&dot<-.45)continue; // U-turns remain the recovery planner's job.
  if(side)a.event={side,ramp,at:b.rows[0].s,next:n.z};
 }
 let memory=old?.route===F&&old.map===d?old.memory:null,activeMemory=null,last=null;
 // A persistent reference to the current lane prevents alternating choices
 // during a lane change. Different ways inherit the nearest physical lane.
 for(let i=0;i<runs.length;i++){
  const run=runs[i];if(!run.key){last=null;continue;}
  const rows=run.rows,first=rows[0],tail=rows.at(-1),isCurrent=first.s<=start+.02&&tail.s>=start-3&&(!runs[i+1]||runs[i+1].rows[0].s>start+.02);
  const anchor=rows.reduce((a,b)=>Math.abs(b.s-start)<Math.abs(a.s-start)?b:a,first);
  const basePoint=isCurrent?c:last||c;
  let rank;
  if(isCurrent&&memory?.key===run.key)rank=memory.right==null?memory.rank:Math.max(0,anchor.lanes.length-1-memory.right);
  else{
   const near=isCurrent?anchor:first;
   rank=near.lanes.reduce((best,l,j)=>{const p=mtLanePoint(d,near.m.z,near.m.t,l.offset),dist=Math.hypot(p.x-basePoint.x,p.y-basePoint.y);
    return dist<best.dist?{j,dist}:best;},{j:0,dist:Infinity}).j;
  }
  let event=run.event;
  // Carry a turn across short, straight OSM way splits so the lane change
  // starts before the final approach segment.
  if(!event)for(let j=i+1;j<runs.length&&j<=i+8;j++){
   const rr=runs[j];if(!rr.key||rr.rows[0].s-tail.s>Math.max(55,v*6))break;
   const a=tail.m,b=rr.rows[0].m;if(a.ux*b.ux+a.uy*b.uy<.85)break;
   if(rr.event){event=rr.event;break;}
  }
  // A tapered outside lane can enter or leave the usable set. Keep
  // the continuing lane indexed from the median across that change.
  let baseRank=rank;
  const right=Math.max(0,(isCurrent?anchor:first).lanes.length-1-rank);
  for(const row of rows){
   const {m,lanes}=row,base=lanes[Math.max(0,lanes.length-1-right)],side=event?.side||0;
   const goal=mtLaneChoice(lanes,side,base,!!event?.ramp);
   const dist=event?event.at-row.s:0,move=Math.abs(goal.offset-base.offset);
   const lead=Math.max(28,v*4.2,move*12),finish=Math.max(8,v*.8);
   let f=event?mtLaneSmooth((lead+finish-dist)/lead):mtLaneSmooth(Math.max(0,row.s-(memory?.key===run.key?memory.s:isCurrent?start:first.s))/Math.max(18,v*3));
   const laneOffset=l=>{
    if(!m.z.laneShape||lanes.length<2)return l.offset;
    const inner=lanes.find(q=>q.width>l.width+.01);
    if(!inner)return l.offset;
    const full=m.z.laneModel.lw;
    const blend=mtLaneSmooth((l.width-width-.18)/Math.max(.12,full-width-.18));
    return inner.offset+(l.offset-inner.offset)*blend;
   };
   const a=laneOffset(base);
   let offset=a+(laneOffset(goal)-a)*f,lw=Math.min(base.width,goal.width);
   // Only enter the auxiliary lane that actually belongs to the desired
   // exit. Stay on the main carriageway when passing other exits.
   const fork=event?.ramp&&m.z.highwayForkIds?.some(id=>event.next.highwayForkIds?.includes(id));
   if(fork&&dist>=-2){
    const normalSide=side*m.dir,aux=mtLaneAux(m.z,normalSide,m.t);
    if(aux>=width+.18){
     const edge=side<0?lanes[0]:lanes.at(-1),center=normalSide*(m.z.w*.5+aux*.5);
     const amount=mtLaneSmooth((Math.max(25,v*3.4)-dist)/Math.max(18,v*2.5))*mtLaneSmooth((aux-width-.18)/Math.max(.35,3.3-width-.18));
     offset=offset+(center-offset)*amount;lw=Math.min(lw,aux);
    }
   }
   const p=mtLanePoint(d,m.z,m.t,offset);row.x=p.x;row.y=p.y;row.w=lw;
   // Near the destination preserve the existing exact stopping point.
   if(end-row.s<5){const a=mtLaneSmooth((end-row.s)/5);row.x=row.p.x+(row.x-row.p.x)*a;row.y=row.p.y+(row.y-row.p.y)*a;}
   if(row===anchor&&isCurrent&&f>.995&&!fork)baseRank=lanes.indexOf(goal);
  }
  if(isCurrent)activeMemory={key:run.key,rank:baseRank,right:anchor.lanes.length-1-baseRank,s:memory?.key===run.key?memory.s:start};
  last=tail;
 }
 // Bridge short missing/ambiguous junction geometry with adjacent verified
 // lane targets, rather than jumping to the old offset at each map seam.
 for(let i=1;i<points.length-1;i++)if(!points[i].lanes.length){
  let a=i-1,b=i+1;while(a>=0&&!points[a].lanes.length)a--;while(b<points.length&&!points[b].lanes.length)b++;
  if(a>=0&&b<points.length&&points[b].s-points[a].s<18){
   const f=(points[i].s-points[a].s)/(points[b].s-points[a].s);
   points[i].x=points[a].x+(points[b].x-points[a].x)*f;points[i].y=points[a].y+(points[b].y-points[a].y)*f;
  }
 }
 // Smooth short target discontinuities at segment joins, preserving the
 // lane-change distance. Recalculate curvature and upstream braking on
 // that very same line used by the steering and obstacle predictor.
 for(let pass=0;pass<2;pass++){
  const copy=points.map(p=>({x:p.x,y:p.y}));
  for(let i=1;i<points.length-1;i++){
   const a=points[i-1],b=points[i],c=points[i+1],span=c.s-a.s;if(span<.1)continue;
   const f=(b.s-a.s)/span;
   if(Math.min(b.s-a.s,c.s-b.s)<.2)continue;
   b.x=copy[i].x*.7+(copy[i-1].x+(copy[i+1].x-copy[i-1].x)*f)*.3;
   b.y=copy[i].y*.7+(copy[i-1].y+(copy[i+1].y-copy[i-1].y)*f)*.3;
  }
 }
 const policy=s.profile?.performance||s.profile?.control||{},decel=policy.brake||1.65;
 for(let i=1;i<points.length-1;i++){
  const a=points[i-1],b=points[i],c=points[i+1],ab=Math.hypot(b.x-a.x,b.y-a.y),bc=Math.hypot(c.x-b.x,c.y-b.y),ac=Math.hypot(c.x-a.x,c.y-a.y);
  if(Math.min(ab,bc)<.35)continue;
  const k=2*Math.abs((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x))/Math.max(.001,ab*bc*ac);
  if(k>.0001)b.v=Math.min(b.v,Math.sqrt((policy.lateral||2.4)/k));
 }
 for(let i=points.length-2;i>=0;i--)points[i].v=Math.min(points[i].v,Math.sqrt(points[i+1].v**2+2*decel*(points[i+1].s-points[i].s)));
 const at=distance=>{
  if(distance<from||distance>to)return null;
  let lo=0,hi=points.length-1;while(hi-lo>1){const k=(hi+lo)>>1;if(points[k].s<distance)lo=k;else hi=k;}
  const a=points[lo],b=points[hi],t=clamp((distance-a.s)/(b.s-a.s||1),0,1);
  return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,v:a.v+(b.v-a.v)*t,w:Math.min(a.w,b.w)};
 };
 return s.laneGuide={map:d,route:F,from,to,next:s.time+.35,memory:activeMemory,at};
}
// Maintain the original distance index but project onto the guided centre.
function mtLaneTrack(F,loc,c,state,v,guide){
 if(!guide)return mtNavTrack(F,loc,c,state,v);
 const T=mtNavTrack(F,p=>guide.at(p.s)||loc(p),c,state,v);
 if(!T)return T;
 const orig=T.at;
 T.at=at=>guide.at(at)||orig(at);
 return T;
}
// Physical tyre contact can report the transverse road in an intersection.
 // Navigation instead prefers the planned approach at the same level when
 // position and heading still agree with the route.
function mtNavRoadMatch(d,c,F,T,s,v,offset,width){
 const hit=contactDeckAt(d,c.x,c.y,c.h+.25),routeWays=new Set();
 for(let j=Math.max(0,s.i-8);j<F.length&&F[j].s<s.progress+Math.max(20,v*1.3);j++){if(F[j].way!=null)routeWays.add(F[j].way);if(F[j].laneWay!=null)routeWays.add(F[j].laneWay);}
 const id=hit?.z.osm?.wayId;
 if(id==null||!routeWays.size||routeWays.has(id))return {hit,wrong:false};
 const len=Math.hypot(T.dx,T.dy),ux=T.dx/len,uy=T.dy/len;
 const aligned=ux*Math.sin(c.a)-uy*Math.cos(c.a);
 const corridor=Math.max(2.7,Math.min(4.4,(width||6)*.5-.25));
 if(offset<=corridor&&aligned>.5&&hit){
  let best=null,score=Infinity,nearSameLevel=false;
  for(const z of contactNeighbors(d,c.x,c.y)){
   if(!routeWays.has(z.osm?.wayId)||z.l<.05)continue;
   const parallel=Math.abs((z.dx*ux+z.dy*uy)/z.l);
   if(parallel<.55)continue;
   // Prefer the actual planned pavement, not a bridge above or tunnel below.
   const q=roadDeckFootprint(d,z,c.x,c.y);
   if(!q){
    const t=clamp(((c.x-z.x)*z.dx+(c.y-z.y)*z.dy)/(z.l*z.l),0,1);
    const h=roadHeightAt(z,t);
    if(Math.hypot(c.x-z.x-z.dx*t,c.y-z.y-z.dy*t)<z.w/2+1.2&&Math.abs(h-hit.height)<1.05&&Math.abs(h-c.h)<1.25)nearSameLevel=true;
    continue;
   }
   const h=supportHeight(d,q,c.x,c.y);
   if(!Number.isFinite(h)||Math.abs(h-hit.height)>1.05||Math.abs(h-c.h)>1.25)continue;
   const rank=(1-parallel)*8+Math.abs(h-c.h)*2+Math.sqrt(q.dd)*.15;
   if(rank<score){score=rank;best={...q,height:h};}
  }
  if(best)return {hit:best,wrong:false};
  // At a rounded seam a planned road may have no exact footprint at the
  // vehicle centre. Only forgive a close, distinctly transverse contact
  // while the car is still pointing along the planned course.
  const cross=Math.abs((hit.z.dx*ux+hit.z.dy*uy)/hit.z.l);
  if(nearSameLevel&&offset<1.8&&aligned>.88&&cross<.65)return {hit:null,wrong:false,ambiguous:true};
 }
 return {hit,wrong:true};
}
// Steering recovery starts immediately, but rerouting requires six consecutive
// simulation seconds of evidence (wrong road ID or excessive lateral distance).
const MT_NAV_DEPARTURE_GRACE=6;
function mtNavDeparture(s,offset,roadWidth){
 const soft=Math.max(9,(roadWidth||6)*.5+4.5);
 if(offset>2.7)s.recovering=true;
 else if(offset<1.6)s.recovering=false;
 if(s.recovering){
  if(offset<(s.recoverBest??Infinity)-.4){
   s.recoverBest=offset;s.lastProgress=s.time;
  }
 }else s.recoverBest=Infinity;
 if(offset>soft)s.outsideRoute=true;
 else if(offset<soft-1.2)s.outsideRoute=false;
 return !!s.outsideRoute;
}
function mtNavReroute(s,wrong,outside,now){
 if(!wrong&&!outside){s.deviationSince=null;return false;}
 if(s.deviationSince==null)s.deviationSince=now;
 return now-s.deviationSince>=MT_NAV_DEPARTURE_GRACE;
}
// While off-route, follow a continuous, forward, same-level road corridor.
// It is independent of the abandoned route, including its speed and turn targets.
function mtNavContinuation(d,c,s,v){
 const profile=s.profile||mtProfile(vehicle,garageConfig),limit=(z,dir=1)=>{const actual=speedLimitForRoadHit({z,dd:0},Math.atan2(z.dx*dir,-z.dy*dir));return actual?actual.value/3.6:mtNavLimit(z.osm?.signTags||z.osm||{},z.w,z.speedInfo||{},dir);};
 const allowed=(z,dir)=>{const one=signedOneWay(z.osm);return (!one||one===dir)&&Number.isFinite(mtRoadCost({tags:z.osm?.signTags||z.osm,type:z.osm?.highway,w:z.w,dir:one},profile));};
 const point=(z,t)=>({x:z.x+z.dx*t,y:z.y+z.dy*t});
 const heading=(z,dir)=>Math.atan2(z.dx*dir,-z.dy*dir);
 const candidates=new Set(contactNeighbors(d,c.x,c.y)),hit=contactDeckAt(d,c.x,c.y,c.h+.25);
 if(hit)candidates.add(hit.z);
 let best=null,score=Infinity;
 for(const z of candidates){
  if(z.l<.05)continue;
  const t=clamp(((c.x-z.x)*z.dx+(c.y-z.y)*z.dy)/(z.l*z.l),0,1),p=point(z,t),dist=Math.hypot(p.x-c.x,p.y-c.y),h=roadHeightAt(z,t);
  if(dist>z.w*.5+2.5||Math.abs(h-c.h)>1.6)continue;
  for(const dir of [1,-1]){
   if(!allowed(z,dir))continue;
   const dot=Math.cos(heading(z,dir)-c.a);if(dot<.35)continue;
   const rank=(1-dot)*20+Math.abs(h-c.h)*3+dist*.45-(z.osm?.wayId!=null&&z.osm.wayId===s.continueWay?1:0);
   if(rank<score){best={z,dir,t};score=rank;}
  }
 }
 const horizon=mtNavScanDistance(v,s.freeConditions||profile.performance||profile.control)+12;
 if(!best)return null;
 const start=best.z;
 s.continueWay=start.osm?.wayId;
 const meta=(z,dir)=>({w:z.w,way:z.osm?.wayId,dir:signedOneWay(z.osm),lanes:z.laneModel?.n||0,controlled:mtNavControlled(z),limit:limit(z,dir)});
 const path=[{...point(start,best.t),...meta(start,best.dir)}],visited=new Set();
 let {z,dir,t}=best,dist=0;
 for(let k=0;k<80&&dist<horizon;k++){
  if(visited.has(z))break;visited.add(z);
  const end=dir===1?1:0,remaining=Math.abs(end-t)*z.l;
  const stop=remaining>horizon-dist,t2=stop?t+dir*(horizon-dist)/z.l:end;
  path.push({...point(z,t2),...meta(z,dir)});dist+=Math.min(remaining,horizon-dist);if(stop)break;
  const p=point(z,end),h=roadHeightAt(z,end),a=heading(z,dir);
  let next=null,rank=-Infinity;
  for(const n of contactNeighbors(d,p.x,p.y)){
   if(visited.has(n)||n.l<.05)continue;
   for(const nd of [1,-1]){
    if(!allowed(n,nd))continue;
    const nt=nd===1?0:1,np=point(n,nt);
    if(Math.hypot(np.x-p.x,np.y-p.y)>1.15||Math.abs(roadHeightAt(n,nt)-h)>1.15)continue;
    const dot=Math.cos(heading(n,nd)-a);if(dot<-.10||mtNavForbiddenTurn({e:z.osm||{},angle:a},{e:n.osm||{},angle:heading(n,nd),l:n.l},{degree:3}))continue;
    const value=dot*10+(n.osm?.wayId!=null&&n.osm.wayId===z.osm?.wayId?1.8:0);
    if(value>rank){next={z:n,dir:nd,t:nt};rank=value;}
   }
  }
  if(!next)break;({z,dir,t}=next);
 }
 // No fictitious zero-speed destination at the end of the temporary corridor.
 const route=mtRouteSamples(path,false,profile.performance,profile.control),state={i:0,progress:0,route};
 if(route.length<2)return null;
 return {route,state,T:mtNavTrack(route,p=>p,c,state,v),limit:limit(start,best.dir),way:start.osm?.wayId,hit:{z:start,dd:0}};
}
// A moving car may have passed the A* start by the time the worker replies.
// Accept only a nearby, forward-pointing part of the returned route.
function mtNavJoin(route,loc,c,travelled){
 let best=null,score=Infinity;const cap=Math.max(35,travelled+40);
 for(let i=0;i<route.length-1&&route[i].s<=cap;i++){
  const a=loc(route[i]),b=loc(route[i+1]),dx=b.x-a.x,dy=b.y-a.y,l=Math.hypot(dx,dy);if(l<.01)continue;
  const dot=(dx*Math.sin(c.a)-dy*Math.cos(c.a))/l;if(dot<.60)continue;
  const t=clamp(((c.x-a.x)*dx+(c.y-a.y)*dy)/(l*l),0,1),d=Math.hypot(c.x-a.x-t*dx,c.y-a.y-t*dy);
  if(d>Math.min(4.5,(route[i].w||6)/2+1))continue;
  const progress=route[i].s+(route[i+1].s-route[i].s)*t;
  if(progress>=route.at(-1).s-.15)continue;
  const value=d+(1-dot)*4+.025*Math.abs(progress-travelled);
  if(value<score){best={i,progress};score=value;}
 }
 return best;
}
// Query the simulator's collision geometry, including deck elevation.
// The sensor runs at 5 Hz; physics and the existing collision solver remain unchanged.
function mtNavPointSegment(x,y,ax,ay,bx,by){
 const dx=bx-ax,dy=by-ay,t=Math.max(0,Math.min(1,((x-ax)*dx+(y-ay)*dy)/(dx*dx+dy*dy||1)));
 return (x-ax-t*dx)**2+(y-ay-t*dy)**2;
}
function mtNavPolygonDistance(x,y,ps){
 let inside=false,best=Infinity;
 for(let i=0,j=ps.length-1;i<ps.length;j=i++){
  const [a,b]=ps[j],[c,d]=ps[i];
  if((b>y)!==(d>y)&&x<(c-a)*(y-b)/(d-b)+a)inside=!inside;
  best=Math.min(best,mtNavPointSegment(x,y,a,b,c,d));
 }
 return inside?0:best;
}
function mtNavSense(d,c,r,options={}){
 const walls=[],buildings=[],seen=new Set(),cell=d.cell,ix=Math.floor((c.x-r)/cell),ex=Math.floor((c.x+r)/cell),iy=Math.floor((c.y-r)/cell),ey=Math.floor((c.y+r)/cell);
 for(let i=ix;i<=ex;i++)for(let j=iy;j<=ey;j++)for(const z of d.grid.get(i+','+j)||[]){
  if(seen.has(z))continue;seen.add(z);
  if(mtNavPointSegment(c.x,c.y,z.x,z.y,z.x2,z.y2)>(r+z.w/2+10)**2)continue;
  if(Math.min(z.h0,z.h1)>c.h+vehicle.h+4||Math.max(z.h0,z.h1)<c.h-5)continue;
  for(const b of roadDividers(d,z))if(b.h>.30)walls.push({x:b.x,y:b.y,xx:b.x+b.tx*b.len,yy:b.y+b.ty*b.len,base:b.base,end:b.base+b.grade*b.len,h:b.h,w:b.w});
  if(expressKind(z)&&z.kind!=='tunnel')for(const side of [-1,1])for(const run of expressGuardRuns(d,z,side)){
   const t=run.lo/z.l,u=run.hi/z.l;
   const a=roadCrossPoint(d,z,t,roadEdge(z,side,t)+side*.10),b=roadCrossPoint(d,z,u,roadEdge(z,side,u)+side*.10);
   walls.push({x:a[0],y:a[1],xx:b[0],yy:b[1],base:roadHeightAt(z,t),end:roadHeightAt(z,u),h:1.1,w:.13});
  }
 }
 for(const o of nearbyBuildings(d,c.x,c.y,r)){
  if(replacedFuelBuilding(d,o))continue;
  const h=buildingBase(d,o);buildings.push({o,lo:Math.min(h,buildingFooting(d,o,h)),hi:h+o.height});
 }
 const hit=(x,y,h,radius)=>{
  for(const b of walls){
   if(x<Math.min(b.x,b.xx)-radius-b.w||x>Math.max(b.x,b.xx)+radius+b.w||y<Math.min(b.y,b.yy)-radius-b.w||y>Math.max(b.y,b.yy)+radius+b.w)continue;
   const dx=b.xx-b.x,dy=b.yy-b.y,t=clamp(((x-b.x)*dx+(y-b.y)*dy)/(dx*dx+dy*dy||1),0,1),base=b.base+(b.end-b.base)*t;
   if(base+b.h<h+.20||base>h+vehicle.h)continue;
   if((x-b.x-t*dx)**2+(y-b.y-t*dy)**2<(radius+b.w)**2)return true;
  }
  for(const b of buildings){if(b.hi<h+.2||b.lo>h+vehicle.h)continue;
   if((x-b.o.x)**2+(y-b.o.y)**2>(b.o.radius+radius)**2)continue;
   if(mtNavPolygonDistance(x,y,b.o.points)<radius*radius)return true;
  }
  return false;
 };
 // A pose must have support at both tyre tracks and clearance for the body.
 // Multiple longitudinal samples approximate the footprint, including overhang.
 const ground=!!options.ground,controlledStart=options.controlledStart||null;
 // Spatially index nearby water triangles once. Do not treat a visible
 // water surface as traversable terrain, even if rendering is disabled.
 const waterCells=new Map(),waterCell=12;
 if(ground&&typeof localWater==='function')for(const tile of localWater(d,c.x,c.y,r+10)){
  const a=tile.xy||[];
  for(let i=0;i+5<a.length;i+=6){
   const tri=[[a[i],a[i+1]],[a[i+2],a[i+3]],[a[i+4],a[i+5]]];
   const xs=tri.map(q=>q[0]),ys=tri.map(q=>q[1]);
   if(Math.max(...xs)<c.x-r-10||Math.min(...xs)>c.x+r+10||Math.max(...ys)<c.y-r-10||Math.min(...ys)>c.y+r+10)continue;
   for(let x=Math.floor(Math.min(...xs)/waterCell);x<=Math.floor(Math.max(...xs)/waterCell);x++)for(let y=Math.floor(Math.min(...ys)/waterCell);y<=Math.floor(Math.max(...ys)/waterCell);y++){
    const key=x+','+y;if(!waterCells.has(key))waterCells.set(key,[]);waterCells.get(key).push(tri);
   }
  }
 }
 const wet=(x,y)=>(waterCells.get(Math.floor(x/waterCell)+','+Math.floor(y/waterCell))||[]).some(tri=>mtNavPolygonDistance(x,y,tri)<.04);
 const supportAt=(x,y,h,margin)=>{
  if(Math.hypot(x-c.x,y-c.y)>r-1&&ground)return null;
  const q=contactDeckAt(d,x,y,h+margin);
  if(q&&Math.abs(q.height-h)<=.85){
   if(ground&&mtNavControlled(q.z)&&(!controlledStart||q.z.osm?.wayId!==controlledStart.osm?.wayId))return null;
   return q;
  }
  if(!ground||controlledStart||wet(x,y))return null;
  const b=d.bounds;
  if(b&&[b.minX,b.maxX,b.minY,b.maxY].every(Number.isFinite)&&(x<b.minX||x>b.maxX||y<b.minY||y>b.maxY))return null;
  const z=terrainHeight(x,y);
  if(!Number.isFinite(z)||Math.abs(z-h)>.75)return null;
  // A steep verge, retaining wall or a deck at another elevation does not
  // become a shortcut just because its horizontal coordinates are close.
  const delta=.65,gx=terrainHeight(x+delta,y)-terrainHeight(x-delta,y),gy=terrainHeight(x,y+delta)-terrainHeight(x,y-delta);
  if(!Number.isFinite(gx+gy)||Math.hypot(gx,gy)/(2*delta)>.33)return null;
  return {height:z,z:null,ground:true};
 };
 const safe=(x,y,h,a,body=true)=>{
  const sx=Math.sin(a),sy=-Math.cos(a),nx=Math.cos(a),ny=Math.sin(a);
  const width=vehicle.w*.5,front=vehicle.l*.5,back=vehicle.semi?12.5:front;
  const support=ground?supportAt(x,y,h,.45):contactDeckAt(d,x,y,h+.45);
  if(!support||Math.abs(support.height-h)>1.05)return null;
  h=support.height;
  for(const k of [-Math.min(vehicle.wb*.5,front),Math.min(vehicle.wb*.5,front)])for(const side of [-1,1]){
   const q=ground?supportAt(x+sx*k+nx*width*.78*side,y+sy*k+ny*width*.78*side,h,.55):contactDeckAt(d,x+sx*k+nx*width*.78*side,y+sy*k+ny*width*.78*side,h+.55);
   if(!q||Math.abs(q.height-h)>(ground?.72:1.25))return null;
  }
  if(body){
   const radius=width+.12;
   for(let k=-back+width;k<=front-width+.001;k+=Math.max(.5,width)){
    if(hit(x+sx*k,y+sy*k,h,radius))return null;
   }
   if(hit(x+sx*(front-width),y+sy*(front-width),h,radius))return null;
  }
  return {h,z:support.z,ground:!!support.ground};
 };
 return {safe,hit};
}
// Local reversible pose search for the simulator. A primitive is an Ackermann
// arc, evaluated with the same road-support and obstacle sensor as navigation.
function mtNavAngle(a){return Math.atan2(Math.sin(a),Math.cos(a));}
function mtNavArc(p,dir,steer,length,geometry){
 const k=Math.tan(steer*geometry.lock)/geometry.wb,da=dir*length*k;
 const x=p.x-geometry.rear*Math.sin(p.a),y=p.y+geometry.rear*Math.cos(p.a);
 const a=p.a+da;
 let rx,ry;
 if(Math.abs(k)<1e-6){rx=x+Math.sin(p.a)*dir*length;ry=y-Math.cos(p.a)*dir*length;}
 else{rx=x+(Math.cos(p.a)-Math.cos(a))/k;ry=y+(Math.sin(p.a)-Math.sin(a))/k;}
 return {x:rx+geometry.rear*Math.sin(a),y:ry-geometry.rear*Math.cos(a),a:mtNavAngle(a),h:p.h};
}
function mtNavGeometry(){return {wb:wheelbase,rear:lr,lock:mtNavPlanningLock(garageConfig),length:vehicle.l,width:vehicle.w};}
// Optional game-physics spin turn, restricted to the unlimited mode.
// The reference is a compact swept arc with a brief side-slip angle.
// It commands forces, never writes vehicle position or heading.
function mtNavSpinReference(plan,t){
 t=clamp(t,0,1);
 const ease=t*t*(3-2*t),rate=6*t*(1-t)/plan.duration;
 const angle=plan.a+plan.sign*Math.PI*ease,w=plan.sign*Math.PI*rate;
 const k=plan.sign*plan.radius;
 return {x:plan.x+k*(Math.cos(plan.a)-Math.cos(angle)),y:plan.y+k*(Math.sin(plan.a)-Math.sin(angle)),
  a:angle+plan.sign*.36*Math.sin(Math.PI*t),h:plan.h,
  vx:Math.sin(angle)*plan.radius*Math.abs(w),vy:-Math.cos(angle)*plan.radius*Math.abs(w),
  yaw:w+plan.sign*.36*Math.PI*Math.cos(Math.PI*t)/plan.duration};
}
function mtNavSpinPlan(sensor,c,goals){
 if(vehicle.truck||vehicle.semi||vehicle.l>5.3||garageConfig.cgHeight>.85||c.engineDamage>=1)return null;
 const grip=surfaceAt(c.x,c.y,c.h)?.mu??0,sl=slopeVector(c.x,c.y);
 if(grip*Math.min(garageConfig.frontGrip,garageConfig.rearGrip)<.70||Math.hypot(sl.x,sl.y)>.09)return null;
 if(!goals.some(g=>Math.abs(mtNavAngle(g.a-c.a))>2.35))return null;
 let best=null;
 for(const sign of [1,-1])for(const radius of [1.55,1.9,2.25]){
  const p={x:c.x,y:c.y,h:c.h,a:c.a,sign,radius,duration:3.8};
  const end=mtNavSpinReference(p,1);
  let goal=null,score=Infinity;
  for(const g of goals){
   if(Math.abs(mtNavAngle(g.a-end.a))>.45)continue;
   const dx=g.x-end.x,dy=g.y-end.y,ahead=dx*Math.sin(end.a)-dy*Math.cos(end.a),side=Math.abs(dx*Math.cos(end.a)+dy*Math.sin(end.a));
   if(ahead<-.8||ahead>17||side>1.45)continue;
   const cost=side*4+Math.max(0,ahead)*.12;
   if(cost<score){score=cost;goal=g;}
  }
  if(!goal)continue;
  let valid=true,h=c.h;
  for(let i=0;i<=28;i++){
   const q=mtNavSpinReference(p,i/28);
   const hit=sensor.safe(q.x,q.y,h,q.a);
   // Additional clearance on each side of the swept body for tracking error.
   if(!hit||!sensor.safe(q.x+Math.cos(q.a)*.35,q.y+Math.sin(q.a)*.35,hit.h,q.a)||!sensor.safe(q.x-Math.cos(q.a)*.35,q.y-Math.sin(q.a)*.35,hit.h,q.a)){valid=false;break;}
   h=hit.h;
  }
  if(!valid)continue;
  for(let i=1;i<=4;i++){const q=sensor.safe(end.x+Math.sin(end.a)*i,end.y-Math.cos(end.a)*i,h,end.a);if(!q){valid=false;break;}h=q.h;}
  if(valid&&(!best||score<best.score))best={...p,goal,score};
 }
 return best;
}
function mtNavSpinForces(c,contact,gravity,gravitySide){
 const s=autoSession,spin=s?.spin,ref=spin?.ref;
 if(!s?.navigation||!s.profile?.performance||s.phase!=='spin'||!ref||c!==s.car||c.body3&&c.body3.count<3)return;
 const sn=Math.sin(c.a),cs=Math.cos(c.a),vx=sn*c.v+cs*c.u,vy=-cs*c.v+sn*c.u;
 const wantX=ref.vx+clamp((ref.x-c.x)*2.4,-2.2,2.2),wantY=ref.vy+clamp((ref.y-c.y)*2.4,-2.2,2.2);
 let ax=clamp((wantX-vx)*4.2,-5.5,5.5),ay=clamp((wantY-vy)*4.2,-5.5,5.5);
 const mag=Math.hypot(ax,ay);if(mag>5.5){ax*=5.5/mag;ay*=5.5/mag;}
 const b=c.body3,actualX=b?b.force[0]:(sn*(contact.fx+gravity)+cs*(contact.fy+gravitySide))/mass,
 actualY=b?-b.force[1]:(-cs*(contact.fx+gravity)+sn*(contact.fy+gravitySide))/mass;
 let dx=ax-actualX,dy=ay-actualY;const dmag=Math.hypot(dx,dy);if(dmag>5.8){dx*=5.8/dmag;dy*=5.8/dmag;}
 const yawGoal=clamp(ref.yaw+mtNavAngle(ref.a-c.a)*4.4,-2.6,2.6),yawAccel=b?-b.torque[2]/b.iz:contact.yaw/yawInertia;
 const moment=clamp((yawGoal-c.yaw)*7-yawAccel,-9,9);
 if(b){b.force[0]+=dx;b.force[1]-=dy;b.torque[2]-=moment*b.iz;}
 else{contact.fx+=mass*(sn*dx-cs*dy);contact.fy+=mass*(cs*dx+sn*dy);contact.yaw+=yawInertia*moment;}
}

// Analytic forward connection in rear-axle coordinates. All six Dubins
// families are evaluated and then sampled against the same obstacle sensor.
// This avoids a combinatorial search in open terrain or for a full U-turn.
function mtNavDubins(p,g,geometry){
 const R=geometry.wb/Math.tan(geometry.lock),mod=x=>(x%(2*Math.PI)+2*Math.PI)%(2*Math.PI);
 const px=p.x-geometry.rear*Math.sin(p.a),py=p.y+geometry.rear*Math.cos(p.a);
 const gx=g.x-geometry.rear*Math.sin(g.a),gy=g.y+geometry.rear*Math.cos(g.a);
 const dx=(gx-px)/R,dy=(gy-py)/R,d=Math.hypot(dx,dy),theta=Math.atan2(dy,dx);
 const a=mod(p.a-Math.PI/2-theta),b=mod(g.a-Math.PI/2-theta),sa=Math.sin(a),sb=Math.sin(b),ca=Math.cos(a),cb=Math.cos(b),cab=Math.cos(a-b),out=[];
 const add=(types,t,u,v)=>{if([t,u,v].every(Number.isFinite))out.push({types,lengths:[mod(t)*R,types[1]===0?u*R:mod(u)*R,mod(v)*R]});};
 let q=2+d*d-2*cab+2*d*(sa-sb),t;
 if(q>=0){t=Math.atan2(cb-ca,d+sa-sb);add([1,0,1],-a+t,Math.sqrt(q),b-t);}
 q=2+d*d-2*cab+2*d*(sb-sa);
 if(q>=0){t=Math.atan2(ca-cb,d-sa+sb);add([-1,0,-1],a-t,Math.sqrt(q),-b+t);}
 q=-2+d*d+2*cab+2*d*(sa+sb);
 if(q>=0){const u=Math.sqrt(q);t=Math.atan2(-ca-cb,d+sa+sb)-Math.atan2(-2,u);add([1,0,-1],-a+t,u,-b+t);}
 q=d*d-2+2*cab-2*d*(sa+sb);
 if(q>=0){const u=Math.sqrt(q);t=Math.atan2(ca+cb,d-sa-sb)-Math.atan2(2,u);add([-1,0,1],a-t,u,b-t);}
 q=(6-d*d+2*cab+2*d*(sa-sb))/8;
 if(Math.abs(q)<=1){const u=mod(2*Math.PI-Math.acos(q));t=mod(a-Math.atan2(ca-cb,d-sa+sb)+u/2);add([-1,1,-1],t,u,a-b-t+u);}
 q=(6-d*d+2*cab+2*d*(-sa+sb))/8;
 if(Math.abs(q)<=1){const u=mod(2*Math.PI-Math.acos(q));t=mod(-a-Math.atan2(ca-cb,d+sa-sb)+u/2);add([1,-1,1],t,u,b-a-t+u);}
 return out.map(q=>({...q,length:q.lengths.reduce((a,b)=>a+b,0)})).sort((a,b)=>a.length-b.length);
}
function mtNavAnalytic(sensor,p,g,geometry,bounds,root,exit=5){
 for(const candidate of mtNavDubins(p,g,geometry)){
  if(candidate.length>bounds*2.7)continue;
  let n=p,valid=true;
  const path=[];
  for(let j=0;j<3&&valid;j++){
   const steer=candidate.types[j],L=candidate.lengths[j],steps=Math.ceil(L/.75);
   for(let i=0;i<steps;i++){
    const q=mtNavArc(n,1,steer,L/steps,geometry),hit=sensor.safe(q.x,q.y,n.h,q.a);
    if(!hit||Math.hypot(q.x-root.x,q.y-root.y)>bounds){valid=false;break;}
    n={...q,h:hit.h,dir:1,steer};path.push(n);
   }
  }
  if(!valid||!path.length||Math.hypot(n.x-g.x,n.y-g.y)>.15||Math.abs(mtNavAngle(n.a-g.a))>.06||Number.isFinite(g.h)&&Math.abs(n.h-g.h)>.9)continue;
  let h=n.h;
  for(let t=1;t<=exit;t++){const q=sensor.safe(n.x+Math.sin(n.a)*t,n.y-Math.cos(n.a)*t,h,n.a);if(!q){valid=false;break;}h=q.h;}
  if(valid)return {path,length:candidate.length};
 }
 return null;
}
function mtNavManeuverSearch(sensor,pose,goals,geometry,options={}){
 if(!goals.length)return null;
 const step=options.step||1.35,rad=geometry.wb/Math.tan(geometry.lock),bounds=options.bounds||Math.max(26,rad*3.5);
 const heap=[],visited=new Map(),maxNodes=options.maxNodes||10000,deadline=performance.now()+(options.ms||850);
 const push=x=>{let i=heap.length;heap.push(x);while(i){const j=(i-1)>>1;if(heap[j].f<=x.f)break;heap[i]=heap[j];i=j;}heap[i]=x;};
 const pop=()=>{const a=heap[0],b=heap.pop();if(heap.length){let i=0;while(i*2+1<heap.length){let j=i*2+1;if(j+1<heap.length&&heap[j+1].f<heap[j].f)j++;if(heap[j].f>=b.f)break;heap[i]=heap[j];i=j;}heap[i]=b;}return a;};
 const headingError=(p,g)=>Math.abs(mtNavAngle(p.a-g.a));
 const score=p=>{let best=Infinity;for(const g of goals){const d=Math.hypot(p.x-g.x,p.y-g.y);best=Math.min(best,Math.max(d,rad*headingError(p,g))+.12*d+(g.bias||0));}return best;};
 const key=p=>Math.round(p.x/Math.max(.65,step*.45))+','+Math.round(p.y/Math.max(.65,step*.45))+','+Math.round(mtNavAngle(p.a)/(.17))+','+p.dir+','+p.switches;
 const root={...pose,dir:1,switches:0,g:0,len:0,steer:0,prev:null};root.f=score(root)*2.15;push(root);
 let expanded=0;
 const finishShot=(p,g,shot)=>{
  const prefix=[];for(let a=p;a;a=a.prev)prefix.push({x:a.x,y:a.y,h:a.h,a:a.a,dir:a.dir,steer:a.steer});prefix.reverse();
  return {path:prefix.concat(shot.path),goal:g,expanded,length:p.len+shot.length,switches:p.switches+Number(p.dir<0)};
 };
 // Prefer a globally checked full forward path before adding reversals.
 for(const g of [...goals].sort((a,b)=>Math.hypot(a.x-pose.x,a.y-pose.y)+(a.bias||0)-Math.hypot(b.x-pose.x,b.y-pose.y)-(b.bias||0)).slice(0,8)){
  if(performance.now()>deadline)break;
  const shot=mtNavAnalytic(sensor,root,g,geometry,bounds,pose,options.exit||5);
  if(shot)return finishShot(root,g,shot);
 }
 while(heap.length&&expanded++<maxNodes){
  if((expanded&63)===0&&performance.now()>deadline)break;
  const p=pop(),k=key(p);if(visited.has(k)&&visited.get(k)<p.g-.001)continue;
  if(expanded%20===1){
   const nearby=[...goals].sort((a,b)=>Math.hypot(a.x-p.x,a.y-p.y)-Math.hypot(b.x-p.x,b.y-p.y)).slice(0,2);
   for(const g of nearby){
    if(Math.hypot(g.x-p.x,g.y-p.y)>25||performance.now()>deadline)continue;
    const shot=mtNavAnalytic(sensor,p,g,geometry,bounds,pose,options.exit||5);
    if(shot&&p.len+shot.length<bounds*(options.detour||2.1))return finishShot(p,g,shot);
   }
  }
  if(p.prev&&p.dir===1){
   const goal=goals.find(g=>Math.hypot(p.x-g.x,p.y-g.y)<(options.tolerance||1.15)&&headingError(p,g)<.32&&(!Number.isFinite(g.h)||Math.abs(p.h-g.h)<.9));
   if(goal){
    // A final forward exit must have room to actually resume driving.
    let clear=true,h=p.h;for(let t=1;t<=(options.exit||5);t++){const q=sensor.safe(p.x+Math.sin(p.a)*t,p.y-Math.cos(p.a)*t,h,p.a);if(!q){clear=false;break;}h=q.h;}
    if(clear){
     const path=[];for(let a=p;a;a=a.prev)path.push({x:a.x,y:a.y,h:a.h,a:a.a,dir:a.dir,steer:a.steer});path.reverse();
     return {path,goal,expanded,length:p.len,switches:p.switches};
    }
   }
  }
  if(p.len>bounds*(options.detour||2.1))continue;
  const distance=Math.min(...goals.map(g=>Math.hypot(p.x-g.x,p.y-g.y))),stride=distance<Math.max(5,step*3)?Math.min(step,1.35):step;
  for(const dir of options.forwardOnly?[1]:[1,-1]){
   const switched=!!p.prev&&dir!==p.dir,switches=p.switches+Number(switched);
   if(switches>(options.switches??5))continue;
   for(const steer of [0,1,-1,.5,-.5]){
    const n=mtNavArc(p,dir,steer,stride,geometry);
    if(Math.hypot(n.x-pose.x,n.y-pose.y)>bounds)continue;
    n.dir=dir;n.steer=steer;n.switches=switches;n.len=p.len+stride;n.prev=p;
    n.g=p.g+stride*(dir<0?1.22:1)+Number(switched)*2.8+Math.abs(steer-p.steer)*.12;
    const nk=key(n);if((visited.get(nk)??Infinity)<=n.g)continue;
    let h=p.h,valid=true,off=0;
    const checks=Math.max(2,Math.ceil(stride/.8));
    for(let k=1;k<=checks;k++){
     const q=mtNavArc(p,dir,steer,stride*k/checks,geometry),hit=sensor.safe(q.x,q.y,h,q.a);
     if(!hit){valid=false;break;}
     h=hit.h;off+=Number(hit.ground);
    }
    if(!valid)continue;
    n.h=h;n.g+=off/checks*stride*.22;visited.set(nk,n.g);
    n.f=n.g+score(n)*2.15;push(n);
   }
  }
 }
 return null;
}
function mtNavManeuverGoals(F,loc,c,s,cue=null,initial=false){
 const goals=[],progress=s.progress||0,start=cue?cue.s+3:initial?4:Math.max(0,progress-5),end=cue?cue.s+75:progress+100;
 let begin=Math.max(0,s.i||0);while(begin>0&&F[begin].s>start)begin--;
 let last=-Infinity;
 for(let i=begin;i<F.length-2&&F[i].s<=end;i++){
  const f=F[i];if(f.s<start||f.s-last<2.5)continue;
  let j=i+1;while(j<F.length-1&&F[j].s<f.s+2.5)j++;
  const p=loc(f),q=loc(F[j]),a=Math.atan2(q.x-p.x,p.y-q.y),dist=Math.hypot(p.x-c.x,p.y-c.y);
  if(dist<2||dist>90||Math.hypot(q.x-p.x,q.y-p.y)<.5)continue;
  const turn=Math.abs(mtNavAngle(a-c.a)),ahead=(p.x-c.x)*Math.sin(c.a)-(p.y-c.y)*Math.cos(c.a);
  if(initial&&turn<1.7)continue;
  if(!initial&&!cue&&turn<.9&&ahead>0)continue;
  goals.push({...p,a,s:f.s,i,bias:Math.max(0,progress-f.s)*.15+Math.max(0,f.s-start)*.035});
  last=f.s;
 }
 return goals.sort((a,b)=>Math.hypot(a.x-c.x,a.y-c.y)-Math.hypot(b.x-c.x,b.y-c.y)).slice(0,22);
}
function mtNavEntryGoals(d,c,destination,profile,r,sensor,blocks=[],toWorld=(x,y)=>({x,y})){
 const goals=[],seen=new Set(),current=contactDeckAt(d,c.x,c.y,c.h+.25)?.z;
 const fromControlled=mtNavControlled(current),targetDistance=Math.hypot(destination.x-c.x,destination.y-c.y);
 for(const z of localSegments(d,c.x,c.y,r)){
  if(z.l<.2||Math.min(z.h0,z.h1)>c.h+5||Math.max(z.h0,z.h1)<c.h-5)continue;
  if(mtNavControlled(z)&&(!fromControlled||z.osm?.wayId!==current.osm?.wayId))continue;
  if(fromControlled&&z.osm?.wayId!==current.osm?.wayId)continue;
  const one=signedOneWay(z.osm),e={tags:z.osm?.signTags||z.osm,type:z.osm?.highway,w:z.w,dir:one};
  if(!Number.isFinite(mtRoadCost(e,profile)))continue;
  const t=clamp(((c.x-z.x)*z.dx+(c.y-z.y)*z.dy)/(z.l*z.l),0,1);
  const offsets=[0,5,-5,14,-14,30,-30,60,-60];
  const lanes=z.laneModel?.lanes||[{offset:0,dir:0}];
  for(const delta of offsets)for(const lane of lanes)for(const dir of (lane.dir?[lane.dir]:one?[one]:[1,-1])){
   if(one&&dir!==one)continue;
   const a=Math.atan2(z.dx*dir,-z.dy*dir);
   if(fromControlled&&Math.cos(a-c.a)<.5)continue;
   const u=clamp(t+delta/z.l,.001,.999);
   const actual=z.laneShape&&typeof roadLanesAt==='function'?roadLanesAt(z,u)[lanes.indexOf(lane)]:lane;
   if(!actual||actual.width<vehicle.w+.18)continue;
   const [x,y]=roadCrossPoint(d,z,u,actual.offset||0);
   const distance=Math.hypot(x-c.x,y-c.y),h=deckHeight(d,z,u,x,y);
   if(distance<1.4||distance>r-6||Math.abs(h-c.h)>4.5)continue;
   const key=Math.round(x/3)+','+Math.round(y/3)+','+Math.round(mtNavAngle(a)/.4);
   if(seen.has(key))continue;seen.add(key);
   const w=toWorld(x,y);
   if(blocks.some(b=>(!b.way||b.way===z.osm?.wayId)&&Math.hypot(b.x-w.x,b.y-w.y)<b.r+2))continue;
   const turn=Math.abs(mtNavAngle(a-c.a)),toward=Math.cos(Math.atan2(destination.x-x,y-destination.y)-a);
   // Destination-facing exits are preferred, but a temporary detour in the
   // opposite direction remains legal if its swept path is cheaper.
   const bias=(Math.hypot(destination.x-x,destination.y-y)-targetDistance)*.10+Math.max(0,-toward)*5;
   const rank=distance+turn*(profile.turnRadius||5)*.75+bias;
   goals.push({x,y,a,h,i:0,s:0,way:z.osm?.wayId,bias:Math.max(0,bias+ r*.1),rank});
  }
 }
 goals.sort((a,b)=>a.rank-b.rank);
 const verified=[];
 for(const g of goals){
  if(verified.some(q=>Math.hypot(q.x-g.x,q.y-g.y)<4&&Math.cos(q.a-g.a)>.93))continue;
  let ok=true,h=g.h;
  for(let k=0;k<=5;k+=1.25){
   const q=sensor.safe(g.x+Math.sin(g.a)*k,g.y-Math.cos(g.a)*k,h,g.a);
   if(!q||!q.z){ok=false;break;}h=q.h;
  }
  if(!ok)continue;
  verified.push(g);if(verified.length>=28)break;
 }
 return verified;
}
function mtNavManeuverGroups(plan,geometry){
 const groups=[];
 for(let i=1;i<plan.path.length;i++){
  const a=plan.path[i-1],b=plan.path[i];
  let g=groups.at(-1);
  if(!g||g.dir!==b.dir){g={dir:b.dir,nodes:[{...a,s:0}],length:0};groups.push(g);}
  g.length+=Math.hypot(b.x-a.x,b.y-a.y);g.nodes.push({...b,s:g.length});
 }
 for(const g of groups)for(const p of g.nodes){p.rx=p.x-geometry.rear*Math.sin(p.a);p.ry=p.y+geometry.rear*Math.cos(p.a);}
 return groups;
}
function mtNavManeuverFollow(group,c,geometry,progress){
 const x=c.x-geometry.rear*Math.sin(c.a),y=c.y+geometry.rear*Math.cos(c.a),N=group.nodes;
 let best=null,score=Infinity;
 for(let i=0;i<N.length-1;i++){
  const a=N[i],b=N[i+1];if(b.s<progress-1.7||a.s>progress+5)continue;
  const dx=b.rx-a.rx,dy=b.ry-a.ry,t=clamp(((x-a.rx)*dx+(y-a.ry)*dy)/(dx*dx+dy*dy||1),0,1);
  const at=a.s+(b.s-a.s)*t,dist=(x-a.rx-dx*t)**2+(y-a.ry-dy*t)**2;
  const v=dist+.08*Math.max(0,at-progress-2)**2;
  if(v<score){score=v;best={at,dist};}
 }
 progress=Math.max(progress,best?.at||0);
 const remain=Math.max(0,group.length-progress),end=N.at(-1),at=Math.min(group.length,progress+1.65);
 let j=0;while(j<N.length-2&&N[j+1].s<at)j++;
 const a=N[j],b=N[j+1],t=clamp((at-a.s)/(b.s-a.s||1),0,1),tx=a.rx+(b.rx-a.rx)*t,ty=a.ry+(b.ry-a.ry)*t;
 const L=Math.hypot(tx-x,ty-y),err=mtNavAngle(Math.atan2(tx-x,y-ty)-c.a-(group.dir<0?Math.PI:0));
 const steer=L<.65?end.steer:clamp(Math.atan2(2*geometry.wb*Math.sin(err)*group.dir,L)/geometry.lock,-1,1);
 return {progress,remain,steer,dist:Math.hypot(c.x-end.x,c.y-end.y),error:Math.sqrt(best?.dist??Infinity),headingError:Math.abs(mtNavAngle(c.a-end.a))};
}

// Keep one verified avoidance line. A brief clear scan or a 2m difference
// at the scan horizon is not a reason to switch sides next frame.
function mtNavScan(sensor,T,track,c,v,offsets,policy=null,memory=track){
 const start=track.progress||0,look=Math.max(0,Math.min(track.route.at(-1).s-start,mtNavScanDistance(v,policy)));
 const a0=T.at(start),b0=T.at(start+1),aHeading=Math.atan2(b0.x-a0.x,a0.y-b0.y);
 const lateral=clamp((c.x-a0.x)*Math.cos(aHeading)+(c.y-a0.y)*Math.sin(aHeading),-8,8);
 const bound=Math.max(...offsets.map(Math.abs)),held=clamp(memory.avoidGoal||0,-bound,bound);
 const candidates=[...new Set([held,0,...offsets])],results=[];
 for(const shift of candidates){
  let clear=0,h=c.h;
  // Longer transition at speed, with zero slope at both ends; assess the
  // swept heading as well as the shifted body, not just isolated centres.
  const ramp=Math.max(6,Math.min(25,v*.85+Math.abs(shift-lateral)*3));
  const position=dist=>{
   const p=T.at(start+dist),a=T.at(Math.max(0,start+dist-1)),b=T.at(start+dist+1);
   const heading=Math.atan2(b.x-a.x,a.y-b.y),u=clamp(dist/ramp,0,1),f=u*u*(3-2*u),lat=lateral*(1-f)+shift*f;
   return {x:p.x+Math.cos(heading)*lat,y:p.y+Math.sin(heading)*lat,heading};
  };
  const step=1.5;
  for(let dist=Math.min(step,look);look>.02;dist=Math.min(look,dist+step)){
   const p=position(dist),a=position(Math.max(0,dist-.6)),b=position(Math.min(look,dist+.6));
   const heading=Math.hypot(b.x-a.x,b.y-a.y)>.05?Math.atan2(b.x-a.x,a.y-b.y):p.heading;
   const q=sensor.safe(p.x,p.y,h,heading);
   if(!q)break;
   h=q.h;clear=dist;if(dist>=look-.001)break;
  }
  const complete=clear>=look-.01;
  results.push({clear,shift,complete,score:clear+(complete?4:0)-Math.abs(shift)*1.8-Math.abs(shift-held)*1.5});
  if(shift===0&&(complete&&held===0||results[0]?.complete))break;
 }
 const current=results.find(r=>r.shift===held),center=results.find(r=>r.shift===0);
 const best=results.reduce((a,b)=>!a||b.score>a.score?b:a,null);
 if(!best)return {clear:0,shift:0,complete:false};
 // Return to the nominal lane only after six consecutive clear scans.
 memory.avoidClearCount=center?.complete?(memory.avoidClearCount||0)+1:0;
 if(current?.complete){
  if(held!==0&&memory.avoidClearCount>=6)return center;
  return current;
 }
 // When both lines are blocked, only change for a meaningful gain. A
 // completely verified alternative always beats a blocked current line.
 if(best.complete||!current||best.clear>current.clear+Math.max(3,v*.22))return best;
 return current;
}

// Evaluate every available ratio at actual road speed, independent of engine
// RPM, clutch state or steering angle. Estimate engine reserve from the
// simulator's own torque curve, vehicle mass, resistance and road gradient.
function mtNavGearPlan(current,gears,syncRPM,available,need,speed,target,forecast){
 if(current<1)return 1;
 if(speed<1.6)return Math.max(1,current-1);
 const demand=target-speed,slowing=forecast<speed-1.5||demand<-.8;
 const accelerating=!slowing&&demand>1.4;
 const ideal=accelerating?2250:1850,minRPM=accelerating?1450:1400;
 const candidates=[];
 for(const g of gears){
  const rpm=syncRPM(g);if(!Number.isFinite(rpm)||rpm<950||rpm>4600)continue;
  const capacity=Math.max(1,available(g,rpm)),load=Math.max(0,need)/capacity;
  // No lugging, no excessive revs, and sufficient reserve for the planned acceleration.
  const low=Math.max(0,(minRPM-rpm)/350),high=Math.max(0,(rpm-(accelerating?3050:2550))/500);
  const cost=Math.abs(rpm-ideal)/1000+low*low*2+high*high*1.8+
   Math.max(0,load-(accelerating?.86:.70))**2*7+Math.max(0,load-1)**2*12;
  candidates.push({g,rpm,cost,load});
 }
 if(!candidates.length)return syncRPM(current)>4600?Math.min(gears.at(-1),current+1):Math.max(1,current-1);
 candidates.sort((a,b)=>a.cost-b.cost||b.g-a.g);
 const best=candidates[0],here=candidates.find(x=>x.g===current),rpm=syncRPM(current);
 // At speed, never retain a needlessly low ratio just because the car is
 // steering, slowing slightly, or has not reached a threshold engine RPM.
 if(rpm>2900&&gears.includes(current+1)&&syncRPM(current+1)>=1250&&available(current+1,syncRPM(current+1))>=need*.85&&(!slowing||rpm>3300))return current+1;
 if(here&&here.cost<=best.cost+.16&&rpm>=1250&&rpm<=2900&&here.load<1.03)return current;
 const next=current+Math.sign(best.g-current);
 if(next<current&&syncRPM(next)>3550&&rpm>=1200)return current;
 // If slowing for the next turn, avoid an unnecessary upshift unless the
 // current low gear is already over-revving.
 if(next>current&&slowing&&rpm<2900)return current;
 return gears.includes(next)?next:current;
}
// Closed-loop speed control. Feed forward estimated resistance and engine
// friction; integral correction accounts for residual load, tyre slip, etc.
function mtNavCruise(state,dt,v,target,load,mass,driveGain,engineMax,friction,brakeMax,shifting){
 const goal=Math.max(0,target-.035); // 0.13 km/h numerical allowance, not a lowered cruise limit
 const h=Math.max(.001,Math.min(.15,dt||.045));
 const prev=state.speedControl;
 const a=prev?clamp((v-prev.v)/h,-6,6):0;
 const accel=prev?prev.accel+(a-prev.accel)*Math.min(1,h*6):0;
 const reset=!prev||Math.abs(target-prev.target)>1.25;
 let integral=reset?0:prev.integral;
 const err=goal-v,anticipate=Math.max(0,accel)*.15;
 if(shifting)integral*=Math.max(0,1-h*.8);
 else if(Math.abs(err)<1.6)integral=clamp(integral+err*h*.32,-.65,.65);
 else integral*=Math.max(0,1-h*1.8);
 const requested=clamp((err-anticipate)*1.05+integral,-3.8,2.5);
 const force=load+mass*requested,torque=driveGain>.01?force/driveGain+friction:0;
 let throttle=driveGain>.01?clamp(torque/Math.max(1,engineMax),0,1):clamp(err*.4,0,1);
 let brake=clamp((-force-(driveGain>.01?friction*driveGain:0))/Math.max(1,brakeMax),0,.9);
 // When close to the limit and already accelerating, trim power before
 // overshooting. Real downhill load can still require a small brake input.
 if(v>target+.08){throttle=0;brake=Math.max(brake,clamp((v-target-.025)*.30,0,.9));}
 if(brake>0)throttle=0;
 if((throttle>=.999&&err>0)||(brake>=.899&&err<0))integral=prev?.integral??0;
 state.speedControl={v,target,accel,integral};
 return {throttle,brake};
}
function mtNavGuidanceStage(distance){
 return distance<=25.01?'now':distance<=100.01?'near':distance<=1000.01?'far':null;
}

function createMTNavigation(){
 let cancelSolve=null;
 let manualRoute=null,selecting=false,busy=false,token=0,restore=null,drawAt=0;
 let pendingGoal=null,pendingChoice=null,selectionReload=null,selectionReloadAttempts=0;
 const dialog=$('navDialog'),status=$('navStatus'),button=$('navOpen'),host=$('navMapHost'),cv=$('courseMap'),card=cv.closest('.mapCard'),roadPreference=$('navRoadPreference');
 const preferenceLabels={balanced:'道路優先：指定なし',express:'高速・有料道路優先',local:'一般道優先'};
 try{const saved=localStorage.getItem('mtNavRoadPreference');if(Object.hasOwn(preferenceLabels,saved))roadPreference.value=saved;}catch{}
 roadPreference.addEventListener('change',()=>{try{localStorage.setItem('mtNavRoadPreference',roadPreference.value);}catch{}});

 const world=(d,x,y)=>d.jp?jpGlobal(d.jp.o,x,y):{x,y};
 const local=(d,p)=>d.jp?{x:(p.x-d.jp.o.x)*d.jp.o.s,y:p.y-d.jp.o.y}:p;
 const sleep=()=>new Promise(r=>setTimeout(r,0));
 function open(){if(mapLoading||garagePaused||settingsPaused)return;if(autoSession)autoEnd('目的地を変更');if(Math.hypot(car.v,car.u)>.3){say('停車してから目的地を設定してね',true);return}if(!courses[mode]?.segments?.length){say('道路のあるコースを選んでね',true);return}
  roadPreference.disabled=$('navTurns').disabled=$('navSearch').disabled=false;clearControls();selecting=true;busy=false;pendingGoal=pendingChoice=selectionReload=null;selectionReloadAttempts=0;token++;restore={parent:card.parentNode,next:card.nextSibling,w:cv.width,h:cv.height,follow:overviewFollow};overviewFollow=false;host.append(card);dialog.showModal();size();status.textContent='地図をクリックして目的地を指定　ホイールで拡大縮小・ドラッグで移動';$('navCancel').focus();drawAt=0;
 }
 function size(){if(!selecting)return;const r=cv.parentNode.getBoundingClientRect(),fallback=host.getBoundingClientRect();cv.width=Math.max(320,Math.floor(r.width||fallback.width));cv.height=Math.max(220,Math.floor(r.height||fallback.height-76));miniBackground=null;}
 function close(){cancelSolve?.();token++;busy=false;selecting=false;pendingGoal=pendingChoice=selectionReload=null;selectionReloadAttempts=0;if(restore){restore.parent.insertBefore(card,restore.next);cv.width=restore.w;cv.height=restore.h;overviewFollow=restore.follow;restore=null;miniBackground=null;}if(dialog.open)dialog.close();clearControls();last=performance.now();accumulator=0;}
 button.onclick=open;$('navCancel').onclick=close;dialog.addEventListener('cancel',e=>{e.preventDefault();if(!courseReloadJob)close()});window.addEventListener('resize',size);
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
   let decoded;
   for(let attempt=0;attempt<3;attempt++){
    try{
     const bodies=await Promise.all(tiles.slice(i,i+6).map(([x,y])=>jpBody(a,x,y,alive)));
     decoded=await Promise.all(bodies.filter(Boolean).map(async b=>decoder.decode(await jpInflate(b.buf,b.raw)).split('\n')));
     clearReloadFailures(a.reloadSource,'経路探索用道路');break;
    }catch(err){
     if(!alive()||a.reloadSource?.reason)throw err;
     noteReloadFailure(a.reloadSource,'経路探索用道路',err);
     if(attempt===2||a.reloadSource?.reason)throw err;
     await new Promise(r=>setTimeout(r,350*(attempt+1)));
     if(!alive())throw Error('中止');
    }
   }
   for(const lines of decoded){for(const line of lines){
    if(!line||!/^\s*\[\s*"r"\s*,/.test(line))continue;const [kind,id,t,pts]=JSON.parse(line);
    if(kind!=='r'||!t||!Array.isArray(pts)||pts.length<2||! /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|track|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$/.test(t.highway)||['no','private'].includes(t.motor_vehicle||t.vehicle||t.access)||t.area==='yes'||['parking_aisle','driveway'].includes(t.service)||seen.has(id))continue;
    seen.add(id);const p=pts.map(q=>local(d,jpWorld(q[1]/1e7,q[0]/1e7))),dir=signedOneWay({signTags:t,highway:t.highway}),w=Number(t.width)||(/motorway|trunk/.test(t.highway)?10:Math.max(4,Number(t.lanes||2)*3));
    for(let j=1;j<p.length;j++){edges.push({a:p[j-1],b:p[j],w,dir,way:id,tags:t,limit:mtNavLimit(t,w),limitForward:mtNavLimit(t,w,{},1),limitBackward:mtNavLimit(t,w,{},-1)});if(edges.length>650000)throw Error('道路数が上限に達したよ　近い目的地を選んでね')}
   }}
   await sleep();
  }
  return edges;
 }
 async function choose(e){if(!selecting||busy||selectionReload||courseReloadJob||mapDragged)return;const t=overviewTransform(),q=overviewPoint(e,t);return choosePoint({x:t.o.cx+(q.x-t.w/2)/t.scale,y:t.o.cy+(q.y-t.h/2)/t.scale});}
 async function choosePoint(goal,resuming=false,requestedChoice=null){if(!selecting||busy||selectionReload||courseReloadJob)return;const t=overviewTransform(),d=t.d,id=++token,original=car,k=mode;
  if(goal.x<t.b.minX||goal.x>t.b.maxX||goal.y<t.b.minY||goal.y>t.b.maxY){status.textContent='目的地は現在の地図の範囲外だよ';pendingGoal=pendingChoice=null;return;}
  if(!resuming)selectionReloadAttempts=0;
  pendingGoal=destGeo(d,goal);pendingChoice=requestedChoice;
  busy=true;roadPreference.disabled=$('navTurns').disabled=$('navSearch').disabled=true;status.textContent=resuming?'元の目的地への経路を再探索中…':'経路探索中…';await sleep();
  const current=()=>selecting&&id===token&&car===original&&mode===k&&courses[k]===d;
  const alive=()=>current()&&!activeReloadSource(d)?.reason;
  try{
   if(!alive())return;
   const graph=await routeGraph(d,goal,alive);
   if(!alive())return;status.textContent='A*で道路経路を探索中…';await sleep();if(!alive())return;
   const profile=mtProfile(vehicle,garageConfig,$("navTurns").checked,roadPreference.value),dest=goal;
   let {path,samples,route,recovery}=await plan(graph,d,car,dest,profile,[],false,alive);if(!alive())return;
   if(samples.length<2||samples.at(-1).s<3)throw Error('目的地が近すぎるよ');
   $('navSummary').textContent=vehicle.name+' ／ '+formatDistance(samples.at(-1).s+(recovery?.motion.length||0))+(recovery?' ／ 復帰 約'+Math.round(recovery.motion.length)+'m':'')+' ／ 右左折 約'+path.turns+'回 ／ '+preferenceLabels[profile.roadPreference];
   const choice=$('navChoice');
   let result=requestedChoice;
   if(!['manual','auto','unlimited'].includes(result)){
    choice.returnValue='cancel';choice.showModal();
    await new Promise(resolve=>choice.addEventListener('close',resolve,{once:true}));
    if(!current())return;
    result=choice.returnValue;
   }
   if(!['manual','auto','unlimited'].includes(result)){pendingGoal=pendingChoice=null;return;}
   pendingChoice=result;
   if(!alive())return;
   const unlimited=result==='unlimited';
   if(unlimited){
    profile.performance=mtNavPerformance(profile,garageConfig);
    samples=mtRouteSamples(mtNavAnnotate(path),true,profile.performance,profile.control);
    route=worldRoute(graph.d,samples);
   }
   close();clearControls();manualRoute=null;if(result==='manual'){manualRoute={route,mode:k,vehicle,setup:garageConfig,profile,car,i:0,progress:0,recoveryPreview:recovery?.preview};say('目的地への経路を表示');return;}autoSession={navigation:true,car,mode,vehicle,setup:garageConfig,route,graph,dest,profile,blocks:[],i:0,time:0,clock:0,lastProgress:0,phase:"drive",retries:0};
   car.parking=false;car.clutch=1;car.gear=1;if(!car.running&&(car.engineDamage||0)<1){car.running=true;car.ignitionOff=false;car.omega=1500*rpmToRad;car.stallTime=0}
   $('autoBadge').hidden=false;$('autoBadge').classList.toggle('unlimited',unlimited);$('autoOpen')?.classList.add('active');
   if(recovery){if(!launchRecovery(autoSession,recovery,route)){void replan(autoSession,false);return;}return;}
   say(unlimited?'リミッター解除モードで自動運転を開始':'目的地への自動運転を開始');
  }catch(err){if(alive())status.textContent=err.message;}finally{
   if(id===token){
    if(activeReloadSource(d)?.reason){
     // Leave the destination and chosen drive mode intact for the reload transaction.
     status.textContent='コースの自動再読み込みを待機中…';
    }else{
     pendingGoal=pendingChoice=null;busy=false;selectionReloadAttempts=0;
     roadPreference.disabled=$('navTurns').disabled=$('navSearch').disabled=false;
     status.textContent=status.textContent.startsWith('A*')?'地図で目的地を選択':status.textContent;
    }
   }
  }
 }
 function overlay(t){if(manualRoute&&(manualRoute.vehicle!==vehicle||manualRoute.setup!==garageConfig||manualRoute.mode!==mode))manualRoute=null;const s=autoSession?.navigation?autoSession:manualRoute;if(!s||s.mode!==mode)return;const g=t.cv.getContext('2d'),F=s.route;g.save();g.strokeStyle='#48d5ff';g.lineWidth=3;g.lineJoin='round';g.beginPath();const stride=Math.max(1,Math.floor(F.length/15000));for(let i=0;i<F.length;i+=stride){const p=F[i];if(i===0)g.moveTo(t.X(p.x),t.Y(p.y));else g.lineTo(t.X(p.x),t.Y(p.y))}const p=F.at(-1);g.lineTo(t.X(p.x),t.Y(p.y));g.stroke();if(s.recoveryPreview?.length){g.strokeStyle='#ffb95a';g.setLineDash([6,4]);g.beginPath();s.recoveryPreview.forEach((q,i)=>i?g.lineTo(t.X(q.x),t.Y(q.y)):g.moveTo(t.X(q.x),t.Y(q.y)));g.stroke();g.setLineDash([]);}g.fillStyle='#ffb95a';g.beginPath();g.arc(t.X(p.x),t.Y(p.y),6,0,Math.PI*2);g.fill();g.restore();}
 const cueHud=$('navCue'),cueArrow=$('navCueArrow'),cueDistance=$('navCueDistance'),cueText=$('navCueText'),cueRoad=$('navCueRoad');
 let cueRoute=null,cues=[],cueIndex=0,cueKey='',cueAt=-Infinity;
 const icons={right:'M9 39V17Q9 12 14 12H37M28 3L38 12L28 21',left:'M39 39V17Q39 12 34 12H11M20 3L10 12L20 21',straight:'M24 40V7M14 17L24 7L34 17',bearRight:'M14 40V26L35 7M21 7H35V21',bearLeft:'M34 40V26L13 7M27 7H13V21',uturn:'M35 40V15Q35 5 24 5Q13 5 13 15V33M4 24L13 34L22 24',arrival:'M11 41V7H36L30 16L36 25H11'};
 function hideCue(){cueHud.hidden=true;cueKey='';}
 function positionCue(){
  if(cueHud.hidden)return;
  let top=12;
  for(const el of [$('autoBadge'),$('bodyHud')])if(el&&!el.hidden)top=Math.max(top,el.offsetTop+el.offsetHeight+7);
  const value=top+'px';if(cueHud.style.top!==value)cueHud.style.top=value;
 }
 if(typeof ResizeObserver==='function'){
  const observer=new ResizeObserver(positionCue);
  for(const el of [$('autoBadge'),$('bodyHud'),cueHud.parentElement])if(el)observer.observe(el);
 }

 function guidance(now){
  if(now-cueAt<150)return;cueAt=now;
  if(manualRoute&&(manualRoute.car!==car||manualRoute.mode!==mode||manualRoute.vehicle!==vehicle||manualRoute.setup!==garageConfig))manualRoute=null;
  const auto=autoSession?.navigation?autoSession:null,s=auto||manualRoute,d=courses[mode];
  if(!s||!d||selecting||s.route.length<2||auto&&['maneuver','maneuverBrake','planning','braking','spin'].includes(auto.phase)){hideCue();return;}
  if(auto&&(auto.phase!=='drive'||auto.followingRoad||auto.movingPlan||auto.deviationSince!=null)){hideCue();return;}
  if(!auto){
   const v=Math.hypot(car.v,car.u),T=mtNavTrack(s.route,p=>local(d,p),car,s,v);
   if(!T||Math.sqrt(T.bd)>Math.max(8,T.at(s.progress).w*.65)){hideCue();return;}
  }
  if(cueRoute!==s.route){
   cueRoute=s.route;cues=s.route.filter(p=>p.cue&&p.cue.kind!=='straight');cueIndex=0;
   if(!cues.some(p=>p.cue.kind==='arrival'))cues.push({...s.route.at(-1),cue:{kind:'arrival',label:'目的地に到着',road:''}});
  }
  const progress=s.progress||0;
  while(cueIndex<cues.length-1&&progress>cues[cueIndex].s+8)cueIndex++;
  const next=cues[cueIndex],distance=Math.max(0,next.s-progress),stage=mtNavGuidanceStage(distance);
  if(!stage||(!auto&&next.cue.kind==='arrival'&&distance<2&&Math.hypot(car.v,car.u)<.3)){hideCue();return;}
  const meters=Math.ceil(distance/(stage==='far'?25:stage==='near'?5:1))*(stage==='far'?25:stage==='near'?5:1);
  const text=meters>=1000?(meters/1000).toFixed(1)+' km':meters+' m';
  const key=cueIndex+'|'+stage+'|'+text+'|'+next.cue.label+'|'+next.cue.road;
  if(key!==cueKey){
   cueKey=key;cueHud.dataset.stage=stage;cueArrow.setAttribute('d',icons[next.cue.kind]||icons.straight);
   cueDistance.textContent=stage==='now'?'まもなく '+text:text+'先';cueText.textContent=next.cue.label;cueRoad.textContent=next.cue.road;cueRoad.hidden=!next.cue.road;
  }
  cueHud.hidden=false;positionCue();
 }
 function frame(now){if(now-drawAt>70){drawAt=now;drawCourseMini();}return selecting}
 function mapEdges(d){
  return d.segments.map(z=>({a:{x:z.x,y:z.y},b:{x:z.x2,y:z.y2},tags:z.osm?.signTags||z.osm,type:z.osm?.highway,name:z.name,way:z.osm?.wayId,ha:z.a?.h,hb:z.b?.h,w:z.w||d.width,dir:signedOneWay(z.osm),limit:mtNavLimit(z.osm?.signTags||z.osm||{},z.w||d.width,z.speedInfo||{}),limitForward:mtNavLimit(z.osm?.signTags||z.osm||{},z.w||d.width,z.speedInfo||{},1),limitBackward:mtNavLimit(z.osm?.signTags||z.osm||{},z.w||d.width,z.speedInfo||{},-1)}));
 }
 async function routeGraph(d,goal,alive){
  return {d:d.jp?{jp:{o:{...d.jp.o}}}:d,source:d.jp?.a,edges:d.jp?await nationalEdges(d,goal,alive):mapEdges(d)};
 }
 async function solveRoute(edges,start,goal,heading,profile,moving=false){
  // The A* search is CPU-heavy on national maps. Keep it off the render/physics thread.
  if(!moving&&edges.length<3500||typeof Worker!=='function'){
   try{return mtFindRoute(edges,start,goal,heading,profile);}
   finally{for(const e of edges){delete e.u;delete e.v;delete e.factor;}}
  }
  const source=[mtMeasure,mtNavExpress,mtNavControlled,mtNavMain,mtNavForbiddenTurn,mtRoadCost,mtTurn,mtFindRoute].map(f=>f.toString()).join('\n')+
   '\nonmessage=e=>{try{const route=mtFindRoute(...e.data);postMessage({route,turns:route.turns});}catch(err){postMessage({error:err.message});}}';
  const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  let worker,timer,cancel;
  try{
   worker=new Worker(url);
   return await new Promise((resolve,reject)=>{
    cancelSolve=cancel=()=>reject(Error("経路探索を中止"));
    timer=setTimeout(()=>reject(Error("経路探索の時間上限")),90000);
    worker.onmessage=e=>{if(e.data.error)reject(Error(e.data.error));else{e.data.route.turns=e.data.turns;resolve(e.data.route);}};
    worker.onerror=e=>reject(Error(e.message||'経路探索ワーカーの異常'));
    worker.onmessageerror=()=>reject(Error('経路探索結果を読み込めない'));
    worker.postMessage([edges,start,goal,heading,profile]);
   });
  }finally{clearTimeout(timer);if(cancelSolve===cancel)cancelSolve=null;worker?.terminate();URL.revokeObjectURL(url);}
 }
 function worldRoute(origin,samples){return samples.map(p=>({...world(origin,p.x,p.y),s:p.s,v:p.v,w:p.w,way:p.way,laneWay:p.laneWay??p.way,base:world(origin,p.bx??p.x,p.by??p.y),controlled:p.controlled,...(p.cue?{cue:p.cue}:{})}));}
 async function plan(graph,d,pose,dest,profile,blocks,moving=false,alive=()=>true,forceRecovery=false){
  const origin=graph.d,goal=local(origin,dest),target=local(d,dest),blocked=blocks.map(b=>({...b,...local(origin,b)}));
  const solveFrom=async(p)=>{
   const start=local(origin,world(d,p.x,p.y)),current=mtNavCurrentRoad(d,p);
   start.h=p.h;start.way=p.way??current?.osm?.wayId;start.controlled=mtNavControlled(current);
   const path=await solveRoute(graph.edges,start,goal,p.a,{...profile,blocked,noReverseStart:true},moving);
   const samples=mtRouteSamples(mtNavAnnotate(path),true,profile.performance,profile.control);
   return {path,samples,route:worldRoute(origin,samples)};
  };
  const deck=contactDeckAt(d,pose.x,pose.y,pose.h+.25),controlled=mtNavControlled(deck?.z);
  let normal=null,error=null,normalAligned=false;
  if(deck){
   try{
    normal=await solveFrom(pose);
    if(!alive())throw Error('経路探索を中止');
    const p=local(d,normal.route[Math.min(4,normal.route.length-1)]);
    const aligned=normalAligned=Math.cos(Math.atan2(p.x-pose.x,pose.y-p.y)-pose.a)>.35;
    const direct=Math.hypot(target.x-pose.x,target.y-pose.y);
    if(aligned&&(moving||controlled||(!forceRecovery&&normal.samples.at(-1).s<direct*1.75+100)))return normal;
   }catch(e){error=e;if(/中止|時間上限|ワーカー/.test(e.message))throw e;}
  }
  // A moving worker cannot commit a recovery path calculated from an old
  // pose. It either finds a forward road path or requests a stationary plan.
  if(moving){if(normal&&normalAligned)return normal;throw error||Error('復帰軌跡の探索には停車が必要');}
  if(controlled){if(normal&&normalAligned)return normal;throw error||Error('高速道路では進行方向の経路が必要');}
  const geometry=mtNavGeometry(),rejected=[];
  for(const radius of (forceRecovery?[70,130,220]:[36,75,140,220])){
   if(!alive())throw Error('経路探索を中止');
   await sleep();
   const sensor=mtNavSense(d,pose,radius+vehicle.l+12,{ground:true});
   let goals=mtNavEntryGoals(d,pose,target,profile,radius,sensor,blocks,(x,y)=>world(d,x,y))
    .filter(g=>!rejected.some(q=>Math.hypot(g.x-q.x,g.y-q.y)<10&&Math.cos(g.a-q.a)>.8));
   // Try alternative connected entries instead of accepting a locally
   // reachable dead-end. Each chosen entry is also tested by global A*.
   for(let attempt=0;attempt<3&&goals.length;attempt++){
    if(!alive())throw Error('経路探索を中止');
    const motion=mtNavManeuverSearch(sensor,{x:pose.x,y:pose.y,a:pose.a,h:pose.h},goals,geometry,{
     bounds:radius,step:radius<=40?1.35:radius<=80?2.2:3.2,maxNodes:radius<=40?12000:24000,ms:950,
     switches:6,detour:3.2,tolerance:1.25,exit:5,forwardOnly:!!vehicle.semi});
    if(!motion)break;
    const entry=motion.goal;
    rejected.push(entry);goals=goals.filter(g=>Math.hypot(g.x-entry.x,g.y-entry.y)>10||Math.cos(g.a-entry.a)<.8);
    try{
     const result=await solveFrom(entry);
     if(!alive())throw Error('経路探索を中止');
     if(result.route.length<2)continue;
     // The global A* start direction must agree with the verified entry.
     const next=local(d,result.route[Math.min(4,result.route.length-1)]);
     if(Math.cos(Math.atan2(next.x-entry.x,entry.y-next.y)-entry.a)<.55)continue;
     if(normal&&normalAligned&&normal.samples.at(-1).s<=result.samples.at(-1).s+motion.length+10&&!forceRecovery)return normal;
     return {...result,recovery:{motion,geometry,goals:[entry],map:d,preview:motion.path.map(p=>({...world(d,p.x,p.y),dir:p.dir})),radius}};
    }catch(e){error=e;if(/中止|時間上限|ワーカー/.test(e.message))throw e;}
    await sleep();
   }
  }
  if(normal&&normalAligned)return normal;
  throw Error('現在地から進行可能な合流経路が見つからない');
 }
 const notice=$('navStuckNotice'),reasonEl=$('navStuckReason'),retryBtn=$('navRestartBtn');
 function resetNotice(){notice.hidden=true;retryBtn.disabled=false;}
 function telemetry(s){
  const phase=s.phase==='stuck'?'スタック / 再発進待ち':s.phase==='planning'?'迂回路を探索中':s.phase==='spin'?'スピンターン / リミッター解除':s.phase==='maneuverBrake'?'切り返し準備・停止中':s.phase==='maneuver'?(s.maneuver?.groups[s.maneuver.index]?.dir===-1?'先読み復帰 / Rギア':'先読み復帰 / 前進'):s.movingPlan?'走行しながら迂回路を探索中':s.deviationSince!=null?'現在の道路を走行中':s.phase==='reverse'?'Rギアで後退中':s.phase==='braking'?'停止して経路を確認':s.obstacle||Math.abs(s.avoidOffset||0)>.15?'障害物を回避中':s.stopping?'停止中':(s.recovering||s.deviationSince!=null)?'経路へ復帰中':'道路を認識中';
  const msg=(s.profile?.performance?'リミッター解除 / 残り ':'目的地へ / 残り ')+formatDistance(Math.max(0,s.route.at(-1).s-(s.progress||0)))+' / '+Math.round(Math.hypot(car.v,car.u)*3.6)+' km/h / '+phase+(s.currentRoad?' / '+s.currentRoad:'');
  if($('autoStatus').textContent!==msg)$('autoStatus').textContent=msg;
 }
 function end(reason,park=false){hideCue();cancelSolve?.();const same=car===autoSession?.car;autoSession=null;resetNotice();clearControls();if(same){car.throttle=0;car.brake=0;}if(park&&same){car.gear=0;car.parking=true;car.clutch=1}$('autoBadge').hidden=true;$('autoBadge').classList.remove('unlimited');$('autoOpen')?.classList.remove('active');say(reason,false,5)}
 function hold(c,park=false){
  c.throttle=0;c.brake=1;c.clutch=1;
  if(park&&Math.hypot(c.u,c.v)<.22){c.gear=0;c.parking=true;}
 }
 function blockAhead(s,d,T,track=s){
  const p=T.at(track.progress+Math.max(3,Math.min(8,s.clearDist||4))),i=Math.min(track.route.length-1,track.i+Math.ceil(4/1.3));
  const hit=contactDeckAt(d,p.x,p.y,car.h+.6),way=hit?.z.osm?.wayId??track.route[i]?.way;
  const mark={...world(d,p.x,p.y),way,h:hit?.height??car.h,r:5.5};
  if(!s.blocks.some(b=>b.way===way&&Math.hypot(b.x-mark.x,b.y-mark.y)<4))s.blocks.push(mark);
  if(s.blocks.length>24)s.blocks.shift();
 }
 function beginRecovery(s,reason,reverse){
  if(s.movingPlan){s.movingPlan=null;cancelSolve?.();}
  s.phase='braking';s.reason=reason;s.reverseWanted=reverse;s.shift=null;s.cmd=null;s.recoveryClock=0;s.retries=(s.retries||0)+1;
  hold(car);say(reason,true,3);
 }
 function stuck(s,reason){
  if(autoSession!==s)return;
  s.phase='stuck';s.reason=reason;hold(car,true);
  reasonEl.textContent=reason+'　現在位置から復帰経路を再探索できるよ';notice.hidden=false;retryBtn.disabled=false;
  say('自動運転：スタック',true,5);
 }
 function applyRoute(s,route){
  Object.assign(s,{route,phase:'drive',i:0,progress:0,progressMark:0,lastProgress:s.time,clock:0,cmd:null,shift:null,shiftReady:s.time+.5,clearDist:Infinity,actualLimit:Infinity,currentRoad:"",avoidOffset:0,avoidGoal:0,avoidClearCount:0,obstacle:false,recovering:false,outsideRoute:false,deviationSince:null,blockedTime:0,nextSense:s.time,stopping:null,waitTime:0,recoverBest:Infinity,continuation:null,continueWay:null,wrongRoad:false,motionAnchor:null,movingPlan:null,nextMovingPlan:0,speedControl:null,gearLoad:null,freeConditions:null,visibleClear:null,maneuver:null,maneuverRequest:null,spin:null,skipSpin:false,recoveryPreview:null,wrongSince:null,offGroundSince:null});
  const c=car;c.gear=1;c.clutch=1;c.parking=false;c.brake=0;c.throttle=0;resetNotice();miniBackground=null;
  if(!c.running&&(c.engineDamage||0)<1){c.running=true;c.ignitionOff=false;c.omega=1500*rpmToRad;c.stallTime=0}
 }
 async function movingReplan(s){
  if(autoSession!==s||s.movingPlan||s.time<(s.nextMovingPlan||0))return;
  const ticket={},original=car,d=courses[mode];s.movingPlan=ticket;
  const alive=()=>autoSession===s&&s.movingPlan===ticket&&car===original&&courses[mode]===d&&s.phase==='drive'&&s.mode===mode&&s.vehicle===vehicle&&s.setup===garageConfig;
  try{
   await sleep();if(!alive())return;
   if(d.jp?s.graph.source!==d.jp.a:s.graph.d!==d)s.graph=await routeGraph(d,s.dest,alive);
   if(!alive())return;
   // Capture a fresh pose after map IO, not a mutable reference to the car.
   const pose={x:car.x,y:car.y,h:car.h,a:car.a},start=world(d,pose.x,pose.y);
   const result=await plan(s.graph,d,pose,s.dest,s.profile,s.blocks,true,alive);
   if(!alive())return;
   // The original route was rejoined during search: do not replace it.
   if(s.deviationSince==null)return;
   const here=world(d,car.x,car.y),join=mtNavJoin(result.route,p=>local(d,p),car,Math.hypot(here.x-start.x,here.y-start.y));
   if(!join)throw Error('探索中に車両が先へ進んだ');
   Object.assign(s,{route:result.route,i:join.i,progress:join.progress,progressMark:join.progress,lastProgress:s.time,clock:0,cmd:null,clearDist:Infinity,actualLimit:Infinity,avoidOffset:0,avoidGoal:0,avoidClearCount:0,obstacle:false,recovering:false,outsideRoute:false,deviationSince:null,wrongRoad:false,blockedTime:0,nextSense:s.time,recoverBest:Infinity,continuation:null,continueWay:null,motionAnchor:null,visibleClear:null,freeConditions:null});
   miniBackground=null;say('走行したまま迂回路を設定');
  }catch(e){
   // A stale or failed route is not a reason to stop. Retry from the
   // updated position while the vehicle continues along the current road.
   if(alive())s.nextMovingPlan=s.time+2;
  }finally{if(s.movingPlan===ticket)s.movingPlan=null;}
 }
 async function replan(s,retry=false){
  if(autoSession!==s)return;
  s.phase='planning';hold(car,true);retryBtn.disabled=true;
  const d=courses[mode],original=car;
  const alive=()=>autoSession===s&&car===original&&courses[mode]===d&&s.mode===mode&&s.vehicle===vehicle&&s.setup===garageConfig;
  try{
   await sleep();if(!alive())return;
   if(d.jp?s.graph.source!==d.jp.a:s.graph.d!==d)s.graph=await routeGraph(d,s.dest,alive);
   if(!alive())return;
   if(retry){s.retries=0;s.blocks=[];}
   let result;
   try{result=await plan(s.graph,d,{x:car.x,y:car.y,h:car.h,a:car.a},s.dest,s.profile,s.blocks,false,alive,!!(retry||s.maneuverFailed||s.retries>1));}
   catch(e){
    if(!alive()||/中止|ワーカー|時間上限/.test(e.message)||!s.blocks.length)throw e;
    // A blocked segment marker is a routing hint, not an irrevocable ban.
    // The swept-path sensor still rejects the real obstacle.
    result=await plan(s.graph,d,{x:car.x,y:car.y,h:car.h,a:car.a},s.dest,s.profile,[],false,alive,true);
   }
   if(!alive())return;
   if(result.recovery){if(!launchRecovery(s,result.recovery,result.route))throw Error('復帰開始位置が変化したため再探索が必要');}
   else{applyRoute(s,result.route);s.maneuverFailed=false;s.maneuverCooldown=s.time+3;say('迂回路を設定・自動運転を再開');}
  }catch(e){if(alive())stuck(s,e.message||'迂回路を探索できない');}
  finally{retryBtn.disabled=false;}
 }
 retryBtn.textContent='復帰経路を再探索';
 retryBtn.onclick=()=>{const s=autoSession;if(s?.navigation&&s.phase==='stuck'&&Math.hypot(car.v,car.u)<.35&&!mapLoading)replan(s,true);};
 $('navStuckCancel').onclick=()=>{if(autoSession?.navigation)end('自動運転を中止',true);};
 function launchRecovery(s,recovery,route){
  const first=recovery.motion.path[0],c=car;
  if(recovery.map!==courses[mode]||Math.hypot(c.x-first.x,c.y-first.y)>.9||Math.abs(mtNavAngle(c.a-first.a))>.3)return false;
  const groups=mtNavManeuverGroups(recovery.motion,recovery.geometry);
  if(!groups.length)return false;
  if(s.movingPlan){s.movingPlan=null;cancelSolve?.();}
  s.route=route;s.i=0;s.progress=0;s.progressMark=0;
  s.phase='maneuver';s.maneuver={plan:recovery.motion,groups,geometry:recovery.geometry,index:0,progress:0,clock:0,elapsed:0,stage:'stop',route,goals:recovery.goals,corrections:0,nextSense:0,ground:true,radius:recovery.radius};
  s.recoveryPreview=recovery.preview;s.maneuverRequest=null;s.cmd=null;s.shift=null;s.maneuverFailed=false;
  s.deviationSince=null;s.outsideRoute=false;s.wrongRoad=false;s.stopping=null;
  resetNotice();hold(c);miniBackground=null;say('先読みした復帰軌跡を走行',false,4);return true;
 }
 function requestManeuver(s,goals,route=s.route){
  if(mtNavControlled(mtNavCurrentRoad(courses[mode],car)))return false;
  if(s.movingPlan){s.movingPlan=null;cancelSolve?.();}
  s.maneuverRequest={goals,route};s.phase='maneuverBrake';s.shift=null;s.cmd=null;
  hold(car);say('経路に戻るため切り返しを準備');return true;
 }
 function startManeuver(s,d,c,goals,route=s.route,allowSpin=true){
  if(vehicle.semi||!goals.length||mtNavControlled(mtNavCurrentRoad(d,c)))return false;
  const geometry=mtNavGeometry(),radius=Math.max(45,Math.min(110,Math.max(...goals.map(g=>Math.hypot(g.x-c.x,g.y-c.y)))+20)),sensor=mtNavSense(d,c,radius+vehicle.l,{ground:true});
  if(allowSpin&&s.profile?.performance&&!s.skipSpin){
   const p=mtNavSpinPlan(sensor,c,goals);
   if(p){
    s.spin={plan:p,goals,route,clock:0,nextSense:0,ref:mtNavSpinReference(p,0)};s.phase='spin';s.maneuverRequest=null;s.shift=null;s.cmd=null;
    c.gear=1;c.clutch=.6;c.parking=false;c.brake=0;
    if(!c.running){c.running=true;c.ignitionOff=false;c.omega=1500*rpmToRad;c.stallTime=0;}
    say('スピンターンを開始');return true;
   }
  }
  const plan=mtNavManeuverSearch(sensor,{x:c.x,y:c.y,a:c.a,h:c.h},goals,geometry,{bounds:radius,step:radius>55?2:1.35,detour:3.2,maxNodes:20000,ms:1000});
  if(!plan)return false;
  const groups=mtNavManeuverGroups(plan,geometry);
  if(!groups.length)return false;
  if(s.movingPlan){s.movingPlan=null;cancelSolve?.();}
  s.phase='maneuver';s.maneuver={plan,groups,geometry,index:0,progress:0,clock:0,elapsed:0,stage:'stop',route,goals,corrections:0,nextSense:0,ground:true,radius};
  s.maneuverRequest=null;s.cmd=null;s.shift=null;s.maneuverFailed=false;hold(c);
  s.recoveryPreview=plan.path.map(p=>({...world(d,p.x,p.y),dir:p.dir}));miniBackground=null;say('経路に復帰するため切り返しを開始');
  return true;
 }
 function failManeuver(s,reason){
  s.maneuver=null;s.maneuverRequest=null;s.spin=null;s.maneuverFailed=true;s.maneuverCooldown=s.time+12;
  s.retries=(s.retries||0)+1;s.phase='braking';s.reason=reason;s.reverseWanted=false;s.recoveryClock=0;
  // Do not re-enter the same manoeuvre in recoverStep.
  hold(car);say(reason,true,3);
 }
 function spinStep(dt,s,d,c,v){
  const spin=s.spin;if(!spin){failManeuver(s,'スピンターンを中断');return;}
  const p=spin.plan;spin.clock+=dt;
  const t=clamp(spin.clock/p.duration,0,1),ref=mtNavSpinReference(p,t);
  if(t===1)ref.yaw=0;spin.ref=ref;
  const dist=Math.hypot(c.x-ref.x,c.y-ref.y),angle=Math.abs(mtNavAngle(c.a-ref.a));
  const abort=()=>{
   s.skipSpin=true;s.spin=null;s.maneuverRequest={goals:spin.goals,route:spin.route};s.phase='maneuverBrake';c.parking=false;hold(c);
   say('スピンターンを中断・低速切り返しへ',true,3);
  };
  if(dist>1.65||angle>1.15||c.engineDamage>=1||c.body3&&c.body3.count<3){abort();return;}
  if(spin.clock>=spin.nextSense){
   spin.nextSense=spin.clock+.10;
   const sensor=mtNavSense(d,c,15),next=mtNavSpinReference(p,clamp(t+.065,0,1));
   if(!sensor.safe(c.x,c.y,c.h,c.a)||!sensor.safe(next.x,next.y,c.h,next.a)){abort();return;}
  }
  c.gear=1;c.steer=approach(c.steer,t<.48?p.sign:-p.sign*.55,dt*3);
  c.parking=t>.22&&t<.68;
  c.clutch=approach(c.clutch,t<.82?.53:1,dt*3);
  c.throttle=approach(c.throttle,t<.80?.32:0,dt*3);
  c.brake=approach(c.brake,t>.91?.35:0,dt*4);
  if(t===1&&v<.35&&Math.abs(c.yaw)<.20&&dist<1.25&&angle<.40){
   c.parking=false;hold(c);s.spin=null;s.skipSpin=true;
   // If the spin ends on the desired lane, resume at that real route point.
   const F=spin.route;let best=null,score=Infinity;
   const lo=Math.max(0,Math.min(...spin.goals.map(g=>g.i))-25),hi=Math.min(F.length-2,Math.max(...spin.goals.map(g=>g.i))+10);
   for(let i=lo;i<=hi;i++){
    const a=local(d,F[i]),b=local(d,F[i+1]),heading=Math.atan2(b.x-a.x,a.y-b.y),err=Math.abs(mtNavAngle(heading-c.a)),distance=Math.hypot(a.x-c.x,a.y-c.y);
    if(err>.48||distance>2.1)continue;const rank=distance+err*2;if(rank<score){score=rank;best={i,s:F[i].s};}
   }
   if(best){applyRoute(s,F);s.i=best.i;s.progress=s.progressMark=best.s;s.lastProgress=s.time;s.maneuverCooldown=s.time+10;say('スピンターン完了・経路に復帰');return;}
   if(!startManeuver(s,d,c,spin.goals,F,false))failManeuver(s,'スピンターン後の経路を再確認・迂回へ');
   return;
  }
  if(spin.clock>p.duration+2.8)abort();
 }
 function maneuverStep(dt,s,d,c,v){
  if(s.phase==='maneuverBrake'){
   hold(c);
   if(v>.18)return;
   const request=s.maneuverRequest;
   if(!request||!startManeuver(s,d,c,request.goals,request.route))failManeuver(s,'切り返し可能な軌跡が見つからない・迂回へ');
   return;
  }
  const m=s.maneuver,g=m?.groups[m.index];
  if(!g){failManeuver(s,'切り返し経路を再確認');return;}
  m.elapsed+=dt;m.clock+=dt;
  if(m.elapsed>Math.max(75,m.plan.length*2.7+35)||c.engineDamage>=1){failManeuver(s,'切り返しを中断・迂回へ');return;}
  const targetGear=g.dir<0?-1:1;
  if(m.stage==='stop'){
   hold(c);c.steer=approach(c.steer,g.nodes[1].steer,dt*2.6);
   if(v>.17||Math.abs(c.steer-g.nodes[1].steer)>.10)return;
   c.gear=targetGear;c.parking=false;c.brake=0;c.throttle=0;c.clutch=1;
   if(!c.running&&c.engineDamage<1){c.running=true;c.ignitionOff=false;c.omega=1500*rpmToRad;c.stallTime=0;}
   m.stage='move';m.clock=0;m.nextSense=0;m.motionMark={x:c.x,y:c.y};m.still=0;return;
  }
  if(m.stage==='finish'){
   hold(c);if(v>.18)return;
   const end=g.nodes.at(-1),goal=m.plan.goal,dist=Math.hypot(c.x-goal.x,c.y-goal.y),angle=Math.abs(mtNavAngle(c.a-goal.a));
   const final=m.index+1>=m.groups.length;
   // The car has real inertia, tyre slip and steering lag. At a full stop,
   // compare live pose with the planned cusp; repair the remaining path
   // rather than accumulating that error through the next gear change.
   let forwardClear=true;
   if(final){
    const check=mtNavSense(d,c,Math.max(18,vehicle.l+8)),h0=c.h;
    let h=h0;
    for(let k=0;k<=4;k+=1){const hit=check.safe(c.x+Math.sin(c.a)*k,c.y-Math.cos(c.a)*k,h,c.a);if(!hit){forwardClear=false;break;}h=hit.h;}
   }
   const needCorrection=final?(dist>1.35||angle>.40||!forwardClear):(Math.hypot(c.x-end.x,c.y-end.y)>1.0||Math.abs(mtNavAngle(c.a-end.a))>.32);
   if(needCorrection&&m.corrections<3){
    const radius=Math.max(45,m.radius||45),sensor=mtNavSense(d,c,radius+vehicle.l+12,{ground:!!m.ground});
    const replanned=mtNavManeuverSearch(sensor,{x:c.x,y:c.y,a:c.a,h:c.h},m.goals,m.geometry,{bounds:radius,step:radius>75?2.5:1.35,detour:3.2,maxNodes:24000,ms:950,forwardOnly:!!vehicle.semi});
    m.corrections++;
    if(replanned){
     const groups=mtNavManeuverGroups(replanned,m.geometry);
     if(groups.length){m.plan=replanned;m.groups=groups;s.recoveryPreview=replanned.path.map(p=>({...world(d,p.x,p.y),dir:p.dir}));miniBackground=null;m.elapsed=0;m.index=0;m.progress=0;m.stage='stop';m.clock=0;return;}
    }
   }
   if(needCorrection&&!final){failManeuver(s,'切り返し後の軌跡を再探索');return;}
   if(!final){m.index++;m.progress=0;m.stage='stop';m.clock=0;return;}
   if(dist>1.8||angle>.48||!forwardClear){failManeuver(s,'切り返し後の位置を確認できない・迂回へ');return;}
   // Rejoin the existing route at the travelled-to pose, without teleporting.
   const route=m.route;applyRoute(s,route);s.i=Math.min(route.length-2,goal.i);s.progress=goal.s;s.progressMark=goal.s;
   s.lastProgress=s.time;s.maneuverCooldown=s.time+10;s.maneuverFailed=false;
   say('切り返し完了・経路に復帰');return;
  }
  const q=mtNavManeuverFollow(g,c,m.geometry,m.progress);m.progress=q.progress;
  if(q.remain<.32||q.dist<.46){m.stage='finish';hold(c);return;}
  if(q.error>2||m.clock>Math.max(32,g.length*2.5+15)){failManeuver(s,'切り返し中に軌跡を外れた・迂回へ');return;}
  if(Math.hypot(c.x-m.motionMark.x,c.y-m.motionMark.y)>.3){m.motionMark={x:c.x,y:c.y};m.still=0;}else m.still+=dt;
  if(m.still>4.5){failManeuver(s,'切り返し中にスタック・迂回へ');return;}
  if(m.elapsed>=m.nextSense){
   m.nextSense=m.elapsed+.16;
   const sensor=mtNavSense(d,c,Math.max(15,vehicle.l+7),{ground:!!m.ground}),distance=Math.min(q.remain,Math.max(.65,v*1.2+.6));
   let valid=true,h=c.h;
   for(let j=1;j<=3;j++){const p=mtNavArc(c,g.dir,q.steer,distance*j/3,m.geometry),hit=sensor.safe(p.x,p.y,h,p.a);if(!hit){valid=false;break;}h=hit.h;}
   if(!valid){failManeuver(s,'切り返し先の障害物を検出・迂回へ');return;}
  }
  c.gear=targetGear;c.parking=false;c.steer=approach(c.steer,clamp(q.steer*m.geometry.lock/(typeof garageSteerLock==="function"?garageSteerLock(c):mtNavMaxSteer(garageConfig)),-1,1),dt*2.2);
  const target=Math.min(g.dir<0?1.2:Math.abs(q.steer)>.6?1.55:2.4,Math.max(.32,Math.sqrt(2*.65*q.remain)));
  const rpm=c.omega*radToRPM;
  c.clutch=approach(c.clutch,clamp(.67-v*.19+(1650-rpm)/3500,.07,.88),dt*3);
  c.throttle=approach(c.throttle,v<target?.40:0,dt*2);
  c.brake=approach(c.brake,v>target+.12?clamp((v-target)*.65,.12,.7):0,dt*4);
 }
 function recoverStep(dt,s,d,c,v){
  hold(c);
  if(v>.20)return;
  if(s.retries>5){stuck(s,'復帰を繰り返しても進行できない');return;}
  void replan(s,false);
 }
 function step(dt,s){
  if(car!==s.car||mode!==s.mode||vehicle!==s.vehicle||garageConfig!==s.setup){end('車両またはコースが変更された');return}
  const c=car,d=courses[mode],F=s.route,v=Math.hypot(c.v,c.u),free=s.profile?.performance;s.time+=dt;
  if(s.phase==='stuck'){hold(c,true);return;}
  if(s.phase==='planning'){hold(c,true);return;}
  if(s.phase==='spin'){spinStep(dt,s,d,c,v);return;}
  if(s.phase==='maneuverBrake'||s.phase==='maneuver'){maneuverStep(dt,s,d,c,v);return;}
  if(s.phase==='braking'||s.phase==='reverse'){recoverStep(dt,s,d,c,v);return;}
  s.clock+=dt;
  if(s.clock>.045||!s.cmd){
   const elapsed=s.clock;s.clock=0;const trackState=s.deviationSince!=null?{i:s.i,progress:s.progress||0}:s;const guide=mtLaneGuide(d,F,p=>local(d,p),c,s,v),oldT=mtLaneTrack(F,p=>local(d,p),c,trackState,v,guide);
   if(!oldT){end('経路データ異常',true);return}
   const q=oldT.at(s.progress),remain=F.at(-1).s-s.progress,finish=local(d,F.at(-1)),goalDist=Math.hypot(c.x-finish.x,c.y-finish.y),offset=Math.sqrt(oldT.bd);
   if(s.progress>(s.progressMark||0)+.7){s.progressMark=s.progress;if(s.deviationSince==null){s.lastProgress=s.time;if(s.progress>30)s.retries=0}}
   const waiting=d.jp&&Math.max(Math.abs(c.x-d.jp.x),Math.abs(c.y-d.jp.y))>650;
   const roadWidth=F[s.i]?.w||q.w;
   const outside=mtNavDeparture(s,offset,roadWidth),sense=!waiting&&s.time>=(s.nextSense||0)&&!s.stopping;
   if(waiting){s.deviationSince=null;s.outsideRoute=false;s.blockedTime=0;}
   if(sense){
    s.nextSense=s.time+.20;
    s.freeConditions=mtNavFreeConditions(c,free||s.profile.control);
    const match=mtNavRoadMatch(d,c,F,oldT,s,v,offset,roadWidth),hit=match.hit;
    const directionDot=(oldT.dx*Math.sin(c.a)-oldT.dy*Math.cos(c.a))/Math.max(.01,Math.hypot(oldT.dx,oldT.dy));
    const offGround=!hit&&!match.ambiguous&&offset>Math.max(2.3,roadWidth*.42);
    s.offGroundSince=offGround?(s.offGroundSince??s.time):null;
    s.wrongSince=directionDot<-.45?(s.wrongSince??s.time):null;
    s.wrongRoad=match.wrong||offGround||(s.wrongSince!=null&&s.time-s.wrongSince>1.1);
    if(!match.ambiguous){
     s.currentRoad=hit?.z.name||hit?.z.osm?.highway||"";
     const actual=hit&&speedLimitForRoadHit(hit,c.a);s.actualLimit=actual?actual.value/3.6:Infinity;
    }
    const wasOutside=s.deviationSince!=null;
    const reroute=mtNavReroute(s,s.wrongRoad,outside,s.time);
    if(!vehicle.semi&&!s.wrongRoad&&!outside&&s.time>=(s.maneuverCooldown||0)&&v<8){
     let cue=null;for(let i=Math.max(0,s.i-2);i<F.length&&F[i].s<=s.progress+Math.max(9,v*v/7+4);i++){
      if(F[i].cue?.kind==='uturn'&&F[i].s>=s.progress-3){cue=F[i];break;}
     }
     const aheadPoint=oldT.at(Math.min(F.at(-1).s,s.progress+7)),initial=!s.maneuverFailed&&s.time<3&&s.progress<5&&Math.cos(Math.atan2(aheadPoint.x-q.x,q.y-aheadPoint.y)-c.a)<-.35;
     const off=false;
     if(cue||initial||off){
      const goals=mtNavManeuverGoals(F,p=>local(d,p),c,s,cue,initial&&!cue&&!off);
      if(goals.length){
       // The off-route grace period remains in force for momentary crossings.
       if(requestManeuver(s,goals))return;
      }
     }
    }
    if(s.offGroundSince!=null&&s.time-s.offGroundSince>.7||s.wrongSince!=null&&s.time-s.wrongSince>1.5){
     beginRecovery(s,'現在の位置・向きから復帰軌跡を探索',false);return;
    }
    if(reroute){
     if(s.deviationSince!=null&&(s.time-s.deviationSince>24||s.time-s.deviationSince>15&&!s.movingPlan)){beginRecovery(s,'先読み復帰経路を探索',false);return;}
     movingReplan(s);
    }
    if(wasOutside&&s.deviationSince==null&&v>.5)s.lastProgress=s.time;
   }
   const following=!!(!waiting&&!s.stopping&&(outside||s.wrongRoad||s.deviationSince!=null));
   const changedTrack=following!==!!s.followingRoad;s.followingRoad=following;
   if(changedTrack){s.avoidOffset=0;s.avoidGoal=0;s.avoidClearCount=0;s.clearDist=Infinity;s.visibleClear=null;s.obstacle=false;s.blockedTime=0;}
   if(following){
    // Use the actual road from the first evidence of departure. Do not
    // inherit the abandoned route's turn, speed, or endpoint braking.
    if(sense||!s.continuation||s.continuation.map!==d){
     const cont=mtNavContinuation(d,c,s,v);
     s.continuation=cont?{...cont,map:d}:null;
    }
    if(!s.continuation){beginRecovery(s,'走行可能な合流経路を探索',false);return;}
    const here=world(d,c.x,c.y);
    if(!s.motionAnchor||Math.hypot(here.x-s.motionAnchor.x,here.y-s.motionAnchor.y)>.7){s.motionAnchor=here;s.lastProgress=s.time;}
   }else{s.continuation=null;s.motionAnchor=null;s.continueWay=null;}
   const cont=following?s.continuation:null;
   const T=cont?mtNavTrack(cont.route,p=>p,c,cont.state,v):oldT,track=cont?cont.state:s;
   const conditions=s.freeConditions||free||s.profile.control,decel=conditions?.brake??1.65;
   const look=clamp(3.5+v*.43,3.5,free?19:9.5),p=T.at(track.progress+look),L=Math.max(1.8,Math.hypot(p.x-c.x,p.y-c.y));
   const wrap=x=>Math.atan2(Math.sin(x),Math.cos(x)),err=wrap(Math.atan2(p.x-c.x,c.y-p.y)-c.a);
   const upcoming=T.at(track.progress+Math.max(2,v*.5));
   let target;
   if(following){
    // Only real road speed/curvature and detected hazards may slow the car.
    target=cont?Math.min(T.at(track.progress).v,Math.sqrt(upcoming.v**2+2*decel*Math.max(2,v*.5))):Math.max(v+.4,2);
    if(cont&&!free){const actual=speedLimitForRoadHit(cont.hit,c.a);target=Math.min(target,actual?actual.value/3.6:cont.limit);}
   }else{
    target=Math.min(q.v,Math.sqrt(2*(decel)*Math.max(0,remain+.65)),Math.sqrt(upcoming.v**2+2*decel*Math.max(2,v*.5)));
    if(!s.recovering&&Math.abs(err)>.75)target=Math.min(target,Math.max(1.5,6.0-Math.abs(err)*2.5));
    if(remain<5&&goalDist<2.35)s.stopping='目的地に到着';
    else if(remain<5)target=Math.max(target,1.35);
   }
   if(sense||changedTrack&&!waiting&&!s.stopping){
    if((following&&cont)||(!following&&remain>Math.max(4,vehicle.l*.5))){
     const sensor=mtNavSense(d,c,mtNavScanDistance(v,conditions)+vehicle.l+6);
     const width=T.at(track.progress).w||6;
     // Small lane-relative corrections only; a guardrail is a boundary,
     // not a target that calls for large alternating avoidance manoeuvres.
     const limit=Math.min(1.35,Math.max(0,width*.5-vehicle.w*.5-.35));
     const scan=mtNavScan(sensor,T,track,c,v,[0,limit*.5,-limit*.5,limit,-limit],conditions,s);
     s.avoidGoal=scan.shift;s.clearDist=scan.complete?Infinity:scan.clear;s.visibleClear=scan.clear;s.obstacle=!scan.complete&&scan.clear<Math.min(10,v*v/4+4);
     if(s.obstacle&&scan.clear<=Math.max(2,vehicle.l*.25)&&v<.5){
      s.blockedTime=(s.blockedTime||0)+.2;
      if(s.blockedTime>.8){blockAhead(s,d,T,track);beginRecovery(s,'障害物を検出・迂回',true);return;}
     }else s.blockedTime=0;
    }else{s.avoidGoal=0;s.avoidClearCount=0;s.clearDist=Infinity;s.visibleClear=null;s.obstacle=false;s.blockedTime=0;}
   }
   if(!free&&!following&&Number.isFinite(s.actualLimit))target=Math.min(target,s.actualLimit);
   if(!free&&conditions&&conditions.traction<.95){
    const p0=T.at(track.progress),p1=T.at(track.progress+Math.max(3,v*.45)),p2=T.at(track.progress+Math.max(6,v*.9));
    const a=Math.hypot(p1.x-p0.x,p1.y-p0.y),b=Math.hypot(p2.x-p1.x,p2.y-p1.y),chord=Math.hypot(p2.x-p0.x,p2.y-p0.y);
    const curvature=2*Math.abs((p1.x-p0.x)*(p2.y-p0.y)-(p1.y-p0.y)*(p2.x-p0.x))/Math.max(.001,a*b*chord);
    if(curvature>.001)target=Math.min(target,Math.sqrt(conditions.lateral*conditions.traction/curvature));
   }
   if(free){
    // Use only the current sensed road when re-routing. Keep the car able
    // to stop within the verified corridor, with extra room for brake lag.
    if(Number.isFinite(s.visibleClear)&&s.visibleClear!=null&&(following||remain>8))
     target=Math.min(target,mtNavClearSpeed(s.visibleClear-4,decel));
    if(Number.isFinite(s.clearDist))target=Math.min(target,mtNavClearSpeed(s.clearDist-2.5,decel));
    // Reduced tyre adhesion, lateral error, and slip indicate loss of
    // control margin, even when there is no mapped obstacle ahead.
    target=Math.min(target,free.maxSpeed)*Math.sqrt(conditions.traction??1);
    const trackError=Math.sqrt(T.bd),width=T.at(track.progress).w||6;
    const margin=Math.max(.6,(width-vehicle.w)*.25);
    const risk=Math.max(trackError/margin,Math.abs(c.u)/Math.max(2,v)*5,Math.abs(err)*2.1);
    if(risk>.65)target=Math.min(target,Math.max(2,v/(1+Math.max(0,risk-.65)*.7)));
    if(following&&!cont)target=Math.min(target,Math.max(2,Math.min(8,v)));
   }else{
    if(Number.isFinite(s.clearDist))target=Math.min(target,mtNavClearSpeed(s.clearDist-2.5,decel,.45));
    if(s.visibleClear!=null&&Number.isFinite(s.visibleClear)&&(following||remain>8))target=Math.min(target,mtNavClearSpeed(s.visibleClear-3,decel,.45));
   }
   if(c.engineDamage>=1||c.v<-1.5)s.stopping='車両異常で停止';
   if(waiting){target=0;s.lastProgress=s.time;s.waitTime=(s.waitTime||0)+elapsed;if(s.waitTime>45)s.stopping='周辺地図の読み込み待ちで停止'}
   else s.waitTime=0;
   if(!s.stopping&&!waiting&&s.time-(s.lastProgress||0)>12){if(s.obstacle)blockAhead(s,d,T,track);beginRecovery(s,"スタックを検出・復帰を試行",true);return;}
   if(s.stopping&&v<.3){end(s.stopping,true);return}
   // Select the requested road-speed ratio (including 6/7-speed layouts).
   const rpm=c.omega*radToRPM,wheel=Math.max(0,c.v)/radius,gearRPM=g=>wheel*ratio[g]*finalDrive*radToRPM;
   const gears=[...new Set(Object.values(gearMap).filter(g=>g>0&&ratio[g]>0))].sort((a,b)=>a-b);
   if(s.shift!=null&&c.gear===s.shift){s.shift=null;s.shiftReady=s.time+.65;}
   if(!s.gearLoad||s.time>=s.gearLoad.next){
    const grade=slopeVector(c.x,c.y),along=grade.x*Math.sin(c.a)-grade.y*Math.cos(c.a);
    s.gearLoad={force:mass*9.81*along+(c.surfaceState?.roll??mass*9.81*.014)+.41*vehicle.w*vehicle.h/2.23*v*v,next:s.time+.15};
   }
   if(!s.stopping&&s.shift==null&&s.time>=(s.shiftReady||0)){
    const forecast=T.at(track.progress+Math.max(5,v*2.6)).v;
    const demand=Math.max(0,Math.min(1.45,(target-v)*.32));
    const need=Math.max(0,s.gearLoad.force+mass*demand);
    const available=(g,r)=>Math.max(0,Math.min(clutchCapacity,engineTorque*engineCurve(r)-engineFriction(r*rpmToRad))*ratio[g]*finalDrive*.91/radius);
    const gear=mtNavGearPlan(c.gear,gears,gearRPM,available,need,v,target,forecast);
    if(gear!==c.gear)s.shift=gear;
   }
   if(s.shift!=null&&c.clutch>.88){if(s.shift<c.gear&&gearRPM(s.shift)>3800){s.shift=null;s.shiftReady=s.time+.45;}else c.gear=s.shift;}
   target=Math.max(0,target);
   const driveGain=Math.max(0,ratio[c.gear]*finalDrive*.91/radius);
   const effectiveRPM=Math.max(900,rpm),friction=engineFriction(effectiveRPM*rpmToRad);
   let {throttle,brake}=mtNavCruise(s,elapsed,v,target,s.gearLoad.force,mass,driveGain,
    engineTorque*engineCurve(effectiveRPM)*(1-.65*(c.engineDamage||0)),friction,11000*(mass/980)*brakeScale,s.shift!=null);
   let clutch=0;
   if(v<4&&target>.8){
    clutch=clamp(.68-v*.17+(1700-rpm)/3500,.05,.86);
    if(v<target-.15)throttle=Math.max(throttle,.35);
   }
   if(s.shift!=null){clutch=1;throttle=0}
   if(brake>.05){throttle=0;if(v<3)clutch=1}
   if(target<.4){throttle=0;brake=.6;clutch=1}
   if(!c.running&&c.engineDamage<1&&v<2&&!s.stopping){c.running=true;c.ignitionOff=false;c.omega=1500*rpmToRad;c.stallTime=0}
   if(s.stopping){throttle=0;brake=.9;clutch=1}
   const pursuit=Math.abs(err)>1.25?Math.sign(err)*Math.max(Math.abs(Math.atan(wheelbase*2*Math.sin(err)/L)),mtNavMaxSteer(garageConfig)*(.49/.51)):Math.atan(wheelbase*2*Math.sin(err)/L);
   s.avoidOffset=approach(s.avoidOffset||0,s.avoidGoal||0,elapsed*clamp(.7-v*.014,.22,.7));
   const adj=s.avoidOffset,forward=T.at(track.progress+look+1),dir=Math.atan2(forward.x-p.x,p.y-forward.y);
   const shifted=wrap(Math.atan2(p.x+Math.cos(dir)*adj-c.x,c.y-p.y-Math.sin(dir)*adj)-c.a);
   const corrected=adj?Math.atan(wheelbase*2*Math.sin(shifted)/Math.max(1.8,Math.hypot(p.x+Math.cos(dir)*adj-c.x,p.y+Math.sin(dir)*adj-c.y))):pursuit;
   const steer=following&&!cont?approach(c.steer,0,elapsed):clamp((corrected+Math.atan2(c.u,Math.max(1,c.v))*.6-c.yaw*.09)/(typeof garageSteerLock==="function"?garageSteerLock(c):mtNavMaxSteer(garageConfig)/(1+Math.abs(c.v)*.025)),-1,1);
   s.cmd={throttle,brake,clutch,steer,turn:s.recovering||Math.abs(err)>.3};
  }
  const q=s.cmd;c.parking=false;c.steer=approach(c.steer,q.steer,dt*(q.turn?Math.max(steerRate,Math.min(rapidSteerRate,1.9)):steerRate));c.throttle=approach(c.throttle,q.throttle,dt*(s.shift!=null?10:2));c.brake=approach(c.brake,q.brake,dt*4);c.clutch=approach(c.clutch,q.clutch,dt*4);
 }
 // While choosing a destination, preserve geographic coordinates and the
 // open map/search UI separately from the driving-session reload state.
 function suspendSelectionReload(d,automatic){
  if(!selecting)return null;
  if(automatic)selectionReloadAttempts++;
  if(selectionReload)return selectionReload;
  const t=overviewTransform();
  const snapshot=selectionReload={center:destGeo(d,{x:t.o.cx,y:t.o.cy}),zoom:t.o.zoom,
   goal:pendingGoal,choice:pendingChoice,search:suspendDestReload()};
  // Invalidate any running A* worker or asynchronous request before dropping
  // the old course. Closing the method dialog must not start a stale route.
  token++;cancelSolve?.();busy=true;
  const choice=$('navChoice');if(choice.open)choice.close('cancel');
  roadPreference.disabled=$('navTurns').disabled=$('navSearch').disabled=true;
  status.textContent='コースを自動再読み込み中…';
  return snapshot;
 }
 function finishSelectionReload(snapshot,ok){
  if(!selecting||selectionReload!==snapshot)return;
  if(!ok){status.textContent='再読み込みを待機中 / 目的地は保持しているよ';return;}
  selectionReload=null;busy=false;
  const d=courses[mode],toPoint=geo=>d.jp?jpWorld(...geo):{x:(geo[1]-d.center[1])*111320*Math.cos(d.center[0]*Math.PI/180),y:(d.center[0]-geo[0])*111320};
  const t=overviewTransform(),p=toPoint(snapshot.center);
  t.o.cx=p.x;t.o.cy=p.y;t.o.zoom=snapshot.zoom;clampOverview(t);miniBackground=null;size();drawAt=0;
  roadPreference.disabled=$('navTurns').disabled=$('navSearch').disabled=false;
  status.textContent='自動再読み込み完了 / 地図で目的地を選択';
  if(snapshot.search&&destDialog.open){
   resumeDestReload(snapshot.search);
  }else if(snapshot.goal){
   void choosePoint(toPoint(snapshot.goal),true,snapshot.choice);
  }
 }
 // Keep the original destination in geographic coordinates, not in a map
 // origin that may change when the nationwide course is reopened.
 function suspendReload(d,s){
  const geo=d.jp?jpGeo(s.dest.x,s.dest.y):(()=>{const p=simLatLon(d,s.dest.x,s.dest.y);return [p.lat,p.lon]})();
  cancelSolve?.();hideCue();resetNotice();
  return {session:s,geo};
 }
 async function resumeReload(snapshot){
  const d=courses[mode],old=snapshot.session,[lat,lon]=snapshot.geo;
  const dest=d.jp?jpWorld(lat,lon):{x:(lon-d.center[1])*111320*Math.cos(d.center[0]*Math.PI/180),y:(d.center[0]-lat)*111320};
  // A fresh session identity prevents any old asynchronous solver from
  // applying its result after the map was replaced. Rebuild the graph.
  const s={navigation:true,car,mode,vehicle,setup:garageConfig,route:old.route,graph:{},dest,profile:old.profile,
   blocks:[],i:0,time:old.time||0,clock:0,lastProgress:old.time||0,phase:'planning',retries:0};
  autoSession=s;manualRoute=null;
  $('autoBadge').hidden=false;$('autoBadge').classList.toggle('unlimited',!!s.profile?.performance);$('autoOpen')?.classList.add('active');
  resetNotice();await replan(s,false);
  return autoSession===s&&['drive','maneuver','maneuverBrake'].includes(s.phase);
 }
 return {get selecting(){return selecting},get selectionReloadAttempts(){return selectionReloadAttempts},resetSelectionReloadAttempts(){if(!selectionReload)selectionReloadAttempts=0},choose,choosePoint,overlay,frame,step,telemetry,end,resetNotice,guidance,suspendReload,resumeReload,suspendSelectionReload,finishSelectionReload};
}
