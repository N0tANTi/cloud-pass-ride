import * as THREE from 'three';

// The first tenth of each lock stays on the scalp bone. The rest blends
// between neighbouring joints, which keeps the strand length under tension.
const pivots = [0, .16, .38, .61, .83];
const rings = 20, sides = 8, lockCount = 20;
const tau = Math.PI * 2;

export function makeTrailingHair(materials, reducedMotion) {
  const positions = [], colors = [], indices = [], skin = [], weights = [];
  const bones = [], roots = [], chains = [];
  const palette = [materials.hairMid, materials.hair, materials.hairMid, materials.hairGlint, materials.hair];
  for (let i = 0; i < lockCount; i++) {
    const angle = tau * i / lockCount;
    const side = Math.cos(angle), layer = Math.sin(angle);
    const variation = Math.sin(i * 2.39), fine = i % 6 === 2;
    const length = .40 + .064 * variation + (fine ? .054 : 0);
    const phase = Math.sin(angle * 2.0) * .58 + variation * .25;
    const colour = palette[i % palette.length].color;
    const center = t => new THREE.Vector3(
      .058 * side + (.062 + .045 * side) * t + .022 * variation * t * t,
      .024 * layer + .030 * Math.sin(Math.PI * t) - (.068 - .023 * layer) * t * t,
      length * t
    );
    const firstBone = bones.length, chain = [];
    for (let j = 0; j < pivots.length; j++) {
      const bone = new THREE.Bone();
      bone.position.copy(center(pivots[j]));
      if (j > 0) {
        bone.position.sub(center(pivots[j - 1]));
        chain[j - 1].add(bone);
      } else {
        roots.push(bone);
      }
      bones.push(bone);
      chain.push(bone);
    }
    chains.push({chain, phase, fine, variation});

    const base = positions.length / 3;
    for (let ring = 0; ring <= rings; ring++) {
      const t = ring / rings, c = center(t);
      const tangent = center(t + .001).sub(center(t - .001)).normalize();
      const across = new THREE.Vector3(1, 0, 0).addScaledVector(tangent, -tangent.x).normalize();
      const up = new THREE.Vector3().crossVectors(tangent, across);
      const taper = Math.max(.019, (1 - t) ** .65);
      const width = (fine ? .012 : .027) * (.95 + .1 * variation) * taper;
      const height = (fine ? .008 : .017) * taper;
      let joint = 0;
      while (joint < pivots.length - 2 && t >= pivots[joint + 1]) joint++;
      const blend = joint === 0 ? THREE.MathUtils.smoothstep(t, .10, pivots[1])
        : THREE.MathUtils.smoothstep(t, pivots[joint], pivots[joint + 1]);
      for (let s = 0; s < sides; s++) {
        const a = tau * s / sides;
        const p = c.clone().addScaledVector(across, width * Math.cos(a)).addScaledVector(up, height * Math.sin(a));
        positions.push(p.x, p.y, p.z);
        colors.push(colour.r, colour.g, colour.b);
        skin.push(firstBone + joint, firstBone + joint + 1, 0, 0);
        weights.push(1 - blend, blend, 0, 0);
        if (ring < rings) {
          const v = base + ring * sides + s, next = base + ring * sides + (s + 1) % sides;
          indices.push(v, next, v + sides, next, next + sides, v + sides);
        }
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skin, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({vertexColors: true, roughness: .55});
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = 'Wind-swept hair';
  mesh.add(...roots);
  mesh.bind(new THREE.Skeleton(bones));
  mesh.position.set(.010, 1.478, -.210);
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, .20), .54);
  mesh.castShadow = true;

  function update(dt, speed, time, bank, crosswind, rain) {
    if (dt <= 0) return;
    const pace = THREE.MathUtils.clamp(speed / 34, 0, 1.12);
    const flutter = reducedMotion ? .22 : 1;
    const amplitude = (.07 + .27 * pace) * (1 - .27 * rain) * flutter;
    const sweep = (crosswind * .40 + bank * 1.48) * flutter;
    const gustPhase = time * 5.9 + .67 * Math.sin(time * 1.28);
    for (const {chain, phase, fine, variation} of chains) {
      for (let j = 1; j < chain.length; j++) {
        const t = pivots[j];
        // Each joint follows its predecessor. The shared gust reaches the
        // nape first, while the lighter ends carry smaller, faster ripples.
        const wave = gustPhase - 4.5 * t + phase * (.3 + t);
        const ripple = Math.sin(time * 11.1 - t * 7.8 + phase + variation * .65);
        const flex = (.73 + .31 * t) * (fine ? 1.14 : 1);
        const yaw = sweep * (.53 - .30 * t) + amplitude * flex * (Math.sin(wave) + .29 * ripple);
        const pitch = (.14 - pace * .33 + rain * .05) * (.72 - .28 * t)
          + amplitude * flex * (.52 * Math.cos(wave + .49) + .24 * ripple);
        const rotation = chain[j].rotation;
        const follow = 1 - Math.exp(-dt * (19 - 5 * t));
        rotation.y += (yaw - rotation.y) * follow;
        rotation.x += (pitch - rotation.x) * follow;
      }
    }
  }
  return {mesh, update};
}
