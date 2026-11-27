import * as THREE from 'three';
import { makeCauseway } from './causeway.js';

const LENGTH = 320;
const SECTION = 32;
const TAU = 2 * Math.PI;
const phase = TAU / LENGTH;
const wrap = (n, period) => ((n % period) + period) % period;
const BRIDGE_START = 78, BRIDGE_END = 179;
const ease = (lo,hi,x) => {
  const t = Math.max(0,Math.min(1,(x-lo)/(hi-lo)));
  return t*t*(3-2*t);
};

export function bridgeWeight(distance) {
  const s = distance >= 0 && distance <= LENGTH ? distance : wrap(distance,LENGTH);
  return ease(BRIDGE_START,96,s) * (1-ease(161,BRIDGE_END,s));
}

function approachLift(s) {
  if(s<64 || s>193) return 0;
  return 6.8 * Math.sin(Math.PI * (s-64)/129) ** 2;
}

function roadLevel(s) {
  const a=s*phase;
  return 1.16*Math.sin(a)+.44*Math.sin(3*a-.15)+.19*Math.sin(5*a+.3)+approachLift(s);
}

function deckProfile(dx,s) {
  return roadLevel(s) - .035*Math.min(1,dx*dx/3.1);
}

function pathAt(s) {
  const a = s * phase;
  const track=1.48*Math.sin(2*a)+.65*Math.sin(4*a+.65)+.28*Math.sin(7*a-.9);
  const bend=ease(70,93,s)*(1-ease(164,187,s));
  return THREE.MathUtils.lerp(track,2.97*Math.sin((s-84)*TAU/73-.75),bend);
}

export function roadCenter(z, distance) {
  return pathAt(wrap(distance - z, LENGTH));
}

function heightAt(x, s, center = pathAt(s)) {
  const a = phase * s;
  const dx = x - center;
  const flank = Math.max(0, Math.abs(dx) - 1.6);
  const toe = 1 - Math.exp(-flank * flank * 0.07);
  const upper = dx > 0;
  const relief = (upper ? 9.8 : -14.0) * (1 - Math.exp(-flank * (upper ? 0.043 : 0.023)));
  const waves = 0.62 * Math.sin(3 * a + dx * 0.23) + 0.43 * Math.cos(5 * a - dx * 0.12)
    + 0.26 * Math.sin(8 * a + dx * 0.45);
  // The girders span a real ravine. Both verges and the ground under the road
  // descend, while the wheel-contact surface follows the separate deck profile.
  const ravine=bridgeWeight(s)*(1-ease(32,118,Math.abs(dx)));
  const cut=(25.5+2.7*Math.cos(dx*.103+s*.06))*ravine;
  return deckProfile(dx,s) + toe*(relief+waves*(1-Math.exp(-flank*.13))) - cut;
}

export function groundHeight(x, z, distance) {
  const s=wrap(distance-z,LENGTH), center=pathAt(s), dx=x-center;
  if(s>=BRIDGE_START && s<=BRIDGE_END && Math.abs(dx)<=2.70) return deckProfile(dx,s);
  return heightAt(x,s,center);
}

function onMasonry(x,s) {
  return s>=BRIDGE_START-.3 && s<=BRIDGE_END+.3 && Math.abs(x-pathAt(s))<4.3;
}

