import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeTrailingHair } from './hair.js';
import { makeMantle } from './mantle.js';

const vec = (p) => new THREE.Vector3(...p);
const tau = Math.PI * 2;

// Batch the patterned leather, seams and facial features by material.
function builder(parent) {
  const batches = new Map();
  function add(material, geometry, transform) {
    if (transform) geometry.applyMatrix4(transform);
    const raw = geometry.index ? geometry.toNonIndexed() : geometry;
    let batch = batches.get(material);
    if (!batch) batches.set(material, batch = { positions: [], normals: [] });
    batch.positions.push(...raw.attributes.position.array);
    batch.normals.push(...raw.attributes.normal.array);
    geometry.dispose();
    if (raw !== geometry) raw.dispose();
  }

  return {
    add,
    stroke(mat, points, radius, sides = 7) {
      const curve = new THREE.CatmullRomCurve3(points.map(vec));
      add(mat, new THREE.TubeGeometry(curve, Math.max(8, points.length * 3), radius, sides, false));
    },
    // A continuous loft around a bent centreline. The returned surface sampler
    // lets seams, folds and embroidery follow the actual garment.
    sweep(mat, sections, { sides = 20, steps = sections.length * 3 } = {}) {
      const center = new THREE.CatmullRomCurve3(sections.map(p => vec(p.slice(0,3))),false,'catmullrom',.35);
      const profile = new THREE.CatmullRomCurve3(sections.map(p => new THREE.Vector3(p[3],p[4],0)),false,'catmullrom',.35);
      const sample = (t, angle, lift = 0) => {
        const c = center.getPoint(t), dir = center.getTangent(t);
        const x = new THREE.Vector3(1,0,0);
        x.addScaledVector(dir,-dir.x).normalize();
        const y = new THREE.Vector3().crossVectors(dir,x);
        const p = profile.getPoint(t);
        return c.addScaledVector(x,(Math.max(.0004,p.x)+lift)*Math.cos(angle))
          .addScaledVector(y,(Math.max(.0004,p.y)+lift)*Math.sin(angle)).toArray();
      };
      const positions=[], triangles=[];
      for (let j=0;j<=steps;j++) for(let i=0;i<sides;i++) {
        positions.push(...sample(j/steps,tau*i/sides));
        if(j===steps) continue;
        const a=j*sides+i, k=j*sides+(i+1)%sides;
        triangles.push(a,k,a+sides,k,k+sides,a+sides);
      }
      const last=steps*sides;
      for(let i=1;i<sides-1;i++) triangles.push(0,i+1,i,last,last+i,last+i+1);
      const g=new THREE.BufferGeometry();
      g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
      g.setIndex(triangles); g.computeVertexNormals(); add(mat,g);
      return sample;
    },
    patch(mat, outline, surface, outward) {
      const contour = outline.map(p => new THREE.Vector2(...p));
      const indices = THREE.ShapeUtils.triangulateShape(contour,[]).flat();
      const points = outline.map(p => vec(surface(...p)));
      const normal = points[indices[1]].clone().sub(points[indices[0]])
        .cross(points[indices[2]].clone().sub(points[indices[0]]));
      if(normal.dot(vec(outward))<0) indices.reverse();
      const g = new THREE.BufferGeometry().setFromPoints(points);
      g.setIndex(indices); g.computeVertexNormals(); add(mat,g);
    },
    // Section profiles [z, center y, half width, half height]. Exponents
    // below one square the section without putting hard edges on the paint.
    shell(mat, sections, exponent = .82, x = 0, topChannel = 0) {
      const positions = [], indices = [], n = 24;
      const power = v => Math.sign(v) * Math.abs(v) ** exponent;
      for (const [z, y, w, h] of sections) {
        for (let i = 0; i < n; i++) {
          const a = tau * i / n;
          const top = Math.max(0,Math.cos(a));
          positions.push(x + power(Math.sin(a)) * w, y + power(Math.cos(a)) * h-top**5*topChannel*h, z);
        }
      }
      for (let row = 1; row < sections.length; row++) {
        for (let i = 0; i < n; i++) {
          const prev = (row - 1) * n, j = (i + 1) % n;
          indices.push(prev + i, prev + n + i, prev + n + j, prev + i, prev + n + j, prev + j);
        }
      }
      const end = (sections.length - 1) * n;
      for (let i = 1; i < n - 1; i++) indices.push(0, i, i + 1, end, end + i + 1, end + i);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setIndex(indices);
      g.computeVertexNormals();
      add(mat, g);
    },
    finish() {
      for (const [material, { positions, normals }] of batches) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
        const mesh = new THREE.Mesh(g, material);
        mesh.castShadow = true;
        parent.add(mesh);
      }
    }
  };
}

