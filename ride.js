import * as THREE from 'three';
import { makeRider } from './rider.js';
import { enableLocalMusic } from './local_music.js';
import { makeMeadow, groundHeight, roadCenter, bridgeWeight } from './meadow.js';
import { makeVista } from './vista.js';
import { makeSky, makeValleyMist, makeParticles, crosswindAt } from './atmosphere.js';
import { makeSlipstreams } from './slipstreams.js';

const $ = id => document.getElementById(id);
const defaultYaw = -.16, defaultPitch = .112;
const openingSpeed = 18;
const clamp = THREE.MathUtils.clamp;
const damp = THREE.MathUtils.damp;
const colors = ['zenith','horizon','underside','tops','sunColor','sunLight','ambient','bounce','pollen','fog'];
const presets = [
  {palette:['#427fc0','#cbdeea','#394c65','#fff9e9','#ffefd0','#ffe4b9','#c4d6ee','#766a59','#fff1ca','#b5c6d2'],
    direction:[-.65,.50,-.53], direct:2.73, fill:1.16, fogDensity:.0044, cover:.005, mist:.40, night:0,rain:0},
  {palette:['#94829c','#ee9e75','#805d67','#ffcea0','#ffd09a','#ffad73','#c6aec4','#735a62','#ffe0a3','#d29782'],
    direction:[-.36,.29,-.89], direct:1.96, fill:1.03, fogDensity:.0064, cover:.018, mist:.53, night:0,rain:0},
  {palette:['#3c5265','#82909a','#34424f','#9cabb4','#b7c8d0','#bac7ce','#a8bcc9','#565b58','#d3dfed','#84939d'],
    direction:[-.4,.39,-.82], direct:.53, fill:.76, fogDensity:.009, cover:.115, mist:.67, night:0,rain:1},
  {palette:['#111c37','#475576','#222b41','#737f9f','#eef3ff','#bdcffc','#6a80ac','#363645','#d4d3af','#485472'],
    direction:[-.28,.47,-.84], direct:.46, fill:.45, fogDensity:.0071, cover:-.012, mist:.35, night:1,rain:0}
];
for(const p of presets) {
  colors.forEach((k,i)=>{p[k]=new THREE.Color(p.palette[i]);});
  p.direction=new THREE.Vector3(...p.direction).normalize();
}

