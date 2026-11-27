import * as THREE from 'three';

// Sample the shoulder seam directly on the posed jacket. The loose hem has
// enough clearance to turn up in the slipstream without crossing the seat.
export function makeMantle(jacket, reducedMotion) {
  const rows = 16, columns = 20, count = (rows + 1) * (columns + 1);
  const rest = new Float32Array(count * 3), colors = [], indices = [];
  const cloth = new THREE.Color(0xc8bbab), binding = new THREE.Color(0x874452);
  const ray=new THREE.Raycaster(),upBack=new THREE.Vector3(0,.78,.625).normalize();
  jacket.updateMatrixWorld(true);
  function shoulder(u){
    const start=new THREE.Vector3(u*.146,1.288-.029*u*u,-.154+.038*u*u);
    ray.set(start.clone().addScaledVector(upBack,.23),upBack.clone().negate());
    const hit=ray.intersectObject(jacket,false)[0];
    return hit?hit.point.addScaledVector(upBack,.005):start.addScaledVector(upBack,.06);
  }
  const seam=Array.from({length:columns+1},(_,column)=>shoulder(2*column/columns-1));
  for (let row = 0; row <= rows; row++) {
    const t = row / rows;
    for (let column = 0; column <= columns; column++) {
      const u = 2 * column / columns - 1, i = row * (columns + 1) + column;
      const start=seam[column];
      rest.set([start.x+u*.064*t,start.y-.18*t+.039*Math.sin(t*Math.PI)-.019*u*u*t,
        start.z+(.64+.040*u*u-.018*u)*t],i*3);
      const color = row === rows || Math.abs(u) > .99 ? binding : cloth;
      colors.push(color.r, color.g, color.b);
      if (row < rows && column < columns) {
        const next = i + columns + 1;
        indices.push(i, next, i + 1, i + 1, next, next + 1);
      }
    }
  }
  const positions = new THREE.BufferAttribute(rest.slice(), 3).setUsage(THREE.DynamicDrawUsage);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', positions);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.attributes.normal.setUsage(THREE.DynamicDrawUsage);
  geometry.computeBoundingSphere();
  geometry.boundingSphere.radius += .32;
  const material = new THREE.MeshStandardMaterial({vertexColors: true, side: THREE.DoubleSide, roughness: .91});
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\nif (!gl_FrontFacing) diffuseColor.rgb *= vec3(.53, .40, .42);');
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Short riding mantle';
  mesh.castShadow = mesh.receiveShadow = true;
  let sideForce = 0;
  function update(dt, speed, time, bank, crosswind, rain) {
    if (dt <= 0) return;
    const pace = THREE.MathUtils.clamp(speed / 34, 0, 1.12);
    const motion = reducedMotion ? .22 : 1;
    sideForce = THREE.MathUtils.damp(sideForce, crosswind * .075 + bank * .27, 4.4, dt);
    const gust = time * 6.9 + .73 * Math.sin(time * 1.21);
    const waveHeight = (.027 + .057 * pace) * (1 - .28 * rain) * motion;
    for (let row = 1; row <= rows; row++) {
      const t = row / rows, free = t * t;
      for (let column = 0; column <= columns; column++) {
        const u = 2 * column / columns - 1, i = row * (columns + 1) + column;
        const wave = Math.sin(gust - 5.5 * t + u * 2.8);
        const crease = Math.sin(8 * u + 1.8 * t + .65 * wave);
        const lift = free * (.11 * pace - .045 * rain + waveHeight * (wave + crease * .38));
        positions.setXYZ(i, rest[i * 3] + free * (sideForce * motion + .018 * wave * motion),
          rest[i * 3 + 1] + lift, rest[i * 3 + 2] - free * (.025 * wave * wave + .024 * crease) * motion);
      }
    }
    positions.needsUpdate = true;
    geometry.computeVertexNormals();
  }
  return {mesh, update};
}
