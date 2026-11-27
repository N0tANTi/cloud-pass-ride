import * as THREE from 'three';
import { groundHeight, roadCenter } from './meadow.js';

// The low wisps occupy the road corridor. The finer lines at the frame edges
// represent particles passing too close to the lens to resolve individually.
export function makeSlipstreams(mobile) {
  let randomState=31619;
  function random() {
    randomState=(Math.imul(randomState,1664525)+1013904223)>>>0;
    return randomState/4294967296;
  }
  function strip(count,segments) {
    const plane=new THREE.PlaneGeometry(1,1,segments,1);
    const geometry=new THREE.InstancedBufferGeometry();
    geometry.setIndex(plane.index);
    geometry.setAttribute('position',plane.attributes.position);
    geometry.setAttribute('uv',plane.attributes.uv);
    geometry.setAttribute('traits',new THREE.InstancedBufferAttribute(
      Float32Array.from({length:count*4},random),4));
    geometry.instanceCount=count;
    return geometry;
  }
  const uniforms={
    clock:{value:0}, pace:{value:0}, travel:{value:0}, tint:{value:new THREE.Color()},
    opacity:{value:1}, size:{value:new THREE.Vector2(1280,720)}, focus:{value:new THREE.Vector2(.5,.5)}
  };
  const count=mobile?19:32, geometry=strip(count,12);
  const origins=new THREE.InstancedBufferAttribute(new Float32Array(count*3),3).setUsage(THREE.DynamicDrawUsage);
  const slopes=new THREE.InstancedBufferAttribute(new Float32Array(count*2),2).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('origin',origins);
  geometry.setAttribute('slope',slopes);
  const seeds=Array.from({length:count},(_,i)=>({
    field:(random()+i)/count*40, offset:(i%2?1:-1)*(1.55+random()*3.4),
    height:.12+random()**1.7*2.3, phase:random()*Math.PI*2
  }));
  const wispMaterial=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,side:THREE.DoubleSide,forceSinglePass:true,
    vertexShader:`attribute vec3 origin; attribute vec2 slope; attribute vec4 traits;
      uniform float clock,pace; varying vec2 ribbon; varying float visibility;
      void main(){
        float t=uv.x, s=t-.5, phase=traits.z*6.283+clock*.94;
        float len=mix(1.65,5.4,traits.x)*(.78+.48*pace);
        float angle=phase+3.8*t;
        vec3 point=origin+vec3(slope.x*len*s+.19*sin(angle),slope.y*len*s+.075*cos(angle),len*s);
        vec3 tangent=vec3(slope.x*len+.722*cos(angle),slope.y*len-.285*sin(angle),len);
        vec4 eye=modelViewMatrix*vec4(point,1.);
        vec3 across=cross(mat3(modelViewMatrix)*tangent,-eye.xyz);
        float width=mix(.028,.113,traits.y)*(.4+.6*sin(3.14159*t));
        eye.xyz+=across/max(length(across),.0001)*width*(uv.y*2.-1.);
        gl_Position=projectionMatrix*eye; ribbon=vec2(t,uv.y*2.-1.);
        visibility=smoothstep(-27.,-20.,origin.z)*(1.-smoothstep(5.,12.,origin.z))
          *smoothstep(.6,2.,-eye.z)*(1.-smoothstep(14.,27.,-eye.z))*(.65+.35*sin(phase+traits.w*13.));
      }`,
    fragmentShader:`uniform vec3 tint; uniform float opacity,pace; varying vec2 ribbon; varying float visibility;
      void main(){
        float envelope=sin(3.14159*ribbon.x);
        float filament=exp(-ribbon.y*ribbon.y*7.);
        gl_FragColor=vec4(tint,(.095+.08*pace)*filament*envelope*envelope*visibility*opacity);
      }`
  });
  const mesh=new THREE.Mesh(geometry,wispMaterial);
  mesh.frustumCulled=false;mesh.renderOrder=3;

  const edgeCount=mobile?48:72, edgeGeo=strip(edgeCount,1);
  edgeGeo.setAttribute('sector',new THREE.InstancedBufferAttribute(
    Float32Array.from({length:edgeCount},(_,i)=>(i+.5)/edgeCount),1));
  const edgeMaterial=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,depthTest:false,side:THREE.DoubleSide,forceSinglePass:true,
    vertexShader:`attribute vec4 traits; attribute float sector;
      uniform float pace,travel; uniform vec2 size,focus;
      varying vec2 mark; varying float strength;
      float hash(float n){return fract(sin(n*41.735)*893.465);}
      void main(){
        float cycle=traits.y+travel*mix(.031,.051,traits.w);
        float lap=floor(cycle), phase=fract(cycle), seed=traits.z*89.+lap;
        float angle=6.283185*(sector+.048*(hash(seed)-.5));
        vec2 ray=vec2(cos(angle),sin(angle)), side=vec2(-ray.y,ray.x);
        vec2 available=mix(focus,1.-focus,step(vec2(0.),ray))*size;
        vec2 extent=available/max(abs(ray),vec2(.0001)); float edge=min(extent.x,extent.y);
        float head=mix(.59,1.57,phase*phase);
        float trail=mix(.13,.43,traits.x)*(.77+.45*pace);
        float radius=head-trail*(1.-uv.x);
        float breadth=(.86+traits.w*1.32)*(.38+.62*uv.x)*max(.85,size.y/720.);
        vec2 pixel=focus*size+ray*(radius*edge)+side*(uv.y*2.-1.)*breadth;
        gl_Position=vec4(2.*pixel/size-1.,0.,1.); mark=vec2(uv.x,uv.y*2.-1.);
        strength=smoothstep(.57,.82,radius)*smoothstep(.03,.23,phase)*(1.-smoothstep(.91,1.,phase))
          *smoothstep(.24,.59,hash(seed+13.));
      }`,
    fragmentShader:`uniform vec3 tint; uniform float pace,opacity;
      varying vec2 mark; varying float strength;
      void main(){
        float soft=1.-smoothstep(.12,1.,abs(mark.y));
        float tip=smoothstep(0.,.38,mark.x)*(1.-smoothstep(.89,1.,mark.x));
        gl_FragColor=vec4(tint,(.45+.23*pace)*soft*tip*strength*opacity);
        #include <colorspace_fragment>
      }`
  });
  const streaks=new THREE.Mesh(edgeGeo,edgeMaterial);
  streaks.frustumCulled=false;streaks.renderOrder=2;
  const vanishing=new THREE.Vector3();
  function update(distance,time,speed,weather,camera,dimensions,crosswind) {
    uniforms.clock.value=time;
    uniforms.pace.value=THREE.MathUtils.smoothstep(speed,16,32);
    // Both the advection and the fade stop on the same simulation frame when paused.
    uniforms.travel.value=distance;
    uniforms.opacity.value=(.80+.20*Math.sin(time*2.3+.55*Math.sin(time*.9)))*(1.-.58*weather.night);
    uniforms.tint.value.copy(weather.horizon).lerp(weather.pollen,.62);
    uniforms.size.value.copy(dimensions);
    const ahead=roadCenter(-32,distance);
    vanishing.set(ahead,groundHeight(ahead,-32,distance)+.85,-32).project(camera);
    uniforms.focus.value.set(THREE.MathUtils.clamp(.5+.28*vanishing.x,.39,.62),
      THREE.MathUtils.clamp(.5+.28*vanishing.y,.38,.64));
    seeds.forEach((seed,i)=>{
      const z=(seed.field+distance+time*.72)%40-27;
      const offset=seed.offset+.76*crosswind+.21*Math.sin(time*.83+seed.phase);
      const c=roadCenter(z,distance), next=roadCenter(z+1,distance);
      const floor=Math.max(groundHeight(c+offset,z,distance),groundHeight(c,z,distance)-.72);
      const nextFloor=Math.max(groundHeight(next+offset,z+1,distance),groundHeight(next,z+1,distance)-.72);
      origins.setXYZ(i,c+offset,floor+seed.height+.07*Math.sin(time*.78+seed.phase),z);
      slopes.setXY(i,next-c+.07*Math.sin(seed.phase),THREE.MathUtils.clamp(nextFloor-floor,-.28,.28));
    });
    origins.needsUpdate=slopes.needsUpdate=true;
  }
  return {mesh,streaks,update};
}
