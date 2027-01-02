'use strict';
// Shared control algorithms. Never hard-code course names, route IDs or choices here.
function createMTController(){
let autoSelection=null,autoLocal=null,autoRequest=0;
function autoFile(d=courses[mode]){return d?.jp?.a.file||d?.chunkPack?.file;}
function autoIdentity(data,file){return !!file&&data.mapSize===file.size&&data.mapIndexHash===file.atlasHash;}
function autoWrap(x){return Math.atan2(Math.sin(x),Math.cos(x));}
// v2 stores an ordered selection list and shared trajectories in one JSON.
// Only explicitly declared choices appear. A v1 route is itself a choice.
function autoValidate(data,file){
 if(data?.format!=='mt-auto-simulation-v2')return validateRoutes(data,file);
 if(!Array.isArray(data.choices)||data.choices.length>1000||!data.tracks||typeof data.tracks!=='object'||Array.isArray(data.tracks))throw Error('選択肢または走行軌跡が不正');
 const routes=data.choices.map(c=>{
  if(!c||typeof c.track!=='string'||!Object.hasOwn(data.tracks,c.track))throw Error('走行軌跡が見つからない：'+c?.track);
  if(c.note!=null&&typeof c.note!=='string'||c.enabled!=null&&typeof c.enabled!=='boolean')throw Error('選択肢の説明または有効設定が不正');
  if(['entrySlide','hairpin'].some(k=>c[k]!=null&&typeof c[k]!=='boolean')||
     (c.hairpin&&!c.entrySlide)||(c.entrySlide&&(c.attackMode!=='fast-v1'||c.style!=='drift_attack'||c.drive!=='RWD')))throw Error('ドリフト制御設定が不正：'+c.name);
  const t=data.tracks[c.track];
  return {...c,frames:t.frames,frameOrigin:t.frameOrigin,search:t.search};
 });
 const validated=validateRoutes({format:'mt-auto-simulation-v1',mapFile:data.mapFile,mapSize:data.mapSize,mapIndexHash:data.mapIndexHash,routes},file);
 validated.routes=routes.filter(r=>r.enabled!==false);
 return validated;
}
function validateRoutes(data,file){
 if(data?.format!=='mt-auto-simulation-v1'||!autoIdentity(data,file)||!Array.isArray(data.routes)||data.routes.length>1000)throw Error('シミュレートデータとコースが一致しない');
 const ids=new Set(),checked=new Set();
 for(const r of data.routes){
  if(!r||typeof r.id!=='string'||ids.has(r.id)||typeof r.name!=='string'||typeof r.search?.key!=='string'||typeof r.search?.name!=='string'||!Array.isArray(r.search.geo)||r.search.geo.length!==2||!r.search.geo.every(Number.isFinite)||!Array.isArray(r.frames)||r.frames.length<2||r.frames.length>30000)throw Error('シミュレートの形式が不正');
  if(r.drive&&!['FWD','RWD','AWD'].includes(r.drive))throw Error('駆動方式が不正');if(['grip_attack','drift_attack'].includes(r.style)){if(!r.frameOrigin?.every(Number.isFinite)||r.frameOrigin.length!==2||!r.drive||r.garage?.drive!==r.drive)throw Error('グリップ経路が不正');}else if(r.style!=='deep'||!r.drive||r.garage?.drive!==r.drive||!r.hold||typeof r.hold.adaptive!=='boolean'||(r.hold.adaptive&&(!Number.isFinite(r.hold.minSpeedMS)||r.hold.minSpeedMS<6||r.hold.minSpeedMS>40))||!['entryM','exitM','angleDeg','exitAngleDeg','throttle'].every(k=>Number.isFinite(r.hold[k]))||r.hold.exitM<=r.hold.entryM||r.hold.throttle<0||r.hold.throttle>1||[r.hold.angleDeg,r.hold.exitAngleDeg].some(x=>x<15||x>50)||!['mass','cc','cgHeight','frontGrip','rearGrip','finalDrive','brake','frontWeight','tune'].every(k=>Number.isFinite(r.garage[k])))throw Error('深角ドリフト用の新しいJSONを選択してね');ids.add(r.id);if(checked.has(r.frames))continue;checked.add(r.frames);let prev=-1,lastS=-1,lastFrame=null;
  for(const f of r.frames){if(!Array.isArray(f)||f.length!==8||!f.every(Number.isFinite)||f[0]<=prev||f[0]>3600||f[4]<0||f[4]>55||Math.abs(f[5])>1.3||Math.abs(f[6])>1||f[7]<lastS)throw Error('走行データが不正');if(lastFrame&&Math.hypot(f[1]-lastFrame[1],f[2]-lastFrame[2])>55*(f[0]-prev)+.2)throw Error('走行データの移動量が不正');prev=f[0];lastS=f[7];lastFrame=f;}
  if(r.frames[0][0]!==0||r.frames[0][4]!==0||r.frames.at(-1)[4]!==0)throw Error('開始・終了速度が不正');
 }
 return data;
}
async function autoJSON(url){
 if(url.origin!==location.origin||url.search||url.hash)throw Error('シミュレートのパスが不正');
 const r=await fetch(url,{cache:'no-cache',mode:'same-origin',redirect:'error',signal:AbortSignal.timeout(12000)});
 if(!r.ok)throw Error('シミュレート HTTP '+r.status);
 const str=await r.text();if(str.length>16000000)throw Error('シミュレートデータが大きすぎる');return JSON.parse(str);
}
async function autoLoad(file){
 if(!file)return null;
 if(autoLocal&&autoIdentity(autoLocal,file))return autoLocal;
 if(!/^https?:$/.test(location.protocol))return null;
 const key=file.size+':'+file.atlasHash;
 if(autoCache.has(key))return autoCache.get(key);
 if(entryLoads.has(key))return entryLoads.get(key);
 const revision=entryRevision;
 const request=(async()=>{
  const manifest=await loadManifest();
  const m=manifest.autoSimulations.find(m=>autoIdentity(m,file));
  const data=m?autoValidate(await autoJSON(manifestPath(m.path)),file):null;
  if(revision!==entryRevision)return null;
  if(autoLocal&&autoIdentity(autoLocal,file))return autoLocal;
  autoCache.set(key,data);return data;
 })();
 entryLoads.set(key,request);
 try{return await request}finally{if(entryLoads.get(key)===request)entryLoads.delete(key);}
}
function autoMatches(data,p){
 if(!data||!p)return [];
 return data.routes.filter(r=>r.search.key===destKey(p.name)&&r.search.kind===p.kind&&Math.hypot((r.search.geo[0]-p.geo[0])*111320,(r.search.geo[1]-p.geo[1])*111320*Math.cos(p.geo[0]*Math.PI/180))<3);
}
function autoDriveKind(){return garageConfig.drive||'FWD';}
function autoAvailable(a){
 return (a?.routes||[]).filter(r=>r.drive===autoDriveKind());
}
function autoModeDetails(r){
 if(!r)return;
 const g=r.garage;
 $('autoModeNote').textContent='走行中のみ専用設定　'+g.cc+'cc / '+g.mass+'kg / 出力×'+g.tune+
   (r.note?' / '+r.note:' / 最大切れ角'+Math.round((r.style==='deep'?.92:r.attackMode==='fast-v1'?.60:.51)*180/Math.PI)+'°');
}
function autoSteerLock(c){
 return autoSession?.car===c&&autoSession.route.style==='deep'?.92:(autoSession?.car===c&&autoSession.route.attackMode==='fast-v1'?.60:.51)/(1+Math.abs(c.v)*.025);
}
// Match the start position used by playback, including a Japan map's moving
// local origin. Keep only entry coordinates in the periodic proximity check.
const entryButton=$('autoOpen');
const entryRadius=15;
const entryLoads=new Map();
let entryRevision=0,entryIndex=null,nextEntryCheck=0;
function entryVisible(visible){
 if(entryButton.hidden===visible)entryButton.hidden=!visible;
}
function invalidateEntries(refresh=false){
 entryIndex=null;nextEntryCheck=0;entryVisible(false);
 if(refresh){entryRevision++;entryLoads.clear();autoRequest++;autoSelection=null;}
}
function buildEntries(data,origin){
 const rows=[];
 for(const route of data?.routes||[]){
  if(route.enabled===false)continue;
  const f=route.frames[0];
  let dx=0,dy=0,scale=1;
  if(origin){
   if(!route.frameOrigin)continue;
   const p=jpWorld(...route.frameOrigin);
   dx=(p.x-origin.x)*origin.s;dy=p.y-origin.y;
   scale=origin.s*Math.cos(Math.PI/5)/Math.cos(route.frameOrigin[0]*Math.PI/180);
  }
  const x=dx+f[1]*scale,y=dy+f[2];
  if(Number.isFinite(x)&&Number.isFinite(y))rows.push({route,x,y,dx,dy,scale});
 }
 return rows;
}
function currentEntries(){
 const d=courses[mode],file=autoFile(d),origin=d?.jp?.o;
 if(!file)return null;
 const key=file.size+':'+file.atlasHash;
 const data=autoLocal&&autoIdentity(autoLocal,file)?autoLocal:autoCache.get(key);
 let index=entryIndex;
 if(!index||index.key!==key||index.data!==data||index.origin!==origin){
  index=entryIndex={key,origin,data,rows:buildEntries(data,origin),retry:0};
 }
 if(data===undefined&&!index.pending&&performance.now()>=index.retry){
  index.pending=true;
  autoLoad(file).then(result=>{
   if(index!==entryIndex)return;
   index.pending=false;
   if(result)nextEntryCheck=0;else index.retry=Infinity;
  }).catch(()=>{
   index.pending=false;index.retry=performance.now()+30000;
  });
 }
 return index;
}
function atEntry(row){
 const dx=car.x-row.x,dy=car.y-row.y;
 return dx*dx+dy*dy<entryRadius*entryRadius;
}
function syncEntry(now){
 if(!car||mapLoading||autoSession){entryVisible(false);return;}
 if(now<nextEntryCheck)return;
 nextEntryCheck=now+150;
 const index=currentEntries();
 entryVisible(!!index?.rows.some(atEntry));
}
function selectHere(data,matched=null){
 const origin=courses[mode]?.jp?.o;
 const rows=(entryIndex?.data===data&&entryIndex?.origin===origin?entryIndex.rows:buildEntries(data,origin))
  .filter(row=>atEntry(row)&&(!matched||matched.has(row.route)));
 if(!rows.length)return null;
 // Reproject full tracks on demand only. Shared choices can use one track.
 const projected=new Map();
 const routes=rows.map(({route,dx,dy,scale})=>{
  if(!origin)return route;
  let set=projected.get(route.frames);
  if(!set){set=new Map();projected.set(route.frames,set);}
  const key=dx+','+dy+','+scale;
  if(!set.has(key))set.set(key,route.frames.map(f=>[f[0],dx+f[1]*scale,dy+f[2],f[3],f[4],f[5],f[6],f[7]]));
  return {...route,frames:set.get(key)};
 });
 const names=[...new Set(routes.map(r=>r.search.name))];
 return {data,routes,name:names.length===1?names[0]:'現在地付近',car};
}
function autoNear(r,c=car){return Math.hypot(c.x-r.frames[0][1],c.y-r.frames[0][2])<entryRadius;}
function autoRefresh(){
 const list=$('autoList'),status=$('autoInfo');list.replaceChildren();
 $('autoModeNote').textContent='走行中だけ専用のガレージ設定を適用';
 gripGo.hidden=!courses[mode]?.jp;const a=autoSelection;
 if(!a||a.car!==car||!autoIdentity(a.data,autoFile())){status.textContent='検索で対応する入口へ移動してね';$('autoStart').disabled=true;return;}
 const choices=autoAvailable(a);autoModeDetails(choices[0]);for(const r of choices){let o=new Option(r.name,r.id);list.add(o);}
 status.textContent=choices.length?choices.length+'件 / '+a.name+' / '+({FWD:'FF',RWD:'FR',AWD:'4WD'}[autoDriveKind()]):'この駆動方式に対応するシミュレートはないよ';
 $('autoStart').disabled=!choices.length||!autoNear(choices[0])||Math.hypot(car.v,car.u)>.3;
}
async function autoAfterDestination(p,open=true){
 const token=++autoRequest, arrival=car,file=autoFile();autoSelection=null;
 if(!file)return;
 try{
  const data=await autoLoad(file);
  if(token!==autoRequest||autoSession||car!==arrival||!autoIdentity(data||{},autoFile())||Math.hypot(car.v,car.u)>.3)return;
  autoSelection=selectHere(data,new Set(autoMatches(data,p)));
  nextEntryCheck=0;syncEntry(performance.now());
  if(!autoSelection)return;
  autoRefresh();if(open&&!autoDialog.open&&!settingsPaused&&!garagePaused&&!book.open&&!destDialog.open&&!mapLoading)autoDialog.showModal();
 }catch(e){if(token===autoRequest&&p.name.endsWith('入口'))say('シミュレート未取得：'+e.message,true,5)}
}
function autoReset(){
 invalidateEntries();
 autoRequest++;autoSelection=null;
 if(autoSession)autoEnd('リセット',false);
 if(autoDialog?.open)autoDialog.close();
}
function autoTelemetry(){const s=autoSession;if(!s)return;const f=s.route.frames,percent=Math.round(f[s.i][7]/Math.max(1,f.at(-1)[7])*100);$('autoStatus').textContent='自動運転 '+percent+'% / '+Math.round(Math.hypot(car.v,car.u)*3.6)+' km/h / 横滑り '+Math.round(Math.abs(Math.atan2(car.u,Math.max(.1,car.v)))*180/Math.PI)+'°'+(s.route.style==='deep'&&s.turnPhase===2&&!s.stopping?' / 目標 '+Math.round(s.targetDeg)+'°':'')+(s.slide?.stage&&!s.stopping?' / '+(s.hairpinAid?'ドリフト補助': ['','進入','旋回','立ち上がり'][s.slide.stage]):'')+(s.stopping?' / 減速中':'');}
function autoUI(text){if(autoSession)entryVisible(false);nextEntryCheck=0;$('autoOpen').classList.toggle('active',!!autoSession);$('autoBadge').hidden=!autoSession;if(text)$('autoStatus').textContent=text;}
function autoEnd(reason){const s=autoSession;if(!s)return;autoSession=null;if(s.originalSetup&&garageConfig===s.setup){garageConfig=s.originalSetup;garagePhysics(garageConfig)}if(s.car===car){car.throttle=0;car.brake=0;car.parking=false;clearControls();}autoUI();say('自動運転：'+reason,false,4);}
function autoPolicy(drive,style){const grip=style==='grip_attack';return {grip,look:grip?.58:.48,slipGain:drive==='RWD'?.85:drive==='AWD'?.62:.55,power:drive==='RWD'?.27:drive==='AWD'?.17:0,slipMax:grip?.15:.96};}
function autoGear(c,v,target){let g=Math.max(1,c.gear),rpm=Math.abs(c.omega*radToRPM),wheel=Math.max(v,Math.abs(drivenWheel(c)*radius))/radius;
 if(g<5&&rpm>5700&&wheel*ratio[g+1]*finalDrive*radToRPM>1800)return g+1;
 if(g>1&&rpm<2300&&target>v+.7&&wheel*ratio[g-1]*finalDrive*radToRPM<5200)return g-1;
 if(v<2&&g>1)return 1;return g;
}
// Plan contiguous bends in metres. Opposite locks always split at an inflection.
function autoCornerPlan(F){
 const turns=[];
 let t=null;
 for(let i=1;i<F.length-1;i++){
  const f=F[i],k=f[5],at=f[7],dir=Math.sign(k);
  if(Math.abs(k)<.023)continue;
  if(!t||dir!==t.dir||at-t.end>5){
   t={dir,start:at,end:at,peak:0,arc:0};turns.push(t);
  }
  t.end=at;t.peak=Math.max(t.peak,Math.abs(k));
  t.arc+=Math.abs(k)*(at-F[i-1][7]);
 }
 return turns.filter(t=>t.peak>.033&&t.end-t.start>=5&&t.arc>.32);
}
// Closed-loop drift assist. Apply bounded side force and yaw torque at the CG.
// No pose or wheel speeds are written. Free flight and low grip disable the aid.
function hairpinAssist(c,contact,gravity,gravitySide){
 const a=autoSession?.hairpinAid;
 if(!a||autoSession.car!==c||autoSession.stopping||!c.running||c.body3&&c.body3.count<3)return;
 const v=Math.hypot(c.v,c.u);
 if(v<2||Math.min(c.front.mu,c.rear.mu)<.72)return;
 const b=c.body3,sn=Math.sin(c.a),cs=Math.cos(c.a);
 const ax=b?sn*b.force[0]+cs*b.force[1]:(contact.fx+gravity)/mass;
 const ay=b?cs*b.force[0]-sn*b.force[1]:(contact.fy+gravitySide)/mass;
 const accel=b?-b.torque[2]/b.iz:contact.yaw/yawInertia;
 const normal=(ay*c.v-ax*c.u)/v;
 const delta=clamp(v*a.rot-normal,-8,8)*a.weight;
 const moment=clamp(14*(a.yaw-c.yaw)-accel,-14,14)*a.weight;
 const dx=-delta*c.u/v,dy=delta*c.v/v;
 if(b){
  b.force[0]+=sn*dx+cs*dy;b.force[1]+=cs*dx-sn*dy;
  b.torque[2]-=moment*b.iz;
 }else{contact.fx+=mass*dx;contact.fy+=mass*dy;contact.yaw+=yawInertia*moment}
}
function autoPhysics(dt,s){
 const c=car,F=s.route.frames,b=s.policy;s.time+=dt;s.controlClock+=dt;
 const deep=s.route.style==="deep",fast=s.route.style==="drift_attack"&&s.route.attackMode==="fast-v1";
 if(s.controlClock>=(deep?1/120:1/60)||!s.cmd){
  const elapsed=s.controlClock;s.controlClock=0;let best=s.i,bd=Infinity;
  for(let i=Math.max(0,s.i-4);i<=Math.min(F.length-1,s.i+24);i++){const q=F[i],d=(c.x-q[1])**2+(c.y-q[2])**2;if(d<bd){bd=d;best=i;}}
  s.i=Math.max(s.i,best);const q=F[s.i],v=Math.hypot(c.v,c.u),slip=autoWrap(Math.atan2(c.u,Math.max(.1,c.v)));
  if(bd>(deep?14:3.2)**2||s.time>F.at(-1)[0]*4+45||c.engineDamage>=1||Math.abs(slip)>1.15&&v>6||c.v<-3)s.stopping='コース逸脱または運転限界';
  if(s.i>=F.length-2)s.stopping='走行完了';
  // Pure pursuit relative to measured velocity, with yaw/side-slip feedback.
  let j=s.i;const look=deep?Math.max(4,v*b.look):fast?clamp(2.5+v*.34,3,10):Math.max(2.5,Math.min(7,v*.55));while(j<F.length-1&&F[j][7]<q[7]+look)j++;
  const next=F[j],aim=Math.atan2(next[1]-c.x,c.y-next[2]),travel=c.a+(v>1?slip:0),err=autoWrap(aim-travel),L=Math.max(2,Math.hypot(next[1]-c.x,next[2]-c.y)),curv=2*Math.sin(err)/L;
  const headingChange=autoWrap(next[3]-q[3]),refK=headingChange/Math.max(2,next[7]-q[7]),targetYaw=v*refK;
  const bend=next[5],dir=Math.sign(bend),targetSlip=b.grip?0:-dir*(Math.PI/4)*clamp(Math.abs(bend)/.14,0,1);
  const bodyError=autoWrap(next[3]-targetSlip-c.a);
  const steerAngle=Math.atan(wheelbase*curv)+slip*b.slipGain+(slip-targetSlip)*.13+clamp((targetYaw-c.yaw)*.16,-.20,.20);
  let steer=clamp(steerAngle*(1+Math.abs(c.v)*.025)/.51,-1,1);
  // Look ahead through the actual braking distance instead of only reading the current sample.
  let desired=Math.max(s.i<3?4:0,Math.min(next[4],q[4]+3));
  const mu=clamp(Math.min(c.front.mu||.95,c.rear.mu||.95),.12,1.7),brakeDecel=deep?Math.max(1,mu*4.5):fast?clamp(mu*3.5,1,3.4):1.5;
  for(let k=s.i+1;k<F.length&&F[k][7]-q[7]<Math.max(20,v*v/(2*brakeDecel)+15);k++){const d=F[k][7]-q[7];desired=Math.min(desired,Math.sqrt(F[k][4]**2+2*brakeDecel*d));}
  if(Math.abs(refK)>.001)desired=Math.min(desired,Math.sqrt((b.grip?.87:.76)*mu*9.81/Math.abs(refK)));
  if(bd>5**2)desired*=.78;
  if(Math.abs(slip)>b.slipMax)desired*=.72;
  let throttle=clamp((desired-v)*.23+.25,0,1),brake=clamp((v-desired-.55)*.20,0,.83);
  let rearBrake=false,driftClutch=false,gear=autoGear(c,v,desired);
  if(deep){
   gear=autoGear(c,v,desired);


  const adaptive=s.route.hold.adaptive;
  const active=s.turnPhase===1||s.turnPhase===2;
  const turning=Math.abs(bend)>.115&&v>6&&(!adaptive||(
    active?bd<3.4**2&&Math.abs(err)<.52&&v>7&&Math.abs(slip)<.96&&s.time-s.turnAt<2.15:
    s.time>=(s.coolUntil||0)&&v>(s.route.hold.minSpeedMS??Math.min(20,Math.sqrt(6.5*s.route.hold.radius)))&&Math.abs(slip)<.12&&bd<1.7**2&&Math.abs(err)<.24&&q[7]<s.route.hold.exitM-17
  ));

  if(turning){
   const B=-dir*slip, w=dir*c.yaw, limit=autoSteerLock(c);
   if(s.driftDir!==dir||s.turnPhase===3){s.driftDir=dir;s.turnPhase=1;s.turnAt=s.time;}
   if(s.turnPhase===1){
    if(B+Math.max(0,w)*.28<.34&&s.time-s.turnAt<.65&&bd<25){
     rearBrake=true;driftClutch=true;throttle=0;brake=.16;
     steer=dir*.29;
    }else{s.turnPhase=2;s.holdAt=s.time;}
   }
   // Regulate body slip by tracking the direction of velocity and damping yaw.
   // Resolve the front wheel velocity at the actual axle, then request a tyre angle.
   if(s.turnPhase===2){
    const tune=s.route.hold,progress=clamp((q[7]-tune.entryM)/(tune.exitM-tune.entryM),0,1);
    const goal=(tune.angleDeg-(tune.angleDeg-tune.exitAngleDeg)*clamp((progress-.37)/.46,0,1))*Math.PI/180;
    s.targetDeg=goal*180/Math.PI;
    const omega=dir*((c.ay||0)*Math.cos(slip)-c.ax*Math.sin(slip))/v;
    const target=clamp(omega+3.2*(goal-B),-.65,1.25);
    const front=Math.atan2(-v*Math.sin(B)+w*lf,Math.max(2,c.v));
    const angle=clamp(.101+.50*(target-w),-.18,.145);
    steer=dir*clamp((front+angle)/limit,-1,1);
    throttle=s.route.hold.throttle;brake=0;
    if(s.drive!=="RWD"&&B>.24&&B<goal+.03&&w<target+.1&&c.wr*radius>c.v*.36)rearBrake=true;

   }
  }else{
   // Regulate body slip by tracking the direction of velocity and damping yaw.
   // Resolve the front wheel velocity at the actual axle, then request a tyre angle.
   if(s.turnPhase===2||s.turnPhase===1){s.turnPhase=3;s.exitAt=s.time;s.coolUntil=s.time+1.9}
   if(s.turnPhase===3&&s.time-s.exitAt<(adaptive?.78:1.7)&&v>5){
    let front=Math.atan2(c.u+c.yaw*lf,Math.max(2,c.v));
    let yawAim=clamp(slip*2.9+err*.75+(adaptive?targetYaw*.85:0),-1.15,1.15);
    steer=clamp((front+clamp((yawAim-c.yaw)*.32,-.25,.25))/autoSteerLock(c),-1,1);
    throttle=adaptive?Math.min(throttle,.68):.68;brake=0;
    if(Math.abs(slip)<.045&&Math.abs(c.yaw)<.3)s.turnPhase=0;
   }else{s.turnPhase=0;s.driftDir=0;steer=clamp((adaptive?steerAngle+targetSlip*.13:steerAngle)/autoSteerLock(c),-1,1);}
  }
  if(adaptive&&!turning){
   const speedError=desired-v;
   const front=Math.atan2(c.u+c.yaw*lf,Math.max(2,c.v));
   const aimRate=clamp(v*curv,-.85,.85);
   const yawGoal=clamp(aimRate+slip*2.3,-1.25,1.25);
   steer=clamp((front+clamp((yawGoal-c.yaw)*.35+.075*aimRate,-.2,.2))/autoSteerLock(c),-1,1);
   throttle=clamp(speedError*.22+.18,0,Math.abs(slip)>.1?.18:.72);
   brake=Math.abs(slip)>.13?0:clamp((-speedError-.55)*.2,0,.8);
   if(Math.abs(slip)>.17)driftClutch=true;
  }
  if(!b.grip&&v>8&&v<26&&(Math.abs(bend)>.115||Math.abs(slip)>.12))gear=2;
  if(brake>.25&&!rearBrake)throttle=0;
  }
  if(fast){
   // Follow the route with a curvature preview and measured velocity feedback.
   const offset=Math.sqrt(bd), k=Math.abs(refK), sign=Math.sign(refK);
   const airborne=c.body3&&c.body3.count<3;
   const localK=q[5];
   desired=Math.min(desired,80/3.6);
   if(k>.001)desired=Math.min(desired,Math.sqrt(.72*mu*9.81/k));
   desired*=clamp(1-Math.max(0,offset-.4)*.28,.35,1);
   if(airborne)desired=Math.min(desired,v*.78);
   if(Math.abs(err)>.30)desired*=clamp(1-(Math.abs(err)-.30)*.85,.35,1);
   if(Math.abs(slip)>.30)desired*=clamp(1-(Math.abs(slip)-.30)*1.5,.35,1);
   let active=false;
   if(s.route.entrySlide){
    // Observe rear contact velocity separately from body sideslip.
    const d=s.slide??={plan:autoCornerPlan(F),idx:0,stage:0,goal:0,gas:c.throttle,cool:0};
    const pos=q[7],tau=clamp(elapsed,.001,.05),rear=Math.atan2(c.u-lr*c.yaw,Math.max(1,c.v));
    if(offset>.72||Math.abs(err)>.26||Math.abs(slip)>.18)d.recoverUntil=s.time+.85;
    const poorGrip=mu<.72;
    const unsafe=airborne||offset>1.15||Math.abs(err)>.34||Math.abs(slip)>.32||Math.abs(rear)>.49||poorGrip||v<3.5;
    const blend=x=>{x=clamp(x,0,1);return x*x*(3-2*x)};
    let turn=d.plan[d.idx];
    while(turn&&pos>turn.end+.2){d.idx++;turn=d.plan[d.idx]}
    s.hairpinAid=null;
    const hp=s.route.hairpin&&turn&&turn.arc>2.35&&turn.peak>.09;
    if(hp&&!poorGrip&&!airborne&&turn.start-pos<26&&v<13&&c.gear>1&&s.shiftGear==null&&Math.abs(slip)<.16)s.lowUntil=turn.end;
    if(d.stage===0&&turn&&pos>=turn.start-clamp(v*(hp?.66:.52),2.5,7)&&pos<turn.end-4&&
       v>5&&v<17&&offset<.72&&Math.abs(err)<.2&&!unsafe&&Math.abs(slip)<.15&&
       localK*turn.dir>-.012&&s.time>=d.cool&&d.last!==turn){
     d.turn=d.last=turn;d.stage=1;d.since=s.time;d.pulses=0;d.until=0;d.next=0;
    }
    const tr=d.turn,dirSlide=tr?.dir||0;
    // Latch the complete bend through the apex and the first three metres of runout.
    const hold=s.route.hairpin&&tr&&tr.arc>2.35&&tr.peak>.09;
    const rem=tr?tr.end-pos:0,age=s.time-d.since;
    const rearB=-dirSlide*rear,bodyB=-dirSlide*slip,spin=c.yaw*dirSlide;
    if(d.stage===1&&pos>=tr.start)d.stage=2;
    if((d.stage===1||d.stage===2)&&((hold?(airborne||offset>1.7||Math.abs(err)>.58||Math.abs(slip)>.57||poorGrip||v<3):unsafe)||rem<(hold?-3:clamp(v*.45,2.5,6))||localK*dirSlide<-.015||v>17.8)){
     d.stage=3;d.exit=s.time;d.exitGas=Math.min(.48,c.throttle);d.until=0;
    }
    if(d.stage===3&&(s.time-d.exit>.85||hp&&turn!==d.last&&turn.start-pos<v*.65)){d.stage=0;d.turn=null;d.cool=s.time+(hp?0:.1)}
    active=d.stage===1||d.stage===2;
    const target=active?clamp(.28+tr.peak*.7,.22,.36)*clamp((19-v)/7,.5,1)*blend((age+.12)/.35)*blend(rem/Math.max(3,v*.74)):0;
    d.goal=approach(d.goal,target,tau*(active?.98:.60));
    const aimSlip= -dirSlide*Math.max(0,d.goal-Math.max(0,spin)*lr/Math.max(4,v));
    const yawGoal=clamp(v*curv+2.2*(slip-aimSlip),-1.35,1.35);
    let angle=Math.atan(wheelbase*curv)+slip*.85+clamp((yawGoal-c.yaw)*.22,-.22,.22);
    const lead=active?clamp((d.goal-rearB)*.09,-.065,.04):0;
    angle+=dirSlide*lead;
    steer=clamp(angle/autoSteerLock(c),-1,1);
    const e=desired-v;
    throttle=clamp(.14+e*.31,0,1);brake=clamp((-e-.24)*.32,0,.95);
    if(active&&!hold){
     const predicted=rearB+.075*(spin-v*dirSlide*refK);
     const room=offset<.8&&Math.abs(err)<.24&&bodyB<.19&&spin<1.28&&rearB<.34;
     if(room&&s.time>d.next&&predicted<d.goal-.045&&v>6.2&&e<1.1&&e>-2.4&&brake<.66&&
        (c.clutch<.35||d.pulses>0&&rearB>.08)&&s.shiftGear==null&&rem>v*.74&&(dirSlide*c.steer>.038||rearB>.08)){
      d.until=s.time+clamp(.82-v*.012,.55,.75);d.next=d.until+.14;d.pulses++;
     }
     if(room&&s.time<d.until&&predicted<d.goal+.025&&v>4.6){
      rearBrake=driftClutch=true;throttle=0;brake=clamp(brake, d.stage===1&&e<.5?.12:0,.22);
     }else{
      d.until=0;
      if(e>-.35&&bodyB<.20)throttle=Math.max(throttle,clamp(.30+e*.16,0,.56));
     }
    }
    if(hold&&active){
     const fade=blend((age+.12)/.60)*blend((rem+3.8)/5);
     // Aim for about 15–18 degrees of body slip, tapering into the exit.
     const goal=(.27+.045*clamp(k/.14,0,1))*fade;
     const rot=clamp(v*curv,-1.6,1.6);
     const yaw=clamp(rot+5*(slip+dirSlide*goal),-2.1,2.1);
     s.hairpinAid={rot,yaw,weight:blend((age+.06)/.25)*blend((rem+3.8)/3)};
     const front=Math.atan2(c.u+c.yaw*lf,Math.max(2,c.v));
     steer=clamp((front+clamp(rot*v*.010+.10*(yaw-c.yaw),-.14,.14))/autoSteerLock(c),-1,1);
     rearBrake=driftClutch=false;
     const targetV=clamp(q[4]+.35,5.1,11);
     throttle=clamp(.55+.36*(targetV-v)+.04*(3-(c.wr*radius-c.v)),0,1);
     brake=clamp((v-targetV-.20)*.32,0,.55);
     if(brake>.1)throttle=0;
     if(age<.20&&v>6.5){rearBrake=driftClutch=true;throttle=0}
    }
    if(d.stage===3){
     const ramp=blend((s.time-d.exit)/.9);
     throttle=Math.min(throttle,d.exitGas+.18+.82*ramp);
    }
    if(hold&&active){d.gas=throttle}else{
    if(Math.abs(slip)>.22)throttle*=clamp(1-(Math.abs(slip)-.22)*4,0,1);
    if(rearB>.135&&offset<1.15&&Math.abs(err)<.34)brake=Math.min(brake,.07);
    if(((offset>1.8||Math.abs(err)>.72)&&v>3.8)||airborne){throttle=0;brake=Math.max(brake,.55);rearBrake=false;}
    if(brake>.08&&!rearBrake)throttle=0;
    d.gas=throttle<=0?0:approach(d.gas,throttle,tau*(throttle>d.gas?1.32:2.4));
    throttle=d.gas;
    }
   }else{
    // Shallow controlled drift, scaled down at higher speed.
    // Only request a new rear-wheel breakaway before significant line error develops.
    const aligned=offset<.85&&Math.abs(err)<.24&&!airborne;
    const phase=localK*refK>0&&Math.abs(localK)>.017;
    const aimSlip=phase&&aligned&&v>4? -sign*clamp(.055+(k-.02)*.95,.055,.22)*clamp((19-v)/9,.25,1):0;
    const yawGoal=clamp(v*curv+2.2*(slip-aimSlip),-1.35,1.35);
    const angle=Math.atan(wheelbase*curv)+slip*.85+clamp((yawGoal-c.yaw)*.22,-.22,.22);
    steer=clamp(angle/autoSteerLock(c),-1,1);
    const e=desired-v;
    throttle=clamp(.12+e*.27,0,1);brake=clamp((-e-.24)*.32,0,.95);
    if(Math.abs(slip)>.29)throttle*=clamp(1-(Math.abs(slip)-.29)*3,0,1);
    const kickAllowed=phase&&aligned&&k>.026&&v>4.5&&v<15.5&&Math.abs(slip)<.18&&brake<.05&&v<=desired+.5&&c.clutch<.25&&s.shiftGear==null;
    if(kickAllowed&&Math.abs(slip)<.065&&s.time>(s.nextKick||0)){
     s.kickUntil=s.time+clamp(.105-v*.004,.045,.085);s.nextKick=s.time+1.7;
    }
    if(kickAllowed&&s.time<(s.kickUntil||0)){rearBrake=true;driftClutch=true;throttle=0;}
    if(offset>1.8||Math.abs(err)>.72||airborne){throttle=0;brake=Math.max(brake,.55);rearBrake=false;}
    if(brake>.08){throttle=0;rearBrake=false;}
   }
   // Use engine RPM and wheel speed, allowing third and higher gears on straights.
   gear=Math.max(1,c.gear);
   const rpm=Math.abs(c.omega*radToRPM),wheel=Math.max(0,v)/radius;
   if(!rearBrake&&Math.abs(slip)<.18&&!airborne&&(!active||v<5||rpm>6600||rpm<1450)){
    if(gear<5&&rpm>4800&&wheel*ratio[gear+1]*finalDrive*radToRPM>2400&&desired>=v-.6)gear++;
    else if(gear>1&&rpm<2100&&desired>v+.6&&wheel*ratio[gear-1]*finalDrive*radToRPM<4700)gear--;
    else if(v<2.5)gear=1;
   }
   if(s.route.hairpin&&q[7]<s.lowUntil&&v<13)gear=1;
  }else if(!deep){
   const drift=s.route.style==='drift_attack', k=Math.abs(refK), sign=Math.sign(refK);
   const offset=Math.sqrt(bd), safe=offset<.85&&Math.abs(err)<.22&&v>3.5&&v<7&&k>.045&&Math.abs(slip)<.22;
   const goal=drift&&safe?-sign*clamp((k-.035)*1.4,0,.20):0;
   const front=Math.atan2(c.u+c.yaw*lf,Math.max(1,c.v));
   const yawGoal=clamp(v*curv+1.6*(slip-goal),-1.1,1.1);
   steer=clamp((Math.atan(wheelbase*curv)+slip*.75+clamp((yawGoal-c.yaw)*.18,-.18,.18))/autoSteerLock(c),-1,1);
   desired*=clamp(1-offset*.22,.35,1);
   if(Math.abs(err)>.45||Math.abs(slip)>.22)desired=Math.min(desired,2.5);
   const e=desired-v;throttle=clamp(e*.32,0,.65);brake=clamp(-e*.40,0,.95);
   if(drift&&safe&&Math.abs(slip)<.06&&v<=desired+.2&&s.time>(s.nextKick||0)){s.kickUntil=s.time+.07;s.nextKick=s.time+3;}
   if(drift&&safe&&s.time<(s.kickUntil||0)){rearBrake=true;driftClutch=true;throttle=0;}
   if(offset>1.8||Math.abs(err)>.8){throttle=0;brake=Math.max(brake,.65);rearBrake=false;}
   if(brake>.08){throttle=0;rearBrake=false;}
   gear=autoGear(c,v,desired);
  }
  // Latch the requested gear until shift completion; clutch engagement is physical.
  if(s.shiftGear==null&&gear!==c.gear&&c.clutch<.24&&s.time>(s.shiftCooldown||0))s.shiftGear=gear>c.gear?Math.min(gear,Math.max(1,c.gear+1)):gear;
  if(s.shiftGear!=null&&c.gear===s.shiftGear){s.shiftGear=null;s.shiftCooldown=s.time+.65;}
  let clutch=0;
  if(s.shiftGear!=null){clutch=1;throttle=0;if(c.clutch>.82)c.gear=s.shiftGear;}
  else if(driftClutch){clutch=1;}
  else if(v<4){const rpm=c.omega*radToRPM;clutch=clamp(.72-v*.17+(1600-rpm)/3000,.05,.94);if(deep||brake<.08)throttle=Math.max(throttle,.42);}
  if(!c.running&&c.engineDamage<1&&v<2){c.running=true;c.ignitionOff=false;c.omega=1100*rpmToRad;c.stallTime=0;clutch=1;}
  if(!b.grip&&Math.abs(slip)>b.slipMax&&s.drive==='FWD'&&brake<.15)throttle=Math.min(.45,throttle+.10);
  if(s.stopping){throttle=0;brake=.85;clutch=1;if(v<.35){c.gear=0;autoEnd(s.stopping);c.parking=true;return;}}
  s.cmd={clutch,throttle,brake,steer:s.stopping&&deep?0:steer,rearBrake:!s.stopping&&rearBrake};
 }
 const q=s.cmd;if(!q)return;c.parking=!!q.rearBrake;
 // Virtual manual pedal inputs: release Enter to reduce a pedal, press to increase,
 // then capture the actual pedal position with Enter. No direct analog assignment.
 c.clutch=approach(c.clutch,q.clutch>=.5?1:0,dt/(q.clutch>=.5?.13:release));
 const pedals=[['Space','brake',.18,.16],['ShiftRight','throttle',.72,.32]];
 const wants=pedals.map(([k,n])=>clamp(q[n],0,1));
 const adjust=pedals.some(([k,n],i)=>Math.abs(c[n]-wants[i])>.035);
 if(adjust){keys.delete('Enter');pedalHold.brake=pedalHold.throttle=null;}
 for(let i=0;i<pedals.length;i++){const [k,n,up,down]=pedals[i];if(adjust&&c[n]<wants[i]-.015)keys.add(k);else keys.delete(k);c[n]=approach(c[n],pedalHold[n]??(held(k)?1:0),dt/(held(k)?up:down));}
 if(pedals.every(([k,n],i)=>Math.abs(c[n]-wants[i])<=.035)&&!held('Enter')){for(const [k,n] of pedals)if(c[n]>.005)keys.add(k);keys.add('Enter');enterAction();for(const [k] of pedals)keys.delete(k);}
 // Match the configured manual H/L and J/K steering rates; no instant reversal.
 const delta=q.steer-c.steer,rate=fast&&s.slide&&(s.slide.stage||s.time<s.slide.recoverUntil)?(Math.abs(delta)<.065?steerRate:Math.max(steerRate,rapidSteerRate)):Math.abs(delta)<.12?fineSteerRate:steerRate;
 c.steer=approach(c.steer,q.steer,dt*rate);
}
function autoStep(dt){
 const s=autoSession;if(!s)return false;
 if(car!==s.car||mode!==s.mode||vehicle!==s.vehicle||garageConfig!==s.setup||!autoIdentity(s.data,autoFile())){autoEnd('車両またはコースが変更された',false);return false;}
 autoPhysics(dt,s);return false;
}
function autoStartRun(){
 const a=autoSelection,r=autoAvailable(a).find(r=>r.id===$('autoList').value);
 if(!r||a.car!==car||!autoNear(r)||Math.hypot(car.v,car.u)>.3||!autoIdentity(a.data,autoFile())){autoRefresh();return;}
 if(vehicle.truck||vehicle.semi){$('autoInfo').textContent='この練習は普通車・軽自動車用だよ';return;}
 if(settingsPaused)showDrive();if(garagePaused||mapLoading)return;const q=r.frames[0];
 if(!r.frames.every(f=>f[1]>=courses[mode].bounds.minX&&f[1]<=courses[mode].bounds.maxX&&f[2]>=courses[mode].bounds.minY&&f[2]<=courses[mode].bounds.maxY)){$('autoInfo').textContent='経路がコース範囲外';return;}
 clearControls();parkBody(car);
 // Initialize only once at the search entrance. All subsequent position,
 // yaw, engine RPM, slip and tyre marks are computed by the original physics.
 Object.assign(car,{x:q[1],y:q[2],h:0,a:q[3],parking:false,running:true,ignitionOff:false,omega:1500*rpmToRad,clutch:1,gear:1,dist:0,stallTime:0});
 const drive=autoDriveKind();
 const originalSetup=garageConfig;
 garageConfig=garageValidate(r.garage,drive);garagePhysics(garageConfig);
 autoSession={car,mode,vehicle,originalSetup,setup:garageConfig,data:a.data,route:r,drive,policy:autoPolicy(drive,r.style),time:0,i:0,controlClock:1,turnPhase:0,shiftGear:null};
 viewMode='chase';viewFlight=null;rearView=false;resetRenderAfterJump();syncView();autoDialog.close();autoUI('自動運転（物理演算）');
 say('自動運転開始：'+r.name);last=performance.now();accumulator=0;
}
entryButton.onclick=()=>{
 if(autoSession||mapLoading)return;
 const index=currentEntries();
 autoSelection=index?.data?selectHere(index.data):null;
 if(!autoSelection){entryVisible(false);return;}
 if(Math.hypot(car.v,car.u)>.3){say('入口付近で停車してから選んでね',true);return;}
 autoRefresh();if(!autoDialog.open)autoDialog.showModal();
};
$('autoManage').onclick=()=>{
 if(mapLoading||autoSession)return;
 autoSelection=null;autoRefresh();
 $('autoInfo').textContent=autoFile()?'走行データを読み込むか、対応する入口へ移動してね':'先に対応するMTMAPを読み込んでね';
 if(!autoDialog.open)autoDialog.showModal();
};
$('autoClose').onclick=()=>autoDialog.close();
const gripGo=document.createElement('button');
gripGo.textContent='全国版自動運転の入口へ移動';
$('autoLoadLocal').after(gripGo);
gripGo.onclick=async()=>{
 const d=courses[mode],file=autoFile(d);
 try{
  const data=await autoLoad(file);
  if(d!==courses[mode]||!autoDialog.open)return;
  const r=data?.routes.find(r=>['grip_attack','drift_attack'].includes(r.style)&&r.drive===autoDriveKind());
  if(!r||!d?.jp)throw Error('全国版と対応する駆動方式のJSONが必要');
  if(Math.hypot(car.v,car.u)>.3)throw Error('停車してね');
  autoDialog.close();if(settingsPaused)showDrive();
  if(!await jpMove(d,jpWorld(...r.frameOrigin),true,5/3000))throw Error('入口への移動失敗');
  if(!autoIdentity(data,autoFile()))return;
  autoSelection=selectHere(data);nextEntryCheck=0;syncEntry(performance.now());
  if(!autoSelection)throw Error('入口から15m未満の位置で停車してね');
  autoRefresh();if(!autoDialog.open)autoDialog.showModal();
 }catch(e){if(!autoDialog.open)autoDialog.showModal();$('autoInfo').textContent=e.message;}
};
$('autoStart').onclick=autoStartRun;
$('autoList').onchange=()=>{const r=autoAvailable(autoSelection).find(r=>r.id===$('autoList').value);autoModeDetails(r);$('autoStart').disabled=!r||!autoNear(r);};
$('autoStop').onclick=()=>autoEnd('中止');
$('autoLoadLocal').onclick=()=>$('autoLocalFile').click();
$('autoLocalFile').onchange=async e=>{
 const f=e.target.files[0],file=autoFile();e.target.value='';if(!f)return;
 try{
  if(!file)throw Error('先に対応するMTMAPを読み込んでね');
  if(f.size>16000000)throw Error('ファイル容量が大きすぎる');
  const local=autoValidate(JSON.parse(await f.text()),file);
  if(!autoIdentity(local,autoFile()))throw Error('コースが変更されたよ');
  autoLocal=local;invalidateEntries(true);syncEntry(performance.now());
  autoSelection=selectHere(local);autoRefresh();
  if(!autoSelection)$('autoInfo').textContent='読み込み完了　検索で対応する入口へ移動してね';
 }catch(err){$('autoInfo').textContent=err.message;}
};
autoDialog.addEventListener('close',()=>{last=performance.now();accumulator=0;clearControls();});
document.addEventListener('pointerdown',e=>{if(autoSession&&e.target.closest?.('[data-key],[data-gear],#start,#parking,#pickVehicle'))autoEnd('手動操作へ');},true);


return {syncEntry,invalidateEntries,autoReset,autoStep,autoSteerLock,autoEnd,autoTelemetry,autoAfterDestination,autoFile,autoLoad,autoMatches,autoIdentity,applyAutoForces:hairpinAssist};
}
