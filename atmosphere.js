import * as THREE from 'three';
import { groundHeight } from './meadow.js';

// Signed lateral wind shared by the low mist and the rider's loose hair.
export function crosswindAt(time, rain) {
  return (.48 + .28 * rain) * Math.sin(.83 * time)
    + .26 * Math.sin(1.73 * time + .6) + .22 * rain;
}

// A tileable, filtered 3D field gives the clouds depth in every orbit direction.
function cloudField() {
  let seed = 271828;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const octaves = [4, 8, 16, 32].map(n => ({
    n, values: Float32Array.from({ length: n ** 3 }, random)
  }));
  const size = 64;
  const data = new Uint8Array(size ** 3);
  for (const [level, { n, values }] of octaves.entries()) {
    const weight = [123, 73, 39, 20][level];
    const smooth = Array.from({ length: size }, (_, i) => {
      const p = i * n / size, f = p % 1;
      return [Math.floor(p), (Math.floor(p) + 1) % n, f*f*(3-2*f)];
    });
    for (let z=0; z<size; z++) for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
      const [a,b,s] = smooth[x], [c,d,t] = smooth[y], [e,f,u] = smooth[z];
      const row = (j,k) => values[(k*n+j)*n+a]*(1-s) + values[(k*n+j)*n+b]*s;
      const near = row(c,e)*(1-t) + row(d,e)*t;
      const far = row(c,f)*(1-t) + row(d,f)*t;
      data[(z*size+y)*size+x] += Math.round(weight * (near*(1-u)+far*u));
    }
  }
  const noise = new THREE.Data3DTexture(data, size, size, size);
  noise.format = THREE.RedFormat;
  noise.minFilter = noise.magFilter = THREE.LinearFilter;
  noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
  noise.unpackAlignment = 1;
  noise.needsUpdate = true;
  return noise;
}

const skyVertex = `
  out vec2 uvScreen;
  void main() {
    uvScreen = position.xy;
    gl_Position = vec4(position.xy, 0., 1.);
  }`;