function makeMaterials() {
  const finish = (color, roughness, metalness = 0, extra = {}) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, ...extra });
  const leather = (color,roughness) => {
    const material = finish(color,roughness);
    material.onBeforeCompile = shader => {
      shader.vertexShader = shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 leatherPosition;')
        .replace('#include <begin_vertex>','#include <begin_vertex>\nleatherPosition = position;');
      shader.fragmentShader = shader.fragmentShader.replace('#include <common>',`
        #include <common>
        varying vec3 leatherPosition;
        float hideGrain(vec3 p) {
          p = fract(p*.1031);
          p += dot(p,p.yzx+33.33);
          return fract((p.x+p.y)*p.z);
        }`)
        .replace('#include <color_fragment>',`
          #include <color_fragment>
          vec3 grainCell = leatherPosition * 410.;
          float visibleGrain = 1.-smoothstep(.35,1.4,max(max(fwidth(grainCell.x),fwidth(grainCell.y)),fwidth(grainCell.z)));
          float leatherGrain = (hideGrain(floor(grainCell))-.5)*visibleGrain;
          diffuseColor.rgb *= 1. + .155*leatherGrain;
        `).replace('#include <roughnessmap_fragment>','#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor+leatherGrain*.16,.16,1.);');
    };
    return material;
  };
  return {
    ivory: finish(0xf5e5cd, .47),
    rubber: finish(0x31333e, .81),
    suit: leather(0x25242e, .58),
    oxblood: leather(0x7c2a42, .53),
    inset: leather(0x562537,.62),
    piping: finish(0xa56263,.62),
    boot: finish(0x28242b,.40),
  };
}

function buildPilot(b,m) {
  // Use one unbroken form from shoulder through elbow to wrist and one from hip
  // through knee to ankle. This keeps the bent joints inside the leather suit.
  const hips=b.sweep(m.suit,[
    [0,.930,.247,.119,.121],[0,.967,.263,.154,.151],[0,1.006,.267,.155,.142],
    [0,1.065,.230,.140,.102],[0,1.10,.204,.126,.073]
  ]);
  const jacket=b.sweep(m.oxblood,[
    [0,1.031,.260,.134,.075],[0,1.056,.249,.144,.089],
    [0,1.111,.187,.127,.085],[0,1.160,.117,.131,.088],
    [0,1.222,.014,.157,.102],[0,1.272,-.093,.178,.108],
    [0,1.299,-.166,.176,.096],[0,1.318,-.212,.147,.072],[0,1.338,-.242,.077,.049]
  ],{sides:32});
  const back=(side,t,lift=.003)=>jacket(t,-Math.PI/2+side,lift);
  const seam=(mat,points,r)=>b.stroke(mat,points,r,6);
  // A stylized embroidered swallow across the shoulder blades. Subdivide each
  // wing into small panels so the design hugs the curved back in close shots.
  for(const side of [-1,1]) {
    const mirror=([x,y,z,...r])=>[x*side,y,z,...r];
    const panel=(mat,points)=>b.patch(mat,points,(x,t)=>back(x*side,t,.005),[0,.7,.7]);
    panel(m.ivory,[[0,.49],[.24,.58],[.49,.62],[.83,.75],[.69,.62],[.41,.54],[.24,.53]]);
    panel(m.ivory,[[.09,.52],[.38,.56],[.61,.60],[.48,.53],[.25,.49],[.05,.45]]);
    panel(m.ivory,[[.0,.50],[.15,.52],[.065,.44],[.10,.385],[0,.426]]);
    panel(m.inset,[[1.01,.065],[1.32,.089],[1.56,.28],[1.5,.52],[1.37,.55],[1.18,.35]]);
    seam(m.inset,Array.from({length:9},(_,i)=>back(side*(.25+i*.096),.799-i*.014,.001)),.0026);
    seam(m.piping,Array.from({length:10},(_,i)=>back(side*(.89+i*.033),.79-i*.026)),.0033);
    seam(m.piping,Array.from({length:13},(_,i)=>back(side*(1.12-i*.026),.51-i*.032)),.0028);
    for(let i=0;i<3;i++)
      seam(m.oxblood,Array.from({length:8},(_,j)=>back(side*(.49+j*.10),.19+i*.043-j*.004,.004)),.0031);
    seam(m.suit,Array.from({length:9},(_,i)=>hips(.64+i*.036,-Math.PI/2+side*(.49+i*.074),.001)),.002);
    const leg=b.sweep(m.suit,[
      [.101,.992,.269,.104,.112],[.150,.960,.229,.093,.114],[.184,.883,.130,.090,.098],
      [.201,.811,.020,.081,.085],[.216,.758,-.068,.071,.068],[.224,.716,-.073,.063,.063],
      [.226,.680,-.025,.061,.062],[.235,.639,.046,.066,.057],[.243,.571,.156,.055,.048],
      [.246,.518,.238,.044,.043],[.245,.495,.257,.040,.040]
    ].map(mirror));
    const outer=side===1?0:Math.PI;
    seam(m.piping,Array.from({length:14},(_,i)=>leg(.08+i*.031,outer+.34*side,.002)),.0030);
    seam(m.boot,Array.from({length:13},(_,i)=>leg(.57+i*.025,outer+.45*side,.002)),.003);
    for(let i=0;i<3;i++)
      seam(m.boot,Array.from({length:8},(_,j)=>leg(.44+i*.020,outer+side*(-.90+j*.21),.003)),.003);
    b.sweep(m.boot,[
      [.249,.488,.275,.053,.045],[.250,.512,.252,.055,.049],
      [.245,.553,.197,.055,.047],[.239,.597,.125,.060,.053],[.234,.625,.077,.060,.052]
    ].map(mirror));
    b.shell(m.boot,[[-.015,.463,.031,.020],[.046,.467,.054,.033],[.122,.481,.056,.044],
      [.200,.492,.054,.052],[.270,.483,.054,.046],[.306,.474,.052,.034],[.311,.474,.049,.031]],.78,side*.248);
    b.shell(m.rubber,[[-.016,.444,.029,.005],[.050,.438,.053,.008],[.160,.448,.056,.009],
      [.215,.452,.050,.008],[.285,.447,.050,.009],[.307,.448,.044,.006]],.68,side*.248);
    seam(m.piping,[[.286,.468,.025],[.302,.477,.101],[.302,.499,.194],[.298,.523,.229]].map(mirror),.003);
    const sleeve=b.sweep(m.oxblood,[
      [.123,1.307,-.179,.069,.070],[.174,1.280,-.175,.075,.073],
      [.216,1.234,-.151,.065,.067],[.252,1.182,-.115,.057,.061],
      [.283,1.129,-.083,.049,.054],[.304,1.100,-.079,.049,.049],
      [.312,1.087,-.097,.050,.047],[.314,1.086,-.153,.048,.045],
      [.316,1.071,-.256,.043,.042],[.310,1.050,-.358,.035,.036],[.305,1.042,-.408,.033,.032]
    ].map(mirror));
    const armPatch=(a,t)=>sleeve(t,outer+side*a,.003);
    b.patch(m.inset,[[-.50,.32],[.18,.29],[.54,.39],[.56,.53],[.39,.60],
      [-.15,.68],[-.47,.65],[-.36,.49]],armPatch,[side,0,0]);
    seam(m.piping,Array.from({length:17},(_,i)=>sleeve(.10+i*.050,outer+.21*side,.0023)),.0027);
    for(let i=0;i<4;i++)
      seam(m.oxblood,Array.from({length:7},(_,j)=>sleeve(.55+i*.023,outer+side*(-.9+j*.25),.0027)),.0034);
    b.sweep(m.boot,[
      [.306,1.051,-.373,.038,.035],[.305,1.042,-.410,.036,.034],
      [.302,1.036,-.444,.045,.033],[.303,1.037,-.473,.045,.027],[.298,1.022,-.492,.032,.022]
    ].map(mirror));
    for(let i=0;i<3;i++)
      seam(m.suit,[[.275+i*.017,1.054,-.455],[.276+i*.017,1.056,-.470],[.276+i*.017,1.046,-.484]].map(mirror),.0037);
  }
  // A softened collar sits around the nape, visible below the swept hair.
  b.sweep(m.oxblood,[[0,1.302,-.220,.066,.069],[0,1.331,-.239,.067,.062],[0,1.355,-.252,.064,.057]]);
  return jacket;
}

