import { Matrix3, Matrix4, Vector3 } from 'three';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

// Bones are measured in the motorcycle's coordinates, from the seat, foot
// pegs and grips. All four garments and both hands use the same fitted pose.
function ridingPose() {
  const points = {}, ends = {};
  function chain(names, coords) {
    names.forEach((name,i)=>{
      points[name]=new Vector3(...coords[i]);
      if(i+1<names.length)ends[name]=names[i+1];
    });
  }
  chain(['Root','pelvis','spine_01','spine_02','spine_03','neck_01','head'],
    [[0,.045,0],[0,.972,.234],[0,1.047,.204],[0,1.099,.148],[0,1.148,.084],[0,1.337,-.214],[0,1.435,-.266]]);
  for (const side of ['l','r']) {
    const s=side==='l'?-1:1;
    const limb=(names,coords)=>chain(names.map(n=>n+'_'+side),coords.map(([x,y,z])=>[s*x,y,z]));
    limb(['clavicle','upperarm','lowerarm','hand'],[[.028,1.294,-.137],[.174,1.277,-.147],[.286,1.083,-.151],[.296,1.019,-.409]]);
    limb(['thigh','calf','foot','ball'],[[.097,.966,.252],[.217,.716,-.075],[.244,.496,.248],[.247,.446,.111]]);
    for (const [digit,x,offset] of [['index',.264,-.005],['middle',.284,-.006],['ring',.304,0],['pinky',.323,.008]]) {
      limb([digit+'_01',digit+'_02',digit+'_03',digit+'_tip'],[
        [x,1.036,-.468+offset],[x+.001,1.019,-.494+offset],[x+.001,.997,-.490+offset],[x,.988,-.472+offset]]);
    }
    limb(['thumb_01','thumb_02','thumb_03','thumb_tip'],[[.273,1.017,-.426],[.252,1.000,-.448],[.247,.994,-.468],[.251,1.001,-.48]]);
    ends['hand_'+side]='middle_01_'+side;
  }
  return {points,ends};
}

function basis(axis, width) {
  const y=axis.clone().normalize(),x=width.clone().addScaledVector(y,-width.dot(y)).normalize();
  return new Matrix4().makeBasis(x,y,new Vector3().crossVectors(x,y));
}

function accessor(doc,binary,index) {
  const a=doc.accessors[index],view=doc.bufferViews[a.bufferView];
  const components={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}[a.type];
  const ArrayType={5121:Uint8Array,5123:Uint16Array,5126:Float32Array}[a.componentType];
  return new ArrayType(binary.buffer,binary.byteOffset+(view.byteOffset||0)+(a.byteOffset||0),a.count*components);
}

function poseBones(doc,binary) {
  const rig=doc.skins[0], names=rig.joints.map(i=>doc.nodes[i].name);
  const inverseBind=accessor(doc,binary,rig.inverseBindMatrices), rest={};
  names.forEach((n,i)=>{
    const p=new Vector3().setFromMatrixPosition(new Matrix4().fromArray(inverseBind,i*16).invert());
    rest[n]=p.set(-p.x,p.y,-p.z);
  });
  const {points,ends}=ridingPose();
  const across=new Vector3(1,0,0);
  return names.map(name=>{
    let end=ends[name];
    if(end && !rest[end]){
      const previous=name.replace('_03_','_02_');
      rest[end]=rest[name].clone().sub(rest[previous]).multiplyScalar(.7).add(rest[name]);
    }
    const parent=Object.keys(ends).find(n=>ends[n]===name);
    const from=end?name:parent, to=end||name;
    const axis=rest[to].clone().sub(rest[from]), posed=points[to].clone().sub(points[from]);
    let srcWidth=across,dstWidth=across;
    if(/^(hand|index|middle|ring|pinky|thumb)/.test(name)){
      const side=name.slice(-1);
      srcWidth=rest['pinky_01_'+side].clone().sub(rest['index_01_'+side]);
      dstWidth=points['pinky_01_'+side].clone().sub(points['index_01_'+side]);
    }
    const elongation=posed.length()/axis.length();
    const transform=basis(posed,dstWidth).multiply(new Matrix4().makeScale(1,elongation,1))
      .multiply(basis(axis,srcWidth).transpose());
    transform.setPosition(points[name].clone().sub(rest[name].clone().applyMatrix4(transform)));
    return transform;
  });
}

