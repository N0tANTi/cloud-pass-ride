import * as THREE from 'three';

function stoneMaterial({road=false, wetness, trackPhoto}) {
  const material=new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide});
  material.customProgramCacheKey=()=>`causeway-${road}-${!!trackPhoto}`;
  material.onBeforeCompile=shader=>{
    shader.uniforms.bridgeRain=wetness;
    if(trackPhoto) shader.uniforms.bridgeGrain={value:trackPhoto};
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\n attribute vec3 stoneField; varying vec3 field; varying vec3 slabNormal;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\n field=stoneField; slabNormal=normal;');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>',`#include <common>
        uniform float bridgeRain;
        varying vec3 field; varying vec3 slabNormal;
        ${trackPhoto?'uniform sampler2D bridgeGrain;':''}
        float hashStone(vec2 p) {
          vec3 h=fract(p.xyx*vec3(.1031,.0973,.1099)); h+=dot(h,h.yzx+33.33);
          return fract((h.x+h.y)*h.z);
        }
        float stoneNoise(vec2 p) {
          vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
          return mix(mix(hashStone(i),hashStone(i+vec2(1.,0)),f.x),
            mix(hashStone(i+vec2(0,1.)),hashStone(i+1.),f.x),f.y);
        }`)
      .replace('#include <color_fragment>',`#include <color_fragment>
        vec3 n=abs(normalize(slabNormal));
        vec2 st=n.y>.69 ? field.xz : (n.x>n.z ? field.zy : field.xy);
        float grain=stoneNoise(st*8.4)*.44+stoneNoise(st*2.3)*.36+stoneNoise(st*.56)*.2;
        float salt=stoneNoise(st*48.);
        float rough=.81+.31*grain+.105*salt;
        ${trackPhoto?`vec3 scan=texture2D(bridgeGrain,st*.46).rgb;
        rough*=mix(.81,1.13,smoothstep(.035,.30,dot(scan,vec3(.213,.715,.072))));`:''}
        ${road?`
          vec2 paving=vec2(st.x/.98,st.y/1.85);
          paving.y+=.50*mod(floor(paving.x),2.);
          vec2 joint=abs(fract(paving)-.5);
          vec2 d=(.5-joint)*vec2(.98,1.85);
          float crack=1.-smoothstep(.003,max(.016,.003+fwidth(d.x)+fwidth(d.y)),min(d.x,d.y)+.011*(grain-.5));
          float variation=hashStone(floor(paving));
          rough*=.90+.17*variation;
          rough*=1.-.17*crack;
          diffuseColor.rgb*=rough*(1.-.24*bridgeRain);
        `:`
          // Ashlar courses on upright walls. Profiles, individual coping blocks
          // and the ring around each arch supply the larger geometric seams.
          vec2 stone=vec2(st.x/.98,st.y/.48);
          stone.x+=.5*mod(floor(stone.y),2.);
          vec2 d=(.5-abs(fract(stone)-.5))*vec2(.98,.48);
          float seam=1.-smoothstep(.003,max(.019,.003+fwidth(d.x)+fwidth(d.y)),min(d.x,d.y));
          rough*=1.-.18*seam*(1.-smoothstep(.38,.72,n.y));
          diffuseColor.rgb*=rough*(1.-.16*bridgeRain);
        `}`);
  };
  return material;
}