async function start() {
  const canvas=$('world');
  const mobile=matchMedia('(pointer:coarse)').matches || Math.min(innerWidth,innerHeight)<500;
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const renderer=new THREE.WebGLRenderer({canvas,alpha:false,antialias:false,powerPreference:'high-performance'});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera(48,1,.08,1200);
  const hemi=new THREE.HemisphereLight(0xffffff,0xffffff), sun=new THREE.DirectionalLight();
  sun.castShadow=true;
  sun.shadow.mapSize.set(mobile?512:1024,mobile?512:1024);
  Object.assign(sun.shadow.camera,{left:-5,right:5,top:5,bottom:-5,near:1,far:65});
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias=-.0004; sun.shadow.normalBias=.018;
  scene.add(hemi,sun,sun.target);

  const loader=new THREE.TextureLoader();
  const maps=Object.fromEntries(await Promise.all(Object.entries(__PASS_PHOTOS__).map(async ([key,url])=>{
    const map=await loader.loadAsync(url);
    map.colorSpace=key==='rock_normal'?THREE.NoColorSpace:THREE.SRGBColorSpace;
    map.wrapS=THREE.RepeatWrapping;
    if(!key.startsWith('sky_')){map.wrapT=THREE.RepeatWrapping;map.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());}
    return [key,map];
  })));
  const sky=makeSky(mobile,maps);
  const meadow=makeMeadow({mobile,trackPhoto:maps.track,turfPhoto:maps.turf});
  const vista=makeVista({rockPhoto:maps.rock,rockNormal:maps.rock_normal}), rider=await makeRider(reduced);
  // Prefilter a small copy of the sky for curved reflections on lacquer and chrome.
  const skySample=document.createElement('canvas');
  skySample.width=512;skySample.height=256;
  skySample.getContext('2d').drawImage(maps.sky_day.image,0,0,512,256);
  const reflectionSky=new THREE.CanvasTexture(skySample);
  reflectionSky.colorSpace=THREE.SRGBColorSpace;reflectionSky.mapping=THREE.EquirectangularReflectionMapping;
  const reflections=new THREE.PMREMGenerator(renderer);
  scene.environment=reflections.fromEquirectangular(reflectionSky).texture;
  reflections.dispose();reflectionSky.dispose();
  const mist=makeValleyMist(sky.field), dust=makeParticles(mobile);
  const airflow=makeSlipstreams(mobile);
  scene.background=sky.background;
  scene.fog=new THREE.FogExp2(0xb6c5cb,.0048);
  vista.add(mist.group);
  scene.add(meadow.group,vista,rider.group,dust.mesh,airflow.mesh);
  const shadow=new THREE.Mesh(new THREE.PlaneGeometry(1.12,2.75),new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms:{strength:{value:.32}},
    vertexShader:'varying vec2 pos; void main(){pos=uv*2.-1.; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:'varying vec2 pos; uniform float strength; void main(){float a=exp(-3.4*dot(pos,pos))*(1.-smoothstep(.72,1.,length(pos))); gl_FragColor=vec4(.012,.013,.014,a*strength);}'
  }));
  shadow.renderOrder=1; scene.add(shadow);
  const headlight=new THREE.SpotLight(0xffefcf,0,32,.34,.72,1.65);
  headlight.position.set(0,.86,-.86); headlight.target.position.set(0,.06,-9.6);
  rider.group.add(headlight,headlight.target);

  const buffer=new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,samples:mobile?0:2});
  buffer.depthTexture=new THREE.DepthTexture(1,1,THREE.UnsignedIntType);
  const post=new THREE.Scene(), flat=new THREE.Camera();
  const finish=new THREE.ShaderMaterial({
    uniforms:{picture:{value:buffer.texture},depthMap:{value:buffer.depthTexture},center:{value:new THREE.Vector2()},
      aspect:{value:1},curve:{value:0},inverseVP:{value:new THREE.Matrix4()},previousVP:{value:new THREE.Matrix4()},
      bike:{value:new THREE.Vector3()},bikeInverse:{value:new THREE.Matrix4()},shutterTravel:{value:0},cloudField:{value:sky.field},
      weatherTime:{value:0},sunDirection:{value:new THREE.Vector3()},shadowAmount:{value:1},film:{value:1}},
    depthTest:false,depthWrite:false,
    vertexShader:'varying vec2 screen; void main(){screen=uv; gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:`uniform sampler2D picture,depthMap; uniform vec2 center; uniform float aspect,curve,shutterTravel;
      uniform mat4 inverseVP,previousVP,bikeInverse; uniform vec3 bike,sunDirection;
      uniform highp sampler3D cloudField; uniform float weatherTime,shadowAmount,film;
      varying vec2 screen;
      bool onBike(vec3 world){
        vec3 p=(bikeInverse*vec4(world,1.)).xyz;
        return abs(p.x)<.49 && abs(p.z)<1.29 && p.y>.018 && p.y<1.92;
      }
      void main(){
        vec2 d=screen-center, scale=vec2(aspect,1.);
        vec2 corner=max(center,1.-center)*scale;
        float r2=dot(d*scale,d*scale)/dot(corner,corner);
        vec2 uv=center+d*(1.+curve*r2)/(1.+curve);
        vec3 sceneColor=texture2D(picture,uv).rgb;
        float depth=texture2D(depthMap,uv).r;
        vec4 wp=inverseVP*vec4(uv*2.-1.,depth*2.-1.,1.);
        vec3 world=wp.xyz/wp.w, local=world-bike;
        if(depth<.998 && !onBike(world) && shutterTravel>0.){
          vec4 prev=previousVP*vec4(world-vec3(0.,0.,shutterTravel),1.);
          vec2 motion=(uv-(prev.xy/prev.w*.5+.5));
          motion *= min(1.,.026/max(.0001,length(motion)));
          vec3 sum=sceneColor; float weight=1.;
          for(int i=1;i<=6;i++){
            vec2 tap=clamp(uv-motion*float(i)/6.,vec2(0.),vec2(1.));
            float tapDepth=texture2D(depthMap,tap).r;
            float accept=1.-smoothstep(.001,.006,abs(tapDepth-depth));
            if(dot(local,local)<16.){
              vec4 pos=inverseVP*vec4(tap*2.-1.,tapDepth*2.-1.,1.);
              if(onBike(pos.xyz/pos.w))accept=0.;
            }
            sum+=texture2D(picture,tap).rgb*accept; weight+=accept;
          }
          sceneColor=sum/weight;
        }
        if(depth<.99975){
          vec2 shadowPos=world.xz+sunDirection.xz*(65.-world.y)/max(.20,sunDirection.y)+vec2(weatherTime*.85,weatherTime*.24);
          float field=texture(cloudField,vec3(shadowPos*.0037,.53)).r;
          float sunlit=smoothstep(.37,.61,field);
          vec3 daylight=mix(vec3(.65,.71,.81),vec3(1.20,1.16,1.07),sunlit);
          sceneColor*=mix(vec3(1.),daylight,shadowAmount*(1.-smoothstep(75.,235.,length(local))));
        }
        sceneColor *= 1.-.17*smoothstep(.29,1.15,length((screen-.5)*1.56));
        gl_FragColor=vec4(sceneColor,1.);
        #include <colorspace_fragment>
        vec3 color=clamp(gl_FragColor.rgb,0.,1.);
        float luma=dot(color,vec3(.2126,.7152,.0722));
        color=mix(color,smoothstep(vec3(0.),vec3(1.),color),.23*film);
        color+=vec3(-.017,-.004,.024)*(1.-smoothstep(.06,.43,luma))*film;
        color+=vec3(.018,.007,-.014)*smoothstep(.48,.90,luma)*film;
        gl_FragColor.rgb=clamp(color,0.,1.);
      }`
  });
  post.add(new THREE.Mesh(new THREE.PlaneGeometry(2,2),finish),airflow.streaks);
  const state={distance:0,time:0,speed:openingSpeed,paused:false,manualView:false,
    width:0,widthGoal:0,yaw:defaultYaw,yawGoal:defaultYaw,pitch:defaultPitch,pitchGoal:defaultPitch,steer:0,lane:0,
    director:1,bank:0};
  const atmosphere={...presets[0],direction:presets[0].direction.clone()};
  for(const key of colors) atmosphere[key]=presets[0][key].clone();
  const scalars=['direct','fill','fogDensity','cover','mist','night','rain'];
  const held=new Set(), pointers=new Map();
  let pinch=0;
  const anchor=new THREE.Vector3(), offset=new THREE.Vector3(), prevVP=new THREE.Matrix4();
  const dimensions=new THREE.Vector2();
  let renderScale=1, frameAverage=1/60, slowFrames=0, densityLimit=mobile?1.3:1.55;

  function resize() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    const ratio=Math.min(devicePixelRatio,densityLimit,Math.sqrt((mobile?1000000:2650000)/(w*h)))*renderScale;
    renderer.setPixelRatio(ratio); renderer.setSize(w,h,false);
    renderer.getDrawingBufferSize(dimensions);
    camera.aspect=w/h; finish.uniforms.aspect.value=w/h;
    buffer.setSize(dimensions.x,dimensions.y); sky.resize(dimensions.x,dimensions.y);
    dust.uniforms.viewSize.value.copy(dimensions);
  }
  addEventListener('resize',resize);
  resize();

  function resetView() {
    state.yawGoal=defaultYaw; state.pitchGoal=defaultPitch; state.widthGoal=0; state.manualView=false;
  }
  function takeCamera() {
    if(!state.manualView){
      state.yawGoal=state.yaw; state.manualView=true;
    }
  }
  function autoYaw() {return reduced?0:.43*Math.sin(state.time*.24)-.08*Math.cos(state.time*.14);}
  let tap=null, lastTapTime=-1000, tapTimer=0, pausedAutoYaw=null;
  const setMusicTravel=enableLocalMusic();
  function toggleTravel(){
    state.paused=!state.paused;
    setMusicTravel(!state.paused);
    pausedAutoYaw=state.paused&&!state.manualView?state.yaw:null;
  }
  canvas.addEventListener('pointerdown',e=>{
    if(e.button!==0)return;
    canvas.focus({preventScroll:true});
    tap=pointers.size===0?{id:e.pointerId,x:e.clientX,y:e.clientY}:null;
    canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId,[e.clientX,e.clientY]);
    pinch=0;
  });
  canvas.addEventListener('pointermove',e=>{
    const last=pointers.get(e.pointerId);
    if(!last)return;
    pointers.set(e.pointerId,[e.clientX,e.clientY]);
    if(tap && Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>5)tap=null;
    if(pointers.size===2) {
      const [a,b]=pointers.values(), span=Math.hypot(b[0]-a[0],b[1]-a[1]);
      if(pinch>0)state.widthGoal=clamp(state.widthGoal+(pinch-span)*.005,0,1);
      pinch=span;
    } else if(pointers.size===1 && !tap) {
      takeCamera();
      state.yawGoal-=(e.clientX-last[0])*.006;
      state.pitchGoal=clamp(state.pitchGoal+(e.clientY-last[1])*.003,-.01,.85);
    }
  });
  canvas.addEventListener('lostpointercapture',e=>{pointers.delete(e.pointerId);pinch=0;});
  canvas.addEventListener('pointerup',e=>{
    if(tap?.id!==e.pointerId)return;
    tap=null;
    const now=performance.now();
    clearTimeout(tapTimer);
    if(now-lastTapTime<320) {lastTapTime=-1000;resetView();}
    else {lastTapTime=now;tapTimer=setTimeout(toggleTravel,320);}
  });
  canvas.addEventListener('pointercancel',()=>{tap=null;});
  canvas.addEventListener('wheel',e=>{
    if(e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return;
    e.preventDefault();
    const factor=e.deltaMode===1?16:e.deltaMode===2?canvas.clientHeight:1;
    state.widthGoal=clamp(state.widthGoal+e.deltaY*factor*.00145,0,1);
  },{passive:false});
  addEventListener('keydown',e=>{
    if(e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.code==='Space' && e.target.closest?.('#music-controls'))return;
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','KeyA','KeyD','KeyW','Space','Home','Equal','Minus','NumpadAdd','NumpadSubtract'].includes(e.code))return;
    e.preventDefault(); held.add(e.code);
    if(e.code==='Space'&&!e.repeat)toggleTravel();
    if(e.code==='Home')resetView();
    if(['Minus','NumpadSubtract','Equal','NumpadAdd'].includes(e.code))
      state.widthGoal=clamp(state.widthGoal+(['Minus','NumpadSubtract'].includes(e.code) ? .16 : -.16),0,1);
  });
  addEventListener('keyup',e=>held.delete(e.code));
  addEventListener('blur',()=>held.clear());
  // Hold each sky long enough to recognize it. The last key meets the first at dawn.
  const weatherKeys=[[0,0],[11,0],[18,1],[21,1],[27,2],[31,2],[38,3],[43,3],[50,1],[56,0]];
  function lightScene() {
    const t=state.time%56;
    const i=weatherKeys.findIndex(([end])=>end>t);
    const [fromTime,fromIndex]=weatherKeys[i-1], [toTime,toIndex]=weatherKeys[i];
    const blend=THREE.MathUtils.smoothstep(t,fromTime,toTime);
    const from=presets[fromIndex], to=presets[toIndex];
    sky.uniforms.weights.value.set(0,0,0,0).setComponent(fromIndex,1-blend);
    sky.uniforms.weights.value.setComponent(toIndex,sky.uniforms.weights.value.getComponent(toIndex)+blend);
    for(const key of colors) atmosphere[key].lerpColors(from[key],to[key],blend);
    for(const key of scalars) atmosphere[key]=THREE.MathUtils.lerp(from[key],to[key],blend);
    atmosphere.direction.lerpVectors(from.direction,to.direction,blend).normalize();
    for(const k of ['zenith','horizon','underside','tops','sunColor']) sky.uniforms[k].value.copy(atmosphere[k]);
    for(const k of ['cover','night'])sky.uniforms[k].value=atmosphere[k];
    sky.uniforms.sunDir.value.copy(atmosphere.direction);
    sun.color.copy(atmosphere.sunLight); sun.intensity=atmosphere.direct;
    sun.target.position.copy(rider.group.position);
    sun.position.copy(sun.target.position).addScaledVector(atmosphere.direction,32);
    hemi.color.copy(atmosphere.ambient); hemi.groundColor.copy(atmosphere.bounce); hemi.intensity=atmosphere.fill;
    scene.environmentIntensity=.40*atmosphere.fill;
    headlight.intensity=atmosphere.night*14.+atmosphere.rain*3.;
    scene.fog.color.copy(atmosphere.fog); scene.fog.density=atmosphere.fogDensity;
    mist.uniforms.tint.value.copy(atmosphere.horizon); mist.uniforms.amount.value=atmosphere.mist;
    mist.uniforms.clock.value=state.time;
    dust.uniforms.warmth.value.copy(atmosphere.pollen);
    dust.uniforms.sunDir.value.copy(atmosphere.direction);
    dust.uniforms.rain.value=atmosphere.rain; dust.uniforms.night.value=atmosphere.night;
    vista.userData.setNight?.(atmosphere.night);
    vista.userData.updateWater?.(state.time,atmosphere.direction,atmosphere.rain,atmosphere.night);
  }
  function pose(dt) {
    const orbit=(+held.has('ArrowRight'))-(+held.has('ArrowLeft'));
    if(orbit||held.has('ArrowUp')||held.has('ArrowDown'))takeCamera();
    const station=state.distance%320;
    const ease=(a,b)=>THREE.MathUtils.smoothstep(station,a,b);
    const rush=THREE.MathUtils.smoothstep(state.speed,21,31);
    const enter=ease(70,93)*(1-ease(131,152));
    const side=ease(88,111)*(1-ease(121,145))*(1-.80*rush);
    const reveal=ease(126,157)*(1-ease(170,201))*(1-.87*rush);
    state.director=damp(state.director,state.manualView||reduced?0:1,5,dt);
    if(!state.manualView){
      const follow=THREE.MathUtils.lerp(defaultYaw+autoYaw()*(1-.68*rush),.22,
        rush*sky.uniforms.weights.value.y);
      const orbitOnBridge=THREE.MathUtils.lerp(follow,-1.03,side);
      state.yawGoal=pausedAutoYaw ?? (reduced?defaultYaw:THREE.MathUtils.lerp(orbitOnBridge,.69,reveal));
    }
    state.yawGoal+=orbit*dt*1.35;
    state.pitchGoal=clamp(state.pitchGoal+((+held.has('ArrowUp'))-(+held.has('ArrowDown')))*dt*.68,-.01,.85);
    for(const k of ['yaw','pitch','width']) state[k]=damp(state[k],state[k+'Goal'],10,dt);
    anchor.copy(rider.group.position); anchor.y+=.91;
    const spread=1+.72*state.width, curve=.30*state.width*state.width;
    const portrait=camera.aspect<.93;
    const radius=((portrait?8.05:7.25)+state.director*(-1.8*enter+6.6*reveal-1.65*rush*(1-enter)))/spread;
    const pitch=state.pitch+state.director*(-.13*enter+.32*reveal-.10*rush*(1-enter));
    const yaw=state.yaw+rider.group.rotation.y*(.40+.42*enter);
    offset.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    camera.position.copy(anchor).addScaledVector(offset,radius);
    const floor=groundHeight(camera.position.x,camera.position.z,state.distance);
    camera.position.y=Math.max(camera.position.y,floor+.36,rider.group.position.y+enter*.85);
    camera.up.set(0,1,0);camera.lookAt(anchor);
    camera.rotateZ(state.director*state.bank*.29);
    const focalAngle=(portrait?53:49)+state.director*(11*enter+3.5*reveal+10*rush*(1-.60*enter));
    const tangent=Math.tan(THREE.MathUtils.degToRad(focalAngle)*.5);
    camera.fov=THREE.MathUtils.radToDeg(2*Math.atan(tangent*spread*(1+curve)));
    camera.updateProjectionMatrix();
    const cx=portrait ? .535 : .61;
    const cy=portrait ? .365 : .29;
    camera.projectionMatrix.elements[8]=1-2*cx;
    camera.projectionMatrix.elements[9]=1-2*cy;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
    finish.uniforms.center.value.set(cx,cy); finish.uniforms.curve.value=curve;
  }
  function frame(dt) {
    const step=state.paused?0:dt;
    const manual=(+held.has('KeyD'))-(+held.has('KeyA'));
    const onBridge=bridgeWeight(state.distance);
    // The first crest releases the throttle. Later laps carry that pace onto the plains.
    const descent=THREE.MathUtils.smoothstep(state.distance,144,268);
    const cruise=THREE.MathUtils.lerp(openingSpeed+2.4*onBridge,31-3.1*onBridge,descent);
    state.speed=damp(state.speed,held.has('KeyW')?cruise+6.5:cruise,1.55,step);
    state.steer=damp(state.steer,manual,5.5,step);
    state.lane=clamp(state.lane+state.steer*step*2.1,-1.27,1.27);
    state.time+=step;state.distance+=state.speed*step;
    const d=state.distance, x=roadCenter(0,d)+state.lane;
    const front=groundHeight(x,-.81,d), rear=groundHeight(x,.758,d);
    rider.group.position.set(x,rear+(front-rear)*.758/1.568,0);
    rider.group.rotation.y=-Math.atan2(roadCenter(-1.8,d)-roadCenter(1.8,d),3.6)-state.steer*.065;
    rider.group.rotation.x=Math.atan2(front-rear,1.568);
    const bend=(roadCenter(-3,d)+roadCenter(3,d)-2*roadCenter(0,d))/9;
    const lean=-Math.atan(bend*state.speed*state.speed/9.81)*.73;
    state.bank=damp(state.bank,clamp(lean,-.36,.36),4.7,step);
    // Lean the body around the tire contact line as cornering load builds.
    rider.group.rotation.z=state.bank;
    rider.group.updateMatrixWorld();
    shadow.position.copy(rider.group.position);shadow.position.y+=.012;
    shadow.rotation.set(rider.group.rotation.x-Math.PI/2,rider.group.rotation.y,0,'YXZ');
    const a=2*Math.PI*(state.time%140)/140;
    vista.position.set(1.2*(1-Math.cos(a)),0,12*Math.sin(a));
    lightScene(); pose(dt);
    const crosswind=crosswindAt(state.time,atmosphere.rain);
    rider.update(step,state.speed,state.time,-state.steer,crosswind,atmosphere.rain);
    meadow.update(d,state.time,atmosphere.rain);
    finish.uniforms.sunDirection.value.copy(atmosphere.direction);
    finish.uniforms.weatherTime.value=state.time;
    finish.uniforms.shadowAmount.value=1.-.82*Math.max(atmosphere.rain,atmosphere.night);
    finish.uniforms.film.value=1.-.42*atmosphere.night;
    dust.update(camera,prevVP,d,state.time,atmosphere.rain);
    airflow.mesh.visible=airflow.streaks.visible=!reduced;
    if(!reduced)airflow.update(d,state.time,state.speed,atmosphere,camera,dimensions,crosswind);
    finish.uniforms.previousVP.value.copy(prevVP);
    finish.uniforms.inverseVP.value.multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse);
    finish.uniforms.bike.value.copy(rider.group.position);
    finish.uniforms.bikeInverse.value.copy(rider.group.matrixWorld).invert();
    finish.uniforms.shutterTravel.value=step>0&&!reduced ? state.speed*Math.min(step*1.2,.024) : 0;
    prevVP.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    sky.paint(renderer,camera,state.time);
    renderer.setRenderTarget(buffer); renderer.render(scene,camera);
    renderer.setRenderTarget(null); renderer.render(post,flat);
  }
  frame(0);
  let last=performance.now();
  document.addEventListener('visibilitychange',()=>{last=performance.now();held.clear();});
  renderer.setAnimationLoop(now=>{
    if(document.hidden)return;
    const elapsed=Math.max(0,(now-last)/1000);last=now;
    if(elapsed>.001&&elapsed<.4) {
      frameAverage=frameAverage*.96+elapsed*.04;
      slowFrames=frameAverage>1/34?slowFrames+1:0;
      if(slowFrames>60 && renderScale>.65){renderScale=Math.max(.64,renderScale*.86);resize();slowFrames=0;}
    }
    frame(Math.min(elapsed,.12));
  });
}
start().catch(error=>{
  console.error(error);
  $('status').hidden=false;
  $('status').textContent='山道加载失败。请在开启硬件加速、支持 WebGL 2 的浏览器中重新打开。';
});