// Subdivide the fitted cloth in its posed space. Shared edge midpoints keep
// the sleeve and knee silhouettes continuous, even across UV seams.
function finishCloth(part, positions, normals, coords, indices) {
  const midpoints = new Map();
  function midpoint(a, b) {
    const key = Math.min(a,b)*65536 + Math.max(a,b);
    if (midpoints.has(key)) return midpoints.get(key);
    const p = new Vector3().fromArray(positions,3*a);
    const q = new Vector3().fromArray(positions,3*b);
    const na = new Vector3().fromArray(normals,3*a);
    const nb = new Vector3().fromArray(normals,3*b);
    const edge = q.clone().sub(p);
    p.lerp(q,.5);
    if (na.dot(nb) > .65 && edge.lengthSq() < .018) {
      p.addScaledVector(na,-.125*edge.dot(na)).addScaledVector(nb,.125*edge.dot(nb));
    }
    const id = positions.length/3;
    positions.push(...p.toArray());
    normals.push(...na.add(nb).normalize().toArray());
    coords.push((coords[2*a]+coords[2*b])*.5,(coords[2*a+1]+coords[2*b+1])*.5);
    midpoints.set(key,id);
    return id;
  }
  const triangles = [];
  for (let i=0; i<indices.length; i+=3) {
    const a=indices[i], b=indices[i+1], c=indices[i+2];
    const ab=midpoint(a,b), bc=midpoint(b,c), ca=midpoint(c,a);
    triangles.push(a,ab,ca, ab,b,bc, ca,bc,c, ab,bc,ca);
  }
  function fold(x,y,z) {
    const w = Math.abs(x);
    if (part==='jacket') {
      const elbow = ((w-.285)/.073)**2 + ((y-1.095)/.083)**2 + ((z+.157)/.105)**2;
      return .0048*Math.exp(-elbow)*Math.sin(132*(y+.62*z)+22*w);
    }
    const knee = ((w-.215)/.09)**2 + ((y-.715)/.10)**2 + ((z+.075)/.12)**2;
    return .0055*Math.exp(-knee)*Math.sin(115*(y-.57*z)+20*w);
  }
  const n=new Vector3(), gradient=new Vector3(), point=new Vector3(), step=.0005;
  for (let i=0; i<positions.length; i+=3) {
    const [x,y,z]=point.fromArray(positions,i).toArray();
    const d=fold(x,y,z);
    n.fromArray(normals,i);
    point.addScaledVector(n,d).toArray(positions,i);
    gradient.set(fold(x+step,y,z)-fold(x-step,y,z),fold(x,y+step,z)-fold(x,y-step,z),
      fold(x,y,z+step)-fold(x,y,z-step)).multiplyScalar(.5/step);
    gradient.addScaledVector(n,-gradient.dot(n));
    n.sub(gradient).normalize().toArray(normals,i);
  }
  return triangles;
}