function generator(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

function makeNoise() {
  const next = generator(91371);
  const size = 256;
  const table = Float32Array.from({ length: size * size }, next);
  const smooth = t => t * t * (3 - 2 * t);
  function noise(x, y, nx, ny) {
    x *= nx / size;
    y *= ny / size;
    const i = Math.floor(x), j = Math.floor(y);
    const u = smooth(x - i), v = smooth(y - j);
    const row = (j % ny) * size, nextRow = ((j + 1) % ny) * size;
    const col = i % nx, nextCol = (i + 1) % nx;
    return (1 - v) * ((1 - u) * table[row + col] + u * table[row + nextCol])
      + v * ((1 - u) * table[nextRow + col] + u * table[nextRow + nextCol]);
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      data[i] = 255 * (noise(x, y, 5, 5) * 0.47 + noise(x, y, 12, 12) * 0.3
        + noise(x, y, 33, 33) * 0.16 + noise(x, y, 73, 73) * 0.07);
      data[i + 1] = 255 * (0.52 * noise(x, y, 63, 57) + 0.48 * table[i / 4]);
      data[i + 2] = 255 * (0.47 * noise(x, y, 127, 19) + 0.36 * noise(x, y, 59, 15)
        + 0.17 * noise(x, y, 211, 93));
      data[i + 3] = 255 * noise(x, y, 47, 40);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function grassImprint() {
  // A top-down thatch layer keeps small stems and shadows between the 3D tufts.
  const rand = generator(312805), size = 256;
  const shades = new Float32Array(size * size).fill(.51);
  function mark(x, y, value, weight) {
    const i = (Math.floor(y) & 255) * size + (Math.floor(x) & 255);
    shades[i] += (value - shades[i]) * weight;
  }
  for (let i = 0; i < 3700; i++) {
    const u = size * rand(), v = size * rand(), direction = rand() * TAU;
    const lit = .43 + .5 * rand();
    for (let j = 0; j < 5; j++) {
      const a = direction + (rand() - .5) * 2.6, length = 2 + 9 * rand();
      const dx = Math.cos(a), dy = Math.sin(a), count = Math.ceil(length * 1.4);
      for (let k = 0; k <= count; k++) {
        const f = k / count, x = u + dx * f * length + f * f * 1.2, y = v + dy * f * length;
        mark(x + .8, y + 1.1, .19, .51);
        mark(x, y, lit * (.65 + .4 * f), .7);
      }
    }
  }
  const data = Uint8Array.from(shades, x => x * 255);
  const texture = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function groundMaterial(trackPhoto, turfPhoto, wetness) {
  const material = new THREE.MeshLambertMaterial();
  const noise = makeNoise(), thatch = grassImprint();
  for(const photo of [trackPhoto,turfPhoto]) {
    if(!photo) continue;
    photo.wrapS = photo.wrapT = THREE.RepeatWrapping;
    photo.colorSpace = THREE.SRGBColorSpace;
    photo.anisotropy = 4;
    photo.needsUpdate = true;
  }
  material.customProgramCacheKey = () => 'meadow-track-' + !!trackPhoto + '-turf-' + !!turfPhoto;
  material.onBeforeCompile = shader => {
    shader.uniforms.meadowNoise = { value: noise };
    shader.uniforms.meadowThatch = { value: thatch };
    shader.uniforms.trackWetness = wetness;
    if(trackPhoto) shader.uniforms.trackPhoto = {value:trackPhoto};
    if(turfPhoto) shader.uniforms.turfPhoto = {value:turfPhoto};
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec3 fieldCoord;
        varying vec3 vField;`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n vField = fieldCoord;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform sampler2D meadowNoise;
        uniform sampler2D meadowThatch;
        uniform float trackWetness;
        ${trackPhoto ? 'uniform sampler2D trackPhoto;' : ''}
        ${turfPhoto ? 'uniform sampler2D turfPhoto;' : ''}
        varying vec3 vField;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 p = vField.xy;
        float pasture = texture2D(meadowNoise, p * 0.0125 + vec2(.53,.21)).r;
        vec4 ground = texture2D(meadowNoise, p * 0.125);
        vec4 detail = texture2D(meadowNoise, p * 0.5);
        vec4 closeGrain = texture2D(meadowNoise, p * vec2(.55,.375) + vec2(detail.r * .028,0.0));
        float verge = abs(vField.z) + (detail.r - .5) * .26 + (ground.r - .5) * .5;
        float green = smoothstep(1.78, 2.12, verge);
        float turfTone = smoothstep(.25,.70, pasture * .46 + ground.r * .54);
        vec3 turf = mix(vec3(.053,.095,.017), vec3(.175,.298,.040), turfTone);
        turf = mix(turf, vec3(.192,.188,.053), smoothstep(.57,.74, detail.r) * .40);
        turf *= .68 + .52 * closeGrain.b + .20 * detail.g;
        float thatch = texture2D(meadowThatch, p * .28125 + vec2(ground.r, ground.b) * .10).r;
        turf *= .61 + thatch * .94;
        float wheel = exp(-pow((abs(vField.z + (ground.r - .5) * .16) - .69) * 3.1, 2.0));
        vec3 earth = mix(vec3(.056,.047,.038), vec3(.114,.095,.075), ground.r);
        earth *= .73 + wheel * .16 + detail.r * .21 + closeGrain.g * .33;
        float shingle = smoothstep(.64, .84, closeGrain.a) * smoothstep(.6,.8, closeGrain.g);
        earth += vec3(.067,.060,.045) * shingle;
        vec4 grit = texture2D(meadowNoise, p * 1.125 + ground.r * .06);
        float aggregate = smoothstep(.65,.84,grit.a) * (.48 + .52 * grit.g);
        float wear = smoothstep(.31,.64,ground.r + (1.0-wheel)*.085);
        earth += vec3(.057,.054,.042) * aggregate * wear;
        earth *= .91 + .16 * smoothstep(.28,.72,detail.r + detail.g*.18);
        ${trackPhoto ? `if(green<1.0) {
          vec3 coarse = texture2D(trackPhoto, p * .1875 + vec2(.23,.11)).rgb;
          vec3 fine = texture2D(trackPhoto, vec2(-p.y,p.x) * .453125 + vec2(.41,.67)).rgb;
          vec3 stones = mix(fine, coarse, .30 + .16*ground.r);
          float luminance = max(.002, dot(stones,vec3(.2126,.7152,.0722)));
          float relief = clamp(pow(luminance/.14,.65),.34,1.78);
          earth *= mix(vec3(1.),clamp(stones/luminance,vec3(.56),vec3(1.65)),.23) * (.12+.88*relief);
        }` : ''}
        ${turfPhoto ? `if(green>0.0) {
          vec3 coarse = texture2D(turfPhoto, vec2(-p.y,p.x) * .21875 + vec2(.72,.14)).rgb;
          vec3 fine = texture2D(turfPhoto, p * .46875 + vec2(.34,.63)).rgb;
          vec3 grass = mix(fine,coarse,.28+.22*ground.r);
          float luminance = max(.002,dot(grass,vec3(.2126,.7152,.0722)));
          float relief = clamp(pow(luminance/.125,.60),.40,1.72);
          turf *= mix(vec3(1.),clamp(grass/luminance,vec3(.52),vec3(1.65)),.16) * (.20+.80*relief);
        }` : ''}
        earth = mix(earth, turf * .72, smoothstep(1.34,2.0,verge) * detail.r * .42);
        float pools=smoothstep(.48,.66,ground.r*.62+detail.r*.20+wheel*.32);
        earth=mix(earth,earth*.51+vec3(.062,.085,.108)*pools,trackWetness);
        float ravine=smoothstep(78.,96.,p.y)*(1.-smoothstep(161.,179.,p.y))*(1.-smoothstep(32.,118.,abs(vField.z)));
        vec3 surface=mix(earth, turf*(1.-.12*trackWetness), max(green,ravine));
        vec3 shadedStone=mix(vec3(.050,.081,.089),vec3(.112,.143,.144),ground.r*.62+detail.r*.38);
        diffuseColor.rgb *= mix(surface,shadedStone,ravine*.84);`);
  };
  return material;
}

const CROSS_SECTION = [-150,-104,-78,-55,-40,-30,-24,-19,-15,-12,-9,-7,-5.5,-4.3,-3.4,-2.8,-2.3,-1.85,-1.1,0,
  1.1,1.85,2.3,2.8,3.4,4.3,5.5,7,9,12,15,19,24,30,40,55,78,104,150];

function plantedHeight(x,s) {
  // Beyond the track the grid cells widen. Sample the actual terrain triangle
  // under a trunk, particularly on the steep banks beside the viaduct.
  const z0=Math.floor(s), v=s-z0, c0=pathAt(z0), c1=pathAt(z0+1);
  const dx=x-THREE.MathUtils.lerp(c0,c1,v);
  const hi=CROSS_SECTION.findIndex(offset=>offset>dx);
  if(hi<=0) return heightAt(x,s);
  const a=CROSS_SECTION[hi-1],b=CROSS_SECTION[hi],u=(dx-a)/(b-a);
  const y10=heightAt(c0+b,z0,c0), y01=heightAt(c1+a,z0+1,c1);
  if(u+v<=1) return heightAt(c0+a,z0,c0)*(1-u-v)+y10*u+y01*v;
  return heightAt(c1+b,z0+1,c1)*(u+v-1)+y01*(1-u)+y10*(1-v);
}

function groundSection(start) {
  const position = [], normal = [], field = [], indices = [];
  const width = CROSS_SECTION.length;
  for (let row = 0; row <= SECTION; row++) {
    const s = start + row;
    const center = pathAt(s);
    for (let col = 0; col < width; col++) {
      const dx = CROSS_SECTION[col], x = center + dx;
      position.push(x, heightAt(x, s, center), -row);
      const gx = (heightAt(x + 0.12, s, center) - heightAt(x - 0.12, s, center)) / 0.24;
      const gs = (heightAt(x, s + 0.12) - heightAt(x, s - 0.12)) / 0.24;
      const inv = 1 / Math.hypot(gx, 1, gs);
      normal.push(-gx * inv, inv, gs * inv);
      field.push(x, s, dx);
      if (row < SECTION && col < width - 1) {
        const i = row * width + col;
        indices.push(i, i + 1, i + width, i + 1, i + width + 1, i + width);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
  geo.setAttribute('fieldCoord', new THREE.Float32BufferAttribute(field, 3));
  geo.setIndex(indices);
  return geo;
}

function grassMaterial(clock) {
  const material = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide });
  material.onBeforeCompile = shader => {
    shader.uniforms.meadowClock = clock;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float meadowClock;
        attribute float windWeight;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float worldZ = position.z + modelMatrix[3].z;
        float breeze = sin(position.x * .71 + position.z * .24 + meadowClock * 1.63)
          + .35 * sin(position.z * 1.81 - meadowClock * 2.1);
        transformed.x += windWeight * .042 * breeze;
        transformed.y -= windWeight * .85 * smoothstep(43.0,65.0,abs(worldZ));`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n normal *= faceDirection;');
  };
  return material;
}

function foliageSection(start, rand, mobile) {
  const p = [], colors = [], weights = [], normals = [], indices = [];
  function vertex(x, y, z, color, brightness, w) {
    p.push(x, y, z);
    colors.push(color.r * brightness, color.g * brightness, color.b * brightness);
    weights.push(w);
    normals.push(0.02, 0.995, 0.09);
    return weights.length - 1;
  }
  const greens = [0x647839, 0x627c32, 0x70863d, 0x809148, 0x859b4a, 0x909749, 0xa4a364].map(v => new THREE.Color(v));
  const herbs = [0xeff1cb, 0xffe296, 0xdcb54e, 0xe1d8eb, 0xc7b6d8].map(v => new THREE.Color(v));
  const stalk = new THREE.Color(0x7d884b), pollen = new THREE.Color(0xd9a23d);

  const count = mobile ? 260 : 560;
  for (let i = 0; i < count; i++) {
    const d = rand() * SECTION, s = start + d;
    const center = pathAt(s);
    const dx = (rand() < .51 ? -1 : 1) * (1.88 + 16 * Math.pow(rand(), 2.25));
    const x = center + dx;
    if(onMasonry(x,s)) continue;
    const y = heightAt(x, s, center) - .025, z = -d;
    const palette = greens[Math.floor(rand() * greens.length)];
    const height = .12 + .24 * rand() + (Math.sin(s * .39 + dx * .6) + 1) * .036;
    const lean = .014 + .06 * rand(), blades = mobile ? 5 : 7;
    for (let b = 0; b < blades; b++) {
      const angle = rand() * TAU, sx = Math.cos(angle), sz = Math.sin(angle);
      const length = height * (.42 + .63 * rand()), width = .011 + .015 * rand();
      const bx = x + (rand() - .5) * .19, bz = z + (rand() - .5) * .18;
      const lx = sx * length * .47 + lean, lz = sz * length * .42;
      const mx = bx + lx * .29, mz = bz + lz * .29;
      const k = vertex(bx + sz * width, y, bz - sx * width, palette, .51, 0);
      vertex(bx - sz * width, y, bz + sx * width, palette, .55, 0);
      vertex(mx - sz * width * .58, y + length * .55, mz + sx * width * .58, palette, .92, .22);
      vertex(mx + sz * width * .58, y + length * .55, mz - sx * width * .58, palette, .97, .22);
      vertex(bx + lx, y + length, bz + lz, palette, 1.25, .94);
      indices.push(k,k+1,k+2, k,k+2,k+3, k+3,k+2,k+4);
    }
  }
  const patches = mobile ? 9 : 13;
  for (let i = 0; i < patches; i++) {
    const d = rand() * SECTION, s = start + d;
    const x = pathAt(s) + (rand() < .5 ? -1 : 1) * (2.55 + rand() * 8);
    const petal = herbs[Math.floor(rand() * herbs.length)];
    const count = 4 + Math.floor(rand() * 7);
    for (let b = 0; b < count; b++) {
      const bx = x + (rand() - .5) * 1.16, dd = d + (rand() - .5) * .95, z = -dd;
      if(onMasonry(bx,start+dd)) continue;
      const by = heightAt(bx, start + dd), h = .16 + .18 * rand(), tx = bx + .03 * rand();
      const stem = vertex(bx - .005, by, z, stalk, .59, 0);
      vertex(bx + .005, by, z + .004, stalk, .7, 0);
      vertex(tx, by + h, z, stalk, 1.05, .52);
      indices.push(stem, stem + 1, stem + 2);
      const radius = .020 + rand() * .024;
      const middle = vertex(tx, by + h, z, pollen, 1, .52);
      const rotation = rand() * TAU;
      for (let pet = 0; pet < 5; pet++) {
        const a = rotation + pet * TAU / 5;
        const tx1 = Math.cos(a - .32) * radius, tz1 = Math.sin(a - .32) * radius;
        const tx2 = Math.cos(a + .32) * radius, tz2 = Math.sin(a + .32) * radius;
        const tip = vertex(tx + tx1, by + h + .009, z + tz1, petal, 1.2, .52);
        vertex(tx + tx2, by + h + .014, z + tz2, petal, 1.07, .52);
        indices.push(middle, tip + 1, tip);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('windWeight', new THREE.Float32BufferAttribute(weights, 1));
  geo.setIndex(indices);
  return geo;
}

function herbAtlas() {
  const rand = generator(307191), size = 192, cols = 4;
  const width = size * cols, map = new Uint8Array(width * size * 4);
  for(let i=0;i<map.length;i+=4) { map[i]=105; map[i+1]=124; map[i+2]=62; }
  let tile = 0;
  function dab(x, y, r, red, green, blue) {
    const reach = r + .52;
    for (let py = Math.max(1,Math.floor(y-reach)); py < Math.min(size-1, y+reach+1); py++) {
      for (let px = Math.max(1,Math.floor(x-reach)); px < Math.min(size-1,x+reach+1); px++) {
        const alpha = Math.max(0,Math.min(1,reach - Math.hypot(px-x,py-y)));
        if (!alpha) continue;
        const j = ((size-1-py)*width + tile*size + px)*4;
        const prev = map[j+3]/255 * (1-alpha), total = prev + alpha;
        map[j]=(map[j]*prev+red*alpha)/total; map[j+1]=(map[j+1]*prev+green*alpha)/total;
        map[j+2]=(map[j+2]*prev+blue*alpha)/total; map[j+3]=255*total;
      }
    }
  }
  function stem(x, y, dx, dy, bend, rad, rgb, lighten = 24) {
    const steps = Math.ceil(Math.hypot(dx,dy)*.90);
    for(let n=0;n<=steps;n++) {
      const f=n/steps, bow=4*f*(1-f), light=f*lighten;
      dab(x+dx*f+bend*bow, y+dy*f-3*bow, Math.max(.36,rad*(.82+.28*bow-.55*f)),
        rgb[0]+light, rgb[1]+light, rgb[2]+light*.72);
    }
  }
  for(tile=0;tile<cols;tile++) {
    const flowers = tile >= 2, blades = flowers ? 72 : 148;
    for(let b=0;b<blades;b++) {
      const baseX=43+rand()*99, y=174+rand()*14;
      const h=(flowers ? 20+rand()*57 : 27+rand()*124) * (.75+.25*Math.sin(Math.PI*(baseX-35)/132));
      const lean = (baseX-89)*(.16+.46*rand()) + 28*rand() + (tile===1 ? 12 : -5);
      const light=rand()*(32+b/blades*21);
      const green=[70+light,89+light,37+light*.62];
      stem(baseX,y,lean,-h,-.2*lean,.62+rand()*1.05,green,26);
    }
    if(tile===1) {
      for(let j=0;j<20;j++) {
        const x=38+rand()*107, y=183, h=68+rand()*99, lean=15+rand()*28;
        const seed=[147+rand()*30,133+rand()*26,80+rand()*24];
        stem(x,y,lean,-h,-6,.63,[91,100,52],31);
        for(let k=0;k<9;k++) {
          const t=k/9, sx=x+lean-t*6, sy=y-h+t*18, l=(2+3.9*Math.sin(t*Math.PI));
          stem(sx,sy, k%2 ? l : -l*.62,-3.6,-.35,.94,seed,18);
        }
      }
    }
    if(flowers) {
      for(let j=0;j<(tile===2?16:11);j++) {
        const x=64+rand()*65, y=183, dx=(rand()-.48)*84, h=70+rand()*94;
        const tx=x+dx, ty=y-h;
        stem(x,y,dx,-h,-dx*.16,1.0,[62,83,44],35);
        for(let leaf=0;leaf<5;leaf++) {
          const f=.25+rand()*.44, lx=x+dx*f-4*f*(1-f)*dx*.16;
          stem(lx,y-h*f,(rand()<.5?-1:1)*(6+rand()*11),-5-rand()*7,2,1.35,[75,102,45],19);
        }
        for(let tip=0;tip<9;tip++) {
          const a=tip*TAU/9, span=3+rand()*7.5;
          const ox=Math.cos(a)*span, oy=-4+Math.sin(a)*span*.36;
          stem(tx,ty,ox,oy,0,.48,[118,129,70],13);
          dab(tx+ox,ty+oy+1.2,2.0,137,139,93);
          for(let bead=0;bead<4;bead++) {
            const warm=tile===2?0:8, speck=rand()*25;
            dab(tx+ox+(rand()-.5)*3.6,ty+oy-rand()*2.6,1.12+rand()*.60,
              224+speck,222+speck-warm,184+speck-2*warm);
          }
        }
      }
    }
  }
  const texture = new THREE.DataTexture(map,width,size);
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.generateMipmaps=true;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.magFilter=THREE.LinearFilter;
  texture.anisotropy=4;
  texture.needsUpdate=true;
  return texture;
}

function driftSection(start, rand, mobile) {
  const p=[], uv=[], col=[], normal=[], weight=[], indices=[];
  function tuft(x,s,kind,w,h) {
    if(onMasonry(x,s)) return;
    const d=s-start, angle=rand()*Math.PI;
    const tint=.85+rand()*.19, u=(kind+.012)/4, u2=(kind+.988)/4;
    for(let card=0;card<2;card++) {
      const a=angle+card*(Math.PI*.45), vx=Math.cos(a)*w*.50, vz=Math.sin(a)*w*.50;
      const j=weight.length;
      const left=heightAt(x-vx,s+vz)-.095, right=heightAt(x+vx,s-vz)-.095;
      p.push(x-vx,left,-d-vz, x+vx,right,-d+vz,
        x+vx+h*.085,right+h,-d+vz, x-vx+h*.085,left+h,-d-vz);
      uv.push(u,0,u2,0,u2,1,u,1); weight.push(0,0,.84,.84);
      for(let v=0;v<4;v++) { col.push(tint,tint,tint); normal.push(-.12,.989,.08); }
      indices.push(j,j+1,j+2,j,j+2,j+3);
    }
  }
  // Individual drifts follow the slope in interrupted ribbons; bare fescue lanes
  // separate the seed grasses from the taller white umbels.
  const patches=mobile?38:58;
  for(let i=0;i<patches;i++) {
    const side=i%3 ? 1 : -1;
    const station=start+rand()*SECTION, fromRoad=2.12+Math.pow(rand(),1.6)*15;
    const rx=.48+rand()*1.75, rz=1.0+rand()*3.5;
    const kind=rand()<.22?1:0, size=.7+rand()*.6;
    const density=mobile?9:14;
    for(let plant=0;plant<density;plant++) {
      const a=rand()*TAU, r=Math.sqrt(rand());
      const s=station+Math.sin(a)*r*rz;
      const x=pathAt(s)+side*Math.max(2.01,fromRoad+Math.cos(a)*r*rx+.2*(s-station));
      const h=(kind===1?.47:.35)*size*(.68+rand()*.66);
      tuft(x,s,kind,h*(1.25+rand()*.32),h);
    }
  }
  for(let i=0;i<6;i++) {
    const side=i===5?-1:1, station=start+(i+rand())*SECTION/6;
    const verge=3.1+rand()*(side===1?9:6), spread=.75+rand()*1.25;
    const kind=i%3 ? 2 : 3;
    for(let j=0;j<(mobile?17:28);j++) {
      const a=rand()*TAU, r=Math.sqrt(rand()), s=station+Math.sin(a)*r*spread*2.15;
      const x=pathAt(s)+side*Math.max(2.55,verge+Math.cos(a)*r*spread+(s-station)*.23);
      const border=1-.30*r, h=(.44+.39*rand())*border;
      tuft(x,s,kind,h*(1.28+.32*rand()),h);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  geo.setAttribute('normal',new THREE.Float32BufferAttribute(normal,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
  geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute('windWeight',new THREE.Float32BufferAttribute(weight,1));
  geo.setIndex(indices);
  return geo;
}

function spruceGeometry() {
  const rand = generator(307);
  const p = [], colors = [];
  function triangle(v1, v2, v3, color, shade) {
    p.push(...v1, ...v2, ...v3);
    for (const k of [shade, shade * .89, shade * 1.07]) colors.push(color.r * k, color.g * k, color.b * k);
  }
  const bark = new THREE.Color(0x514b3c);
  const needles = [0x435340, 0x4c6046, 0x526746, 0x5e724e].map(c => new THREE.Color(c));
  for (let i = 0; i < 6; i++) {
    const a = i * TAU / 6, b = a + TAU / 6;
    const a0 = [.021 * Math.cos(a),0,.021 * Math.sin(a)];
    const b0 = [.021 * Math.cos(b),0,.021 * Math.sin(b)];
    triangle(b0, a0, [.015,.95,0], bark, .9);
  }
  for(let layer=0;layer<10;layer++) {
    const y=.20+layer*.083, angle=rand()*TAU;
    const radius=.235*Math.pow(1-layer/11,.75);
    for(let i=0;i<7;i++) {
      const a=angle+TAU*i/7+rand()*.3, c=Math.cos(a), s=Math.sin(a);
      const r=radius*(.70+rand()*.45), shade=needles[(i+layer)%needles.length];
      function spray(along, across, rise) { return [c*along-s*across,y+rise,s*along+c*across]; }
      const root=spray(-.008,0,.076), end=spray(r,0,-.038-rand()*.044);
      const ridge=spray(r*.52,0,.035), left=spray(r*.63,-r*.228,-.041);
      const right=spray(r*.61,r*.264,-.046);
      triangle(root,ridge,left,shade,.88); triangle(root,right,ridge,shade,1.03);
      triangle(ridge,end,left,shade,.89); triangle(ridge,right,end,shade,1.06);
      const twig=spray(r*.81,r*.25,-.076);
      triangle(ridge,twig,end,shade,.83);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function screeGeometry() {
  const rock = new THREE.IcosahedronGeometry(1, 0);
  const a = rock.attributes.position;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i), y = a.getY(i), z = a.getZ(i);
    const lump = .92 + .17 * Math.sin(3.23 * x + 6.1 * z + y);
    a.setXYZ(i, x * lump + .13 * y, y * (.92 + .16 * Math.cos(z * 5)), z * lump);
  }
  rock.computeVertexNormals();
  return rock;
}

function rowanGeometry() {
  const rand=generator(65912), p=[], colors=[], indices=[];
  const wood=new THREE.Color(0x716d57), leaves=new THREE.Color(0x698147);
  function vertex(x,y,z,color,light) {
    const i=p.length/3;
    p.push(x,y,z); colors.push(color.r*light,color.g*light,color.b*light);
    return i;
  }
  function limb(x,y,z,dx,dy,dz,r) {
    const base=p.length/3;
    for(let tier=0;tier<2;tier++) {
      for(let i=0;i<5;i++) {
        const a=i*TAU/5, span=r*(1-.6*tier);
        vertex(x+tier*dx+Math.cos(a)*span,y+tier*dy,z+tier*dz+Math.sin(a)*span,wood,.78+.12*Math.sin(a));
      }
    }
    for(let i=0;i<5;i++) {
      const a=base+i,b=base+(i+1)%5;
      indices.push(a,a+5,b,b,a+5,b+5);
    }
  }
  limb(0,0,0,-.042,.55,.018,.031);
  const crown=(x,y,z,rx,ry,rz) => {
    const base=p.length/3, ring=9;
    for(let j=0;j<=5;j++) for(let i=0;i<ring;i++) {
      const phi=Math.PI*j/5, a=TAU*i/ring+(j%2)*.3;
      const scale=.87+.24*rand(), h=Math.cos(phi);
      vertex(x+.77*rx*Math.sin(phi)*Math.cos(a)*scale,y+.76*ry*h+(j===0||j===5?0:(rand()-.5)*.025),
        z+.77*rz*Math.sin(phi)*Math.sin(a)*scale,leaves,.66+.22*h+.23*rand());
    }
    for(let j=0;j<5;j++) for(let i=0;i<ring;i++) {
      const a=base+j*ring+i,b=base+j*ring+(i+1)%ring;
      indices.push(a,b,a+ring,b,b+ring,a+ring);
    }
    for(let sprig=0;sprig<29;sprig++) {
      const a=TAU*rand(), up=rand()*1.79-.81, radial=Math.sqrt(1-up*up);
      const dx=Math.cos(a)*rx*radial, dz=Math.sin(a)*rz*radial, dy=up*ry;
      const light=.82+.15*up+.22*rand(), tint=leaves;
      const root=vertex(x+.64*dx,y+.65*dy,z+.64*dz,tint,light*.70);
      const front=vertex(x+dx,y+dy+.012,z+dz,tint,light);
      const left=vertex(x+.86*dx-.035*Math.sin(a), y+dy-.024, z+.86*dz+.035*Math.cos(a),tint,light*.92);
      const right=vertex(x+.88*dx+.032*Math.sin(a), y+dy-.013,z+.88*dz-.032*Math.cos(a),tint,light*1.05);
      indices.push(root,front,left,root,right,front);
    }
  };
  for(let branch=0;branch<9;branch++) {
    const a=branch*2.4,r=.17+rand()*.21, dx=r*Math.cos(a), dz=r*Math.sin(a);
    const upper=.56+rand()*.29;
    limb(-.03,.31+rand()*.10,.01,dx,upper-.34,dz,.013);
    crown(dx,upper,dz,.17+.065*rand(),.12+.08*rand(),.15+.08*rand());
    crown(dx*.78,.03+upper,dz*.78,.14,.105,.14);
  }
  crown(-.035,.85,.02,.22,.15,.22);
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(p,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function propSection(start, rand, mobile, assets) {
  const group = new THREE.Group();
  const trees = [], stones = [], rowans = [];
  const rockColors = [0x777966, 0x838779, 0x66695b, 0x827c69, 0x9a9783];
  const treeColors = [0xcad8bc, 0xd3d5b7, 0xe3e4cc, 0xf0ebd9];
  const pick = a => a[Math.floor(rand() * a.length)];
  function addRock(x, d, r, h) {
    if(onMasonry(x,start+d)) return;
    const y = plantedHeight(x, start + d);
    stones.push([x, y - h * .09, -d, r * (1 + .5 * rand()), h, r * (.6 + .42 * rand()),
      TAU * rand(), pick(rockColors)]);
  }
  for (let i = 0; i < (mobile ? 105 : 165); i++) {
    const d = rand() * SECTION, center = pathAt(start + d), side = rand() < .5 ? -1 : 1;
    if (i < 98) {
      const dx = side * (rand() < .77 ? 1.45 + .74 * rand() : .2 + 1.4 * rand());
      const size = .009 + .031 * rand();
      addRock(center + dx, d, size, size * (.24 + rand() * .28));
    } else {
      const dx = side * (2.65 + rand() * 26);
      const size = .050 + .29 * rand() ** 2;
      addRock(center + dx, d, size, size * (.42 + .55 * rand()));
    }
  }
  for (let i = 0; i < 4; i++) {
    const d = rand() * SECTION, side = rand() < .68 ? 1 : -1;
    const x = pathAt(start + d) + side * (8 + 39 * rand());
    const radius = .38 + .67 * rand();
    addRock(x, d, radius, radius * (.5 + rand() * .48));
    addRock(x - radius, d + .24, radius * .48, radius * .24);
  }
  // Grouse-cover spruce on the lower valley, with clear sightlines across the road.
  for (let grove = 0; grove < 5; grove++) {
    const d0 = rand() * SECTION, side = grove < 3 ? -1 : 1;
    const x0 = side * (grove === 4 ? 31 + rand() * 26 : 48 + rand() * 58);
    for (let i = 0; i < 5 + grove * 2; i++) {
      const d = d0 + (rand() - .5) * 15, x = x0 + (rand() - .5) * 22;
      const h = 1.2 + rand() ** 1.6 * 3.8;
      trees.push([x, plantedHeight(x, start + d) - .07, -d, h * (.76 + .24 * rand()), h, h * .91,
        TAU * rand(), pick(treeColors)]);
    }
  }
  for(let i=0;i<2;i++) {
    const x0=(i===0?-1:1)*((i===0?25:36)+rand()*23), d0=rand()*SECTION;
    for(let j=0;j<2+(i===0?1:0);j++) {
      const x=x0+(rand()-.5)*7,d=d0+(rand()-.5)*8,h=1.38+rand()*2.0;
      rowans.push([x,plantedHeight(x,start+d)-.06,-d,h*(.86+.31*rand()),h,h,TAU*rand(),pick(treeColors)]);
    }
  }
  const dummy = new THREE.Object3D(), tint = new THREE.Color();
  function instances(geometry, material, items) {
    const mesh = new THREE.InstancedMesh(geometry, material, items.length);
    items.forEach(([x,y,z,sx,sy,sz,angle,color], i) => {
      dummy.position.set(x, y, z);
      dummy.rotation.y = angle;
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, tint.setHex(color));
    });
    mesh.computeBoundingSphere();
    return mesh;
  }
  group.add(instances(assets.rock, assets.rockMaterial, stones));
  // The reservoir has its own stationary shoreline forest beyond the near verge.
  const onNearBank = ([x]) => x > -24;
  group.add(instances(assets.spruce, assets.spruceMaterial, trees.filter(onNearBank)));
  group.add(instances(assets.rowan, assets.spruceMaterial, rowans.filter(onNearBank)));
  return group;
}

export function makeMeadow({mobile = false, trackPhoto = null, turfPhoto = null} = {}) {
  const group = new THREE.Group();
  group.name = 'Endless mountain post road';
  const clock = { value: 0 };
  const wetness = {value:0};
  const terrain = groundMaterial(trackPhoto,turfPhoto,wetness), foliage = grassMaterial(clock);
  const herbs = grassMaterial(clock);
  herbs.map = herbAtlas();
  herbs.alphaTest = .36;
  const assets = {
    rock: screeGeometry(),
    spruce: spruceGeometry(),
    rowan: rowanGeometry(),
    rockMaterial: new THREE.MeshLambertMaterial(),
    spruceMaterial: new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }),
  };
  const sections = [];
  const stonework=makeCauseway({start:BRIDGE_START,end:BRIDGE_END,center:pathAt,deck:deckProfile,wetness,trackPhoto});
  const bridges=[stonework.clone(),stonework,stonework.clone()];
  group.add(...bridges);
  for (let start = 0; start < LENGTH; start += SECTION) {
    const rand = generator(91385 + start * 973);
    const geo = groundSection(start);
    const ground = new THREE.Mesh(geo, terrain);
    ground.receiveShadow = true;
    const far = new THREE.Mesh(geo, terrain), back = new THREE.Mesh(geo, terrain);
    const section = new THREE.Group();
    const plants = new THREE.Group();
    plants.add(new THREE.Mesh(foliageSection(start, rand, mobile), foliage));
    plants.add(new THREE.Mesh(driftSection(start, rand, mobile), herbs));
    const props = propSection(start, rand, mobile, assets);
    section.add(ground, plants, props);
    group.add(section, far, back);
    sections.push({start, section, plants, far, back});
  }
  function update(distance, time, rain=0) {
    const roadStation = wrap(distance, LENGTH);
    clock.value = time;
    wetness.value = rain;
    const bridgeZ=wrap(roadStation-BRIDGE_START+180,LENGTH)-180;
    bridges.forEach((bridge,i)=>{bridge.position.z=bridgeZ+(i-1)*LENGTH;});
    for (const {start, section, plants, far, back} of sections) {
      const z = wrap(roadStation - start + 184, LENGTH) - 184;
      section.position.z = z;
      far.position.z = z - LENGTH;
      back.position.z = z + LENGTH;
      plants.visible = z > -62 && z < 62 + SECTION;
    }
  }
  update(0, 0);
  return { group, update };
}
