import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeTrailingHair } from './hair.js';
import { makeMantle } from './mantle.js';

export async function makeRider(reducedMotion = false) {
  const group = new THREE.Group(), frame = new THREE.Group();
  group.name = 'Mist Pass motorcycle and rider';
  group.add(frame);
  const loader=new GLTFLoader();
  const decode=encoded=>loader.parseAsync(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer,'');
  const [bikeFile,hairFile,headFile,outfit]=await Promise.all([
    decode(__RIDE_MODELS__.bike),decode(__RIDE_MODELS__.hair),decode(__RIDE_MODELS__.head),decode(__RIDE_MODELS__.outfit)]);
  const bike=bikeFile.scene, scale=1.1;
  bike.scale.setScalar(scale);bike.rotation.y=Math.PI;bike.position.z=-.012;
  bike.getObjectByName('kickstand').visible=false;
  const front=bike.getObjectByName('wheel_F'),rear=bike.getObjectByName('wheel_R');
  bike.traverse(part=>{
    if(!part.isMesh)return;
    part.castShadow=true;part.receiveShadow=true;
    const mat=part.material;
    if(mat.transmission>0){
      mat.transmission=0;mat.transparent=true;mat.opacity=.39;mat.depthWrite=false;
    }
  });
  frame.add(bike);
  const body = new THREE.Group();
  frame.add(body);
  body.add(outfit.scene);
  outfit.scene.traverse(part=>{if(part.isMesh){part.castShadow=true;part.receiveShadow=true;}});
  // Fit the head and hair together with a rigid pitch so the jaw and eyes
  // retain their proportions. Place the pivot inside the jacket collar.
  const collar = new THREE.Vector3(0,1.328,-.213);
  const headFit = new THREE.Matrix4().makeRotationY(Math.PI)
    .multiply(new THREE.Matrix4().makeRotationX(-.09))
    .multiply(new THREE.Matrix4().makeScale(1.035,1.01,1.01));
  headFit.setPosition(collar.clone().sub(new THREE.Vector3(0,1.395,.020).applyMatrix4(headFit)));
  const gaze = new THREE.Group(), headParts = new THREE.Group();
  gaze.position.copy(collar);headParts.position.copy(collar).negate();gaze.add(headParts);body.add(gaze);
  const eyelids=[];
  headFile.scene.matrixAutoUpdate=false;headFile.scene.matrix.copy(headFit);
  headFile.scene.traverse(part=>{
    if(!part.isMesh)return;
    const mat=part.material;
    if(mat.name==='Eyelash'||mat.name==='Eyebrow'){
      mat.transparent=true;mat.alphaTest=.035;mat.depthWrite=false;
      mat.color.set(mat.name==='Eyelash'?0x523a34:0x725046);
      part.renderOrder=2;
    }else if(mat.name==='Cornea'){
      mat.depthWrite=false;part.renderOrder=1;
    }else{
      part.castShadow=mat.name==='Skin';
      part.receiveShadow=mat.name==='Skin';
    }
    if(part.morphTargetInfluences)eyelids.push(part.morphTargetInfluences);
  });
  const hair=makeTrailingHair(hairFile.scene.getObjectByProperty('isMesh',true),reducedMotion,headFit);
  headParts.add(headFile.scene,hair.mesh);
  const mantle=makeMantle(outfit.scene.getObjectByName('Fitted_jacket'),reducedMotion);
  body.add(mantle.mesh);
  return {
    group,
    update(dt, speed, time, steer = 0, crosswind = 0, rain = 0) {
      front.rotateX(speed*dt/(.300*scale)); rear.rotateX(speed*dt/(.322*scale));
      frame.rotation.z = THREE.MathUtils.damp(frame.rotation.z, THREE.MathUtils.clamp(steer,-1,1)*.16, 7, dt);
      const amplitude = Math.min(Math.abs(speed)/16,1)*.004;
      body.position.y = -.029 + amplitude * (Math.sin(time*11.3) + .4*Math.sin(time*17.1));
      const bank = group.rotation.z + frame.rotation.z;
      const phase=time%8.9;
      const blink=Math.max(0,1-Math.abs(phase-2.16)/.115,1-Math.abs(phase-6.27)/.12);
      for(const values of eyelids)values[0]=.045+.925*blink*blink;
      gaze.rotation.y=THREE.MathUtils.damp(gaze.rotation.y,-.40*bank-.045*steer,5.2,dt);
      gaze.rotation.z=THREE.MathUtils.damp(gaze.rotation.z,-.34*bank,5.8,dt);
      gaze.rotation.x=THREE.MathUtils.damp(gaze.rotation.x,-.029*(speed/30)+.009*Math.sin(time*1.7),4.3,dt);
      hair.update(dt,speed,time,bank,crosswind,rain);
      mantle.update(dt,speed,time,bank,crosswind,rain);
    }
  };
}