const cloudFragment = `
  precision highp sampler3D;
  in vec2 uvScreen;
  out vec4 result;
  uniform mat4 inverseLens, cameraWorld;
  uniform sampler3D field;
  uniform sampler2D dayPanorama, sunsetPanorama, stormPanorama;
  uniform vec4 weights;
  uniform vec3 zenith, horizon, underside, tops, sunDir, sunColor;
  uniform float clock, cover, night;
  float density(vec3 p) {
    vec3 q=p+vec3(.85,0.,.24)*clock;
    vec3 uv=q*vec3(.0037,.0051,.0037) + vec3(.39,.48,.52);
    float macro=texture(field,uv*.57+.237).r;
    float body=texture(field,uv).r;
    float wisps=texture(field,uv*3.1+.31).r;
    float ripple=texture(field,uv*7.7+.17).r;
    vec2 gap=(q.xz-vec2(10.,-172.))/vec2(85.,115.);
    float clearing=exp(-dot(gap,gap))*.080*(1.-smoothstep(.03,.12,cover));
    float base=46.+10.*macro+6.*body;
    float top=82.+(macro-.40)*164.+(body-.42)*105.;
    float cap=smoothstep(base,base+9.,p.y)*(1.-smoothstep(top-20.,top,p.y));
    float mass=(body-.49)*.68+(macro-.48)*.49+(wisps-.49)*.23+(ripple-.5)*.095;
    return clamp((mass-.046+cover-clearing-(1.-cap)*.30)*8.,0.,1.);
  }
  float randomCell(vec2 p) {return fract(sin(dot(p,vec2(36.73,57.19)))*43758.5453);}
  void main() {
    vec4 local = inverseLens * vec4(uvScreen,1.,1.);
    vec3 rd = normalize(mat3(cameraWorld) * local.xyz);
    vec3 origin = cameraWorld[3].xyz;
    float elev = max(rd.y,0.);
    float cosine = max(dot(rd,sunDir),0.);
    vec3 sky = mix(horizon,zenith,1.-exp(-elev*4.4));
    float longitude=atan(rd.z,rd.x)/6.2831853+.5;
    float latitude=asin(clamp(rd.y,-1.,1.))/3.14159265+.5;
    // Distant weather moves much more slowly than the low advecting cloud deck.
    float drift=.003*sin(clock*.037);
    vec3 day=texture(dayPanorama,vec2(longitude+.391+drift,latitude)).rgb;
    vec3 sunset=texture(sunsetPanorama,vec2(longitude+.375+drift,latitude)).rgb;
    vec3 storm=texture(stormPanorama,vec2(longitude+.353+drift,latitude)).rgb;
    vec3 warm=mix(vec3(dot(sunset,vec3(.24,.60,.16))),sunset,.34)*vec3(1.46,.67,.48)+vec3(.055,.014,.021);
    float gray=dot(storm,vec3(.24,.60,.16));
    vec3 rainSky=mix(vec3(.043,.063,.083),vec3(.39,.46,.53),smoothstep(.11,.78,gray));
    vec3 nightSky=sky*(.46+.80*gray);
    vec3 panorama=day*weights.x+warm*weights.y+rainSky*weights.z+nightSky*weights.w;
    sky=mix(horizon,panorama,smoothstep(-.06,.084,rd.y));
    sky += sunColor * (pow(cosine,25.)*.16 + pow(cosine,260.)*.38)*(weights.y+weights.w);
    sky += vec3(.87,.29,.085)*pow(cosine,52.)*weights.y;
    vec2 starUV = vec2(atan(rd.z,rd.x),asin(rd.y))*360.;
    float star = randomCell(floor(starUV));
    sky += vec3(.38,.48,.72)*night*step(.994,star)*exp(-dot(fract(starUV)-.5,fract(starUV)-.5)*32.)*smoothstep(.07,.34,elev);
    float tr = 1.;
    vec3 scatter = vec3(0.);
    if(rd.y>.012) {
      float entry = (43.-origin.y)/rd.y;
      float exitDist = min((125.-origin.y)/rd.y,1250.);
      float stepDist = max(0.,(exitDist-entry)/float(STEPS));
      float jitter = .35+.30*randomCell(gl_FragCoord.xy);
      for(int i=0;i<STEPS;i++) {
        if(tr<.014 || stepDist<=0.) break;
        float dist = entry+(float(i)+jitter)*stepDist;
        vec3 p = origin+rd*dist;
        float den=density(p)*(1.-.84*weights.y*pow(cosine,39.));
        if(den<.007) continue;
        float shade = density(p+sunDir*13.)*.76 + density(p+sunDir*32.)*.39;
        float light = clamp(exp(-shade*2.8)*.76 + smoothstep(50.,109.,p.y)*.24,0.,1.);
        vec3 lit = mix(underside,tops,light);
        lit += sunColor * pow(cosine,14.)*(1.-den)*.15;
        lit = mix(lit,horizon,1.-exp(-dist*.00090));
        float a = 1.-exp(-den*stepDist*.060);
        scatter += tr*a*lit;
        tr *= 1.-a;
      }
    }
    float disc=smoothstep(.99973,.99985,cosine);
    float halo=pow(cosine,920.);
    vec3 sunlight=sunColor*(disc*1.3*smoothstep(.012,.44,tr)+halo*.24*(tr+.15))*(weights.y+weights.w);
    result = vec4(scatter + tr*sky + sunlight,1.);
  }`;

