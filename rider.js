import * as THREE from 'three';

const vec = (p) => new THREE.Vector3(...p);
const tau = Math.PI * 2;

// All stationary parts sharing a finish become one mesh. Wheels keep their own
// origins so the hubs, brake rotors, tire markings and spokes turn together.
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
    ellipsoid(mat, xyz, scale, rotation = [0, 0, 0]) {
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation));
      add(mat, new THREE.SphereGeometry(1, 18, 12),
        new THREE.Matrix4().compose(vec(xyz), q, vec(scale)));
    },
    rod(mat, start, end, r1, r2 = r1, sides = 10) {
      const a = vec(start), b = vec(end), axis = b.clone().sub(a);
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.clone().normalize());
      add(mat, new THREE.CylinderGeometry(r2, r1, axis.length(), sides),
        new THREE.Matrix4().compose(a.lerp(b, .5), q, new THREE.Vector3(1, 1, 1)));
    },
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
    // A slightly raised, convex side panel; ordered contour and crown point.
    panel(mat, rim, crown) {
      const g = new THREE.BufferGeometry();
      const points = [crown, ...rim], indices = [];
      for (let i = 0; i < rim.length; i++) indices.push(0, i + 1, 1 + (i + 1) % rim.length);
      const normal = vec(rim[0]).sub(vec(crown)).cross(vec(rim[1]).sub(vec(crown)));
      if (normal.x * crown[0] < 0) indices.reverse();
      g.setAttribute('position', new THREE.Float32BufferAttribute(points.flat(), 3));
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
  const lacquer = (color) => new THREE.MeshPhysicalMaterial({
    color, metalness: .22, roughness: .28, clearcoat: .85, clearcoatRoughness: .18
  });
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
    scarlet: lacquer(0xf03948),
    garnet: lacquer(0x9e142c),
    rim: finish(0xdf5128,.33,.45),
    ivory: finish(0xf5e5cd, .47),
    chassis: finish(0x303039, .35, .59),
    machined: finish(0xb1b2af, .32, .69),
    bronze: finish(0xc79459, .32, .57),
    rubber: finish(0x31333e, .81),
    tread: finish(0x10131a, .98),
    suit: leather(0x25242e, .58),
    oxblood: leather(0x7c2a42, .53),
    inset: leather(0x562537,.62),
    piping: finish(0xa56263,.62),
    boot: finish(0x28242b,.40),
    hair: finish(0x3c2726,.63),
    hairMid: finish(0x503432,.56),
    hairGlint: finish(0x68453d,.55),
    skin: finish(0xd5a08b,.61),
    lips: finish(0x9d6963,.69),
    helmet: finish(0x28232e, .24, .21),
    glass: finish(0x485965, .15, .47),
    lamp: finish(0xff543e, .24, .08, { emissive: 0xff2812, emissiveIntensity: 1.7 }),
    headlamp: finish(0xfff4da, .18, .1, { emissive: 0xffe8d0, emissiveIntensity: .8 })
  };
}

