// Destination routing and driving for MT DRIVING LAB. No prerecorded routes.
function mtFindRoute(edges,start,goal,heading){
 const graph=new Map(),nodes=[],key=(p,h)=>Math.round(p.x*10)+','+Math.round(p.y*10)+','+(h??'');
 function vertex(p,h){const k=key(p,h);let n=graph.get(k);if(!n){n={...p,links:[],id:nodes.length};nodes.push(n);graph.set(k,n)}return n}
 const connect=(a,b,e)=>{let l=Math.hypot(b.x-a.x,b.y-a.y);if(l>.00001)a.links.push({b,l,e})};
 function projection(e,p){const dx=e.b.x-e.a.x,dy=e.b.y-e.a.y,t=Math.max(0,Math.min(1,((p.x-e.a.x)*dx+(p.y-e.a.y)*dy)/(dx*dx+dy*dy||1)));return {x:e.a.x+t*dx,y:e.a.y+t*dy,t,d:Math.hypot(p.x-e.a.x-t*dx,p.y-e.a.y-t*dy)}}
 let begin=[],end=[],best=Infinity;
 for(const e of edges){
  if(Math.hypot(e.a.x-e.b.x,e.a.y-e.b.y)<.05)continue;
  e.u=vertex(e.a,e.ha);e.v=vertex(e.b,e.hb);
  if(e.dir>=0)connect(e.u,e.v,e);if(e.dir<=0)connect(e.v,e.u,e);
  const p=projection(e,start),q=projection(e,goal),a=Math.atan2(e.b.x-e.a.x,e.a.y-e.b.y),dot=Math.cos(a-heading);
  if(p.d<Math.max(7,(e.w||6)/2+2)&&((dot>.2&&e.dir>=0)||(dot<-.2&&e.dir<=0)))begin.push({e,p,forward:dot>0});
  if(q.d<best){best=q.d;end=[]}if(q.d<=best+.001)end.push({e,p:q});
 }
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
 const cost=new Map([[src,0]]),parent=new Map(),heur=n=>Math.hypot(n.x-dst.x,n.y-dst.y);
 push({n:src,g:0,f:heur(src)});
 while(heap.length){const {n,g}=pop();if(g!==cost.get(n))continue;if(n===dst)break;for(const l of n.links){const c=g+l.l;if(c>=(cost.get(l.b)??Infinity))continue;cost.set(l.b,c);parent.set(l.b,{n,e:l.e});push({n:l.b,g:c,f:c+heur(l.b)})}}
 if(!parent.has(dst))throw Error('道路がつながっていないか、一方通行で到達できないよ');
 const path=[];let n=dst;while(n!==src){const p=parent.get(n);path.push({x:n.x,y:n.y,w:p.e.w||6,dir:p.e.dir,limit:p.e.limit||14});n=p.n}
 return [{...start,w:path.at(-1).w},...path.reverse()];
}
function mtRouteSamples(path){
 const pts=[path[0]],dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),lerp=(a,b,t)=>({x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,limit:Math.min(a.limit||14,b.limit||14)});
 // Offset road center line to the left lane before gently rounding vertices.
 const lane=path.map((p,i)=>{if(!i)return p;const a=path[i-1],b=path[i+1]||p,L=dist(a,b)||1,offset=Math.min(1.55,Math.max(0,(p.w||6)*.23));return {x:p.x+(b.y-a.y)/L*offset,y:p.y-(b.x-a.x)/L*offset,limit:p.limit}});
 for(let i=1;i<lane.length-1;i++){const a=lane[i-1],b=lane[i],c=lane[i+1],l=dist(a,b),r=dist(b,c);if(l<.05||r<.05)continue;const cut=Math.min(4,l*.35,r*.35),u=lerp(b,a,cut/l),v=lerp(b,c,cut/r);pts.push(u);for(let j=1;j<=4;j++){let t=j/4;pts.push(lerp(lerp(u,b,t),lerp(b,v,t),t))}}
 pts.push(lane.at(-1));const out=[{...pts[0],s:0,v:14}];
 for(let i=1;i<pts.length;i++){const a=pts[i-1],b=pts[i],l=dist(a,b);if(l<.02)continue;const n=Math.ceil(l/2);for(let j=1;j<=n;j++){const p=lerp(a,b,j/n);out.push({...p,s:out.at(-1).s+l/n,v:p.limit||14})}}
 for(let i=0;i<out.length;i++){const a=out[Math.max(0,i-2)],b=out[i],c=out[Math.min(out.length-1,i+2)],k=Math.atan2(c.y-b.y,c.x-b.x)-Math.atan2(b.y-a.y,b.x-a.x),turn=Math.abs(Math.atan2(Math.sin(k),Math.cos(k)));if(i&&i<out.length-1)out[i].v=Math.max(2,Math.min(out[i].v,Math.sqrt(2.2*Math.max(1,(c.s-a.s)/2)/Math.max(.001,turn))))}
 out.at(-1).v=0;for(let i=out.length-2;i>=0;i--)out[i].v=Math.min(out[i].v,Math.sqrt(out[i+1].v**2+2*2.1*(out[i+1].s-out[i].s)));
 return out;
}
function createMTNavigation(){
 let selecting=false,busy=false,token=0,restore=null,drawAt=0;
 const dialog=$('navDialog'),status=$('navStatus'),button=$('navOpen'),host=$('navMapHost'),cv=$('courseMap'),card=cv.closest('.mapCard');
 const world=(d,x,y)=>d.jp?jpGlobal(d.jp.o,x,y):{x,y};
 const local=(d,p)=>d.jp?{x:(p.x-d.jp.o.x)*d.jp.o.s,y:p.y-d.jp.o.y}:p;
 const sleep=()=>new Promise(r=>setTimeout(r,0));
 function open(){if(mapLoading||garagePaused||settingsPaused)return;if(autoSession)autoEnd('目的地を変更');if(Math.hypot(car.v,car.u)>.3){say('停車してから目的地を設定してね',true);return}if(!courses[mode]?.segments?.length){say('道路のあるコースを選んでね',true);return}
  clearControls();selecting=true;busy=false;token++;restore={parent:card.parentNode,next:card.nextSibling,w:cv.width,h:cv.height,follow:overviewFollow};overviewFollow=false;host.append(card);dialog.showModal();size();status.textContent='地図をクリックして目的地を指定　ホイールで拡大縮小・ドラッグで移動';$('navCancel').focus();drawAt=0;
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
    for(let j=1;j<p.length;j++){edges.push({a:p[j-1],b:p[j],w,dir,limit:Math.min(14,(parseSpeedLimit(t.maxspeed)||50)/3.6)});if(edges.length>650000)throw Error('道路数が上限に達したよ　近い目的地を選んでね')}
   }}
   await sleep();
  }
  return edges;
 }
 async function choose(e){if(!selecting||busy||mapDragged)return;const t=overviewTransform(),q=overviewPoint(e,t),goal={x:t.o.cx+(q.x-t.w/2)/t.scale,y:t.o.cy+(q.y-t.h/2)/t.scale},d=t.d,id=++token,original=car,k=mode;
  if(goal.x<t.b.minX||goal.x>t.b.maxX||goal.y<t.b.minY||goal.y>t.b.maxY)return;
  busy=true;status.textContent='経路探索中…';await sleep();
  const alive=()=>selecting&&id===token&&car===original&&mode===k&&courses[k]===d;
  try{
   const edges=d.jp?await nationalEdges(d,goal,alive):d.segments.map(z=>({a:{x:z.x,y:z.y},b:{x:z.x2,y:z.y2},ha:z.a?.h,hb:z.b?.h,w:z.w||d.width,dir:signedOneWay(z.osm),limit:Math.min(14,(z.speedInfo?.common||50)/3.6)}));
   if(!alive())return;status.textContent='A*で道路経路を探索中…';await sleep();if(!alive())return;
   const path=mtFindRoute(edges,{x:car.x,y:car.y},local(d,goal),car.a),samples=mtRouteSamples(path);
   if(samples.length<2||samples.at(-1).s<3)throw Error('目的地が近すぎるよ');
   const route=samples.map(p=>({...world(d,p.x,p.y),s:p.s,v:p.v}));
   close();clearControls();autoSession={navigation:true,car,mode,vehicle,setup:garageConfig,route,i:0,time:0,clock:0};
   car.parking=false;car.clutch=1;car.gear=1;if(!car.running&&car.engineDamage<1){car.running=true;car.ignitionOff=false;car.omega=1500*rpmToRad;car.stallTime=0}
   $('autoBadge').hidden=false;$('autoOpen').classList.add('active');say('目的地への自動運転を開始');
  }catch(err){if(alive())status.textContent=err.message;}finally{if(id===token)busy=false;}
 }
 function overlay(t){const s=autoSession;if(!s?.navigation)return;const g=t.cv.getContext('2d'),F=s.route;g.save();g.strokeStyle='#48d5ff';g.lineWidth=3;g.lineJoin='round';g.beginPath();const stride=Math.max(1,Math.floor(F.length/15000));for(let i=0;i<F.length;i+=stride){const p=F[i];if(i===0)g.moveTo(t.X(p.x),t.Y(p.y));else g.lineTo(t.X(p.x),t.Y(p.y))}const p=F.at(-1);g.lineTo(t.X(p.x),t.Y(p.y));g.stroke();g.fillStyle='#ffb95a';g.beginPath();g.arc(t.X(p.x),t.Y(p.y),6,0,Math.PI*2);g.fill();g.restore();}
 function frame(now){if(now-drawAt>70){drawAt=now;drawCourseMini();}return selecting}
 function telemetry(s){$('autoStatus').textContent='目的地へ / 残り '+formatDistance(Math.max(0,s.route.at(-1).s-s.route[s.i].s))+' / '+Math.round(Math.hypot(car.v,car.u)*3.6)+' km/h'+(s.stopping?' / 停止中':'')}
 function end(reason,park=false){const same=car===autoSession?.car;autoSession=null;clearControls();if(same){car.throttle=0;car.brake=0;}if(park&&same){car.gear=0;car.parking=true;car.clutch=1}$('autoBadge').hidden=true;$('autoOpen').classList.remove('active');say(reason,false,5)}
 function step(dt,s){
  if(car!==s.car||mode!==s.mode||vehicle!==s.vehicle||garageConfig!==s.setup){end('車両またはコースが変更された');return}
  const c=car,d=courses[mode],F=s.route,v=Math.hypot(c.v,c.u);s.time+=dt;s.clock+=dt;
  if(s.clock>.045||!s.cmd){s.clock=0;let best=s.i,bd=Infinity;
   for(let i=Math.max(0,s.i-3);i<Math.min(F.length,s.i+32);i++){const p=local(d,F[i]),dd=(p.x-c.x)**2+(p.y-c.y)**2;if(dd<bd){bd=dd;best=i}}
   if(best>s.i||v>.65)s.lastProgress=s.time;else if(s.time-(s.lastProgress||0)>35)s.stopping='走行が進まないため停止';s.i=Math.max(s.i,best);const q=F[s.i],remain=F.at(-1).s-q.s,finish=local(d,F.at(-1));let j=s.i;const look=clamp(3+v*.45,3,10);while(j<F.length-1&&F[j].s<q.s+look)j++;
   const p=local(d,F[j]),err=Math.atan2(Math.sin(Math.atan2(p.x-c.x,c.y-p.y)-c.a),Math.cos(Math.atan2(p.x-c.x,c.y-p.y)-c.a)),L=Math.max(1.8,Math.hypot(p.x-c.x,p.y-c.y));
   let target=Math.min(q.v,Math.sqrt(2*1.7*Math.max(0,Math.hypot(c.x-finish.x,c.y-finish.y)-.6)));
//    if(Math.abs(err)>.45)target=Math.min(target,3);if(Math.abs(err)>1.15||bd>25||c.engineDamage>=1||c.v<-1)s.stopping='経路逸脱または車両異常で停止';
   if(remain<4&&Math.hypot(c.x-finish.x,c.y-finish.y)<2.8)s.stopping='目的地に到着';
   if(d.jp&&Math.max(Math.abs(c.x-d.jp.x),Math.abs(c.y-d.jp.y))>650)target=0;
   if(s.stopping&&v<.3){end(s.stopping,true);return}
   let gear=Math.max(1,c.gear),rpm=c.omega*radToRPM;if(gear<5&&rpm>4800&&target>v-.5)gear++;if(gear>1&&(rpm<1500||v<2))gear--;
   if(s.shift!=null&&c.gear===s.shift)s.shift=null;if(!s.stopping&&s.shift==null&&gear!==c.gear)s.shift=gear;
   if(s.shift!=null&&c.clutch>.85)c.gear=s.shift;
   let throttle=clamp((target-v)*.23+.08,0,.65),brake=clamp((v-target-.25)*.35,0,.85),clutch=0;
   if(v<4&&target>1){clutch=clamp(.76-v*.19+(1600-rpm)/3200,.08,.92);throttle=Math.max(throttle,.36)}
   if(s.shift!=null){clutch=1;throttle=0}if(brake>.05){throttle=0;if(v<3)clutch=1}if(target<.4){throttle=0;brake=.6;clutch=1}
   if(!c.running&&c.engineDamage<1&&v<2&&!s.stopping){c.running=true;c.ignitionOff=false;c.omega=1300*rpmToRad;c.stallTime=0}
   if(s.stopping){throttle=0;brake=.9;clutch=1}
   const steer=clamp((Math.atan(wheelbase*2*Math.sin(err)/L)+Math.atan2(c.u,Math.max(1,c.v))*.6-c.yaw*.09)/(.51/(1+Math.abs(c.v)*.025)),-1,1);
   s.cmd={throttle,brake,clutch,steer};
  }
  const q=s.cmd;c.parking=false;c.steer=approach(c.steer,q.steer,dt*steerRate);c.throttle=approach(c.throttle,q.throttle,dt*2);c.brake=approach(c.brake,q.brake,dt*4);c.clutch=approach(c.clutch,q.clutch,dt*4);
 }
 return {get selecting(){return selecting},choose,overlay,frame,step,telemetry,end};
}
