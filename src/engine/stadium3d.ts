import * as THREE from 'three';
import {
  createCheckeredFlagTexture,
  createLedBoardTexture,
  createNetTexture,
  createPitchMicroMaps,
  createPitchTurfMaps,
  TURF_TOTAL_H,
  TURF_TOTAL_W,
} from './textures3d';
import {
  GOAL_DEPTH,
  GOAL_HEIGHT,
  GOAL_WIDTH,
  NetRippleState,
  PITCH_HEIGHT,
  PITCH_WIDTH,
  PitchTurfStyle,
} from './types';

export interface AnimatedFlag {
  geometry: THREE.PlaneGeometry;
  basePositions: Float32Array;
  phaseOffset: number;
}

export interface AnimatedGoalNet {
  backGeo: THREE.PlaneGeometry;
  backBase: Float32Array;
  sideDir: -1 | 1;
}

export interface StadiumBundle {
  group: THREE.Group;
  ledTexture: THREE.CanvasTexture;
  crowdMesh: THREE.InstancedMesh;
  crowdBaseTransforms: Array<{ x: number; y: number; z: number; rotY: number; scale: number; phase: number }>;
  crowdPhase: number;
  smoothedExcitement: number;
  cornerFlags: AnimatedFlag[];
  leftGoalNet: AnimatedGoalNet;
  rightGoalNet: AnimatedGoalNet;
  setTurfStyle: (style: PitchTurfStyle) => void;
  dispose: () => void;
}

const _dummy = new THREE.Object3D();