function wheel(frame, z, rear, m) {
  const axle = new THREE.Group();
  const radius = .332, width = rear ? .232 : .138;
  axle.position.set(0, radius, z);
  frame.add(axle);
  const b = builder(axle);
  const profile = [
    [-.40,.226], [-.49,.245], [-.50,.275], [-.44,.298], [-.28,.321],
    [-.13,.330], [0,.332], [.13,.330], [.28,.321], [.44,.298], [.50,.275],
    [.49,.245], [.40,.226], [-.40,.226]
  ];
  const tire = new THREE.LatheGeometry(profile.map(([l, r]) => new THREE.Vector2(r, l * width)), 56);
  tire.rotateZ(-Math.PI / 2);
  b.add(m.rubber, tire);
  for (let i = 0; i < 25; i++) {
    for (const s of [-1,1]) {
      const angle = i*tau/25 + (s === 1 ? .09 : 0);
      const groove = [[.085,.332,.01],[.19,.327,.058],[.32,.316,.078],[.435,.301,.130]]
        .map(([x,r,offset]) => [s*x*width, r*Math.cos(angle+offset), r*Math.sin(angle+offset)]);
      b.stroke(m.tread, groove, rear ? .0026 : .002);
    }
  }
  function ring(mat, x, radius, tube) {
    const g = new THREE.TorusGeometry(radius, tube, 6, 45);
    g.rotateY(Math.PI / 2); g.translate(x,0,0); b.add(mat,g);
  }
  for (const s of [-1, 1]) {
    ring(m.rim, s * width * .397, .220, .019);
    ring(m.machined, s * width * .48, .227, .003);
    ring(m.tread, s * width * .498, .258, .0015);
    for (let i = 0; i < 6; i++) {
      const a = tau * i / 6;
      const polar = (r, t, x) => [x, Math.cos(t) * r, Math.sin(t) * r];
      b.rod(m.rim, polar(.046,a,s*.037), polar(.22,a+.23,s*width*.37), .017, .012, 7);
      b.rod(m.rim, polar(.110,a+.14,s*.040), polar(.218,a+.44,s*width*.36), .013, .009, 7);
    }
  }
  b.rod(m.chassis, [-width*.5,0,0], [width*.5,0,0], .054);
  const rotorX = width*.54;
  const rotor = new THREE.RingGeometry(rear ? .084 : .100, rear ? .121 : .152, 45);
  rotor.rotateY(Math.PI / 2);
  rotor.translate(rotorX,0,0); b.add(m.machined,rotor);
  ring(m.chassis, -rotorX, rear ? .114 : .145, .010);
  for (let i=0; i<12; i++) {
    const a=tau*i/12, r=rear ? .109 : .139;
    b.ellipsoid(m.chassis,[rotorX+.001,r*Math.cos(a),r*Math.sin(a)],[.002,.006,.006]);
  }
  b.finish();
  return axle;
}