export async function packOutfit(cache,readGlb,writeGlb) {
  const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[]}],nodes:[],meshes:[],materials:[],
    textures:[],images:[],bufferViews:[],accessors:[]},views=[];
  function view(data) {
    doc.bufferViews.push({});views.push(Buffer.from(data.buffer,data.byteOffset,data.byteLength));return views.length-1;
  }
  function attr(values,kind,type,bounds={}) {
    const size={SCALAR:1,VEC2:2,VEC3:3}[kind],array=type===5123?Uint16Array.from(values):Float32Array.from(values);
    doc.accessors.push({bufferView:view(array),componentType:type,type:kind,count:array.length/size,...bounds});return doc.accessors.length-1;
  }
  const finishes={jacket:[.32,.067,.065],jeans:[.084,.104,.130],shirt:[.15,.139,.133],boots:[.095,.076,.066],gloves:[.072,.049,.046]};
  for(const part of ['shirt','jeans','boots','jacket','gloves']){
    const {doc:source,binary}=readGlb(await readFile(path.join(cache,'rider-'+(part==='gloves'?'head':part)+'.glb')));
    const prim=source.meshes[0].primitives[0],at=prim.attributes;
    const get=i=>accessor(source,binary,i),pos=get(at.POSITION),norm=get(at.NORMAL),uv=get(at.TEXCOORD_0);
    const ids=get(prim.indices),joints=get(at.JOINTS_0),weights=get(at.WEIGHTS_0);
    const transforms=poseBones(source,binary),normalTransforms=transforms.map(m=>new Matrix3().getNormalMatrix(m));
    const positions=[],normals=[],coords=[],mapped=new Map();
    let indices=[];
    const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    const pt=new Vector3(),dir=new Vector3(),transformed=new Vector3();
    function vertex(i) {
      if(mapped.has(i))return mapped.get(i);
      const original=new Vector3(-pos[i*3],pos[i*3+1],-pos[i*3+2]);
      const n=new Vector3(-norm[i*3],norm[i*3+1],-norm[i*3+2]);
      pt.set(0,0,0);dir.set(0,0,0);
      for(let k=0;k<4;k++){
        const w=weights[i*4+k];if(!w)continue;
        const j=joints[i*4+k];
        pt.addScaledVector(transformed.copy(original).applyMatrix4(transforms[j]),w);
        dir.addScaledVector(transformed.copy(n).applyMatrix3(normalTransforms[j]),w);
      }
      dir.normalize();
      if(part==='shirt')pt.addScaledVector(dir,-.007);
      const id=positions.length/3;mapped.set(i,id);
      const xyz=pt.toArray();
      positions.push(...xyz);normals.push(dir.x,dir.y,dir.z);coords.push(uv[2*i],uv[2*i+1]);return id;
    }
    for(let k=0;k<ids.length;k+=3){
      const tri=[ids[k],ids[k+1],ids[k+2]];
      if(part==='gloves'&&!tri.every(i=>Math.abs(pos[3*i])>.417 && pos[3*i+1]<1.08))continue;
      indices.push(...tri.map(vertex));
    }
    if(part==='jacket'||part==='jeans')indices=finishCloth(part,positions,normals,coords,indices);
    for(let i=0;i<positions.length;i++) {
      const axis=i%3;
      min[axis]=Math.min(min[axis],positions[i]);max[axis]=Math.max(max[axis],positions[i]);
    }
    const mat={name:'Riding '+part,pbrMetallicRoughness:{baseColorFactor:[...finishes[part],1],metallicFactor:0,
      roughnessFactor:part==='boots'||part==='gloves'?.51:.79},doubleSided:part==='jacket'||part==='shirt'};
    if(part!=='gloves'){
      const original=source.materials[prim.material];
      function addTexture(info){
        const image=source.images[source.textures[info.index].source],raw=source.bufferViews[image.bufferView];
        doc.images.push({bufferView:view(binary.subarray(raw.byteOffset,raw.byteOffset+raw.byteLength)),mimeType:image.mimeType});
        doc.textures.push({source:doc.images.length-1});return {...info,index:doc.textures.length-1};
      }
      mat.pbrMetallicRoughness.baseColorTexture=addTexture(original.pbrMetallicRoughness.baseColorTexture);
      if(original.normalTexture)mat.normalTexture={...addTexture(original.normalTexture),scale:.95};
    }
    const attributes={POSITION:attr(positions,'VEC3',5126,{min,max}),NORMAL:attr(normals,'VEC3',5126),TEXCOORD_0:attr(coords,'VEC2',5126)};
    doc.meshes.push({primitives:[{attributes,indices:attr(indices,'SCALAR',5123),material:doc.materials.length}]});
    doc.materials.push(mat);doc.scenes[0].nodes.push(doc.nodes.length);doc.nodes.push({name:'Fitted '+part,mesh:doc.meshes.length-1});
  }
  return writeGlb(doc,views);
}