export function makeSky(mobile,maps) {
  const field = cloudField();
  const uniforms = Object.fromEntries(['zenith','horizon','underside','tops','sunColor'].map(key=>[key,{value:new THREE.Color()}]));
  Object.assign(uniforms,{
    inverseLens:{value:new THREE.Matrix4()}, cameraWorld:{value:new THREE.Matrix4()},
    sunDir:{value:new THREE.Vector3()}, clock:{value:0}, night:{value:0}, cover:{value:0}, field:{value:field},
    dayPanorama:{value:maps.sky_day},sunsetPanorama:{value:maps.sky_warm},stormPanorama:{value:maps.sky_storm},
    weights:{value:new THREE.Vector4(1,0,0,0)}
  });
  const material = new THREE.ShaderMaterial({
    uniforms, glslVersion:THREE.GLSL3, defines:{STEPS:mobile?18:26},
    vertexShader:skyVertex, fragmentShader:cloudFragment, depthTest:false, depthWrite:false
  });
  const screen = new THREE.Scene();
  screen.add(new THREE.Mesh(new THREE.PlaneGeometry(2,2),material));
  const target = new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:false});
  const flatCamera = new THREE.Camera();
  return {
    background:target.texture, field, uniforms,
    resize(w,h) {
      const scale = Math.min(.53,(mobile?400:740)/Math.max(w,h));
      target.setSize(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
    },
    paint(renderer,camera,time) {
      uniforms.inverseLens.value.copy(camera.projectionMatrixInverse);
      uniforms.cameraWorld.value.copy(camera.matrixWorld);
      uniforms.clock.value=time;
      renderer.setRenderTarget(target);
      renderer.render(screen,flatCamera);
    }
  };
}

// These thin banks lie inside the landscape, so towers and intervening slopes cut them off.
export function makeValleyMist(field) {
  const haze = new THREE.ShaderMaterial({
    uniforms:{ field:{value:field}, clock:{value:0}, tint:{value:new THREE.Color()}, amount:{value:.4} },
    glslVersion:THREE.GLSL3, transparent:true, depthWrite:false, side:THREE.DoubleSide,
    vertexShader:`out vec2 coord; out vec3 world;
      void main(){coord=uv; vec4 p=modelMatrix*vec4(position,1.); world=p.xyz; gl_Position=projectionMatrix*viewMatrix*p;}`,
    fragmentShader:`precision highp sampler3D;
      in vec2 coord; in vec3 world; out vec4 result;
      uniform sampler3D field; uniform float clock, amount; uniform vec3 tint;
      void main(){
        vec3 p = (world+vec3(clock*.56,0.,clock*.13))*vec3(.008,.032,.009);
        p.y+=.18*texture(field,p*.69+.47).r;
        float fog = smoothstep(.38,.67,texture(field,p).r*.73+texture(field,p*2.63).r*.27);
        float edge = max(0.,1.-pow((coord.y-.5)*2.,2.))*smoothstep(0.,.13,coord.x)*(1.-smoothstep(.84,1.,coord.x));
        result=vec4(tint, fog*edge*edge*amount);
      }`
  });
  const group = new THREE.Group();
  for(const [x,y,z,w,h,r] of [[-45,8,-67,123,13,-.22],[-8,17,-108,143,16,.12],
    [28,24,-85,70,12,-.24],[18,32,-98,92,11,-.08],[-40,15,-151,186,21,-.18],[-92,5,-27,87,12,-1.0]]) {
    const bank = new THREE.Mesh(new THREE.PlaneGeometry(w,h),haze);
    bank.position.set(x,y,z); bank.rotation.y=r; bank.renderOrder=1; group.add(bank);
  }
  return {group,uniforms:haze.uniforms};
}