function buildChassis(b, m) {
  // Fuel tank and shark-like front fairing.
  b.shell(m.scarlet, [[-.64,.884,.048,.041],[-.53,.906,.166,.112],[-.36,.920,.224,.144],
    [-.18,.931,.234,.152],[.005,.915,.194,.111],[.16,.888,.117,.046]]);
  b.shell(m.scarlet, [[-1.13,.879,.048,.040],[-1.055,.911,.176,.087],[-.96,.937,.244,.128],
    [-.81,.931,.287,.151],[-.635,.906,.262,.137],[-.50,.845,.185,.08]], .78);
  b.shell(m.glass, [[-.995,1.003,.103,.026],[-.921,1.071,.154,.039],[-.82,1.113,.169,.041],
    [-.726,1.143,.158,.026],[-.677,1.146,.129,.012]]);
  b.shell(m.chassis, [[-.67,.494,.130,.081],[-.48,.502,.180,.128],[-.18,.505,.185,.144],
    [.08,.508,.177,.110],[.32,.562,.124,.059]]);
  b.shell(m.scarlet, [[-.67,.410,.134,.050],[-.45,.389,.20,.068],[-.17,.370,.19,.046],
    [.12,.400,.14,.036],[.28,.451,.095,.019]]);
  // The undertray rises between the red shoulders. The recessed light blade
  // and the sloping number-plate hanger read clearly from the chase camera.
  b.shell(m.chassis, [[.005,.819,.126,.046],[.22,.834,.174,.075],[.49,.850,.182,.081],
    [.72,.881,.176,.076],[.90,.921,.157,.067],[1.012,.942,.135,.044],[1.031,.949,.120,.022]], .68);
  const tailSections=[[.19,.891,.130,.040],[.38,.901,.176,.062],[.55,.929,.207,.078],
    [.69,.955,.210,.080],[.82,.970,.200,.072],[.93,.978,.176,.057],
    [1.008,.975,.152,.037],[1.034,.972,.137,.015]];
  b.shell(m.scarlet,tailSections,.72,0,.50);
  const tailTop=(x,z,lift=0)=>{
    const i=tailSections.findIndex(s=>s[0]>=z), a=tailSections[i-1], c=tailSections[i];
    const t=(z-a[0])/(c[0]-a[0]);
    const w=THREE.MathUtils.lerp(a[2],c[2],t), h=THREE.MathUtils.lerp(a[3],c[3],t);
    const top=Math.sqrt(Math.max(0,1-(Math.abs(x)/w)**(2/.72)));
    return [x,THREE.MathUtils.lerp(a[1],c[1],t)+h*(top**.72-.50*top**5)+lift,z];
  };
  b.shell(m.suit, [[.045,.917,.100,.022],[.16,.916,.142,.034],[.35,.922,.163,.042],
    [.49,.941,.151,.040],[.59,.953,.138,.030]]);
  b.shell(m.boot, [[.48,.973,.090,.015],[.57,.991,.132,.022],[.68,1.010,.133,.020],
    [.76,1.018,.127,.018],[.815,1.021,.099,.013],[.840,1.022,.072,.008]], .73);
  b.shell(m.chassis, [[.919,.868,.036,.023],[.963,.837,.044,.031],[1.015,.792,.050,.027]]);
  const plate = (x,y,offset=0) => [x,.819+y,.999-y*.32+offset];
  b.patch(m.chassis,[[-.095,-.045],[.095,-.045],[.10,.032],[.083,.046],[-.088,.046],[-.100,.034]],
    (x,y)=>plate(x,y,.014),[0,0,1]);
  for (const s of [-1, 1]) {
    const sign = ([x,y,z]) => [x*s,y,z];
    const panel = (mat, rim, center) => b.panel(mat,rim.map(sign),sign(center));
    const line = (mat, points, r) => b.stroke(mat,points.map(sign),r);
    // Exhaust headers, tubular swing arm, triangular foot control and engine fins.
    line(m.bronze,[[.14,.59,-.42],[.15,.47,-.50],[.15,.335,-.43],[.13,.297,-.17],[.16,.32,.18]],.021);
    b.rod(m.chassis,sign([.14,.34,.74]),sign([.18,.576,.06]),.034,.051);
    b.rod(m.machined,sign([.165,.37,.71]),sign([.18,.530,.115]),.014,.027);
    b.rod(m.chassis,sign([.110,.37,-.81]),sign([.146,.801,-.675]),.027,.030);
    b.rod(m.bronze,sign([.143,.63,-.728]),sign([.164,.998,-.628]),.035,.037);
    b.rod(m.machined,sign([.18,.86,-.58]),sign([.20,.584,.05]),.036,.044);
    b.rod(m.chassis,sign([.20,.584,.05]),sign([.155,.852,.55]),.033,.022);
    b.ellipsoid(m.chassis,sign([.177,.556,-.04]),[.062,.128,.149]);
    b.ellipsoid(m.machined,sign([.224,.557,-.04]),[.019,.084,.094]);
    b.rod(m.machined,sign([.165,.572,.09]),sign([.236,.454,.25]),.019,.014);
    b.rod(m.rubber,sign([.17,.445,.27]),sign([.30,.445,.27]),.016);
    for (let i=0; i<4; i++) b.rod(m.machined,sign([.17,.63+i*.024,-.30]),sign([.17,.63+i*.024,-.10]),.010);
    panel(m.scarlet,[[.165,.865,-1.04],[.272,.989,-.835],[.275,.948,-.631],[.239,.822,-.42],
      [.235,.705,-.09],[.183,.652,-.26],[.200,.575,-.46],[.215,.558,-.637],[.226,.717,-.768]],
    [.296,.812,-.682]);
    panel(m.garnet,[[.18,.57,-.65],[.221,.610,-.48],[.205,.544,-.22],[.183,.492,.12],
      [.185,.392,-.04],[.182,.380,-.40]],[.229,.453,-.34]);
    line(m.ivory,[[.276,.928,-.886],[.293,.918,-.802],[.290,.892,-.707],[.274,.858,-.586]],.009);
    panel(m.chassis, [[.279,.836,-.783],[.29,.862,-.665],[.257,.802,-.429],[.258,.786,-.523]], [.291,.821,-.638]);
    line(m.headlamp,[[.057,.922,-1.112],[.131,.936,-1.085],[.196,.958,-1.029]],.013);
    panel(m.garnet, [[.158,.869,.36],[.194,.900,.48],[.215,.959,.62],[.220,.989,.71],
      [.202,.990,.82],[.169,.982,.91],[.147,.957,1.02],[.132,.927,.94],[.180,.895,.70]],[.213,.941,.65]);
    const blade=(x,z)=>tailTop(s*x,z,.0025);
    b.patch(m.garnet,[[.188,.635],[.193,.714],[.178,.811],[.145,.912],[.130,.936],
      [.138,.888],[.165,.805],[.184,.715] ],blade,[s*.4,1,0]);
    b.patch(m.chassis,[[.183,.712],[.180,.746],[.165,.811],[.147,.861],[.158,.815]],
      (x,z)=>tailTop(s*x,z,.0045),[s*.4,1,0]);
    const lightFace=(x,y,offset)=>[s*x,y,1.047-(x/.18)**2*.031+offset];
    const lens=[[0,.966],[.069,.967],[.144,.979],[.167,.982],[.151,.959],[.077,.946],[0,.942]];
    b.patch(m.chassis,lens,(x,y)=>lightFace(x,y,.002),[s*.2,0,1]);
    b.patch(m.lamp,[[0,.961],[.069,.963],[.144,.975],[.159,.977],[.145,.965],[.071,.953],[0,.951]],
      (x,y)=>lightFace(x,y,.006),[s*.2,0,1]);
    b.ellipsoid(m.machined,plate(s*.073,.027,.018),[.004,.004,.002]);
    line(m.chassis,[[.09,.758,-.73],[.102,.911,-.64],[.228,1.018,-.516],[.327,1.026,-.48]],.020);
    b.rod(m.rubber,sign([.245,1.024,-.507]),sign([.350,1.025,-.473]),.021);
    line(m.chassis,[[.17,1.00,-.79],[.249,1.088,-.822],[.306,1.124,-.837]],.010);
    b.ellipsoid(m.helmet,sign([.324,1.131,-.837]),[.046,.024,.037],[0,s*.23,0]);
    b.ellipsoid(m.glass,sign([.325,1.134,-.817]),[.039,.018,.016]);
  }
  b.stroke(m.machined,[[.141,.340,-.05],[.158,.324,.25],[.175,.387,.48],[.198,.516,.74]],.030);
  b.rod(m.chassis,[.201,.409,.48],[.218,.549,.86],.042,.060,14);
  b.rod(m.machined,[.217,.537,.823],[.218,.553,.87],.060,.056,14);
  b.rod(m.rubber,[.219,.549,.86],[.219,.556,.878],.039,.038,14);
  b.shell(m.scarlet,[[-1.122,.511,.034,.017],[-1.048,.589,.072,.024],[-.934,.662,.083,.023],
    [-.820,.689,.084,.024],[-.694,.662,.081,.021],[-.590,.593,.064,.018]]);
  b.shell(m.chassis,[[.45,.587,.060,.016],[.565,.644,.103,.023],[.745,.683,.112,.023],
    [.86,.673,.111,.018],[.93,.633,.091,.016]]);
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
  b.sweep(m.skin,[[0,1.312,-.223,.049,.051],[0,1.343,-.246,.061,.058],
    [0,1.388,-.273,.055,.052],[0,1.414,-.293,.051,.053]]);
  b.sweep(m.oxblood,[[0,1.302,-.220,.066,.069],[0,1.331,-.239,.067,.062],[0,1.355,-.252,.064,.057]]);
}

