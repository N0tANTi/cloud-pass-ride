import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Reflector } from 'three/addons/objects/Reflector.js';

const TAU = Math.PI * 2;
const mix = THREE.MathUtils.lerp;
const smooth = (a, b, x) => THREE.MathUtils.smoothstep(x, a, b);
const fract = x => x - Math.floor(x);
function hash(x, y) { return fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453); }
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y);
  const u = smooth(0, 1, x - i), v = smooth(0, 1, y - j);
  return mix(mix(hash(i,j), hash(i+1,j), u), mix(hash(i,j+1), hash(i+1,j+1), u), v);
}
function fbm(x, y) {
  return noise(x, y) * .55 + noise(x * 2.13 + 12, y * 2.13) * .28 + noise(x * 4.51, y * 4.51 - 7) * .13 + noise(x * 9.37, y * 9.37) * .04;
}

// All of the stonework shares one draw call. Coordinates here are metres, so the
// masonry courses keep their scale through the change from a wall to a tower.
function batch() {
  const pieces = [];
  const matrix = new THREE.Matrix4(), quaternion = new THREE.Quaternion();
  function add(shape, x, y, z, tint, rotation = 0) {
    const geo = shape.index ? shape.toNonIndexed() : shape;
    if (geo !== shape) shape.dispose();
    quaternion.setFromAxisAngle(new THREE.Vector3(0,1,0), rotation);
    matrix.compose(new THREE.Vector3(x,y,z), quaternion, new THREE.Vector3(1,1,1));
    geo.applyMatrix4(matrix);
    for (const name of Object.keys(geo.attributes)) if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
    if (!geo.hasAttribute('normal')) geo.computeVertexNormals();
    const colors = new Float32Array(geo.attributes.position.count * 3);
    const color = new THREE.Color(tint);
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors,i);
    geo.setAttribute('color', new THREE.BufferAttribute(colors,3));
    pieces.push(geo);
  }
  function finish(material) {
    const merged = mergeGeometries(pieces);
    pieces.forEach(piece => piece.dispose());
    return new THREE.Mesh(merged,material);
  }
  return { add, finish };
}