export function buildStadium3D(
  maxAnisotropy: number,
  isSoftwareGl: boolean,
  maxTextureSize = 4096,
  initialTurfStyle: PitchTurfStyle = 'CLASSIC_STRIPES'
): StadiumBundle {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Two-Layer Turf: Seamless High-Res Grass Blades + Transparent Mowed Pattern & Thin Chalk Lines
  const { roughnessMap, bumpMap } = createPitchMicroMaps(maxAnisotropy);
  disposables.push(roughnessMap, bumpMap);

  const turfCache = new Map<
    PitchTurfStyle,
    { grassBaseMap: THREE.CanvasTexture; stripeOverlayMap: THREE.CanvasTexture }
  >();
  const getOrCreateTurf = (style: PitchTurfStyle) => {
    let entry = turfCache.get(style);
    if (!entry) {
      entry = createPitchTurfMaps(maxAnisotropy, maxTextureSize, style);
      turfCache.set(style, entry);
    }
    return entry;
  };
  const initialTurf = getOrCreateTurf(initialTurfStyle);

  const pitchGeo = new THREE.PlaneGeometry(TURF_TOTAL_W, TURF_TOTAL_H);
  pitchGeo.rotateX(-Math.PI / 2);
  const pitchMat = new THREE.MeshStandardMaterial({
    map: initialTurf.grassBaseMap,
    roughnessMap,
    bumpMap,
    bumpScale: 0.045,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.08,
  });
  const pitchMesh = new THREE.Mesh(pitchGeo, pitchMat);
  pitchMesh.receiveShadow = false;
  group.add(pitchMesh);

  const overlayMat = new THREE.MeshStandardMaterial({
    map: initialTurf.stripeOverlayMap,
    transparent: true,
    depthWrite: false,
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const overlayMesh = new THREE.Mesh(pitchGeo, overlayMat);
  overlayMesh.position.y = 0.008;
  group.add(overlayMesh);

  disposables.push(pitchGeo, pitchMat, overlayMat);

  let activeTurfStyle = initialTurfStyle;
  const setTurfStyle = (style: PitchTurfStyle) => {
    if (style === activeTurfStyle) return;
    const nextTurf = getOrCreateTurf(style);
    pitchMat.map = nextTurf.grassBaseMap;
    pitchMat.needsUpdate = true;
    overlayMat.map = nextTurf.stripeOverlayMap;
    overlayMat.needsUpdate = true;
    activeTurfStyle = style;
  };

  // Outer stadium concrete apron floor extending far into fog
  const outerGeo = new THREE.PlaneGeometry(360, 320);
  outerGeo.rotateX(-Math.PI / 2);
  const outerMat = new THREE.MeshStandardMaterial({ color: 0x0f141d, roughness: 0.95, envMapIntensity: 0.08 });
  const outerMesh = new THREE.Mesh(outerGeo, outerMat);
  outerMesh.position.y = -0.04;
  outerMesh.receiveShadow = !isSoftwareGl;
  group.add(outerMesh);
  disposables.push(outerGeo, outerMat);

  // 2. Perimeter LED Boards (North, West, East)
  const ledTexture = createLedBoardTexture(maxAnisotropy);
  disposables.push(ledTexture);
  const ledMat = new THREE.MeshStandardMaterial({
    map: ledTexture,
    emissive: new THREE.Color(0x1e3a8a),
    emissiveMap: ledTexture,
    emissiveIntensity: 0.16,
    roughness: 0.72,
    envMapIntensity: 0.06,
  });
  disposables.push(ledMat);

  const ledHeight = 1.1;
  const northLedGeo = new THREE.BoxGeometry(PITCH_WIDTH + 8, ledHeight, 0.35);
  const northLed = new THREE.Mesh(northLedGeo, ledMat);
  northLed.position.set(0, ledHeight * 0.5, -(PITCH_HEIGHT * 0.5 + 2.4));
  group.add(northLed);
  disposables.push(northLedGeo);

  const sideLedGeo = new THREE.BoxGeometry(0.35, ledHeight, PITCH_HEIGHT + 6);
  const westLed = new THREE.Mesh(sideLedGeo, ledMat);
  westLed.position.set(-(PITCH_WIDTH * 0.5 + 4.0), ledHeight * 0.5, 0);
  const eastLed = new THREE.Mesh(sideLedGeo, ledMat);
  eastLed.position.set(PITCH_WIDTH * 0.5 + 4.0, ledHeight * 0.5, 0);
  group.add(westLed, eastLed);
  disposables.push(sideLedGeo);

  // 3. Team Dugouts along South touchline (+Z side)
  const buildDugout = (centerX: number, accentHex: number, subHex: number) => {
    const dugGroup = new THREE.Group();
    const zPos = PITCH_HEIGHT * 0.5 + 3.6;

    const baseGeo = new THREE.BoxGeometry(13, 0.3, 2.4);
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    const base = new THREE.Mesh(baseGeo, baseMat);
    base.position.set(centerX, 0.15, zPos);
    dugGroup.add(base);

    const roofGeo = new THREE.BoxGeometry(13.2, 0.12, 2.5);
    const roofMat = new THREE.MeshStandardMaterial({
      color: accentHex,
      roughness: 0.35,
      metalness: 0.4,
      transparent: true,
      opacity: 0.85,
    });
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.set(centerX, 2.15, zPos);
    dugGroup.add(roof);

    const seatGeo = new THREE.BoxGeometry(0.65, 0.75, 0.65);
    const seatMat = new THREE.MeshStandardMaterial({ color: subHex, roughness: 0.65 });
    for (let i = 0; i < 8; i++) {
      const seat = new THREE.Mesh(seatGeo, seatMat);
      seat.position.set(centerX - 4.9 + i * 1.4, 0.75, zPos);
      dugGroup.add(seat);
    }

    disposables.push(baseGeo, baseMat, roofGeo, roofMat, seatGeo, seatMat);
    group.add(dugGroup);
  };

  buildDugout(-16, 0xdc2626, 0xef4444);
  buildDugout(16, 0x334155, 0x2563eb);

  // Center pitchside tunnel canopy, blue drink cooler & stewards matching broadcast apron
  const tunnelHoodGeo = new THREE.BoxGeometry(5.6, 2.2, 4.4);
  const tunnelHoodMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85, envMapIntensity: 0.1 });
  const tunnelHood = new THREE.Mesh(tunnelHoodGeo, tunnelHoodMat);
  tunnelHood.position.set(0, 1.1, PITCH_HEIGHT * 0.5 + 4.4);
  group.add(tunnelHood);

  const coolerGeo = new THREE.BoxGeometry(1.1, 0.75, 0.7);
  const coolerMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.45 });
  const cooler = new THREE.Mesh(coolerGeo, coolerMat);
  cooler.position.set(-34, 0.375, PITCH_HEIGHT * 0.5 + 3.2);
  group.add(cooler);

  const stewardGeo = new THREE.CapsuleGeometry(0.28, 0.65, 4, 6);
  const vestColors = [0xf97316, 0x22c55e, 0xf97316, 0x0f172a];
  const stewardPositions: Array<[number, number]> = [
    [-46, PITCH_HEIGHT * 0.5 + 3.2],
    [-38, PITCH_HEIGHT * 0.5 + 3.3],
    [40, PITCH_HEIGHT * 0.5 + 3.2],
    [49, PITCH_HEIGHT * 0.5 + 3.3],
  ];
  stewardPositions.forEach(([sx, sz], idx) => {
    const sMat = new THREE.MeshStandardMaterial({ color: vestColors[idx % vestColors.length], roughness: 0.75 });
    const st = new THREE.Mesh(stewardGeo, sMat);
    st.position.set(sx, 0.55, sz);
    group.add(st);
    disposables.push(sMat);
  });

  // Fourth official by South touchline technical area (beside Home dugout, leaving center midline free for live sub official)
  const fourthMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.75 });
  const fourthOfficial = new THREE.Mesh(stewardGeo, fourthMat);
  fourthOfficial.position.set(-10.5, 0.55, PITCH_HEIGHT * 0.5 + 2.4);
  group.add(fourthOfficial);
  disposables.push(fourthMat);

  // Diagonal Red Corner Entry Tunnels at NW & NE corners (like reference stadium)
  const tunnelWallGeo = new THREE.BoxGeometry(7.5, 5.2, 0.9);
  const tunnelWallMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.75, envMapIntensity: 0.1 });
  const tunnelVoidGeo = new THREE.BoxGeometry(5.6, 4.4, 5.6);
  const tunnelVoidMat = new THREE.MeshBasicMaterial({ color: 0x06080d });

  for (const side of [-1, 1]) {
    const tGroup = new THREE.Group();
    tGroup.position.set(side * (PITCH_WIDTH * 0.5 + 4.8), 2.2, -(PITCH_HEIGHT * 0.5 + 3.6));
    tGroup.rotation.y = side * 0.72;

    const wallL = new THREE.Mesh(tunnelWallGeo, tunnelWallMat);
    wallL.position.set(-2.6, 0, 0);
    const wallR = new THREE.Mesh(tunnelWallGeo, tunnelWallMat);
    wallR.position.set(2.6, 0, 0);
    const voidBox = new THREE.Mesh(tunnelVoidGeo, tunnelVoidMat);
    voidBox.position.set(0, -0.2, -1.6);

    tGroup.add(wallL, wallR, voidBox);
    group.add(tGroup);
  }

  disposables.push(
    tunnelHoodGeo,
    tunnelHoodMat,
    coolerGeo,
    coolerMat,
    stewardGeo,
    tunnelWallGeo,
    tunnelWallMat,
    tunnelVoidGeo,
    tunnelVoidMat
  );

  // 4. Multi-Tiered Stadium Concrete Stands & Floodlight Pylons
  const standMat = new THREE.MeshStandardMaterial({ color: 0x181e29, roughness: 0.9 });
  const fasciaMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, roughness: 0.6 });
  disposables.push(standMat, fasciaMat);

  const buildStandTier = (
    w: number,
    d: number,
    h: number,
    x: number,
    y: number,
    z: number,
    withBanner = false
  ) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, standMat);
    mesh.position.set(x, y, z);
    mesh.receiveShadow = !isSoftwareGl;
    group.add(mesh);
    disposables.push(geo);

    if (withBanner) {
      const banGeo = new THREE.BoxGeometry(w * 0.98, 0.7, 0.25);
      const banMesh = new THREE.Mesh(banGeo, fasciaMat);
      banMesh.position.set(x, y + h * 0.5 + 0.35, z + d * 0.5);
      group.add(banMesh);
      disposables.push(banGeo);
    }
  };

  // North Main Stand (3 stepped tiers tucked closely behind LED boards)
  const northStartZ = -(PITCH_HEIGHT * 0.5 + 8.8);
  buildStandTier(PITCH_WIDTH + 30, 10, 4.2, 0, 2.1, northStartZ, true);
  buildStandTier(PITCH_WIDTH + 34, 12, 8.8, 0, 4.4, northStartZ - 11, false);
  buildStandTier(PITCH_WIDTH + 38, 14, 14.2, 0, 7.1, northStartZ - 23, true);

  // West & East Behind-Goal Stands (2 stepped tiers outside turf edge)
  const sideStandX = PITCH_WIDTH * 0.5 + 12.5;
  buildStandTier(11, PITCH_HEIGHT + 22, 4.2, -sideStandX, 2.1, 0, false);
  buildStandTier(13, PITCH_HEIGHT + 30, 9.8, -(sideStandX + 12), 4.9, 0, false);

  buildStandTier(11, PITCH_HEIGHT + 22, 4.2, sideStandX, 2.1, 0, false);
  buildStandTier(13, PITCH_HEIGHT + 30, 9.8, sideStandX + 12, 4.9, 0, false);

  // Low South Stand behind camera so reflections & skyline feel enclosed
  buildStandTier(PITCH_WIDTH + 30, 12, 3.8, 0, 1.9, PITCH_HEIGHT * 0.5 + 13.5, false);

  // 4 Floodlight Towers at Stadium Corners
  const pylonMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.7, roughness: 0.35 });
  const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfffbeb });
  const pylonGeo = new THREE.CylinderGeometry(0.45, 0.7, 34, 8);
  const bankGeo = new THREE.BoxGeometry(6.5, 2.6, 0.7);
  disposables.push(pylonMat, bulbMat, pylonGeo, bankGeo);

  const cornerX = PITCH_WIDTH * 0.5 + 12;
  const cornerZ = PITCH_HEIGHT * 0.5 + 13;
  const corners: Array<[number, number]> = [
    [-cornerX, -cornerZ],
    [cornerX, -cornerZ],
    [-cornerX, cornerZ],
    [cornerX, cornerZ],
  ];
  for (const [cx, cz] of corners) {
    const pylon = new THREE.Mesh(pylonGeo, pylonMat);
    pylon.position.set(cx, 17, cz);
    group.add(pylon);

    const bank = new THREE.Mesh(bankGeo, bulbMat);
    bank.position.set(cx, 33.5, cz);
    bank.lookAt(0, 0, 0);
    group.add(bank);
  }

  // 5. Instanced Animated Crowd (~3,000 spectators in Home Red/White & Away Blue Sector)
  const crowdGeo = new THREE.CapsuleGeometry(0.28, 0.45, 4, 6);
  const crowdMat = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.05 });
  disposables.push(crowdGeo, crowdMat);

  const crowdEntries: Array<{
    x: number;
    y: number;
    z: number;
    rotY: number;
    scale: number;
    phase: number;
    color: number;
  }> = [];

  let cSeed = 7711;
  const cRand = () => {
    cSeed = (cSeed * 16807) % 2147483647;
    return (cSeed - 1) / 2147483646;
  };
  const homePalette = [0xdc2626, 0xb91c1c, 0xef4444, 0xf1f5f9, 0x1e293b];
  const awayPalette = [0x2563eb, 0x1d4ed8, 0x3b82f6, 0xe0f2fe, 0x0f172a];

  // North Stand spectators starting directly behind LED ad boards
  const northCrowdXMax = PITCH_WIDTH * 0.5 + 6;
  for (let row = 0; row < 16; row++) {
    const y = 4.4 + row * 0.62;
    const z = -(PITCH_HEIGHT * 0.5 + 4.3) - row * 1.75;
    for (let x = -northCrowdXMax; x <= northCrowdXMax; x += 1.4) {
      if (Math.abs((x + 70) % 19) < 1.3) continue; // aisle gap
      const isAway = x > PITCH_WIDTH * 0.3 && row < 10;
      const pal = isAway ? awayPalette : homePalette;
      crowdEntries.push({
        x: x + (cRand() - 0.5) * 0.4,
        y,
        z,
        rotY: (cRand() - 0.5) * 0.3,
        scale: 0.9 + cRand() * 0.25,
        phase: cRand() * Math.PI * 2,
        color: pal[Math.floor(cRand() * pal.length)],
      });
    }
  }

  // West & East behind-goal spectators
  const sideCrowdZMax = PITCH_HEIGHT * 0.5 + 3;
  for (let col = 0; col < 9; col++) {
    const y = 4.5 + col * 0.65;
    const distX = PITCH_WIDTH * 0.5 + 8.0 + col * 1.78;
    for (let z = -sideCrowdZMax; z <= sideCrowdZMax; z += 1.5) {
      if (Math.abs((z + 39) % 18) < 1.3) continue;
      for (const side of [-1, 1]) {
        crowdEntries.push({
          x: side * distX,
          y,
          z: z + (cRand() - 0.5) * 0.4,
          rotY: side === -1 ? Math.PI / 2 : -Math.PI / 2,
          scale: 0.9 + cRand() * 0.25,
          phase: cRand() * Math.PI * 2,
          color: homePalette[Math.floor(cRand() * homePalette.length)],
        });
      }
    }
  }

  const crowdMesh = new THREE.InstancedMesh(crowdGeo, crowdMat, crowdEntries.length);
  crowdMesh.frustumCulled = false;
  const tmpColor = new THREE.Color();
  const crowdBaseTransforms: StadiumBundle['crowdBaseTransforms'] = [];

  for (let i = 0; i < crowdEntries.length; i++) {
    const e = crowdEntries[i];
    _dummy.position.set(e.x, e.y, e.z);
    _dummy.rotation.set(0, e.rotY, 0);
    _dummy.scale.setScalar(e.scale);
    _dummy.updateMatrix();
    crowdMesh.setMatrixAt(i, _dummy.matrix);
    crowdMesh.setColorAt(i, tmpColor.setHex(e.color));
    crowdBaseTransforms.push({ x: e.x, y: e.y, z: e.z, rotY: e.rotY, scale: e.scale, phase: e.phase });
  }
  crowdMesh.instanceMatrix.needsUpdate = true;
  if (crowdMesh.instanceColor) crowdMesh.instanceColor.needsUpdate = true;
  crowdMesh.computeBoundingSphere();
  group.add(crowdMesh);

  // 6. 4 Animated Checkered Corner Flags (matching assistant referee offside flags)
  const cornerFlagTex = createCheckeredFlagTexture();
  const poleGeo = new THREE.CylinderGeometry(0.038, 0.042, 1.6, 8);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4 });
  const flagMat = new THREE.MeshStandardMaterial({
    map: cornerFlagTex,
    color: 0xffffff,
    roughness: 0.72,
    envMapIntensity: 0.08,
    side: THREE.DoubleSide,
  });
  disposables.push(cornerFlagTex, poleGeo, poleMat, flagMat);

  const cornerFlags: AnimatedFlag[] = [];
  const cornerCoords: Array<[number, number]> = [
    [-PITCH_WIDTH / 2, -PITCH_HEIGHT / 2],
    [PITCH_WIDTH / 2, -PITCH_HEIGHT / 2],
    [-PITCH_WIDTH / 2, PITCH_HEIGHT / 2],
    [PITCH_WIDTH / 2, PITCH_HEIGHT / 2],
  ];

  for (let i = 0; i < cornerCoords.length; i++) {
    const [cx, cz] = cornerCoords[i];
    const pole = new THREE.Mesh(poleGeo, poleMat);
    pole.position.set(cx, 0.775, cz);
    pole.castShadow = false;
    group.add(pole);

    const fGeo = new THREE.PlaneGeometry(0.65, 0.42, 8, 2);
    fGeo.translate(0.325, 0, 0);
    const fMesh = new THREE.Mesh(fGeo, flagMat);
    fMesh.position.set(cx, 1.32, cz);
    group.add(fMesh);
    disposables.push(fGeo);

    cornerFlags.push({
      geometry: fGeo,
      basePositions: new Float32Array(fGeo.attributes.position.array),
      phaseOffset: i * 1.3,
    });
  }

  // 7. 3D Goals with Crisp White Square Nets, Ground U-Frame & Rear Tension Poles
  const netTex = createNetTexture();
  disposables.push(netTex);
  const netMat = new THREE.MeshStandardMaterial({
    map: netTex,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
    depthWrite: false,
    roughness: 0.85,
    envMapIntensity: 0.08,
  });
  const postMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.32,
    metalness: 0.15,
    envMapIntensity: 0.2,
  });
  const tensionMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45 });
  disposables.push(netMat, postMat, tensionMat);

  const buildGoal = (sideDir: -1 | 1): AnimatedGoalNet => {
    const goalX = sideDir * (PITCH_WIDTH * 0.5);
    const backX = goalX + sideDir * GOAL_DEPTH;
    const halfG = GOAL_WIDTH * 0.5;

    const gGroup = new THREE.Group();
    const postGeo = new THREE.CylinderGeometry(0.088, 0.088, GOAL_HEIGHT, 14);
    const barGeo = new THREE.CylinderGeometry(0.088, 0.088, GOAL_WIDTH + 0.18, 14);
    const baseBarGeo = new THREE.CylinderGeometry(0.044, 0.044, GOAL_WIDTH + 0.1, 10);
    const sideBaseGeo = new THREE.CylinderGeometry(0.044, 0.044, GOAL_DEPTH, 10);
    const tensionPoleGeo = new THREE.CylinderGeometry(0.042, 0.05, GOAL_HEIGHT + 0.65, 10);
    const cordGeo = new THREE.CylinderGeometry(0.02, 0.02, 1.05, 6);
    disposables.push(postGeo, barGeo, baseBarGeo, sideBaseGeo, tensionPoleGeo, cordGeo);

    // Thick bright white front posts & crossbar
    const pTop = new THREE.Mesh(postGeo, postMat);
    pTop.position.set(goalX, GOAL_HEIGHT * 0.5, -halfG);

    const pBot = new THREE.Mesh(postGeo, postMat);
    pBot.position.set(goalX, GOAL_HEIGHT * 0.5, halfG);

    const crossbar = new THREE.Mesh(barGeo, postMat);
    crossbar.rotation.x = Math.PI / 2;
    crossbar.position.set(goalX, GOAL_HEIGHT, 0);

    // Ground U-frame resting flush on turf
    const backGroundBar = new THREE.Mesh(baseBarGeo, tensionMat);
    backGroundBar.rotation.x = Math.PI / 2;
    backGroundBar.position.set(backX, 0.05, 0);

    const sideGroundN = new THREE.Mesh(sideBaseGeo, tensionMat);
    sideGroundN.rotation.z = Math.PI / 2;
    sideGroundN.position.set((goalX + backX) * 0.5, 0.05, -halfG);

    const sideGroundS = new THREE.Mesh(sideBaseGeo, tensionMat);
    sideGroundS.rotation.z = Math.PI / 2;
    sideGroundS.position.set((goalX + backX) * 0.5, 0.05, halfG);

    // Curved rear stanchion profile supporting the net corners (matching Stadyum3D.Kale)
    const upperDepth = GOAL_DEPTH * 0.45;
    const upperBackX = goalX + sideDir * upperDepth;
    const topBarGeo = new THREE.CylinderGeometry(0.032, 0.032, upperDepth, 8);
    const diagBarLen = Math.hypot(GOAL_DEPTH - upperDepth, GOAL_HEIGHT - 0.95);
    const diagBarGeo = new THREE.CylinderGeometry(0.032, 0.032, diagBarLen, 8);
    const lowerLegGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.95, 8);
    const rearUpperCrossGeo = new THREE.CylinderGeometry(0.03, 0.03, GOAL_WIDTH + 0.04, 8);
    disposables.push(topBarGeo, diagBarGeo, lowerLegGeo, rearUpperCrossGeo);

    const rearUpperCross = new THREE.Mesh(rearUpperCrossGeo, tensionMat);
    rearUpperCross.rotation.x = Math.PI / 2;
    rearUpperCross.position.set(upperBackX, GOAL_HEIGHT - 0.04, 0);

    for (const zSide of [-halfG, halfG]) {
      const topStub = new THREE.Mesh(topBarGeo, tensionMat);
      topStub.rotation.z = Math.PI / 2;
      topStub.position.set((goalX + upperBackX) * 0.5, GOAL_HEIGHT - 0.04, zSide);

      const diag = new THREE.Mesh(diagBarGeo, tensionMat);
      diag.position.set((upperBackX + backX) * 0.5, (GOAL_HEIGHT + 0.95) * 0.5, zSide);
      diag.rotation.z = sideDir * Math.atan2(GOAL_DEPTH - upperDepth, GOAL_HEIGHT - 0.95);

      const leg = new THREE.Mesh(lowerLegGeo, tensionMat);
      leg.position.set(backX, 0.48, zSide);

      gGroup.add(topStub, diag, leg);
    }

    // Outer European stadium tension stanchions behind the net corners
    const rearPoleX = backX + sideDir * 0.72;
    const rearPoleN = new THREE.Mesh(tensionPoleGeo, tensionMat);
    rearPoleN.position.set(rearPoleX, (GOAL_HEIGHT + 0.65) * 0.5, -(halfG + 0.42));

    const rearPoleS = new THREE.Mesh(tensionPoleGeo, tensionMat);
    rearPoleS.position.set(rearPoleX, (GOAL_HEIGHT + 0.65) * 0.5, halfG + 0.42);

    // Angled tension cords from outer poles to top rear net corners
    const cordN = new THREE.Mesh(cordGeo, tensionMat);
    cordN.position.set((backX + rearPoleX) * 0.5, GOAL_HEIGHT + 0.28, -(halfG + 0.21));
    cordN.rotation.z = sideDir * 0.9;

    const cordS = new THREE.Mesh(cordGeo, tensionMat);
    cordS.position.set((backX + rearPoleX) * 0.5, GOAL_HEIGHT + 0.28, halfG + 0.21);
    cordS.rotation.z = sideDir * 0.9;

    gGroup.add(
      pTop,
      pBot,
      crossbar,
      backGroundBar,
      sideGroundN,
      sideGroundS,
      rearUpperCross,
      rearPoleN,
      rearPoleS,
      cordN,
      cordS
    );

    // Back Net (subdivided PlaneGeometry so it physically ripples on goal!)
    const backGeo = new THREE.PlaneGeometry(GOAL_WIDTH, GOAL_HEIGHT, 16, 8);
    backGeo.rotateY(sideDir === 1 ? -Math.PI / 2 : Math.PI / 2);
    const backNet = new THREE.Mesh(backGeo, netMat);
    backNet.position.set(backX, GOAL_HEIGHT * 0.5, 0);
    gGroup.add(backNet);

    // Roof Net & Side Nets
    const roofGeo = new THREE.PlaneGeometry(GOAL_DEPTH, GOAL_WIDTH, 4, 10);
    roofGeo.rotateX(Math.PI / 2);
    const roofNet = new THREE.Mesh(roofGeo, netMat);
    roofNet.position.set((goalX + backX) * 0.5, GOAL_HEIGHT, 0);
    gGroup.add(roofNet);

    const sideNetGeo = new THREE.PlaneGeometry(GOAL_DEPTH, GOAL_HEIGHT, 4, 6);
    const sideNetN = new THREE.Mesh(sideNetGeo, netMat);
    sideNetN.position.set((goalX + backX) * 0.5, GOAL_HEIGHT * 0.5, -halfG);
    const sideNetS = new THREE.Mesh(sideNetGeo, netMat);
    sideNetS.position.set((goalX + backX) * 0.5, GOAL_HEIGHT * 0.5, halfG);
    gGroup.add(sideNetN, sideNetS);

    disposables.push(backGeo, roofGeo, sideNetGeo);
    group.add(gGroup);

    return {
      backGeo,
      backBase: new Float32Array(backGeo.attributes.position.array),
      sideDir,
    };
  };

  const leftGoalNet = buildGoal(-1);
  const rightGoalNet = buildGoal(1);

  return {
    group,
    ledTexture,
    crowdMesh,
    crowdBaseTransforms,
    crowdPhase: 0,
    smoothedExcitement: 0.25,
    cornerFlags,
    leftGoalNet,
    rightGoalNet,
    setTurfStyle,
    dispose: () => {
      turfCache.forEach((entry) => {
        entry.grassBaseMap.dispose();
        entry.stripeOverlayMap.dispose();
      });
      turfCache.clear();
      for (const d of disposables) d.dispose();
    },
  };
}

