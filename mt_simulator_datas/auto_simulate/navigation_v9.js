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
 return {width:v.w,height:v.h,length,size,turnRadius:Math.max(4.5,v.wb/Math.tan(.48))*(v.semi?1.35:1),semi:v.semi,heavy:v.truck&&setup.mass>3500,tons:setup.mass/1000,avoid};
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
    if(turn>maxTurn)continue;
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
    path.push({x:s.n.x,y:s.n.y,w:e.w||6,dir:e.dir,way:e.way,lanes:Number(e.tags?.lanes)||0,limit:e.limit||14});
   }
   path.push({...start,w:path.at(-1).w,dir:path.at(-1).dir,way:path.at(-1).way,lanes:path.at(-1).lanes,limit:path.at(-1).limit});
   path.turns=state.turns;
   return path.reverse();
  }
  for(const l of n.links){
   if(l.angle==null)l.angle=Math.atan2(l.b.x-n.x,n.y-l.b.y);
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
// Build a lane-centred route with corner rounding that respects the available width.
function mtRouteSamples(path){
 const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),lerp=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,limit:Math.min(a.limit||14,b.limit||14),w:Math.min(a.w||6,b.w||6),way:t<.5?a.way:b.way});
 const raw=[];
 for(const p of path){if(raw.length&&dist(raw.at(-1),p)<.08)continue;raw.push(p)}
 // Remove redundant nearly collinear map vertices. Keep changes in road width or speed limit.
 const simple=[];
 for(const p of raw){while(simple.length>=2){
  const a=simple.at(-2),b=simple.at(-1),l=dist(a,b),r=dist(b,p);
  const dot=((b.x-a.x)*(p.x-b.x)+(b.y-a.y)*(p.y-b.y))/(l*r||1);
  const cross=Math.abs((p.x-a.x)*(b.y-a.y)-(p.y-a.y)*(b.x-a.x))/(dist(a,p)||1);
  if(a.way!==b.way||b.way!==p.way||dot<.997||cross>.17||Math.abs((p.w||6)-(b.w||6))>.5||(p.limit||14)!==(b.limit||14))break;
  simple.pop();
 }simple.push(p)}
 if(simple.length<2)return simple.map((p,i)=>({...p,s:i,v:0}));
 const unit=(a,b)=>{const l=dist(a,b)||1;return {x:(b.x-a.x)/l,y:(b.y-a.y)/l}};
 const lane=simple.map((p,i)=>{
  if(!i)return p;
  const a=unit(simple[i-1],p),b=i+1<simple.length?unit(p,simple[i+1]):a;
  const dot=a.x*b.x+a.y*b.y,offset=p.dir&&((p.lanes===1)||(!p.lanes&&p.w<6))?0:Math.min(1.55,Math.max(0,(p.w||6)*.23)),m=offset/Math.max(.75,1+dot);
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
// Physical tyre contact can report the transverse road in an intersection.
 // Navigation instead prefers the planned approach at the same level when
 // position and heading still agree with the route.
function mtNavRoadMatch(d,c,F,T,s,v,offset,width){
 const hit=contactDeckAt(d,c.x,c.y,c.h+.25),routeWays=new Set();
 for(let j=Math.max(0,s.i-8);j<F.length&&F[j].s<s.progress+Math.max(20,v*1.3);j++)if(F[j].way!=null)routeWays.add(F[j].way);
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
function mtNavSense(d,c,r){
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
 const safe=(x,y,h,a,body=true)=>{
  const sx=Math.sin(a),sy=-Math.cos(a),nx=Math.cos(a),ny=Math.sin(a);
  const width=vehicle.w*.5,front=vehicle.l*.5,back=vehicle.semi?12.5:front;
  const support=contactDeckAt(d,x,y,h+.45);
  if(!support||Math.abs(support.height-h)>1.05)return null;
  h=support.height;
  for(const k of [-Math.min(vehicle.wb*.5,front),Math.min(vehicle.wb*.5,front)])for(const side of [-1,1]){
   const q=contactDeckAt(d,x+sx*k+nx*width*.78*side,y+sy*k+ny*width*.78*side,h+.55);
   if(!q||Math.abs(q.height-h)>1.25)return null;
  }
  if(body){
   const radius=width+.12;
   for(let k=-back+width;k<=front-width+.001;k+=Math.max(.5,width)){
    if(hit(x+sx*k,y+sy*k,h,radius))return null;
   }
   if(hit(x+sx*(front-width),y+sy*(front-width),h,radius))return null;
  }
  return {h,z:support.z};
 };
 return {safe,hit};
}
function mtNavScan(sensor,T,s,c,v,offsets){
 const start=s.progress||0,look=Math.min(s.route.at(-1).s-start,clamp(v*v/5+v*.8+vehicle.l*.5+4,9,120));
 let best=null;
 const a0=T.at(start),b0=T.at(start+1),aHeading=Math.atan2(b0.x-a0.x,a0.y-b0.y);
 const lateral=clamp((c.x-a0.x)*Math.cos(aHeading)+(c.y-a0.y)*Math.sin(aHeading),-4,4);
 for(const shift of offsets){
  let clear=0,h=c.h;
  for(let dist=2;dist<=look;dist+=2){
   const p=T.at(start+dist),a=T.at(Math.max(0,start+dist-1)),b=T.at(start+dist+1),heading=Math.atan2(b.x-a.x,a.y-b.y);
   const f=Math.min(1,dist/6),lat=lateral*(1-f)+shift*f,x=p.x+Math.cos(heading)*lat,y=p.y+Math.sin(heading)*lat;
   const q=sensor.safe(x,y,h,heading);
   if(!q)break;
   h=q.h;clear=dist;
  }
  const complete=clear>=look-2;
  const score=clear+(complete?3:0)-Math.abs(shift)*1.25-(Math.sign(shift)!==Math.sign(s.avoidOffset||0)?.2:0);
  if(!best||score>best.score)best={clear,shift,score,complete};
  if(clear>=look-2&&shift===0)break;
 }
 return best||{clear:0,shift:0};
}

function createMTNavigation(){
 let cancelSolve=null;
 let manualRoute=null,selecting=false,busy=false,token=0,restore=null,drawAt=0;
 const dialog=$('navDialog'),status=$('navStatus'),button=$('navOpen'),host=$('navMapHost'),cv=$('courseMap'),card=cv.closest('.mapCard');
 const world=(d,x,y)=>d.jp?jpGlobal(d.jp.o,x,y):{x,y};
 const local=(d,p)=>d.jp?{x:(p.x-d.jp.o.x)*d.jp.o.s,y:p.y-d.jp.o.y}:p;
 const sleep=()=>new Promise(r=>setTimeout(r,0));
 function open(){if(mapLoading||garagePaused||settingsPaused)return;if(autoSession)autoEnd('目的地を変更');if(Math.hypot(car.v,car.u)>.3){say('停車してから目的地を設定してね',true);return}if(!courses[mode]?.segments?.length){say('道路のあるコースを選んでね',true);return}
  $('navTurns').disabled=$('navSearch').disabled=false;clearControls();selecting=true;busy=false;token++;restore={parent:card.parentNode,next:card.nextSibling,w:cv.width,h:cv.height,follow:overviewFollow};overviewFollow=false;host.append(card);dialog.showModal();size();status.textContent='地図をクリックして目的地を指定　ホイールで拡大縮小・ドラッグで移動';$('navCancel').focus();drawAt=0;
 }
 function size(){if(!selecting)return;const r=cv.parentNode.getBoundingClientRect(),fallback=host.getBoundingClientRect();cv.width=Math.max(320,Math.floor(r.width||fallback.width));cv.height=Math.max(220,Math.floor(r.height||fallback.height-76));miniBackground=null;}
 function close(){cancelSolve?.();token++;busy=false;selecting=false;if(restore){restore.parent.insertBefore(card,restore.next);cv.width=restore.w;cv.height=restore.h;overviewFollow=restore.follow;restore=null;miniBackground=null;}if(dialog.open)dialog.close();clearControls();last=performance.now();accumulator=0;}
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
    if(!line||!/^\s*\[\s*"r"\s*,/.test(line))continue;const [kind,id,t,pts]=JSON.parse(line);
    if(kind!=='r'||!t||!Array.isArray(pts)||pts.length<2||! /^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|service|track|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$/.test(t.highway)||['no','private'].includes(t.motor_vehicle||t.vehicle||t.access)||t.area==='yes'||['parking_aisle','driveway'].includes(t.service)||seen.has(id))continue;
    seen.add(id);const p=pts.map(q=>local(d,jpWorld(q[1]/1e7,q[0]/1e7))),dir=signedOneWay({signTags:t,highway:t.highway}),w=Number(t.width)||(/motorway|trunk/.test(t.highway)?10:Math.max(4,Number(t.lanes||2)*3));
    for(let j=1;j<p.length;j++){edges.push({a:p[j-1],b:p[j],w,dir,way:id,tags:t,limit:mtNavLimit(t,w)});if(edges.length>650000)throw Error('道路数が上限に達したよ　近い目的地を選んでね')}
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
   const graph=await routeGraph(d,goal,alive);
   if(!alive())return;status.textContent='A*で道路経路を探索中…';await sleep();if(!alive())return;
   const profile=mtProfile(vehicle,garageConfig,$("navTurns").checked),dest=goal;
   const {path,samples,route}=await plan(graph,d,car,dest,profile,[]);if(!alive())return;
   if(samples.length<2||samples.at(-1).s<3)throw Error('目的地が近すぎるよ');
   $('navSummary').textContent=vehicle.name+' ／ '+formatDistance(samples.at(-1).s)+' ／ 右左折 約'+path.turns+'回';
   const choice=$('navChoice');choice.returnValue='cancel';choice.showModal();await new Promise(resolve=>choice.addEventListener('close',resolve,{once:true}));if(!alive()||choice.returnValue==='cancel'||!['manual','auto'].includes(choice.returnValue))return;
   close();clearControls();manualRoute=null;if(choice.returnValue==='manual'){manualRoute={route,mode:k,vehicle,setup:garageConfig};say('目的地への経路を表示');return;}autoSession={navigation:true,car,mode,vehicle,setup:garageConfig,route,graph,dest,profile,blocks:[],i:0,time:0,clock:0,lastProgress:0,phase:"drive",retries:0};
   car.parking=false;car.clutch=1;car.gear=1;if(!car.running&&(car.engineDamage||0)<1){car.running=true;car.ignitionOff=false;car.omega=1500*rpmToRad;car.stallTime=0}
   $('autoBadge').hidden=false;$('autoOpen')?.classList.add('active');say('目的地への自動運転を開始');
  }catch(err){if(alive())status.textContent=err.message;}finally{if(id===token){busy=false;$('navTurns').disabled=$('navSearch').disabled=false;status.textContent=status.textContent.startsWith('A*')?'地図で目的地を選択':status.textContent;}}
 }
 function overlay(t){if(manualRoute&&(manualRoute.vehicle!==vehicle||manualRoute.setup!==garageConfig||manualRoute.mode!==mode))manualRoute=null;const s=autoSession?.navigation?autoSession:manualRoute;if(!s||s.mode!==mode)return;const g=t.cv.getContext('2d'),F=s.route;g.save();g.strokeStyle='#48d5ff';g.lineWidth=3;g.lineJoin='round';g.beginPath();const stride=Math.max(1,Math.floor(F.length/15000));for(let i=0;i<F.length;i+=stride){const p=F[i];if(i===0)g.moveTo(t.X(p.x),t.Y(p.y));else g.lineTo(t.X(p.x),t.Y(p.y))}const p=F.at(-1);g.lineTo(t.X(p.x),t.Y(p.y));g.stroke();g.fillStyle='#ffb95a';g.beginPath();g.arc(t.X(p.x),t.Y(p.y),6,0,Math.PI*2);g.fill();g.restore();}
 function frame(now){if(now-drawAt>70){drawAt=now;drawCourseMini();}return selecting}
 function mapEdges(d){
  return d.segments.map(z=>({a:{x:z.x,y:z.y},b:{x:z.x2,y:z.y2},tags:z.osm?.signTags||z.osm,type:z.osm?.highway,way:z.osm?.wayId,ha:z.a?.h,hb:z.b?.h,w:z.w||d.width,dir:signedOneWay(z.osm),limit:mtNavLimit(z.osm?.signTags||z.osm||{},z.w||d.width,z.speedInfo||{})}));
 }
 async function routeGraph(d,goal,alive){
  return {d:d.jp?{jp:{o:{...d.jp.o}}}:d,source:d.jp?.a,edges:d.jp?await nationalEdges(d,goal,alive):mapEdges(d)};
 }
 async function solveRoute(edges,start,goal,heading,profile){
  // The A* search is CPU-heavy on national maps. Keep it off the render/physics thread.
  if(edges.length<3500||typeof Worker!=='function'){
   try{return mtFindRoute(edges,start,goal,heading,profile);}
   finally{for(const e of edges){delete e.u;delete e.v;delete e.factor;}}
  }
  const source=[mtMeasure,mtRoadCost,mtTurn,mtFindRoute].map(f=>f.toString()).join('\n')+
   '\nonmessage=e=>{try{const route=mtFindRoute(...e.data);postMessage({route,turns:route.turns});}catch(err){postMessage({error:err.message});}}';
  const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
  let worker,timer;
  try{
   worker=new Worker(url);
   return await new Promise((resolve,reject)=>{
    cancelSolve=()=>reject(Error("経路探索を中止"));
    timer=setTimeout(()=>reject(Error("経路探索の時間上限")),90000);
    worker.onmessage=e=>{if(e.data.error)reject(Error(e.data.error));else{e.data.route.turns=e.data.turns;resolve(e.data.route);}};
    worker.onerror=e=>reject(Error(e.message||'経路探索ワーカーの異常'));
    worker.onmessageerror=()=>reject(Error('経路探索結果を読み込めない'));
    worker.postMessage([edges,start,goal,heading,profile]);
   });
  }finally{clearTimeout(timer);cancelSolve=null;worker?.terminate();URL.revokeObjectURL(url);}
 }
 async function plan(graph,d,pose,dest,profile,blocks){
  const origin=graph.d,start=local(origin,world(d,pose.x,pose.y)),goal=local(origin,dest);
  const hit=contactDeckAt(d,pose.x,pose.y,pose.h+.25);
  start.h=pose.h;start.way=hit?.z.osm?.wayId;
  const blocked=blocks.map(b=>({...b,...local(origin,b)}));
  const path=await solveRoute(graph.edges,start,goal,pose.a,{...profile,blocked});
  const samples=mtRouteSamples(path),route=samples.map(p=>({...world(origin,p.x,p.y),s:p.s,v:p.v,w:p.w,way:p.way}));
  return {path,samples,route};
 }
 const notice=$('navStuckNotice'),reasonEl=$('navStuckReason'),retryBtn=$('navRestartBtn');
 function resetNotice(){notice.hidden=true;retryBtn.disabled=false;}
 function telemetry(s){
  const phase=s.phase==='stuck'?'スタック / 再発進待ち':s.phase==='planning'?'迂回路を探索中':s.phase==='reverse'?'Rギアで後退中':s.phase==='braking'?'停止して経路を確認':s.obstacle||Math.abs(s.avoidOffset||0)>.15?'障害物を回避中':s.stopping?'停止中':(s.recovering||s.deviationSince!=null)?'経路へ復帰中':'道路を認識中';
  const msg='目的地へ / 残り '+formatDistance(Math.max(0,s.route.at(-1).s-(s.progress||0)))+' / '+Math.round(Math.hypot(car.v,car.u)*3.6)+' km/h / '+phase+(s.currentRoad?' / '+s.currentRoad:'');
  if($('autoStatus').textContent!==msg)$('autoStatus').textContent=msg;
 }
 function end(reason,park=false){cancelSolve?.();const same=car===autoSession?.car;autoSession=null;resetNotice();clearControls();if(same){car.throttle=0;car.brake=0;}if(park&&same){car.gear=0;car.parking=true;car.clutch=1}$('autoBadge').hidden=true;$('autoOpen')?.classList.remove('active');say(reason,false,5)}
 function hold(c,park=false){
  c.throttle=0;c.brake=1;c.clutch=1;
  if(park&&Math.hypot(c.u,c.v)<.22){c.gear=0;c.parking=true;}
 }
 function blockAhead(s,d,T){
  const p=T.at(s.progress+Math.max(3,Math.min(8,s.clearDist||4))),i=Math.min(s.route.length-1,s.i+Math.ceil(4/1.3));
  const hit=contactDeckAt(d,p.x,p.y,car.h+.6),way=hit?.z.osm?.wayId??s.route[i]?.way;
  const mark={...world(d,p.x,p.y),way,h:hit?.height??car.h,r:5.5};
  if(!s.blocks.some(b=>b.way===way&&Math.hypot(b.x-mark.x,b.y-mark.y)<4))s.blocks.push(mark);
  if(s.blocks.length>24)s.blocks.shift();
 }
 function beginRecovery(s,reason,reverse){
  s.phase='braking';s.reason=reason;s.reverseWanted=reverse;s.shift=null;s.cmd=null;s.recoveryClock=0;s.retries=(s.retries||0)+1;
  hold(car);say(reason,true,3);
 }
 function stuck(s,reason){
  if(autoSession!==s)return;
  s.phase='stuck';s.reason=reason;hold(car,true);
  reasonEl.textContent=reason+'　周辺の走れる道路から迂回して再発進できるよ';notice.hidden=false;retryBtn.disabled=false;
  say('自動運転：スタック',true,5);
 }
 function applyRoute(s,route){
  Object.assign(s,{route,phase:'drive',i:0,progress:0,progressMark:0,lastProgress:s.time,clock:0,cmd:null,shift:null,shiftReady:s.time+.5,clearDist:Infinity,actualLimit:Infinity,currentRoad:"",avoidOffset:0,obstacle:false,recovering:false,outsideRoute:false,deviationSince:null,blockedTime:0,nextSense:s.time,stopping:null,waitTime:0,recoverBest:Infinity});
  const c=car;c.gear=1;c.clutch=1;c.parking=false;c.brake=0;c.throttle=0;resetNotice();miniBackground=null;
  if(!c.running&&(c.engineDamage||0)<1){c.running=true;c.ignitionOff=false;c.omega=1500*rpmToRad;c.stallTime=0}
 }
 async function replan(s,respawn=false){
  if(autoSession!==s)return;
  s.phase='planning';hold(car,true);retryBtn.disabled=true;
  const d=courses[mode],original=car;
  const alive=()=>autoSession===s&&car===original&&courses[mode]===d&&s.mode===mode&&s.vehicle===vehicle&&s.setup===garageConfig;
  try{
   await sleep();if(!alive())throw Error('地図が更新されたため再発進が必要');
   if(d.jp?s.graph.source!==d.jp.a:s.graph.d!==d)s.graph=await routeGraph(d,s.dest,alive);
   if(!alive())throw Error('地図が更新されたため再発進が必要');
   let poses=[original];
   if(respawn){
    const sensor=mtNavSense(d,original,100),potential=[];
    for(const z of localSegments(d,original.x,original.y,80)){
     if(z.l<.2||Math.min(z.h0,z.h1)>original.h+4||Math.max(z.h0,z.h1)<original.h-4)continue;
     const t=clamp(((original.x-z.x)*z.dx+(original.y-z.y)*z.dy)/(z.l*z.l),0,1),dir=signedOneWay(z.osm);
     for(const u of [t,clamp(t-10/z.l,0,1),clamp(t+10/z.l,0,1),.5])for(const l of z.laneModel?.lanes||[{offset:0,dir:dir||1}]){
      const direction=l.dir||dir||1;if(dir&&direction!==dir)continue;
      const [x,y]=roadCrossPoint(d,z,u,l.offset),distance=Math.hypot(x-original.x,y-original.y);
      if(distance<7||distance>80)continue;
      const h=deckHeight(d,z,u,x,y),a=Math.atan2(z.dx*direction,-z.dy*direction);
      if(Math.abs(h-original.h)>3.5)continue;
      const w=world(d,x,y);
      if(s.blocks.some(b=>(!b.way||b.way===z.osm?.wayId)&&Math.hypot(b.x-w.x,b.y-w.y)<b.r+3))continue;
      const turn=Math.acos(clamp(Math.cos(a-original.a),-1,1));
      const ahead=(x-original.x)*Math.sin(original.a)-(y-original.y)*Math.cos(original.a);
      const score=distance+Math.abs(h-original.h)*6+turn*turn*(15+(s.profile.turnRadius||5)*2)+Math.max(0,-ahead)*.65;
      potential.push({x,y,h,a,score});
     }
    }
    potential.sort((a,b)=>a.score-b.score);
    poses=[];
    for(const p of potential){
     if(poses.some(q=>Math.hypot(q.x-p.x,q.y-p.y)<5&&Math.cos(q.a-p.a)>.85))continue;
     let clear=true,h=p.h;
     const run=clamp((s.profile.turnRadius||5)+vehicle.l*.35,5,16);
     for(let step=0;step<=run;step+=2){const q=sensor.safe(p.x+Math.sin(p.a)*step,p.y-Math.cos(p.a)*step,h,p.a);if(!q){clear=false;break;}h=q.h;}
     if(!clear)continue;
     poses.push(p);if(poses.length>=8)break;
    }
   }
   let result=null,pose=null,error='近くに走行可能な迂回路がない';
   for(const p of poses){
    if(!alive())throw Error('地図が更新されたため再発進が必要');
    try{const candidate=await plan(s.graph,d,p,s.dest,s.profile,s.blocks);if(candidate.route.length>=2){result=candidate;pose=p;break;}}catch(e){error=e.message;}
    await sleep();
   }
   if(!result)throw Error(error);
   if(!alive())throw Error('地図が更新されたため再発進が必要');
   if(respawn){
    // Recreate the dynamic vehicle state at the checked pose. Preserve engine
    // wear, clutch temperature and odometer, as well as the current map.
    const old=car;
    car={x:pose.x,y:pose.y,a:pose.a,h:pose.h,trailerA:pose.a,v:0,u:0,bank:0,lean:0,leanRate:0,roll:0,yaw:0,ax:0,ay:0,wf:0,wr:0,front:tireInfo(),rear:tireInfo(),omega:1500*rpmToRad,gear:0,running:old.engineDamage<1,ignitionOff:false,parking:true,clutch:1,brake:1,throttle:0,steer:0,dist:old.dist||0,stallTime:0,slip:0,torque:0,engineDamage:old.engineDamage||0,clutchTemp:old.clutchTemp||30,overrev:false,clutchHot:old.clutchHot||false};
    s.car=car;s.retries=0;clearControls();skidMarks=[];lastMark=null;resetAddress();resetRenderAfterJump();syncDrivingGoogleMap();
    $('autoBadge').hidden=false;$('autoOpen').classList.add('active');
   }
   applyRoute(s,result.route);say(respawn?'近くの道路から再発進（迂回路設定済み）':'迂回路を設定・自動運転を再開');
  }catch(e){if(autoSession===s)stuck(s,e.message||'迂回路を探索できない');}
  finally{retryBtn.disabled=false;}
 }
 retryBtn.onclick=()=>{const s=autoSession;if(s?.navigation&&s.phase==='stuck'&&Math.hypot(car.v,car.u)<.35&&!mapLoading)replan(s,true);};
 $('navStuckCancel').onclick=()=>{if(autoSession?.navigation)end('自動運転を中止',true);};
 function recoverStep(dt,s,d,c,v){
  s.recoveryClock=(s.recoveryClock||0)+dt;
  if(s.phase==='braking'){
   hold(c);
   if(v>.20)return;
   if(s.retries>3){stuck(s,'復帰を繰り返しても進めない');return;}
   if(!s.reverseWanted){replan(s);return;}
   const sensor=mtNavSense(d,c,24),sx=Math.sin(c.a),sy=Math.cos(c.a);
   let length=0,h=c.h;
   // Only back up into verified free space. No blind reversing or direction
   // change until the vehicle has stopped and the clutch is disengaged.
   for(let t=1;t<=7;t++){
    const q=sensor.safe(c.x-sx*t,c.y+sy*t,h,c.a);if(!q)break;
    h=q.h;length=t;
   }
   if(length<2){replan(s);return;}
   s.phase='reverse';s.reverseStart=world(d,c.x,c.y);s.reverseLength=length-.5;s.reverseClock=0;s.reverseDone=false;s.nextReverse=0;s.recoveryClock=0;c.clutch=1;c.gear=-1;c.parking=false;c.brake=0;
   if(!c.running&&(c.engineDamage||0)<1){c.running=true;c.ignitionOff=false;c.omega=1500*rpmToRad;c.stallTime=0;}
   return;
  }
  const now=world(d,c.x,c.y),distance=Math.hypot(now.x-s.reverseStart.x,now.y-s.reverseStart.y);
  if(s.recoveryClock>=s.nextReverse&&!s.reverseDone){
   s.nextReverse=s.recoveryClock+.20;
   const sensor=mtNavSense(d,c,18),x=c.x-Math.sin(c.a)*1.8,y=c.y+Math.cos(c.a)*1.8;
   if(!sensor.safe(x,y,c.h,c.a)||vehicle.semi&&Math.abs(Math.sin(c.a-(c.trailerA??c.a)))>.24)s.reverseDone=true;
  }
  if(distance>=s.reverseLength||s.recoveryClock>10||s.reverseDone){
   s.reverseDone=true;hold(c);if(v<.22){replan(s);}return;
  }
  c.parking=false;c.gear=-1;c.steer=approach(c.steer,0,dt*2);
  const rpm=c.omega*radToRPM,target=1.4;
  c.clutch=approach(c.clutch,clamp(.60-v*.16+(1650-rpm)/3500,.04,.82),dt*3);
  c.throttle=approach(c.throttle,v<target?.40:0,dt*2);c.brake=approach(c.brake,v>target+.3?.40:0,dt*4);
 }
 function step(dt,s){
  if(car!==s.car||mode!==s.mode||vehicle!==s.vehicle||garageConfig!==s.setup){end('車両またはコースが変更された');return}
  const c=car,d=courses[mode],F=s.route,v=Math.hypot(c.v,c.u);s.time+=dt;
  if(s.phase==='stuck'){hold(c,true);return;}
  if(s.phase==='planning'){hold(c,true);return;}
  if(s.phase==='braking'||s.phase==='reverse'){recoverStep(dt,s,d,c,v);return;}
  s.clock+=dt;
  if(s.clock>.045||!s.cmd){
   const elapsed=s.clock;s.clock=0;const T=mtNavTrack(F,p=>local(d,p),c,s,v);
   if(!T){end('経路データ異常',true);return}
   const q=T.at(s.progress),remain=F.at(-1).s-s.progress,finish=local(d,F.at(-1)),goalDist=Math.hypot(c.x-finish.x,c.y-finish.y),offset=Math.sqrt(T.bd);
   if(s.progress>(s.progressMark||0)+.7){s.progressMark=s.progress;s.lastProgress=s.time;if(s.progress>30)s.retries=0}
   const waiting=d.jp&&Math.max(Math.abs(c.x-d.jp.x),Math.abs(c.y-d.jp.y))>650;
   const outside=mtNavDeparture(s,offset,q.w);
   if(waiting){s.deviationSince=null;s.outsideRoute=false;s.blockedTime=0;}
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
   // Detect a wrong road even where the old route runs nearby.
   if(!waiting&&s.time>=(s.nextSense||0)&&!s.stopping){
    s.nextSense=s.time+.20;
    const match=mtNavRoadMatch(d,c,F,T,s,v,offset,q.w),hit=match.hit,wrong=match.wrong;
    // Do not apply the crossing street's lower speed limit to the current route.
    if(!match.ambiguous){
     s.currentRoad=hit?.z.name||hit?.z.osm?.highway||"";
     const actual=hit&&speedLimitForRoadHit(hit,c.a);s.actualLimit=actual?actual.value/3.6:Infinity;
    }
    const wasOutside=s.deviationSince!=null;
    if(mtNavReroute(s,wrong,outside,s.time)){beginRecovery(s,'経路を外れたため再探索',false);return;}
    if(wasOutside&&s.deviationSince==null&&v>.5)s.lastProgress=s.time;
    // At the destination only brake; do not mistake the end of the path for an obstacle.
    // During a temporary departure the old route is not a reliable obstacle probe.
    if(wrong||outside){s.avoidOffset=0;s.clearDist=Infinity;s.obstacle=false;s.blockedTime=0;}
    else if(remain>Math.max(4,vehicle.l*.5)){
     const sensor=mtNavSense(d,c,clamp(v*v/5+v+vehicle.l+12,24,140));
     const limit=Math.min(2.4,Math.max(0,(q.w||6)*.5-vehicle.w*.5-.25));
     const scan=mtNavScan(sensor,T,s,c,v,[0,limit*.55,-limit*.55,limit,-limit]);
     s.avoidOffset=scan.shift;s.clearDist=scan.complete?Infinity:scan.clear;s.obstacle=!scan.complete&&scan.clear<Math.min(10,v*v/4+4);
     if(s.obstacle&&scan.clear<=Math.max(2,vehicle.l*.25)&&v<.5){
      s.blockedTime=(s.blockedTime||0)+.2;
      if(s.blockedTime>.8){blockAhead(s,d,T);beginRecovery(s,'障害物を検出・迂回',true);return;}
     }else s.blockedTime=0;
    }else{s.avoidOffset=0;s.clearDist=Infinity;s.obstacle=false;}
   }
   if(s.deviationSince!=null)target=Math.min(target,2.6);
   if(Number.isFinite(s.actualLimit))target=Math.min(target,s.actualLimit);
   if(Number.isFinite(s.clearDist))target=Math.min(target,Math.sqrt(2*1.6*Math.max(0,s.clearDist-2.5)));

   if(c.engineDamage>=1||c.v<-1.5)s.stopping='車両異常で停止';
   
   if(waiting){target=0;s.lastProgress=s.time;s.waitTime=(s.waitTime||0)+elapsed;if(s.waitTime>45)s.stopping='周辺地図の読み込み待ちで停止'}
   else s.waitTime=0;
   if(!s.stopping&&!waiting&&s.deviationSince==null&&s.time-(s.lastProgress||0)>12){blockAhead(s,d,T);beginRecovery(s,"スタックを検出・復帰を試行",true);return;}
   if(s.stopping&&v<.3){end(s.stopping,true);return}
   // Sequential upshifts, synchronise to wheel speed and finish clutch re-engagement
   // before accepting another request. Downshifts remain RPM-limited.
   let gear=Math.max(1,c.gear),rpm=c.omega*radToRPM;
   const wheel=Math.max(0,c.v)/radius,gearRPM=g=>wheel*ratio[g]*finalDrive*radToRPM;
   if(s.shift!=null&&c.gear===s.shift){s.shift=null;s.shiftReady=s.time+.8;}
   if(!s.stopping&&s.shift==null&&s.time>=(s.shiftReady||0)){
    if(gear<Math.max(1,...Object.values(gearMap).filter(g=>g>0))&&rpm>4750&&gearRPM(gear+1)>1750&&target>v-.35&&c.clutch<.18&&Math.abs(err)<.34)gear++;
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
   const adj=s.avoidOffset||0,forward=T.at(s.progress+look+1),dir=Math.atan2(forward.x-p.x,p.y-forward.y);
   const shifted=wrap(Math.atan2(p.x+Math.cos(dir)*adj-c.x,c.y-p.y-Math.sin(dir)*adj)-c.a);
   const corrected=adj?Math.atan(wheelbase*2*Math.sin(shifted)/Math.max(1.8,Math.hypot(p.x+Math.cos(dir)*adj-c.x,p.y+Math.sin(dir)*adj-c.y))):pursuit;
   const steer=clamp((corrected+Math.atan2(c.u,Math.max(1,c.v))*.6-c.yaw*.09)/(.51/(1+Math.abs(c.v)*.025)),-1,1);
   s.cmd={throttle,brake,clutch,steer,turn:s.recovering||Math.abs(err)>.3};
  }
  const q=s.cmd;c.parking=false;c.steer=approach(c.steer,q.steer,dt*(q.turn?Math.max(steerRate,Math.min(rapidSteerRate,1.9)):steerRate));c.throttle=approach(c.throttle,q.throttle,dt*2);c.brake=approach(c.brake,q.brake,dt*4);c.clutch=approach(c.clutch,q.clutch,dt*4);
 }
 return {get selecting(){return selecting},choose,choosePoint,overlay,frame,step,telemetry,end,resetNotice};
}