const stoneShader = `
  vec3 n = normalize(vVistaNormal);
  float edge = smoothstep(.3,.7,abs(n.z));
  vec2 uv = vec2(mix(vVistaPosition.z, vVistaPosition.x, edge),vVistaPosition.y);
  float row = floor(uv.y / .51);
  float column = uv.x / 1.24 + mod(row,2.) * .49;
  vec2 cell = vec2(floor(column),row);
  vec2 brick = vec2(fract(column),fract(uv.y / .51));
  vec2 joint = min(brick,1.-brick);
  float mortar = smoothstep(.008,.06,min(joint.x*2.,joint.y));
  float chip = vistaHash(cell);
  float grain = vistaNoise(uv * 1.75) * .09 + vistaNoise(uv * .31) * .14;
  float board = smoothstep(.75,.94,abs(n.y));
  float damp = vistaNoise(uv*vec2(.49,.12)+vec2(13.,-5.));
  float pattern = (.65+chip*.31+grain)*mix(.60,1.,mortar)*mix(.88,1.05,damp);
  diffuseColor.rgb *= mix(vec3(.87,.94,1.01),vec3(1.07,1.01,.90),chip);
  diffuseColor.rgb *= mix(pattern,.93+grain,board);
`;
const cliffShader = `
  vec3 p = vVistaPosition;
  vec3 n = normalize(vVistaNormal);
  vec2 uv = vec2(p.x*.79+p.z*.65,p.y+p.z*.12-p.x*.068);
  float cluster = vistaNoise(uv*.18) + .38*vistaNoise(uv*.46+13.);
  float grain = vistaNoise(uv*2.9)*.26 + vistaNoise(uv*1.19)*.40 + vistaNoise(uv*.57)*.34;
  float bed = uv.y*.53 + uv.x*.10 + cluster*2.2 + grain*.30;
  float seams = min(fract(bed),1.-fract(bed));
  float cracks = smoothstep(.006,.15,seams);
  float fissure = abs(sin(uv.x*.78-uv.y*.21+cluster*4.8 + grain));
  float cleft = mix(.69,1.,smoothstep(.01,.24,fissure));
  float relief = vistaNoise((uv+vec2(-.42,.63))*.63)-vistaNoise(uv*.63);
  float quartz = smoothstep(.54,.82,grain)*.42;
  float layered = mix(1.,.71+.29*cracks,smoothstep(.26,.82,cluster));
  float rock = (.59 + grain*.36 + cluster*.22 + relief*.61 + quartz*.62) * layered*mix(.76,1.,cleft);
  vec3 face=normalize(cross(dFdx(p),dFdy(p)));
  float cut=clamp(dot(face-n,vec3(-.5,.37,-.62)),-.32,.32);
  diffuseColor.rgb *= mix(rock, .82+grain*.35, smoothstep(.72,.97,n.y)*.65) * (1.+.50*cut);
`;
// Project all three local axes to keep the stone's grain the same size on a
// vertical wall, on a crest and inside the transition between the two.
const rockProjection = `
  vec3 vistaWeights(vec3 n) {
    vec3 w=pow(abs(n),vec3(4.));return w/max(dot(w,vec3(1.)),.0001);
  }
  float vistaSign(float v) {return v<0.?-1.:1.;}
  vec3 vistaTriplanar(sampler2D image, vec3 p, vec3 n, vec3 w) {
    vec3 a=texture2D(image,vec2(-vistaSign(n.x)*p.z,p.y)+vec2(.18,.53)).rgb;
    vec3 b=texture2D(image,vec2(p.x,-vistaSign(n.y)*p.z)+vec2(.64,.27)).rgb;
    vec3 c=texture2D(image,vec2(vistaSign(n.z)*p.x,p.y)+vec2(.31,.82)).rgb;
    return a*w.x+b*w.y+c*w.z;
  }
`;
const photoDetail = `
  vec3 n=normalize(vVistaNormal), w=vistaWeights(n);
  vec3 detail=vistaTriplanar(vistaRockPhoto,vVistaPosition*.145,n,w);
  vec3 broad=vistaTriplanar(vistaRockPhoto,vVistaPosition*.037+vec3(13.,7.,-10.),n,w);
  vec3 sampleColor=mix(detail,broad,.29);
  float value=dot(sampleColor,vec3(.2126,.7152,.0722));
  vec3 minerals=clamp(sampleColor/max(value,.023),vec3(.55),vec3(1.5));
  float grain=.46+1.36*smoothstep(.044,.096,value);
  diffuseColor.rgb *= grain*mix(vec3(1.),minerals,.18);
`;
const ashlarDetail = `
  vec3 n=normalize(vVistaNormal),w=vistaWeights(n);
  vec3 grains=vistaTriplanar(vistaRockPhoto,vVistaPosition*.32,n,w);
  float luma=dot(grains,vec3(.2126,.7152,.0722));
  diffuseColor.rgb *= .78+.46*smoothstep(.044,.103,luma);
`;
const normalDetail = `
  vec3 n=normalize(vVistaNormal), w=vistaWeights(n), p=vVistaPosition*.145;
  vec2 a=texture2D(vistaRockNormal,vec2(-vistaSign(n.x)*p.z,p.y)+vec2(.18,.53)).rg*2.-1.;
  vec2 b=texture2D(vistaRockNormal,vec2(p.x,-vistaSign(n.y)*p.z)+vec2(.64,.27)).rg*2.-1.;
  vec2 c=texture2D(vistaRockNormal,vec2(vistaSign(n.z)*p.x,p.y)+vec2(.31,.82)).rg*2.-1.;
  vec3 grain=vec3(0.,a.y,-a.x*vistaSign(n.x))*w.x + vec3(b.x,0.,-b.y*vistaSign(n.y))*w.y + vec3(c.x*vistaSign(n.z),c.y,0.)*w.z;
  grain-=n*dot(grain,n);
  normal=normalize(normal+(mat3(viewMatrix)*grain)*.93);
`;
function paintedStone(effect,{rockPhoto,rockNormal}={}) {
  const material = new THREE.MeshLambertMaterial({ vertexColors:true });
  material.onBeforeCompile = shader => {
    const varyings='varying vec3 vVistaPosition;\nvarying vec3 vVistaNormal;\n';
    shader.vertexShader = varyings + shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\nvVistaPosition = position; vVistaNormal = normal;');
    let inputs='';
    if(rockPhoto||rockNormal) inputs+=rockProjection;
    if(rockPhoto) {inputs+='\nuniform sampler2D vistaRockPhoto;\n';shader.uniforms.vistaRockPhoto={value:rockPhoto};}
    if(rockNormal) {inputs+='\nuniform sampler2D vistaRockNormal;\n';shader.uniforms.vistaRockNormal={value:rockNormal};}
    shader.fragmentShader = varyings + inputs + `
      float vistaHash(vec2 p) { return fract(sin(dot(p,vec2(41.37,183.16)))*43758.5453); }
      float vistaNoise(vec2 p) {
        vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
        return mix(mix(vistaHash(i),vistaHash(i+vec2(1,0)),f.x),mix(vistaHash(i+vec2(0,1)),vistaHash(i+vec2(1)),f.x),f.y);
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n{'+effect+'}'+(rockPhoto?'\n{'+(effect===stoneShader?ashlarDetail:photoDetail)+'}':''));
    if(rockNormal) shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n{'+normalDetail+'}');
  };
  material.customProgramCacheKey = () => effect+Number(!!rockPhoto)+Number(!!rockNormal);
  return material;
}

function archPoints(radius, spring) {
  const points = [];
  for (let i=0;i<=10;i++) {
    const angle = Math.PI * i / 30;
    points.push(new THREE.Vector2(radius - 2*radius*Math.cos(angle),spring + 2*radius*Math.sin(angle)));
  }
  for (let i=9;i>=0;i--) points.push(new THREE.Vector2(-points[i].x, points[i].y));
  return points;
}

function stronghold(rockPhoto) {
  const stone=batch(), details=batch(), glass=batch();
  const lights=[];
  const limestone=0xaa9e88, trim=0xc0b196, old=0x928977, shadow=0x454844;
  const block=(b,x,y,z,w,h,d,color=limestone)=>b.add(new THREE.BoxGeometry(w,h,d),x,y,z,color);
  const drum=(x,y,z,base,top,h,sides,color=limestone)=>stone.add(new THREE.CylinderGeometry(top,base,h,sides),x,y,z,color,Math.PI/sides);

  function archWall(x,y,z,width,height,depth,radius,spring,tint,ornate=false) {
    const opening=archPoints(radius,spring);
    const outline = new THREE.Shape();
    outline.moveTo(-width/2,0); outline.lineTo(-radius,0);
    opening.forEach(p=>outline.lineTo(p.x,p.y));
    outline.lineTo(radius,0); outline.lineTo(width/2,0); outline.lineTo(width/2,height);
    outline.lineTo(-width/2,height); outline.closePath();
    const profile=shape=>new THREE.ExtrudeGeometry(shape,{depth,bevelEnabled:false,curveSegments:4});
    stone.add(profile(outline),x,y,z-depth/2,tint);
    if (!ornate) return;
    // Voussoirs follow the two centres of the pointed vault, including its cusp.
    const outer=archPoints(radius+.83,spring);
    for(let i=0;i<opening.length-1;i++) {
      const a=opening[i].clone().lerp(opening[i+1],.035), b=opening[i+1].clone().lerp(opening[i],.035);
      const c=outer[i+1].clone().lerp(outer[i],.035), d=outer[i].clone().lerp(outer[i+1],.035);
      const wedge=new THREE.Shape([a,b,c,d]);
      stone.add(new THREE.ExtrudeGeometry(wedge,{depth:.45,bevelEnabled:false}),x,y,z+depth/2-.02,i%3===0?limestone:trim);
    }
    for(const side of [-1,1]) {
      block(stone,x+side*(radius+.36),y+spring/2,z+depth/2,.72,spring,.72,trim);
      block(stone,x+side*(radius+.36),y+spring,z+depth/2,1.15,.54,1.06,trim);
    }
  }

  function battlements(x,y,z,w,d,spacing=1.8,height=1.08) {
    block(stone,x,y-.34,z,w+.32,.67,d+.3,trim);
    const nx=Math.max(2,Math.round(w/spacing));
    const nz=Math.max(2,Math.round(d/spacing));
    for(let i=0;i<nx;i++) for(const side of [-1,1])
      block(stone,x+(i+.5-nx/2)*w/nx,y+height/2,z+side*(d/2-.21),w/nx*.57,height,.66);
    for(let j=1;j<nz-1;j++) for(const side of [-1,1])
      block(stone,x+side*(w/2-.23),y+height/2,z+(j+.5-nz/2)*d/nz,.66,height,d/nz*.54);
  }

  function lancet(x,y,z,w,h,lit=true) {
    const cut=new THREE.Shape();
    cut.moveTo(-w/2,0);cut.lineTo(w/2,0);cut.lineTo(w/2,h*.65); cut.lineTo(0,h);
    cut.lineTo(-w/2,h*.65);cut.closePath();
    details.add(new THREE.ShapeGeometry(cut),x,y,z,shadow);
    block(stone,x,y-.04,z+.04,w*1.4,.18,.3,trim);
    if(lit) {
      const pane=new THREE.Shape();
      pane.moveTo(-w*.28,h*.12);pane.lineTo(w*.28,h*.12);pane.lineTo(w*.28,h*.61);
      pane.lineTo(0,h*.82);pane.lineTo(-w*.28,h*.61);pane.closePath();
      glass.add(new THREE.ShapeGeometry(pane),x,y,z+.026,hash(x,y)>.45?0xffbd66:0xffe2a3);
      lights.push([x,y+h*.44,z+.065,h*.94]);
    }
  }

  function cover(x,y,z,r,h,profile,metal=0x596469,sides=10) {
    const shape=profile.map(([radius,level])=>new THREE.Vector2(radius*r,level*h));
    details.add(new THREE.LatheGeometry(shape,sides),x,y,z,metal,Math.PI/sides);
  }

  const spireRoof=[[.91,0],[1.08,.025],[1.08,.06],[.89,.10],[.65,.31],[.42,.56],[.19,.81],[.04,1]];
  const curvedRoof=[[.88,0],[1.14,.05],[1.16,.12],[.87,.18],[.64,.26],[.43,.41],[.26,.59],[.14,.79],[.055,1]];
  const domeRoof =[[1,0],[1.13,.06],[1.16,.13],[1.02,.17],[.99,.33],[.87,.50],[.59,.67],[.31,.77],[.15,.88],[.045,1]];

  function lanternTower(x,floor,z,height,r,kind) {
    const gallery=floor+height, sides=kind===2?8:10;
    drum(x,floor+height*.5,z,r*.91,r*.62,height,sides,old);
    drum(x,floor+height*.56,z,r*.87,r*.87,.34,sides,trim);
    drum(x,gallery-1.23,z,r*.65,r*1.08,2.35,sides,limestone);
    drum(x,gallery-.13,z,r*1.12,r*1.12,.58,sides,trim);
    const open=r*.98+1.06;
    for(let i=0;i<sides;i++) {
      const a=TAU*i/sides;
      drum(x+Math.cos(a)*r*.80,gallery+open*.52,z+Math.sin(a)*r*.80,r*.118,r*.102,open,sides,limestone);
      if(i%2===0) block(stone,x+Math.cos(a)*r,gallery-.69,z+Math.sin(a)*r,r*.26,1.13,r*.28,old);
    }
    drum(x,gallery+open+.04,z,r*1.02,r*1.06,.38,sides,trim);
    const capH=r*[1.60,1.03,2.95][kind];
    cover(x,gallery+open+.20,z,r*1.18,capH,[curvedRoof,domeRoof,spireRoof][kind],kind===1?0x696d66:0x566064,sides);
    drum(x,gallery+open+capH+.45,z,r*.10,.023,.98,sides,0xb8a988);
    for(const dx of [-.34,.34]) lancet(x+dx*r,gallery-r*2.8,z+r*.72,.29*r,.86*r);
  }

  function gable(x,y,z,w,h,d) {
    const slope =new THREE.Shape([new THREE.Vector2(-w/2,0),new THREE.Vector2(w/2,0),new THREE.Vector2(0,h)]);
    details.add(new THREE.ExtrudeGeometry(slope,{depth:d,bevelEnabled:false}),x,y,z-d/2,0x68716d);
    block(stone,x,y-.13,z,w*.96,.26,d*.98,trim);
    block(stone,x,y+h+.01,z,.20,.16,d+.20,0xb0a38b);
  }

  function bastion(x,floor,z,h,r,spire=false) {
    const top=floor+h;
    drum(x,floor+h/2,z,r*1.10,r*.89,h,10,old);
    drum(x,top-h*.38,z,r*.98,r,h*.047,10,trim);
    drum(x,top-.87,z,r*.91,r*1.18,1.62,10,trim);
    drum(x,top+.22,z,r*1.17,r*1.17,.68,10);
    for(let i=0;i<10;i++) {
      const a=i*TAU/10;
      if (!spire) stone.add(new THREE.BoxGeometry(r*.42,r*.41,r*.29),x+Math.sin(a)*r,top+.64+r*.16,z+Math.cos(a)*r,limestone,a);
    }
    for(const dx of [-.35,.35]) lancet(x+dx*r,top-r*1.65,z+r*.91,r*.28,r*.94);
    if(spire) {
      drum(x,top+1,z,r*.92,r*.62,1.8,10);
      cover(x,top+1.68,z,r*1.06,r*2.6,spireRoof,0x555e62);
      drum(x,top+1.86+r*2.6,z,.15,.024,.78,6,trim);
    }
  }

  // Gatehouse lower city and its arcade. The valley floor is visible between piers.
  for(let i=0;i<6;i++) {
    const x=-21+i*5.3, floor=2+i*.64, z=3.5-i*.38;
    archWall(x,floor,z,5.45,7.5,5.3,1.94,3.3,old);
    block(stone,x,floor+7.72,z,5.55,.57,5.8,trim);
    block(stone,x,floor+9.7,z,5.4,3.6,4.4,limestone);
    battlements(x,floor+11.5,z,5.3,4.4,1.32);
    for (const dx of [-1.1,.27,1.54]) lancet(x+dx,floor+8.8,z+2.21,.52,1.34);
    if(i%2===0) bastion(x-2.1,floor-1,z+2.5,13.05,1.52,i===2);
  }
  archWall(1,10,-2,21,10,7.6,3.1,3.5,old,true);
  for(const side of [-1,1]) {
    block(stone,side*10.4,13.8,-.7,4.6,8.7,9.7,old);
    bastion(side*12.2,10,2.1,11.2,2.0,true);
  }
  archWall(0,20,-2.8,21.3,21.6,6.8,6.0,4.3,limestone,true);
  // The deep machicolated cornice reads as a single bridge across the opening.
  block(stone,0,40.23,-2.85,22,.48,7.64,trim);
  block(stone,0,41.38,-2.85,22.12,1.68,7.24,old);
  block(stone,0,42.19,-2.85,22.5,.29,7.83,0xbcb19c);
  block(stone,0,42.60,-2.85,22.68,.64,8.04,limestone);
  block(stone,0,42.99,-2.85,22.98,.19,8.24,trim);
  for(let i=-8;i<=8;i++) {
    block(stone,i*1.04,41.67,1.12,.39,.77,.81,trim);
    block(stone,i*1.04,41.27,.95,.30,.35,.62,old);
  }
  for(const s of [-1,1]) {
    for(const sideZ of [-1,1]) {
      const x=s*9.52,z=-2.85+sideZ*2.98;
      block(stone,x,30.85,z,2.65,22.6,2.84,old);
      block(stone,x,41.25,z,3.26,.73,3.45,trim);
      block(stone,x,42.63,z,3.43,2.14,3.68,limestone);
      drum(x,43.47,z,2.38,2.98,1.09,4,trim);
      block(stone,x,43.92,z,4.23,.20,4.29,0x766f63);
      block(stone,x,44.80,z,4.26,1.48,4.35,limestone);
      block(stone,x,45.55,z,4.39,.21,4.48,trim);
      for(const u of [-.72,.72]) block(stone,x+u,43.49,z+1.86,.40,.66,.56,old);
      if(sideZ===1) {lancet(x,40.0,z+1.62,.45,1.34);lancet(x,36.3,z+1.45,.35,1.75);}
    }
    for(const dx of [5.3,7.2]) lancet(s*dx,38.1,.63,.60,1.75);
    // Projecting stacks of buttress stone express the load of the arch.
    block(stone,s*8.17,25.65,1.6,1.25,10.9,2.1,old);
    block(stone,s*8.17,31.25,1.37,1.18,.81,1.95,trim);
    for(let i=0;i<4;i++) block(stone,s*(2.3+i*1.85),41.44,.88,.49,.89,.82,old);
  }
  bastion(14.1,10,-7.55,16.6,2.58,true);
  bastion(-15.1,8,-6.55,13.1,2.85,false);

  // The lower keep projects towards the viewer. Its stair-step galleries and
  // pierced bell towers outline distinct silhouettes against the high gate.
  archWall(-12,5.0,8.5,11.7,10.2,6.6,2.7,3.1,old,true);
  block(stone,-12,17.1,8.5,11.8,3.85,6.9,limestone);
  block(stone,-12,19.3,8.5,12.3,.57,7.5,trim);
  for(let i=0;i<5;i++) {
    const x=-16.5+i*2.23;
    archWall(x,19.35,11.45,2.30,2.84,1.04,.79,1.04,limestone);
    block(stone,x-1.09,17.31,11.84,.47,2.9,.68,old);
  }
  block(stone,-12,22.31,10.5,12.06,.50,3.78,trim);
  block(stone,-10.38,22.31,7.35,6.1,5.68,3.7,limestone);
  gable(-10.38,25.17,7.35,6.62,2.63,4.37);
  for(const x of [-12.34,-10.38,-8.42]) lancet(x,21.61,9.23,.72,2.39);
  lanternTower(-19.9,7,7.30,14.2,1.60,1);
  lanternTower(-16.9,12.7,9.95,13.4,2.10,0);
  lanternTower(-10.2,17.5,4.23,11.2,2.39,1);
  lanternTower(-6.0,13.8,10.87,10.30,1.18,0);
  lanternTower(2.9,14.8,6.12,5.5,1.1,2);
  lanternTower(20.9,6.2,-5.78,13.3,1.34,2);
  lanternTower(-21.7,3.7,10.43,11,1.30,0);

  // Stepping gate stairs and a low street bring a human scale to the approach.
  for (let i=0;i<6;i++) {
    const x=8.2+i*3.05,z=6.7+i*.62,y=10.9-i*.54;
    block(stone,x,y-3.5,z,3.25,7.3,3.1,old);
    block(stone,x,y+.40,z,3.38,.38,3.42,trim);
    const building=1.95+1.85*hash(i,12);
    block(stone,x,y+building*.5,z-1.43,2.65,building,2.95,limestone);
    gable(x,y+building,z-1.43,2.99,1.4+hash(i,16),3.38);
    lancet(x,y+.68,z+.07,.56,1.14);
  }
  for(let i=0;i<4;i++) {
    const x=13.3+i*4.4,z=-3.2-i*.9;
    block(stone,x,7.5-i*.6,z,4.9,18,4.1,old);
    battlements(x,16.5-i*.6,z,4.7,4.1,1.35);
    for (const dx of [-1.1,1]) lancet(x+dx,13.4-i*.6,z+2.08,.4,1.22);
  }
  const result=new THREE.Group();
  result.name='High gate and lower curtain walls';
  result.add(stone.finish(paintedStone(stoneShader,{rockPhoto})),details.finish(new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide})));
  const panes=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,toneMapped:false});
  const glow=new THREE.ShaderMaterial({
    uniforms:{strength:{value:0},color:{value:new THREE.Color(0xffa345)}},
    vertexShader:`attribute float diameter; varying float vSize; void main(){vec4 p=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*p;vSize=diameter;gl_PointSize=clamp(diameter*1100./max(1.,-p.z),2.,30.);}`,
    fragmentShader:`uniform float strength;uniform vec3 color;varying float vSize;void main(){vec2 d=gl_PointCoord-.5;float r=dot(d,d);float f=exp(-r*37.)*(1.-smoothstep(.14,.25,r));gl_FragColor=vec4(color,strength*f);}`,
    transparent:true,depthWrite:false,blending:THREE.AdditiveBlending
  });
  const positions=[],diameters=[];
  for (const [x,y,z,d] of lights) {positions.push(x,y,z);diameters.push(d);}
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('diameter',new THREE.Float32BufferAttribute(diameters,1));
  const litPanes=glass.finish(panes),halos=new THREE.Points(geometry,glow);
  result.add(litPanes,halos);
  result.userData.setNight = value => {
    const t=smooth(.1,.93,value);
    panes.opacity=t*.96; glow.uniforms.strength.value=t*.42;
    litPanes.visible=halos.visible=t>.001;
  };
  result.userData.setNight(0);
  result.position.set(26,-.6,-110);
  result.scale.setScalar(.82);
  result.rotation.y=-.21;
  return result;
}

function pilgrimArcade(rockPhoto) {
  const stone=batch();
  const wall=0xa19680, edge=0xb9af96, damp=0x7c7d69, turfStone=0x918d73;
  const width=5.7, thickness=1.74, r=2.16, rim=.36;
  function block(x,y,z,w,h,d,color) {stone.add(new THREE.BoxGeometry(w,h,d),x,y,z,color);}
  function extrude(profile,depth,x,y,z,tint) {
    stone.add(new THREE.ExtrudeGeometry(new THREE.Shape(profile),{depth,bevelEnabled:false}),x,y,z-depth/2,tint);
  }
  function curve(a,radius) {return new THREE.Vector2(Math.cos(a)*radius,Math.sin(a)*radius);}
  const floor=i=>3.78+i*.17;
  for(let i=0;i<10;i++) {
    const x=i*width,base=floor(i),spring=base+2.56;
    const broken=i===2 || i===7 || i===9;
    if(!broken) {
      const face=[new THREE.Vector2(-width/2,-2.56),new THREE.Vector2(-r,-2.56)];
      for(let j=0;j<=16;j++) face.push(curve(Math.PI*(1-j/16),r));
      face.push(new THREE.Vector2(r,-2.56),new THREE.Vector2(width/2,-2.56),new THREE.Vector2(width/2,r+.85),new THREE.Vector2(-width/2,r+.85));
      extrude(face,thickness,x,spring,0,wall);
    }
    // Projecting wedge stones remain at the haunches of the collapsed spans.
    for(let j=0;j<13;j++) {
      if (broken && (i===9 ? j>3 : j>(i===7?2:4) && j<(i===7?9:11))) continue;
      const a=Math.PI*(1-(j+.035)/13),b=Math.PI*(1-(j+.965)/13);
      const wedge=[curve(a,r),curve(b,r),curve(b,r+rim),curve(a,r+rim)];
      const tint=j%4===0?wall:j%3===0?turfStone:edge;
      extrude(wedge,thickness+.20,x,spring,0,tint);
    }
    if(!broken) {
      for(let j=0;j<4;j++) {
        const dx=x+(j-1.5)*width/4;
        block(dx,spring+r+.92,0,width/4-.025,.30,thickness+.32,hash(i,j)>.5?edge:turfStone);
        if(hash(i+8,j)<.47) block(dx,spring+r+1.13,-.12,width/4*.93,.22,thickness*.77,damp);
      }
    }
  }
  for(let i=0;i<=10;i++) {
    const x=(i-.5)*width,base=floor(Math.min(9,i)),spring=base+2.56;
    // Foundations extend below the deepest grass surface throughout the drift.
    block(x,(base-4)*.5,0,1.53,base+4,2.43,damp);
    block(x,base+.89,0,1.27,2.28,2.03,wall);
    block(x,spring-.28,0,1.31,.71,2.04,wall);
    block(x,spring+.08,0,1.62,.28,2.27,edge);
    if(i%3===0 || i===10) {
      block(x,base-.06,.29,1.88,.47,2.87,damp);
      block(x,base+1.03,.67,.60,2.08,1.48,wall);
      block(x,base+2.09,.7,.72,.26,1.63,edge);
    }
    if(i===1||i===5||i===8) {
      block(x,spring+r+.88,0,.94,1.58,1.62,wall);
      block(x,spring+r+1.72,0,1.18,.20,1.85,edge);
    }
  }
  const mesh=stone.finish(paintedStone(stoneShader,{rockPhoto}));
  mesh.name='Broken roadside arcade';
  mesh.position.set(11.9,0,-90);
  mesh.rotation.y=-1.32;
  return mesh;
}

function terrainPatch(width, depth, sample, palette, material) {
  const points=[], indices=[], colors=[];
  for(let j=0;j<=depth;j++) for(let i=0;i<=width;i++) {
    const p=sample(i/width,j/depth);
    points.push(p[0],p[1],p[2]);
    if(i<width && j<depth) {
      const a=i+(width+1)*j,b=a+1,c=a+width+1,d=c+1;
      indices.push(a,c,b,b,c,d);
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  // Some patches are polar and others rectangular. Orient the surface toward daylight.
  const a=new THREE.Vector3(...points.slice(0,3)), b=new THREE.Vector3(...points.slice(3,6));
  const c=new THREE.Vector3(...points.slice(3*(width+1),3*(width+2)));
  if(c.sub(a).cross(b.sub(a)).y < 0) {
    for(let k=0;k<indices.length;k+=3) [indices[k+1],indices[k+2]]=[indices[k+2],indices[k+1]];
  }
  geometry.setIndex(indices);geometry.computeVertexNormals();
  const normals=geometry.getAttribute('normal');
  for(let i=0;i<points.length;i+=3) {
    const n=i/3, color=palette(points[i],points[i+1],points[i+2],normals.getX(n),normals.getY(n),normals.getZ(n));
    colors.push(color.r,color.g,color.b);
  }
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  return new THREE.Mesh(geometry,material);
}

const granite = new THREE.Color(0x6b6e6a), grass=new THREE.Color(0x667647), slate=new THREE.Color(0x585d62);
const snow=new THREE.Color(0xd0d4ce), turf=new THREE.Color(0x809052), paleRock=new THREE.Color(0x9b9788);
function rockColor(x,y,z,nx,ny,nz,alpine=true) {
  const m=fbm(x*.079,z*.079+y*.035), detail=noise(x*.56+z*.32,y*.52);
  const c=granite.clone().lerp(slate,1.-m).lerp(paleRock,smooth(.48,.83,m)*.76);
  const meadow=smooth(.62,.96,ny)*smooth(-3,5,y)*(1-smooth(19,41,y));
  c.lerp(grass,meadow*.85).lerp(turf,meadow*smooth(.40,.68,m)*.76);
  if(alpine) {
    c.lerp(paleRock,smooth(20,48,y)*smooth(.23,.78,m+ny*.19)*.62);
    const snowline=31+7*Math.sin(x*.019+2.1)+3.5*Math.cos(z*.041)-16*(m-.5);
    const shelf=smooth(.34,.84,ny*.97+nz*.14-nx*.20+(m-.5)*1.19);
    c.lerp(snow, shelf * smooth(snowline-2.1,snowline+3,y)*.88);
  }
  return c.multiplyScalar(.89+m*.22+.075*(detail-.5));
}

function mountainRing(layer,material) {
  const peaks=[[-1.38,.82,.20],[-.97,.70,.14],[-.76,.75,.089],[-.64,.92,.078],[-.51,.62,.105],[-.37,.46,.1],
    [.62,.45,.18],[.79,.94,.13],[.95,.7,.18],[1.33,.94,.19],[1.7,.63,.16],[2.11,.76,.18],[2.7,.59,.24],[-2.74,.64,.2],[-2.17,.7,.17],[-1.76,.6,.16]];
  const seed=layer*93;
  function sample(u,v) {
    const angle=-Math.PI+u*TAU, dx=Math.sin(angle), dz=-Math.cos(angle);
    const radius=[112,173,239][layer] + v*[66,74,72][layer] + 10*Math.sin(angle*5+layer)+4*Math.sin(angle*9+layer);
    const x=dx*radius,z=dz*radius;
    const crest=.49+.10*Math.sin(angle*9+layer)+.08*Math.sin(angle*17+layer);
    let peak=0;
    for(const [position,height,width] of peaks) {
      const shift = Math.sin(position*8+layer)*.039*layer;
      const distance=Math.abs(angle-position-shift);
      peak=Math.max(peak,height*Math.exp(-Math.pow(distance/(width+.062),1.48)*1.42));
    }
    const open = smooth(.115,.36,Math.abs(angle-.18));
    const rough = fbm(x*.082+seed,z*.079+seed);
    const ridge = 1-Math.abs(2*noise(x*.108+seed,z*.06+seed)-1);
    const flank=Math.abs(v-crest)/(v<crest?crest:1-crest);
    const backbone = Math.pow(Math.max(0,1-Math.pow(flank,1.20)),.89);
    const weight=.18+.82*backbone;
    const westernSlope=angle<0 ? .70+.30*smooth(.92,1.84,-angle) : 1.;
    const lift=([14,21,24][layer]+peak*[55,62,66][layer])*(.17+.83*open)*westernSlope;
    const ledge = noise(x*.068+z*.023,z*.042+seed)*4.5;
    const broken = Math.max(0, .6-Math.abs(rough*4.1 - 2.5))*ledge;
    const h = -12 + backbone*lift + weight*open*((rough-.46)*23+ridge*4.4+broken) + 4*Math.sin(4.1*angle + layer)*backbone;
    return [x,h,z];
  }
  const mesh=terrainPatch(layer===0?480:360,layer===0?47:36,sample,rockColor,material);
  mesh.name=['Near alpine ridge','Middle alpine ridge','Distant alpine ridge'][layer];
  return mesh;
}

const reservoirLevel=-5.8;
const basinCenter=z=>-77+6.0*Math.sin((z+12)*.028)+3.6*Math.sin(z*.063);
const basinWidth=z=>36+3*Math.sin(z*.044+.6);
function shoreline(x,z) { return Math.hypot((x-basinCenter(z))/basinWidth(z),(z+12)/132); }
function reservoirBed(x,z) {
  const q=shoreline(x,z), variation=fbm(x*.08+18,z*.083);
  const outerBank=smooth(54,94,-x), terrace=smooth(1.03,1.23,q);
  let h=reservoirLevel-7.6+8.8*smooth(.78,1.035,q) + terrace*(1.2+outerBank*4.7);
  h+=smooth(1.15,1.44,q)*outerBank*(4.6+4.4*variation);
  h+=smooth(.85,1.08,q)*(variation-.48)*2.2;
  h=mix(h,-21,smooth(1.44,1.93,q));
  // The tower is built on the spine of a small island, with two lower shingle spits.
  const islet=Math.hypot((x+67.5+1.23*Math.sin(z*.24))/12.8,(z+43)/20.0);
  h=Math.max(h,reservoirLevel-3.8+(1-smooth(.22,1.24,islet))*(8.9+1.27*variation));
  return h;
}

function cragHeight(x,z) {
  // The cliff edge runs diagonally above the right verge. Two benches split the
  // long face and a broken spur descends towards the lower wall of the gate.
  const front=45 - z*.07 + 5*Math.sin(z*.072)+3*Math.sin(z*.19);
  const cross=x-front;
  const length=Math.exp(-Math.pow((z+72)/58,4));
  const profile=smooth(-13,-3,cross)*5.8+smooth(-1.5,3.3,cross)*13+smooth(7,14,cross)*9;
  const r=fbm(x*.12+74,z*.15+25),r2=noise(x*.49,z*.39);
  const rag=(5+14*noise(x*.083,z*.05))*(r-.4)+1.55*(r2-.5);
  const height=(profile+rag)*smooth(-17,-7,cross)*(0.8+.37*Math.sin(z*.049+.2)+.23*Math.sin(z*.12))*length;
  const shelfX=x+1.65*Math.sin(z*.41)+1.0*Math.sin(z*.79);
  const shelfZ=z+3.4*noise(x*.29+13,z*.22)+1.5*Math.sin(x*.46);
  const foundation=13.0*Math.exp(-Math.pow((shelfX-25)/20,4)-Math.pow((shelfZ+119)/10,4));
  const lower=5.5*Math.exp(-Math.pow((shelfX-12)/22,4)-Math.pow((shelfZ+114)/12,4));
  const eastFoot=-17+14*smooth(-15,2,x);
  const hollow=smooth(20,49,-x)*smooth(-170,-133,z)*(1-smooth(-49,-18,z));
  const woodlands=-17.5+hollow*(9+3*Math.sin(x*.073+z*.035)+4*fbm(x*.063,z*.048));
  let bedrock=Math.max(eastFoot+height,eastFoot+foundation+lower*.64,woodlands);
  if(x < -15) bedrock=mix(Math.min(bedrock,reservoirLevel-1.6),bedrock,smooth(.92,1.13,shoreline(x,z)));
  // The fixed vista drifts laterally by 2.4 m while the road winds and rises.
  // Cut a wider channel below the lowest possible road deck through this field.
  const trackCut=(1-smooth(8,13,Math.abs(x)))*smooth(-117,-108,z);
  return mix(bedrock,Math.min(-5.5,bedrock),trackCut);
}

function outcrop(material) {
  const mesh=terrainPatch(180,114,(u,v)=>{
    const x=-125+u*247,z=-170+v*171;
    return [x,cragHeight(x,z),z];
  },(x,y,z,nx,ny,nz)=>rockColor(x,y,z,nx,ny,nz,false),material);
  mesh.name='Gate foundations and exposed eastern cliff';
  return mesh;
}

function exposedRock(material,ranges) {
  const points=[],colors=[];
  function boulder(x,y,z,rx,h,rz,seed) {
    const sides=8,rings=[];
    const skew=(hash(seed,15)-.5)*rx*.91,skewZ=(hash(seed,18)-.5)*rz*.63;
    const spin=(hash(seed,45)-.5)*2.30;
    for (let j=0;j<4;j++) {
      const ring=[];
      for(let i=0;i<sides;i++) {
        const a=(i+.47*hash(i,seed))/sides*TAU;
        const r=(.78+.38*hash(i,seed+4))*[.84,1.,.96,.56][j]*(.92+.14*hash(i+j,seed));
        const elevation=[-1.42,.035,.73,1.][j]+.39*(hash(i,seed+51)-.5)+.12*(hash(i,seed+j*5)-.5);
        const localX=Math.cos(a)*rx*r,localZ=Math.sin(a)*rz*r;
        ring.push([x+localX*Math.cos(spin)-localZ*Math.sin(spin)+skew*(j/3),y+elevation*h,z+localX*Math.sin(spin)+localZ*Math.cos(spin)+skewZ*(j/3)]);
      }
      rings.push(ring);
    }
    function facet(a,b,c,color) {
      points.push(...a,...b,...c);
      for(let i=0;i<3;i++) colors.push(color.r,color.g,color.b);
    }
    const color=slate.clone().lerp(paleRock,.12+.60*hash(seed,91));
    for(let level=0;level<3;level++) for(let i=0;i<sides;i++) {
      const next=(i+1)%sides, a=rings[level][i],b=rings[level+1][i],c=rings[level+1][next],d=rings[level][next];
      const face=color.clone().multiplyScalar(.83+hash(i,seed+36)*.24+level*.043);
      facet(a,b,d,face);facet(d,b,c,face);
    }
    const cap=color.clone().lerp(y>23?paleRock:grass,y>23?.44:.24);
    for(let i=1;i<sides-1;i++) facet(rings[3][0],rings[3][i+1],rings[3][i],cap);
  }
  for(let i=0;i<290;i++) {
    const z=mix(-148,-27,hash(i,31));
    const front=45 - z*.07 + 5*Math.sin(z*.072)+3*Math.sin(z*.19);
    const x=front+mix(-9,17,hash(i,68)), y=cragHeight(x,z);
    if(y < 5) continue;
    const large=hash(i,76);
    boulder(x,y-.5,z,1.1+large*3.8,1+large*5.0,1.3+hash(i,13)*2.95,i+45);
  }
  // Eroded ribs crop through the bedrock at the crest. Their orientation and
  // width change independently of the larger, smoothly folded mountain flank.
  for(const [layer,range] of ranges.slice(0,2).entries()) {
    const geo=range.geometry,position=geo.attributes.position,normal=geo.attributes.normal;
    for(let i=0;i<1550;i++) {
      const seed=i+701+layer*1961,index=Math.floor(hash(i,layer+94)*position.count);
      const x=position.getX(index),y=position.getY(index),z=position.getZ(index);
      if(y<16 || y>26 && normal.getY(index)<.30 || z>53 || noise(x*.10,z*.072)<.49) continue;
      const scale=.59+hash(seed,39)*1.3;
      boulder(x,y-1.05,z,scale*1.33,scale*(1.25+hash(seed,88)*1.63),scale*1.86,seed);
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='Fractured rock on the cliff benches';
  return mesh;
}

function lakeShore(material) {
  const pebbles=new THREE.Color(0x9a9982), gravel=new THREE.Color(0x70776e), forestFloor=new THREE.Color(0x566844);
  const shore=terrainPatch(106,164,(u,v)=>{
    const x=-162+u*146,z=-175+v*325;
    return [x,reservoirBed(x,z),z];
  },(x,y,z,nx,ny,nz)=>{
    const m=fbm(x*.17,z*.11),above=y-reservoirLevel;
    const base=gravel.clone().lerp(pebbles,m).lerp(paleRock,smooth(.08,.7,above)*(1-smooth(.9,2.15,above))*.57);
    return base.lerp(forestFloor,smooth(1.4,3.1,above)*smooth(.45,.94,ny)*(.61+.34*m));
  },material);
  shore.name='Terraced reservoir banks and island';
  return shore;
}

function waterSurface() {
  const outline=[];
  for(let i=0;i<124;i++) {
    const a=TAU*i/124,z=-12+132*1.055*Math.sin(a);
    outline.push(new THREE.Vector2(basinCenter(z)+basinWidth(z)*1.055*Math.cos(a),-z));
  }
  const shader={
    name:'Reservoir water',
    uniforms:THREE.UniformsUtils.merge([THREE.UniformsLib.fog,{
      tDiffuse:{value:null},color:{value:null},textureMatrix:{value:new THREE.Matrix4()},
      clock:{value:0},sunDirection:{value:new THREE.Vector3(-.3,.5,-.8)},weather:{value:new THREE.Vector2()}
    }]),
    vertexShader:`
      uniform mat4 textureMatrix; varying vec4 mirrorUV;varying vec3 world;
      #include <fog_pars_vertex>
      void main(){
        mirrorUV=textureMatrix*vec4(position,1.);world=(modelMatrix*vec4(position,1.)).xyz;
        vec4 mvPosition=modelViewMatrix*vec4(position,1.);gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader:`
      uniform sampler2D tDiffuse;uniform vec3 sunDirection;uniform vec2 weather;uniform float clock;
      varying vec4 mirrorUV;varying vec3 world;
      #include <fog_pars_fragment>
      void main(){
        vec2 p=world.xz;
        float chop=1.+weather.x*.75;
        vec2 slope=vec2(sin(p.x*.72+p.y*.17+clock*1.33)+.57*cos(p.x*1.53-p.y*.81+clock*1.94),
          .61*sin(p.y*1.18+p.x*.48+clock*1.11)+.54*sin(p.x*.15+p.y*2.77-clock*2.2));
        slope+=.32*vec2(cos(p.y*3.56+p.x*1.19-clock*2.42),sin(p.x*3.17+p.y*1.84+clock*2.7));
        vec3 n=normalize(vec3(slope.x*.047*chop,1.,slope.y*.049*chop));
        vec3 viewDir=normalize(cameraPosition-world);
        float fresnel=pow(1.-clamp(dot(viewDir,n),0.,1.),3.);
        vec2 uv=mirrorUV.xy/mirrorUV.w;
        vec2 ripple=slope*.0019*chop;
        vec3 reflected=texture2D(tDiffuse,clamp(uv+ripple,.002,.998)).rgb;
        vec3 deep=mix(vec3(.008,.036,.071),vec3(.002,.008,.023),weather.y);
        vec3 water=mix(deep,reflected*vec3(.51,.69,.88),.20+.43*fresnel);
        float sparkle=pow(max(0.,dot(viewDir,reflect(-sunDirection,n))),144.);
        water+=vec3(1.,.84,.58)*sparkle*(1.-weather.x*.81)*(1.-weather.y*.89)*.84;
        gl_FragColor=vec4(water,1.);
        #include <fog_fragment>
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`
  };
  const lake=new Reflector(new THREE.ShapeGeometry(new THREE.Shape(outline)),{
    textureWidth:448,textureHeight:256,clipBias:.002,multisample:0,shader
  });
  lake.name='Alpine reservoir'; lake.rotation.x=-Math.PI/2;lake.position.y=reservoirLevel;lake.material.fog=true;
  const capture=lake.onBeforeRender,uniforms=lake.material.uniforms;
  let lastClock=-100;
  const lastEye=new THREE.Vector3(999,0,0),lastOrientation=new THREE.Quaternion();
  lake.onBeforeRender=function(renderer,scene,camera){
    // Reproject the last planar capture between updates. The landscape drifts slowly.
    if(Math.abs(uniforms.clock.value-lastClock)<.17 && lastEye.distanceToSquared(camera.position)<.30 && lastOrientation.angleTo(camera.quaternion)<.048) return;
    capture.call(this,renderer,scene,camera);
    lastClock=uniforms.clock.value;lastEye.copy(camera.position);lastOrientation.copy(camera.quaternion);
  };
  lake.userData.update=(time,direction,rain,night)=>{
    uniforms.clock.value=time;uniforms.sunDirection.value.copy(direction);uniforms.weather.value.set(rain,night);
  };
  return lake;
}

function intakeWorks(rockPhoto) {
  const walls=batch(), slateRoof=0x777f78, limestone=0xa9a18c, band=0xc0b49a;
  function block(x,y,z,w,h,d,color) {walls.add(new THREE.BoxGeometry(w,h,d),x,y,z,color);}
  const x=-67.4,z=-43.4, y=reservoirLevel;
  function drum(dx,level,dz,r0,r1,h,color,sides=10) {walls.add(new THREE.CylinderGeometry(r1,r0,h,sides),x+dx,y+level,z+dz,color,Math.PI/sides);}
  // Bare masonry at the waterline, then a maintenance walkway and a lantern gallery.
  drum(0,2,0,4.14,3.62,7.4,0x7a7a69);
  drum(0,6.1,0,3.76,3.76,.66,band);
  drum(0,7.65,0,2.84,2.54,2.63,limestone);
  drum(0,8.97,0,2.74,3.21,.54,band);
  for(let i=0;i<8;i++) {
    const a=TAU*i/8;
    drum(Math.cos(a)*2.38,10.27,Math.sin(a)*2.38,.27,.23,2.46,limestone,8);
  }
  drum(0,11.63,0,2.90,3.24,.44,band);
  const roof=new THREE.LatheGeometry([[3.43,0],[3.49,.16],[2.93,.46],[2.09,1.15],[1.12,1.72],[.08,2.40]].map(([r,h])=>new THREE.Vector2(r,h)),10);
  walls.add(roof,x,y+11.85,z,slateRoof,Math.PI/10);
  drum(0,14.46,0,.13,.018,.64,band,6);
  for(let i=0;i<9;i++) {
    const dx=-3.6-i*3.95;
    block(x+dx,y+3.8,z,4.04,.46,2.47,band);
    block(x+dx,y+4.25,z+1.07,3.97,.69,.33,limestone);
    block(x+dx,y+4.25,z-1.07,3.97,.69,.33,limestone);
    block(x+dx-1.74,y+.30,z,1.17,6.62,2.50,0x858371);
    block(x+dx-1.74,y+3.22,z,1.64,.61,2.62,band);
  }
  const works=walls.finish(paintedStone(stoneShader,{rockPhoto}));works.name='Intake tower and sluice footbridge';
  return works;
}

function forest() {
  const positions=[],colors=[];
  const needles=new THREE.Color(0x384c3e),lit=new THREE.Color(0x5c694b);
  let serial=17;
  const rand=()=>hash(serial++,13);
  function fir(x,y,z,height) {
    const base=needles.clone().lerp(lit,rand()*.78),angle0=rand()*TAU;
    const trunkLean=(rand()-.45)*height*.13;
    for(let layer=0;layer<3;layer++) {
      const level=layer*.23,rad=height*(.197-.048*layer), top=y+height*(.63+layer*.183);
      for(let side=0;side<7;side++) {
        const a=angle0+(side/7+layer*.12)*TAU,b=a+TAU/7;
        const y1=y+height*(.08+level+.052*hash(side,layer+height));
        const y2=y+height*(.08+level+.052*hash((side+1)%7,layer+height));
        positions.push(x+Math.sin(a)*rad,y1,z+Math.cos(a)*rad, x+Math.sin(b)*rad,y2,z+Math.cos(b)*rad, x+trunkLean*(.45+level),top,z);
        const shade=base.clone().multiplyScalar(.87+.14*rand());
        for(let q=0;q<3;q++) colors.push(shade.r,shade.g,shade.b);
      }
    }
  }
  for(let i=0;i<890;i++) {
    const x=mix(-44,113,rand()),z=mix(-148,-33,rand()),y=cragHeight(x,z);
    // Protect the architectural silhouette; catch the grassy benches on either side.
    if (y<3.7 || Math.abs(x-22)<21 && Math.abs(z+108)<13) continue;
    const slope=Math.hypot(cragHeight(x+.6,z)-y,cragHeight(x,z+.6)-y)/.6;
    if(slope>1.2 || noise(x*.062+13,z*.065)<.47) continue;
    fir(x,y-.18,z,mix(1.4,4.0,rand()));
  }
  for(let i=0;i<480;i++) {
    const z=mix(-151,-53,rand());
    const x=-mix(42,108,rand());
    const y=Math.max(cragHeight(x,z),reservoirBed(x,z));
    if (noise(x*.046,z*.051)<.49 || y < reservoirLevel+.73) continue;
    fir(x,y-.16,z,mix(2.1,4.7,rand()));
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  const trees=new THREE.Mesh(geometry,new THREE.MeshLambertMaterial({vertexColors:true,side:THREE.DoubleSide}));
  trees.name='Fir stands on the lower scree';
  return trees;
}

function shoreWoodland() {
  const crowns=[],trunks=[], green=new THREE.Color(0x48623d),goldGreen=new THREE.Color(0x849347),blueGreen=new THREE.Color(0x465d50);
  for(let i=0;i<1850;i++) {
    const x=mix(-149,-31,hash(i,88)),z=mix(-152,124,hash(i,16));
    const q=shoreline(x,z),y=reservoirBed(x,z);
    if(q<.90 || q>1.58 || y<reservoirLevel+1.2 || fbm(x*.068,z*.067)<.51) continue;
    if(x>-47 && z>-23 && z<36 && hash(i,81)<.75) continue;
    const h=mix(2.85,6.72,hash(i,28));
    const color=green.clone().lerp(hash(i,33)>.48?goldGreen:blueGreen,hash(i,52)*.86);
    const base=Math.max(y, x>=-125 && z<=1 ? cragHeight(x,z) : -100);
    trunks.push([x,base-.21,z,h]);
    const narrow=hash(i,14)>.67, spread=h*(narrow?.23:.33)*(.86+.39*hash(i,4));
    for(let lobe=0;lobe<14;lobe++) {
      const a=lobe*2.40+TAU*hash(i,7)+hash(i,lobe+9)*.73;
      const t=(lobe+.25)/14,level=(narrow?.38:.43)+t*(narrow?.65:.53);
      const offset=spread*Math.sin(Math.PI*(.06+.93*t))*(.65+.45*hash(i,lobe+1));
      const r=spread*(.47+.27*hash(i,lobe+59))*(.80+.20*Math.sin(Math.PI*t));
      const tint=color.clone().multiplyScalar(.79+.15*t+.19*hash(i,lobe+94));
      crowns.push([x+Math.cos(a)*offset,base+h*(level+.07*hash(i,lobe)),z+Math.sin(a)*offset,
        r,r*(narrow?.96:.73)*(.78+.33*hash(i,lobe+22)),r*(.77+.36*hash(i,lobe+42)),a,tint]);
    }
  }
  const lobe=new THREE.IcosahedronGeometry(1,0),p=lobe.attributes.position;
  const colors=[];
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    const rough=.84+.36*noise(x*7.2+z*3.7,y*6.7-z*1.2);
    p.setXYZ(i,x*rough,y*rough,z*rough);
    const light=.67+.29*smooth(-.52,.82,y)+.25*smooth(-.59,.94,-x*.66+y*.61-z*.25);
    colors.push(light*1.05,light,light*.90);
  }
  lobe.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));lobe.computeVertexNormals();
  const leaves=new THREE.MeshLambertMaterial({vertexColors:true});
  leaves.onBeforeCompile=shader=>{
    shader.vertexShader='varying vec3 twigPosition;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\ntwigPosition=(modelMatrix*instanceMatrix*vec4(position,1.)).xyz;');
    shader.fragmentShader=`varying vec3 twigPosition;
      float leafHash(vec2 q){return fract(sin(dot(q,vec2(35.72,115.42)))*32571.56);}
      float leafNoise(vec2 q){vec2 i=floor(q),f=fract(q);f=f*f*(3.-2.*f);return mix(mix(leafHash(i),leafHash(i+vec2(1,0)),f.x),mix(leafHash(i+vec2(0,1)),leafHash(i+1.),f.x),f.y);}
    `+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
      vec2 foliageUV=vec2(twigPosition.x*.72+twigPosition.z*.66,twigPosition.y+twigPosition.z*.32);
      float needles=leafNoise(foliageUV*4.75)*.64+leafNoise(foliageUV*11.3)*.36;
      float mass=leafNoise(foliageUV*1.92);
      vec3 facet=normalize(cross(dFdx(twigPosition),dFdy(twigPosition)));
      float facing=abs(dot(facet,normalize(cameraPosition-twigPosition)));
      if(needles<.14 || (facing<.63 && needles<.24+.18*mass)) discard;
      diffuseColor.rgb*=.56+.64*needles+.38*mass;
    `);
  };
  const foliage=new THREE.InstancedMesh(lobe,leaves,crowns.length);
  const stems=new THREE.InstancedMesh(new THREE.CylinderGeometry(.077,.127,1,5),new THREE.MeshLambertMaterial({color:0x595443}),trunks.length*3);
  const dummy=new THREE.Object3D();
  for(let i=0;i<crowns.length;i++) {
    const [x,y,z,rx,ry,rz,a,c]=crowns[i];dummy.position.set(x,y,z);dummy.rotation.y=a;dummy.scale.set(rx,ry,rz);dummy.updateMatrix();
    foliage.setMatrixAt(i,dummy.matrix);foliage.setColorAt(i,c);
  }
  const up=new THREE.Vector3(0,1,0),direction=new THREE.Vector3();
  for(let i=0;i<trunks.length;i++) {
    const [x,y,z,h]=trunks[i];dummy.rotation.set(0,0,0);dummy.position.set(x,y+h*.28,z);dummy.scale.set(h*.26,h*.62,h*.26);dummy.updateMatrix();stems.setMatrixAt(i*3,dummy.matrix);
    for(let branch=0;branch<2;branch++) {
      const a=hash(i,branch+53)*TAU,dx=Math.cos(a)*h*.18,dz=Math.sin(a)*h*.18,dy=h*(.25+.09*hash(i,branch+33));
      direction.set(dx,dy,dz);const length=direction.length();
      dummy.position.set(x+dx*.5,y+h*.36+dy*.5,z+dz*.5);dummy.quaternion.setFromUnitVectors(up,direction.normalize());
      dummy.scale.set(h*.15,length,h*.15);dummy.updateMatrix();stems.setMatrixAt(i*3+branch+1,dummy.matrix);
    }
  }
  foliage.computeBoundingSphere();stems.computeBoundingSphere();
  const group=new THREE.Group();group.name='Alder and oak belts along the water';group.add(foliage,stems);
  return group;
}

export function makeVista({rockPhoto,rockNormal}={}) {
  const group=new THREE.Group();
  group.name='Mountain pass';
  const stone=paintedStone(cliffShader,{rockPhoto,rockNormal});
  const ranges=[0,1,2].map(layer=>mountainRing(layer,stone));
  group.add(...ranges);
  const castle=stronghold(rockPhoto);
  const lake=waterSurface();
  group.add(outcrop(stone),exposedRock(stone,ranges),castle,pilgrimArcade(rockPhoto),lakeShore(stone),lake,intakeWorks(rockPhoto),forest(),shoreWoodland());
  group.userData.setNight=castle.userData.setNight;
  group.userData.updateWater=lake.userData.update;
  return group;
}