// Mesh coordinates are measured across the deck and along route station. Using
// the same analytic centerline for every pier keeps the vaults on the S-curve.
export function makeCauseway({start,end,center,deck,wetness,trackPhoto}) {
  const group=new THREE.Group();
  group.name='High Fell Viaduct';
  const span=end-start, width=2.66;
  const rock=[0x8b8f88,0x90918a,0x89918e,0x9b9c91];
  const coping=[0xbcb5a2,0xc9c1ac,0xaba796,0xc3bba8,0xc8bfab];
  const body=0x999c92, underside=0x667373, joints=0x777c75, brass=0xb59a50;
  const tempColor=new THREE.Color();
  function batch() { return {p:[], c:[], field:[]}; }
  const structure=batch(), pavement=batch();
  function vertex(out,v,color) {
    const [x,s,dy]=v, y=deck(x,s)+dy;
    out.p.push(center(s)+x,y,start-s);
    out.field.push(x,y,s);
    out.c.push(color.r,color.g,color.b);
  }
  function quad(out,a,b,c,d,color) {
    tempColor.setHex(color);
    for(const v of [a,b,c,a,c,d]) vertex(out,v,tempColor);
  }
  function beam(x0,x1,s0,s1,low,high,shade) {
    const a=[x0,s0,low], b=[x1,s0,low], c=[x1,s1,low], d=[x0,s1,low];
    const q=[x0,s0,high],r=[x1,s0,high],t=[x1,s1,high],u=[x0,s1,high];
    quad(structure,q,r,t,u,shade); quad(structure,d,c,b,a,shade);
    quad(structure,a,b,r,q,shade); quad(structure,b,c,t,r,shade);
    quad(structure,c,d,u,t,shade); quad(structure,d,a,q,u,shade);
  }
  function edgeBeam(side,from,to,s0,s1,low,high,shade) {
    beam(Math.min(side*from,side*to),Math.max(side*from,side*to),s0,s1,low,high,shade);
  }
  // Small increments preserve camber and grade under both tyre contacts.
  for(let s=start;s<end;s+=.5) {
    const next=Math.min(end,s+.5);
    for(const [x0,x1] of [[-width,-1.25],[-1.25,0],[0,1.25],[1.25,width]]) {
      quad(pavement,[x0,s,.001],[x1,s,.001],[x1,next,.001],[x0,next,.001],0x858b8d);
    }
    for(const side of [-1,1]) {
      const x=side*width;
      quad(structure,[x,s,-.67],[x,next,-.67],[x,next,0],[x,s,0],body);
    }
    quad(structure,[-width,s,-.67],[-width,next,-.67],[width,next,-.67],[width,s,-.67],underside);
  }
  for(let s=start+1.6,i=0;s<end-1.4;s+=4.25,i++) {
    const tip=Math.min(end-.18,s+1.24+.24*Math.sin(i*1.65));
    quad(structure,[-.053,s,.016],[.053,s,.016],[.053,tip,.016],[-.053,tip,.016],
      i%4===1?0x99864d:brass);
  }
  for(let side of [-1,1]) {
    for(let s=start,i=0;s<end;s+=1.46,i++) {
      const next=Math.min(end,s+1.44);
      edgeBeam(side,2.30,2.70,s,next,0,.136,coping[(i+1)%coping.length]);
      edgeBeam(side,2.50,2.70,s,next,.136,.30,rock[i%rock.length]);
      edgeBeam(side,2.42,2.76,s,next,.30,.362,coping[i%coping.length]);
      if(i%4!==0) edgeBeam(side,2.18,2.22,s+.13,next-.10,.014,.02,i%5===0?0x8c804f:0xaa945a);
    }
    for(let i=0;i<=21;i++) {
      const s=start+.50+(span-1)*i/21;
      const height=.59+.14*(.5+.5*Math.sin(i*2.37+side))+(i%5===0?.10:0);
      edgeBeam(side,2.26,2.81,s-.27,s+.27,.10,.25,body);
      edgeBeam(side,2.33,2.73,s-.2,s+.2,.25,height,coping[(i+2)%coping.length]);
      if(i%3===0) edgeBeam(side,2.31,2.75,s-.21,s+.21,height-.10,height-.065,0x917f56);
      edgeBeam(side,2.26,2.79,s-.255,s+.255,height,height+.095,coping[i%coping.length]);
      edgeBeam(side,2.30,2.75,s-.217,s+.217,height+.095,height+.133,coping[(i+1)%coping.length]);
    }
  }
  const bays=11, pitch=span/bays, aperture=pitch*.407, outer=aperture+.40, spring=-6.72, rise=4.76;
  for(let bay=0;bay<bays;bay++) {
    const s0=start+bay*pitch, mid=s0+.5*pitch;
    // Full-depth barrel vault and shadowed stone spandrels.
    const arc=(a,r,h)=>[mid-r*Math.cos(a),spring+h*Math.sin(a)];
    for(let j=0;j<15;j++) {
      const a=j*Math.PI/15, b=(j+1)*Math.PI/15;
      const [sa,ya]=arc(a,aperture,rise), [sb,yb]=arc(b,aperture,rise);
      quad(structure,[-width+.13,sa,ya],[-width+.13,sb,yb],[width-.13,sb,yb],[width-.13,sa,ya],underside);
      for(const side of [-1,1]) {
        const x=side*(width-.13), face=side*(width+.035);
        quad(structure,[x,sa,ya],[x,sb,yb],[x,sb,-.53],[x,sa,-.53],rock[bay%4]);
        const keystone=j===7?.14:0, margin=.0027;
        const [ia,iy]=arc(a+margin,aperture,rise),[ib,iz]=arc(b-margin,aperture,rise);
        const [oa,oy]=arc(a+margin,outer,rise+.42+keystone),[ob,oz]=arc(b-margin,outer,rise+.42+keystone);
        const faceX=face+side*keystone*.36, shade=coping[(j+bay)%coping.length];
        quad(structure,[faceX,ia,iy],[faceX,ib,iz],[faceX,ob,oz],[faceX,oa,oy],shade);
        quad(structure,[x,ia,iy],[faceX,ia,iy],[faceX,ib,iz],[x,ib,iz],joints);
        quad(structure,[x,oa,oy],[x,ob,oz],[faceX,ob,oz],[faceX,oa,oy],shade);
      }
    }
  }
  // Pier foundations reach the valley floor. Projecting tapering cutwaters on
  // both flanks make the elevation legible in the following and three-quarter views.
  for(let i=0;i<=bays;i++) {
    const s=start+i*pitch, lo=Math.max(start,s-1.02), hi=Math.min(end,s+1.02);
    beam(-2.53,2.53,lo,hi,-30,-.53,rock[i%4]);
    for(const side of [-1,1]) {
      const face=(y)=>side*(2.58+Math.min(3.05,Math.max(0,-y-.7)*.14));
      for(const [bottom,top] of [[-30,-14],[-14,-6.65],[-6.65,-.66]]) {
        const a=face(bottom), b=face(top), x=side*2.5;
        const lower=.55+Math.min(.42,-bottom*.017), upper=.55+Math.min(.42,-top*.017);
        const s1=Math.max(start,s-lower),s2=Math.min(end,s+lower);
        const t1=Math.max(start,s-upper),t2=Math.min(end,s+upper);
        quad(structure,[a,s1,bottom],[a,s2,bottom],[b,t2,top],[b,t1,top],coping[(i+1)%5]);
        quad(structure,[x,s1,bottom],[a,s1,bottom],[b,t1,top],[x,t1,top],rock[(i+1)%4]);
        quad(structure,[a,s2,bottom],[x,s2,bottom],[x,t2,top],[b,t2,top],rock[i%4]);
      }
      edgeBeam(side,2.43,3.51,lo-.05,hi+.05,-7.0,-6.68,body);
      edgeBeam(side,2.44,2.94,lo,hi,-1.18,-.94,coping[(i+3)%5]);
    }
  }
  function finish(out,road) {
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(out.p,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(out.c,3));
    geo.setAttribute('stoneField',new THREE.Float32BufferAttribute(out.field,3));
    geo.computeVertexNormals(); geo.computeBoundingSphere();
    const mesh=new THREE.Mesh(geo,stoneMaterial({road,wetness,trackPhoto}));
    mesh.receiveShadow=true; mesh.castShadow=!road;
    group.add(mesh);
  }
  finish(structure,false); finish(pavement,true);
  return group;
}