export async function makeRider(reducedMotion = false) {
  const group = new THREE.Group(), frame = new THREE.Group();
  group.name = 'Mist Pass motorcycle and rider';
  group.add(frame);
  const mats = makeMaterials();
  const loader=new GLTFLoader();
  const decode=encoded=>loader.parseAsync(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer,'');
  const [bikeFile,hairFile,headFile]=await Promise.all([decode(__RIDE_MODELS__.bike),decode(__RIDE_MODELS__.hair),decode(__RIDE_MODELS__.head)]);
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
  const b = builder(body);
  const jacket = buildPilot(b,mats);
  b.finish();
  const headFit=new THREE.Matrix4().set(-1.19,0,0,0, 0,.993,.14,-.0677, 0,-.34,-.94,.2765, 0,0,0,1);
  headFile.scene.traverse(part=>{
    if(!part.isMesh)return;
    part.geometry.applyMatrix4(headFit);
    part.castShadow=true;
  });
  body.add(headFile.scene);
  const hair = makeTrailingHair(hairFile.scene.getObjectByProperty('isMesh',true), reducedMotion,headFit);
  const mantle = makeMantle(jacket, reducedMotion);
  body.add(hair.mesh, mantle.mesh);
  return {
    group,
    update(dt, speed, time, steer = 0, crosswind = 0, rain = 0) {
      front.rotateX(speed*dt/(.300*scale)); rear.rotateX(speed*dt/(.322*scale));
      frame.rotation.z = THREE.MathUtils.damp(frame.rotation.z, THREE.MathUtils.clamp(steer,-1,1)*.16, 7, dt);
      const amplitude = Math.min(Math.abs(speed)/16,1)*.004;
      body.position.y = -.029 + amplitude * (Math.sin(time*11.3) + .4*Math.sin(time*17.1));
      const bank = group.rotation.z + frame.rotation.z;
      hair.update(dt,speed,time,bank,crosswind,rain);
      mantle.update(dt,speed,time,bank,crosswind,rain);
    }
  };
}
