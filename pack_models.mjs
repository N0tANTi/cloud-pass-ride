import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
import path from 'node:path';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { packOutfit } from './pack_outfit.mjs';

function readGlb(bytes) {
  const length = bytes.readUInt32LE(12);
  return {doc: JSON.parse(bytes.toString('utf8',20,20+length)), binary: bytes.subarray(28+length)};
}
function writeGlb(doc, views) {
  const parts = [];
  let offset = 0;
  for (const [i, data] of views.entries()) {
    Object.assign(doc.bufferViews[i], {buffer:0, byteOffset:offset, byteLength:data.length});
    const pad = (4-data.length%4)%4;
    parts.push(data, Buffer.alloc(pad));
    offset += data.length + pad;
  }
  doc.buffers = [{byteLength:offset}];
  const json = Buffer.from(JSON.stringify(doc)), jsonLength = Math.ceil(json.length/4)*4;
  const header = Buffer.alloc(20), chunk = Buffer.alloc(8);
  header.write('glTF'); header.writeUInt32LE(2,4); header.writeUInt32LE(28+jsonLength+offset,8);
  header.writeUInt32LE(jsonLength,12); header.write('JSON',16);
  chunk.writeUInt32LE(offset); chunk.write('BIN',4);
  return Buffer.concat([header,json,Buffer.alloc(jsonLength-json.length,32),chunk,...parts]);
}
function viewBytes(binary, view) {
  const start = view.byteOffset || 0;
  return binary.subarray(start,start+view.byteLength);
}

// UV seams duplicate vertices, so reconnect matching positions before
// determining which islands extend past the nape.
function trailMask(pos, tri) {
  const count=pos.length/12, parents=Array.from({length:count},(_,i)=>i), unique=new Map();
  function root(i) {
    while (parents[i]!==i) { parents[i]=parents[parents[i]]; i=parents[i]; }
    return i;
  }
  for (let i=0;i<count;i++) {
    const key=pos.subarray(i*12,i*12+12).toString('hex');
    if(unique.has(key)) parents[i]=unique.get(key); else unique.set(key,i);
  }
  for(let j=0;j<tri.length;j+=6){
    const a=root(tri.readUInt16LE(j));
    parents[root(tri.readUInt16LE(j+2))]=a;
    parents[root(tri.readUInt16LE(j+4))]=a;
  }
  const tail=new Set();
  for(let i=0;i<count;i++) if(pos.readFloatLE(i*12+4)<1.435) tail.add(root(i));
  return Buffer.from(parents.map((_,i)=>tail.has(root(i))?255:0));
}

export async function packModels(source, cache) {
  const image = (args, input) => execFileSync(process.env.PYTHON || 'python',
    [path.join(source,'prepare_materials.py'), ...args.map(String)], {input,maxBuffer:32*1024*1024});
  const base = path.join(source,'node_modules/three/examples/jsm/libs/basis');
  const factory = runInNewContext((await readFile(path.join(base,'basis_transcoder.js'),'utf8'))+'\nBASIS;',
    {WebAssembly,console,TextDecoder,TextEncoder,setTimeout,clearTimeout,performance});
  const basis = await factory({wasmBinary:new Uint8Array(await readFile(path.join(base,'basis_transcoder.wasm')))});
  basis.initializeBasis();
  await MeshoptDecoder.ready;
  const bike = readGlb(await readFile(path.join(cache,'sport-motorcycle.glb')));
  const views = bike.doc.bufferViews.map(view => {
    const ext = view.extensions?.EXT_meshopt_compression;
    if (!ext) return viewBytes(bike.binary,view);
    const data = Buffer.alloc(ext.count * ext.byteStride);
    MeshoptDecoder.decodeGltfBuffer(data,ext.count,ext.byteStride,viewBytes(bike.binary,ext),ext.mode,ext.filter);
    delete view.extensions;
    return data;
  });
  for (const entry of bike.doc.images) {
    const file = new basis.KTX2File(new Uint8Array(views[entry.bufferView]));
    try {
      const rgba = new Uint8Array(file.getImageTranscodedSizeInBytes(0,0,0,13));
      if (!file.startTranscoding() || !file.transcodeImage(rgba,0,0,0,13,0,-1,-1)) throw Error('Basis decode: '+entry.name);
      views[entry.bufferView] = image([entry.name,file.getWidth(),file.getHeight()],rgba);
      entry.mimeType = 'image/jpeg';
    } finally { file.close(); file.delete(); }
  }
  for (const texture of bike.doc.textures) {
    texture.source = texture.extensions.KHR_texture_basisu.source;
    delete texture.extensions;
  }
  for (const key of ['extensionsUsed','extensionsRequired'])
    bike.doc[key] = bike.doc[key].filter(x => !['KHR_texture_basisu','EXT_meshopt_compression'].includes(x));

  // Keep the authored UVs, mesh and cutout map. The source avatar's body
  // skeleton and character-creator morphs are superseded by the riding rig.
  const {doc, binary} = readGlb(await readFile(path.join(cache,'ponytail-cc0.glb')));
  const part = doc.meshes[0].primitives[0];
  const accessors = [part.attributes.POSITION,part.attributes.TEXCOORD_0,part.indices,part.attributes.NORMAL].map(i=>({...doc.accessors[i]}));
  const hairViews = accessors.map((a,i)=>{
    const data = viewBytes(binary,doc.bufferViews[a.bufferView]);
    a.bufferView=i; return data;
  });
  hairViews.push(image(['hair'],viewBytes(binary,doc.bufferViews[doc.images[0].bufferView])));
  const mask=trailMask(hairViews[0],hairViews[2]);
  hairViews.push(mask);
  accessors.push({bufferView:5,componentType:5121,normalized:true,type:'SCALAR',count:mask.length});
  const hair = {asset:{version:'2.0'}, scene:0, scenes:[{nodes:[0]}], nodes:[{mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0,TEXCOORD_0:1,NORMAL:3,_TRAIL:4},indices:2,material:0}]}],
    accessors, bufferViews:hairViews.map(()=>({})), images:[{bufferView:4,mimeType:'image/webp'}],
    extensionsUsed:['EXT_texture_webp'], textures:[{extensions:{EXT_texture_webp:{source:0}}}], materials:doc.materials};
  const head=execFileSync(process.env.PYTHON||'python',[path.join(source,'pack_head.py'),path.join(cache,'rider-head.glb')],{maxBuffer:16*1024*1024});
  const outfit=await packOutfit(cache,readGlb,writeGlb);
  return {bike:writeGlb(bike.doc,views).toString('base64'), hair:writeGlb(hair,hairViews).toString('base64'),
    head:head.toString('base64'),outfit:outfit.toString('base64')};
}
