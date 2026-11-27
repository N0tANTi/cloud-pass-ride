import * as THREE from 'three';

const clamp=THREE.MathUtils.clamp;
const joints=[0,.19,.43,.68,.89];

function templeStrands(headFit) {
  const positions=[], colors=[], indices=[];
  const p=new THREE.Vector3(), color=new THREE.Color();
  for (const side of [-1,1]) {
    for (let strand=0;strand<14;strand++) {
      const u=strand/13, offset=Math.sin(7.17*strand+side);
      const start=positions.length/3;
      const curve=new THREE.CubicBezierCurve3(
        new THREE.Vector3(side*(.055+.006*u),1.595+.009*u,.109-.008*u),
        new THREE.Vector3(side*(.072+.003*u),1.567+.006*u,.101-.009*u),
        new THREE.Vector3(side*(.072+.006*u),1.543+.004*offset,.076-.010*u),
        new THREE.Vector3(side*(.070+.005*u),1.511+.019*u+.002*offset,.065-.008*u));
      color.setHex(strand%4===0?0x654536:0x43322b);
      for (let k=0;k<=14;k++) {
        const t=k/14, width=(.00025+.00080*Math.sin(Math.PI*t))*(1-.83*t);
        curve.getPoint(t,p);
        for (const sign of [-1,1]) {
          const v=p.clone();v.z+=sign*width;v.applyMatrix4(headFit);
          positions.push(v.x,v.y,v.z);colors.push(color.r,color.g,color.b);
        }
        if(k<14){const i=start+k*2;indices.push(i,i+1,i+2,i+2,i+1,i+3);}
      }
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  return new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
    vertexColors:true,side:THREE.DoubleSide,roughness:.82}));
}

export function makeTrailingHair(source, reducedMotion, headFit) {
  const g=source.geometry, pos=g.attributes.position, tail=g.attributes._trail;
  const bind=new THREE.Bone(), bones=[bind], chains=[];
  const anchor=new THREE.Vector3(0,1.603,-.064).applyMatrix4(headFit);
  for(let lane=0;lane<3;lane++){
    const chain=[];
    for(let j=1;j<joints.length;j++){
      const bone=new THREE.Bone(), distance=joints[j]-(j===1?0:joints[j-1]);
      bone.position.set(0,-.054*distance,.39*distance);
      if(j===1) bone.position.add(anchor);
      (chain.at(-1)||bind).add(bone);
      chain.push(bone); bones.push(bone);
    }
    chains.push(chain);
  }
  const skin=[],weights=[],normalFit=new THREE.Matrix3().getNormalMatrix(headFit);
  const p=new THREE.Vector3(), normal=new THREE.Vector3();
  for(let i=0;i<pos.count;i++){
    const x=pos.getX(i), y=pos.getY(i), z=pos.getZ(i);
    const drop=tail.getX(i) ? Math.max(0,1.603-y) : 0;
    const t=clamp(drop/.302,0,1), angle=1.23*THREE.MathUtils.smoothstep(t,0,.24);
    // Rotate the hanging tail into the wake around its tie. The hairline
    // remains in the authored rest pose and retains the source card UVs.
    p.set(x,y,z).applyMatrix4(headFit);
    const dy=p.y-anchor.y, dz=p.z-anchor.z;
    pos.setXYZ(i,p.x+.038*t*t,anchor.y+dy*Math.cos(angle)+dz*Math.sin(angle),
      anchor.z-dy*Math.sin(angle)+dz*Math.cos(angle)+.055*t*t);
    normal.fromBufferAttribute(g.attributes.normal,i).applyNormalMatrix(normalFit);
    g.attributes.normal.setXYZ(i,normal.x,normal.y*Math.cos(angle)+normal.z*Math.sin(angle),
      -normal.y*Math.sin(angle)+normal.z*Math.cos(angle));
    const lane=clamp(1-x/.029,0,2), a=Math.min(1,Math.floor(lane)), mix=lane-a;
    let j=0;while(j<joints.length-2 && t>joints[j+1])j++;
    const along=THREE.MathUtils.smoothstep(t,j===0?.09:joints[j],joints[j+1]);
    const joint=(n,k)=>k===0?0:1+n*4+k-1;
    skin.push(joint(a,j),joint(a,j+1),joint(a+1,j),joint(a+1,j+1));
    weights.push((1-mix)*(1-along),(1-mix)*along,mix*(1-along),mix*along);
  }
  g.deleteAttribute('_trail');
  g.setAttribute('skinIndex',new THREE.Uint16BufferAttribute(skin,4));
  g.setAttribute('skinWeight',new THREE.Float32BufferAttribute(weights,4));
  g.computeBoundingSphere();
  const material=source.material;
  material.color.set(0x654136); material.alphaTest=.26;material.roughness=.74;
  material.alphaToCoverage=true;material.side=THREE.DoubleSide;
  const mesh=new THREE.SkinnedMesh(g,material);
  mesh.name='Wind-swept hair';mesh.add(bind,templeStrands(headFit));mesh.bind(new THREE.Skeleton(bones));
  mesh.boundingSphere=g.boundingSphere.clone();mesh.boundingSphere.radius+=.23;
  mesh.castShadow=true;
  function update(dt,speed,time,bank,crosswind,rain){
    if(dt<=0)return;
    const pace=clamp(speed/34,0,1.12), motion=reducedMotion?.22:1;
    const flutter=(.075+.24*pace)*(1-.3*rain)*motion;
    const gust=time*5.9+.67*Math.sin(time*1.28);
    for(let lane=0;lane<3;lane++) for(let j=0;j<4;j++){
      const t=joints[j+1], phase=gust-4.5*t+(lane-1)*(.18+.46*t);
      const fine=Math.sin(time*10.6-6.9*t+.61*lane);
      const yaw=(crosswind*.40+bank*1.42)*motion*(.55-.29*t)+flutter*(Math.sin(phase)+.25*fine);
      const pitch=(.17-pace*.37+.09*rain)*(.72-.3*t)+flutter*(.66*Math.cos(phase+.4)+.20*fine);
      const rot=chains[lane][j].rotation;
      rot.x=THREE.MathUtils.damp(rot.x,pitch,18-4*t,dt);
      rot.y=THREE.MathUtils.damp(rot.y,yaw,18-4*t,dt);
    }
  }
  return {mesh,update};
}