function buildHead(b,m) {
  b.sweep(m.skin,[
    [0,1.375,-.339,.036,.044],[0,1.389,-.338,.053,.065],[0,1.412,-.330,.072,.081],
    [0,1.439,-.325,.082,.090],[0,1.470,-.322,.086,.097],[0,1.501,-.319,.088,.098],
    [0,1.532,-.317,.087,.092],[0,1.557,-.312,.075,.082],[0,1.576,-.307,.044,.057],
    [0,1.583,-.305,.013,.022]
  ]);
  b.sweep(m.skin,[[0,1.437,-.411,.015,.011],[0,1.444,-.421,.019,.016],
    [0,1.452,-.430,.013,.013],[0,1.467,-.419,.010,.011],[0,1.482,-.413,.011,.007]]);
  b.stroke(m.lips,[[-.027,1.416,-.408],[-.009,1.417,-.412],[0,1.415,-.415],[.009,1.417,-.412],[.027,1.416,-.408]],.003);
  for(const s of [-1,1]) {
    b.ellipsoid(m.skin,[s*.079,1.455,-.291],[.010,.021,.014],[-.12,0,s*.16]);
    b.ellipsoid(m.lips,[s*.087,1.454,-.291],[.003,.010,.007],[-.12,0,s*.16]);
    b.ellipsoid(m.ivory,[s*.038,1.469,-.408],[.016,.0055,.0037],[0,-s*.45,0]);
    b.ellipsoid(m.hair,[s*.035,1.469,-.413],[.0048,.0048,.0023],[0,-s*.45,0]);
    b.stroke(m.hair,[[s*.019,1.482,-.416],[s*.037,1.486,-.410],[s*.060,1.481,-.396]],.0027);
    b.stroke(m.boot,[[s*.021,1.470,-.415],[s*.037,1.474,-.410],[s*.055,1.469,-.400]],.0014);
  }
  // Locks flow from a side part, across the crown, and into a broad irregular
  // silhouette. Thin pointed layers expose the forehead and jaw at the front.
  b.sweep(m.hair,[[0,1.426,-.268,.066,.047],[0,1.456,-.277,.085,.070],
    [0,1.492,-.291,.094,.089],[0,1.526,-.306,.098,.107],
    [0,1.557,-.310,.088,.099],[0,1.585,-.308,.062,.067],[0,1.593,-.305,.020,.028]]);
  for(const s of [-1,1]) {
    b.sweep(m.hairMid,[[s*.013,1.571,-.383,.012,.009],[s*.034,1.562,-.396,.018,.010],
      [s*.057,1.547,-.397,.019,.010],[s*.077,1.521,-.376,.017,.010],
      [s*.085,1.500,-.359,.010,.008],[s*.088,1.483,-.341,.001,.001]],{sides:10});
    b.sweep(m.hair,[[s*.064,1.538,-.375,.012,.008],[s*.080,1.515,-.357,.015,.009],
      [s*.090,1.488,-.335,.013,.008],[s*.089,1.456,-.313,.008,.005],[s*.089,1.439,-.307,.001,.001]],{sides:9});
  }
  for(const s of [-1,1]) {
    for(let i=0;i<6;i++) {
      const k=i/5, hairMat=[m.hairMid,m.hair,m.hairGlint,m.hairMid,m.hair,m.hairMid][i];
      b.sweep(hairMat,[
        [s*(.008+k*.032),1.565+k*.010,-.385+k*.028,.013,.009],
        [s*(.038+k*.022),1.570+k*.012,-.369+k*.027,.019,.011],
        [s*(.078+k*.007),1.550+k*.010,-.350+k*.043,.019,.012],
        [s*(.090+k*.008),1.515+k*.012,-.320+k*.058,.018,.012],
        [s*(.093+k*.009),1.479+k*.012,-.250+k*.048,.017,.011],
        [s*(.077+k*.019)+.022,1.454+k*.012,-.169+k*.054,.014,.010],
        [s*(.057+k*.022)+.052,1.447+k*.014,-.094+k*.039,.009,.006],
        [s*(.068+k*.026)+.068,1.452+k*.014,-.042+k*.040,.001,.001]
      ],{sides:9,steps:18});
    }
  }
  // Individual top layers pick up the rim light along the crown.
  for(let i=0;i<8;i++) {
    const k=(i-3.5)/3.5;
    b.sweep(i%3===0?m.hairGlint:m.hairMid,[
      [.015+k*.024,1.560,-.391+k*.007,.008,.006],[k*.054,1.583,-.355,.010,.007],
      [k*.061,1.587,-.299,.012,.007],[k*.069,1.567,-.242,.013,.008],
      [.008+k*.067,1.528,-.196,.014,.009],[.029+k*.053,1.496,-.131,.011,.007],
      [.060+k*.040,1.477,-.070,.002,.002]
    ],{sides:8,steps:17});
  }
}