export function makeParticles(mobile) {
  const count = mobile ? 425 : 920;
  const positions = new Float32Array(count*3), previous = new Float32Array(count*3);
  const traits = new Float32Array(count*4);
  let seed=19381;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const seeds=Array.from({length:count},(_,i)=>{
    traits.set([rand(),rand(),rand(),rand()],i*4);
    return {x:(rand()-.5)*27,z:rand()*36,h:.12+Math.pow(rand(),1.5)*6.3,phase:rand()*6.28};
  });
  const geometry = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1,1);
  geometry.setIndex(quad.index);
  geometry.setAttribute('position',quad.attributes.position);
  geometry.setAttribute('uv',quad.attributes.uv);
  const currentAttr = new THREE.InstancedBufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage);
  const previousAttr = new THREE.InstancedBufferAttribute(previous,3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('center',currentAttr);
  geometry.setAttribute('lastCenter',previousAttr);
  geometry.setAttribute('traits',new THREE.InstancedBufferAttribute(traits,4));
  geometry.instanceCount=count;
  const uniforms={
    previousVP:{value:new THREE.Matrix4()}, viewSize:{value:new THREE.Vector2(1200,800)},
    warmth:{value:new THREE.Color()},sunDir:{value:new THREE.Vector3()},rain:{value:0},night:{value:0}
  };
  const mat=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms,
    vertexShader:`
      attribute vec3 center, lastCenter; attribute vec4 traits;
      uniform mat4 previousVP; uniform vec2 viewSize;
      uniform float rain,night; uniform vec3 sunDir;
      varying vec2 coord; varying float alpha,seed;
      void main(){
        vec4 mv=viewMatrix*vec4(center,1.), p=projectionMatrix*mv, old=previousVP*vec4(lastCenter,1.);
        float depth=-mv.z;
        vec2 motion=(p.xy/max(.1,p.w)-old.xy/max(.1,old.w))*viewSize*.5;
        motion += vec2(-.6,-2.)*rain;
        vec2 axis=normalize(motion+vec2(.0003,.0002)), perp=vec2(axis.y,-axis.x);
        float grain = mix(.008,.041,pow(traits.x,5.));
        float radius=clamp(grain*viewSize.y/max(1.,depth),.75,8.);
        float lengthPx=radius*(1.1+.8*traits.y)+min(length(motion)*.43,5.+rain*11.)+rain*(3.+5.*traits.y);
        p.xy += (perp*position.x*radius+axis*position.y*lengthPx)*2./viewSize*p.w;
        gl_Position=p; coord=uv*2.-1.; seed=traits.x;
        float fade=smoothstep(.45,2.,depth)*(1.-smoothstep(15.,29.,depth))*smoothstep(-26.,-19.,center.z)*(1.-smoothstep(6.,10.,center.z));
        float glint=pow(max(dot(normalize(center-cameraPosition),sunDir),0.),5.);
        alpha=fade*(.20+.5*traits.w+.3*glint)*mix(1.,step(.59,traits.w),night);
      }`,
    fragmentShader:`uniform vec3 warmth; varying vec2 coord; varying float alpha,seed;
      void main(){float a=1.-smoothstep(.15,1.,dot(coord,coord)); gl_FragColor=vec4(warmth,alpha*a);}`
  });
  const mesh=new THREE.Mesh(geometry,mat);
  mesh.frustumCulled=false; mesh.renderOrder=2;
  let initialized=false;
  function update(camera,prevVP,distance,time,rain) {
    previous.set(positions);
    for(let i=0;i<count;i++) {
      const s=seeds[i], phase=s.phase;
      const raw=s.z+distance+Math.sin(time*.58+phase)*.36;
      const lap=Math.floor(raw/36);
      const z=raw-lap*36-26;
      const x=s.x+1.15*Math.sin(phase+lap*4.9)+Math.sin(time*.8+phase)*.48;
      const altitude=s.h+(.18*Math.sin(time*.72+phase));
      const drop=(s.h*1.7-time*10+phase)%8;
      positions.set([x,groundHeight(x,z,distance)+THREE.MathUtils.lerp(altitude,(drop+8)%8,rain),z],i*3);
      if(!initialized||Math.abs(previous[i*3+2]-z)>10||Math.abs(previous[i*3+1]-positions[i*3+1])>1)
        previous.set(positions.subarray(i*3,i*3+3),i*3);
    }
    uniforms.previousVP.value.copy(prevVP);
    currentAttr.needsUpdate=previousAttr.needsUpdate=true;
    initialized=true;
  }
  return {mesh,uniforms,update};
}