export function animateStadiumBundle(
  bundle: StadiumBundle,
  dt: number,
  elapsed: number,
  crowdExcitement: number,
  leftRipple: NetRippleState,
  rightRipple: NetRippleState
) {
  // 1. Scroll perimeter LED ads smoothly
  bundle.ledTexture.offset.x = (bundle.ledTexture.offset.x + dt * 0.08) % 1;

  // 2. Animate corner flags fluttering in wind
  for (const flag of bundle.cornerFlags) {
    const pos = flag.geometry.attributes.position;
    const base = flag.basePositions;
    for (let i = 0; i < pos.count; i++) {
      const bx = base[i * 3];
      const by = base[i * 3 + 1];
      const distRatio = bx / 0.65;
      const wave = Math.sin(elapsed * 6.5 - distRatio * 4.5 + flag.phaseOffset) * 0.12 * distRatio;
      pos.setZ(i, wave);
      pos.setY(i, by + Math.cos(elapsed * 4.2 + distRatio * 2.5) * 0.02 * distRatio);
    }
    pos.needsUpdate = true;
  }

  // 3. Animate Goal Net Ripple on goal impact
  const updateGoalNet = (net: AnimatedGoalNet, ripple: NetRippleState) => {
    const pos = net.backGeo.attributes.position;
    const base = net.backBase;
    if (ripple.intensity <= 0.005) {
      // Gently reset if needed
      for (let i = 0; i < pos.count; i++) {
        pos.setXYZ(i, base[i * 3], base[i * 3 + 1], base[i * 3 + 2]);
      }
      pos.needsUpdate = true;
      return;
    }

    const impZ = ripple.impactY - PITCH_HEIGHT * 0.5;
    const impY = ripple.impactZ - GOAL_HEIGHT * 0.5;
    for (let i = 0; i < pos.count; i++) {
      const bx = base[i * 3];
      const by = base[i * 3 + 1];
      const bz = base[i * 3 + 2];
      const d = Math.hypot(bz - impZ, by - impY);
      const falloff = Math.exp(-d * 0.55);
      const edgePin = 1 - Math.abs(bz) / (GOAL_WIDTH * 0.52);
      const bulge =
        net.sideDir *
        ripple.intensity *
        Math.max(0, edgePin) *
        falloff *
        (0.75 + 0.35 * Math.sin(elapsed * 22 - d * 3));
      pos.setXYZ(i, bx + bulge, by, bz);
    }
    pos.needsUpdate = true;
  };

  updateGoalNet(bundle.leftGoalNet, leftRipple);
  updateGoalNet(bundle.rightGoalNet, rightRipple);

  // 4. Animate Stadium Crowd (monotonically integrated phase prevents strobing when excitement jumps on shots/saves)
  bundle.smoothedExcitement += (crowdExcitement - bundle.smoothedExcitement) * (1 - Math.exp(-5.0 * dt));
  const amp = 0.05 + bundle.smoothedExcitement * 0.34;
  const freq = 2.4 + bundle.smoothedExcitement * 3.8;
  bundle.crowdPhase = (bundle.crowdPhase + dt * freq) % (Math.PI * 200);
  const transforms = bundle.crowdBaseTransforms;
  for (let i = 0; i < transforms.length; i++) {
    const t = transforms[i];
    const bounce = Math.max(0, Math.sin(bundle.crowdPhase + t.phase + t.x * 0.08)) * amp;
    _dummy.position.set(t.x, t.y + bounce, t.z);
    _dummy.rotation.set(0, t.rotY, 0);
    _dummy.scale.setScalar(t.scale);
    _dummy.updateMatrix();
    bundle.crowdMesh.setMatrixAt(i, _dummy.matrix);
  }
  bundle.crowdMesh.instanceMatrix.needsUpdate = true;
}