// The tips share a pivot at the nape: only the trailing hair responds to wind.
function buildLooseHair(b,m) {
  for(let i=0;i<17;i++) {
    const k=i/16, angle=tau*k, spread=Math.cos(angle), layer=Math.sin(angle);
    const length=.28+.094*(.5+.5*Math.sin(i*2.19));
    b.sweep([m.hair,m.hairMid,m.hair,m.hairGlint,m.hairMid][i%5],[
      [.052*spread,.017*layer,0,.024,.016],
      [.054*spread+.015,.016*layer-.015,.057,.024,.015],
      [.059*spread+.036,.022*layer-.025,.120,.023,.014],
      [.056*spread+.060,.024*layer-.029,.183,.019,.011],
      [.053*spread+.085,.026*layer-.028,.230+.027*k,.014,.008],
      [.061*spread+.113,.028*layer-.032+.011*Math.cos(i*2),length-.040,.008,.005],
      [.064*spread+.132,.030*layer-.035+.016*Math.cos(i*2),length,.0005,.0005]
    ],{sides:9,steps:15});
  }
}
export function makeRider() {
  const group = new THREE.Group(), frame = new THREE.Group();
  group.name = 'Vermilion motorcycle and rider';
  group.add(frame);
  const mats = makeMaterials();
  const rear = wheel(frame,.758,true,mats), front = wheel(frame,-.81,false,mats);
  const body = new THREE.Group();
  frame.add(body);
  const b = builder(body);
  buildChassis(b,mats);
  buildPilot(b,mats);
  buildHead(b,mats);
  b.finish();
  const looseHair = new THREE.Group();
  looseHair.position.set(.010,1.478,-.210);
  body.add(looseHair);
  const locks = builder(looseHair);
  buildLooseHair(locks,mats);
  locks.finish();
  return {
    group,
    update(dt, speed, time, steer = 0) {
      const angle = (front.rotation.x - speed * dt / .332) % tau;
      front.rotation.x = rear.rotation.x = angle;
      frame.rotation.z = THREE.MathUtils.damp(frame.rotation.z, THREE.MathUtils.clamp(steer,-1,1)*.16, 7, dt);
      const amplitude = Math.min(Math.abs(speed)/16,1)*.004;
      body.position.y = amplitude * (Math.sin(time*11.3) + .4*Math.sin(time*17.1));
      const wind = Math.min(Math.abs(speed)/12,1);
      looseHair.rotation.y = wind*(.06*Math.sin(time*2.4)+.03*Math.sin(time*5.1))-.12*frame.rotation.z;
      looseHair.rotation.x = -.06 + wind*.045*Math.sin(time*3.2);
    }
  };
}
