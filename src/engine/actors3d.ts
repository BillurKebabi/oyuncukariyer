import * as THREE from 'three';
import {
  createCheckeredFlagTexture,
  createFootballTexture,
  createPlayerDiscBaseTexture,
  createPlayerNumberOverlayTexture,
  createUserArrowTexture,
  createUserNeonRingTexture,
} from './textures3d';
import {
  CelebrationStyle,
  ChargeAction,
  PITCH_HEIGHT,
  PITCH_WIDTH,
  PlayerEntity,
  RefCalloutKind,
  RefereeEntity,
} from './types';

export interface PlayerTokenRig {
  root: THREE.Group;
  discPivot: THREE.Group;
  puckMesh: THREE.Mesh;
  contactMesh: THREE.Mesh;
  flagGroup?: THREE.Group;
  subBoardGroup?: THREE.Group;
  subBoardCanvas?: HTMLCanvasElement;
  subBoardCtx?: CanvasRenderingContext2D;
  subBoardTex?: THREE.CanvasTexture;
  lastSubBoardKey?: string;
  userRing?: THREE.Mesh;
  userArrowSprite?: THREE.Sprite;
  yellowCardSprite?: THREE.Sprite;
  refCalloutSprite?: THREE.Sprite;
  refCalloutCanvas?: HTMLCanvasElement;
  refCalloutCtx?: CanvasRenderingContext2D;
  refCalloutTex?: THREE.CanvasTexture;
  lastRefCalloutKey?: string;
  powerMeterMesh?: THREE.Mesh;
  powerMeterCanvas?: HTMLCanvasElement;
  powerMeterCtx?: CanvasRenderingContext2D;
  powerMeterTex?: THREE.CanvasTexture;
  lastPowerDrawn?: number;
  lastActionDrawn?: ChargeAction;
  callSprite?: THREE.Sprite;
  nameSprite?: THREE.Sprite;
  passTargetRing?: THREE.Mesh;
  dispose: () => void;
}

export interface BallRig {
  ballMesh: THREE.Mesh;
  shadowMesh: THREE.Mesh;
  airRingMesh: THREE.Mesh;
  dropLine: THREE.Line;
  trailMeshes: THREE.Mesh[];
  trailRibbonMesh: THREE.Mesh;
  dispose: () => void;
}

const _rotQuat = new THREE.Quaternion();
const _axisVec = new THREE.Vector3();

// Upright tilt toward South broadcast camera (~37 deg from ground-normal) so tokens stand upright like board pieces
const UPRIGHT_TILT_RAD = 0.65;

function createCallPassSprite(): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 420;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(15, 23, 42, 0.96)';
  ctx.beginPath();
  ctx.roundRect(18, 16, 384, 128, 28);
  ctx.fill();
  ctx.strokeStyle = '#fde047';
  ctx.lineWidth = 8;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = '900 84px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PAS!', 210, 82);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.85, 1.15, 1);
  sprite.position.set(0, 2.55, 0);
  sprite.visible = false;
  return sprite;
}

function createNameTagSprite(nameText: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 156;
  const ctx = canvas.getContext('2d')!;

  ctx.font = '800 84px "Plus Jakarta Sans", sans-serif';
  const metrics = ctx.measureText(nameText);
  const pillW = Math.min(616, Math.max(296, metrics.width + 104));
  const pillX = (640 - pillW) * 0.5;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.98)';
  ctx.beginPath();
  ctx.roundRect(pillX, 18, pillW, 120, 56);
  ctx.fill();

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.34)';
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.fillStyle = '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(nameText, 320, 80);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(4.4, 1.08, 1);
  sprite.position.set(0, 2.15, -0.45);
  sprite.visible = false;
  return sprite;
}

function createYellowCardSprite(): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 48;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#facc15';
  ctx.beginPath();
  ctx.roundRect(6, 4, 36, 56, 6);
  ctx.fill();
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 4;
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(0.36, 0.48, 1);
  sprite.position.set(0.82, 1.48, -0.1);
  sprite.visible = false;
  return sprite;
}

export function createPlayerTokenRig(opts: {
  primaryHex: string;
  accentCrescentHex: string;
  stitchHex: string;
  numberText: string;
  numberHex: string;
  playerName?: string;
  maxAnisotropy: number;
  isUser?: boolean;
  isReferee?: boolean;
  isCenterRef?: boolean;
  hasFlag?: boolean;
  hasSubBoard?: boolean;
  isSoftwareGl: boolean;
}): PlayerTokenRig {
  const disposables: Array<{ dispose: () => void }> = [];
  const root = new THREE.Group();

  const radius = opts.isReferee ? 0.88 : 0.94;
  const height = 0.095;

  // Pivot stands the circular disc upright on its bottom edge resting cleanly on the grass
  const discPivot = new THREE.Group();
  discPivot.position.set(0, radius * Math.sin(UPRIGHT_TILT_RAD) + 0.03, 0);
  discPivot.rotation.x = UPRIGHT_TILT_RAD;
  root.add(discPivot);

  // Crisp matte woven patch texture (zero specular glare / glow)
  const colorMap = createPlayerDiscBaseTexture(
    opts.primaryHex,
    opts.accentCrescentHex,
    opts.stitchHex,
    opts.maxAnisotropy
  );
  const numTex = createPlayerNumberOverlayTexture(opts.numberText, opts.numberHex, opts.maxAnisotropy);
  disposables.push(colorMap, numTex);

  const sideMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(opts.primaryHex).multiplyScalar(0.55),
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.05,
  });
  const topMat = new THREE.MeshStandardMaterial({
    map: colorMap,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.05,
  });
  const puckGeo = new THREE.CylinderGeometry(radius * 0.96, radius, height, 40);
  // Align +X (crescent on CanvasTexture uv.x=1, originally at +Z) with +X world facing direction (angle 0)
  puckGeo.rotateY(Math.PI * 0.5);

  const puckMesh = new THREE.Mesh(puckGeo, [sideMat, topMat, sideMat]);
  puckMesh.castShadow = false;
  puckMesh.receiveShadow = false;
  discPivot.add(puckMesh);
  disposables.push(sideMat, topMat, puckGeo);

  // Crisp upright jersey number fixed in discPivot so numerals always stay level to the camera
  const numGeo = new THREE.CircleGeometry(radius * 0.84, 36);
  numGeo.rotateX(-Math.PI / 2);
  const numMat = new THREE.MeshBasicMaterial({
    map: numTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const numMesh = new THREE.Mesh(numGeo, numMat);
  numMesh.position.y = height * 0.5 + 0.015;
  discPivot.add(numMesh);
  disposables.push(numGeo, numMat);

  // Grounded drop shadow directly beneath the standing token's bottom base
  const contactGeo = new THREE.CircleGeometry(radius * 0.96, 28);
  contactGeo.rotateX(-Math.PI / 2);
  contactGeo.scale(1.08, 1, 0.72);
  const contactMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  });
  const contactMesh = new THREE.Mesh(contactGeo, contactMat);
  contactMesh.position.set(-0.18, 0.01, 0.35);
  root.add(contactMesh);
  disposables.push(contactGeo, contactMat);

  // Assistant referee checkered yellow-red flag + LED Substitution Board
  let flagGroup: THREE.Group | undefined;
  let subBoardGroup: THREE.Group | undefined;
  let subBoardCanvas: HTMLCanvasElement | undefined;
  let subBoardCtx: CanvasRenderingContext2D | undefined;
  let subBoardTex: THREE.CanvasTexture | undefined;
  if (opts.hasFlag) {
    flagGroup = new THREE.Group();
    flagGroup.position.set(radius * 1.05, 0.25, 0);
    const stickGeo = new THREE.CylinderGeometry(0.032, 0.036, 1.35, 8);
    const stickMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.55, envMapIntensity: 0.1 });
    const stick = new THREE.Mesh(stickGeo, stickMat);
    stick.position.y = 0.68;

    const handleGeo = new THREE.CylinderGeometry(0.048, 0.048, 0.22, 8);
    const handleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.8 });
    const handle = new THREE.Mesh(handleGeo, handleMat);
    handle.position.y = 0.11;

    const flagTex = createCheckeredFlagTexture();
    const clothGeo = new THREE.PlaneGeometry(0.68, 0.46);
    const clothMat = new THREE.MeshStandardMaterial({
      map: flagTex,
      color: 0xffffff,
      side: THREE.DoubleSide,
      roughness: 0.72,
      envMapIntensity: 0.06,
    });
    const cloth = new THREE.Mesh(clothGeo, clothMat);
    cloth.position.set(0.34, 1.12, 0);

    flagGroup.add(stick, handle, cloth);
    root.add(flagGroup);
    disposables.push(stickGeo, stickMat, handleGeo, handleMat, flagTex, clothGeo, clothMat);
  }

  if (opts.hasSubBoard) {
    // 3D LED Electronic Substitution Board held overhead by 4th official
    subBoardGroup = new THREE.Group();
    subBoardGroup.position.set(0, 1.92, 0);
    subBoardCanvas = document.createElement('canvas');
    subBoardCanvas.width = 256;
    subBoardCanvas.height = 144;
    subBoardCtx = subBoardCanvas.getContext('2d')!;
    subBoardTex = new THREE.CanvasTexture(subBoardCanvas);
    subBoardTex.colorSpace = THREE.SRGBColorSpace;
    subBoardTex.minFilter = THREE.LinearFilter;
    subBoardTex.magFilter = THREE.LinearFilter;

    const frameGeo = new THREE.BoxGeometry(1.52, 0.88, 0.11);
    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.55,
      metalness: 0.25,
    });
    const frameMesh = new THREE.Mesh(frameGeo, frameMat);

    const screenGeo = new THREE.PlaneGeometry(1.38, 0.74);
    const screenMat = new THREE.MeshBasicMaterial({
      map: subBoardTex,
    });
    const screenFront = new THREE.Mesh(screenGeo, screenMat);
    screenFront.position.z = 0.058;
    const screenBack = new THREE.Mesh(screenGeo, screenMat);
    screenBack.position.z = -0.058;
    screenBack.rotation.y = Math.PI;

    subBoardGroup.add(frameMesh, screenFront, screenBack);
    subBoardGroup.visible = false;
    root.add(subBoardGroup);
    disposables.push(frameGeo, frameMat, screenGeo, screenMat, subBoardTex);
  }

  // Subtle non-glowing pass target indicator ring on ground + ball-carrier name tag
  let passTargetRing: THREE.Mesh | undefined;
  let yellowCardSprite: THREE.Sprite | undefined;
  let nameSprite: THREE.Sprite | undefined;
  if (!opts.isReferee) {
    const ptGeo = new THREE.RingGeometry(radius * 1.05, radius * 1.18, 32);
    ptGeo.rotateX(-Math.PI / 2);
    const ptMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    passTargetRing = new THREE.Mesh(ptGeo, ptMat);
    passTargetRing.position.y = 0.018;
    passTargetRing.visible = false;
    root.add(passTargetRing);
    disposables.push(ptGeo, ptMat);

    yellowCardSprite = createYellowCardSprite();
    root.add(yellowCardSprite);
    disposables.push(
      (yellowCardSprite.material as THREE.SpriteMaterial).map!,
      yellowCardSprite.material
    );

      if (opts.playerName) {
      nameSprite = createNameTagSprite(opts.playerName);
      root.add(nameSprite);
      disposables.push(
        (nameSprite.material as THREE.SpriteMaterial).map!,
        nameSprite.material
      );
    }
  }

  let refCalloutSprite: THREE.Sprite | undefined;
  let refCalloutCanvas: HTMLCanvasElement | undefined;
  let refCalloutCtx: CanvasRenderingContext2D | undefined;
  let refCalloutTex: THREE.CanvasTexture | undefined;
  if (opts.isReferee && opts.isCenterRef) {
    refCalloutCanvas = document.createElement('canvas');
    refCalloutCanvas.width = 640;
    refCalloutCanvas.height = 176;
    refCalloutCtx = refCalloutCanvas.getContext('2d')!;
    refCalloutTex = new THREE.CanvasTexture(refCalloutCanvas);
    refCalloutTex.colorSpace = THREE.SRGBColorSpace;
    refCalloutTex.minFilter = THREE.LinearFilter;
    refCalloutTex.magFilter = THREE.LinearFilter;
    const rcMat = new THREE.SpriteMaterial({
      map: refCalloutTex,
      transparent: true,
      depthTest: false,
    });
    refCalloutSprite = new THREE.Sprite(rcMat);
    refCalloutSprite.scale.set(5.2, 1.44, 1);
    refCalloutSprite.position.set(0, 2.62, -0.35);
    refCalloutSprite.visible = false;
    root.add(refCalloutSprite);
    disposables.push(refCalloutTex, rcMat);
  }

  // Prominent yellow user ring, bobbing arrow, circular power gauge & call-pass tag
  let userRing: THREE.Mesh | undefined;
  let userArrowSprite: THREE.Sprite | undefined;
  let powerMeterMesh: THREE.Mesh | undefined;
  let powerMeterCanvas: HTMLCanvasElement | undefined;
  let powerMeterCtx: CanvasRenderingContext2D | undefined;
  let powerMeterTex: THREE.CanvasTexture | undefined;
  let callSprite: THREE.Sprite | undefined;

  if (opts.isUser) {
    const neonRingTex = createUserNeonRingTexture();
    const ringGeo = new THREE.PlaneGeometry(radius * 3.15, radius * 3.15);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      map: neonRingTex,
      transparent: true,
      opacity: 0.98,
      depthWrite: false,
    });
    userRing = new THREE.Mesh(ringGeo, ringMat);
    userRing.position.y = 0.022;
    root.add(userRing);

    const arrowTex = createUserArrowTexture();
    const arrowMat = new THREE.SpriteMaterial({
      map: arrowTex,
      transparent: true,
      depthTest: false,
    });
    userArrowSprite = new THREE.Sprite(arrowMat);
    userArrowSprite.scale.set(0.78, 0.66, 1);
    userArrowSprite.position.set(0, 2.65, -0.35);
    root.add(userArrowSprite);

    // Circular radial charge gauge right under the user player
    powerMeterCanvas = document.createElement('canvas');
    powerMeterCanvas.width = 160;
    powerMeterCanvas.height = 160;
    powerMeterCtx = powerMeterCanvas.getContext('2d')!;
    powerMeterTex = new THREE.CanvasTexture(powerMeterCanvas);
    powerMeterTex.colorSpace = THREE.SRGBColorSpace;
    const pGeo = new THREE.PlaneGeometry(radius * 3.65, radius * 3.65);
    pGeo.rotateX(-Math.PI / 2);
    const pMat = new THREE.MeshBasicMaterial({
      map: powerMeterTex,
      transparent: true,
      depthWrite: false,
    });
    powerMeterMesh = new THREE.Mesh(pGeo, pMat);
    powerMeterMesh.position.y = 0.026;
    powerMeterMesh.visible = false;
    root.add(powerMeterMesh);

    callSprite = createCallPassSprite();
    root.add(callSprite);

    disposables.push(neonRingTex, ringGeo, ringMat, arrowTex, arrowMat, powerMeterTex, pGeo, pMat);
  }

  return {
    root,
    discPivot,
    puckMesh,
    contactMesh,
    flagGroup,
    subBoardGroup,
    subBoardCanvas,
    subBoardCtx,
    subBoardTex,
    lastSubBoardKey: '',
    userRing,
    userArrowSprite,
    yellowCardSprite,
    refCalloutSprite,
    refCalloutCanvas,
    refCalloutCtx,
    refCalloutTex,
    lastRefCalloutKey: '',
    powerMeterMesh,
    powerMeterCanvas,
    powerMeterCtx,
    powerMeterTex,
    lastPowerDrawn: -1,
    lastActionDrawn: 'NONE',
    callSprite,
    nameSprite,
    passTargetRing,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

function redrawPowerMeter(
  rig: PlayerTokenRig,
  action: ChargeAction,
  power: number
) {
  if (!rig.powerMeterCtx || !rig.powerMeterCanvas || !rig.powerMeterTex) return;
  const ctx = rig.powerMeterCtx;
  const size = rig.powerMeterCanvas.width;
  const cx = size / 2;
  const cy = size / 2;
  const rad = 64;

  ctx.clearRect(0, 0, size, size);

  // Dark outer ring track
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(cx, cy, rad, 0, Math.PI * 2);
  ctx.stroke();

  // Radial progress arc starting from top (-PI/2) clockwise
  const clamped = Math.max(0.02, Math.min(1, power));
  let fillHex = '#22c55e';
  if (action === 'PASS') {
    fillHex = clamped > 0.75 ? '#38bdf8' : '#22c55e';
  } else if (action === 'THROUGH') {
    fillHex = clamped > 0.7 ? '#f59e0b' : '#38bdf8';
  } else if (action === 'CHIP') {
    fillHex = clamped > 0.72 ? '#e879f9' : '#a855f7';
  } else {
    fillHex = clamped > 0.8 ? '#ef4444' : clamped > 0.48 ? '#facc15' : '#22c55e';
  }

  ctx.strokeStyle = fillHex;
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, rad, -Math.PI / 2, -Math.PI / 2 + clamped * Math.PI * 2);
  ctx.stroke();

  rig.powerMeterTex.needsUpdate = true;
}

export function updatePlayerTokenRig(
  rig: PlayerTokenRig,
  p: PlayerEntity,
  isPassTarget: boolean,
  isBallOwner: boolean,
  chargeAction: ChargeAction,
  chargePower: number,
  isCelebrating: boolean,
  elapsed: number,
  celebrationStyle?: CelebrationStyle,
  isScorer = false,
  celebrationPhase?: 'CELEBRATE' | 'RESETTING'
) {
  rig.root.visible = !p.sentOff;
  if (p.sentOff) return;

  const wx = p.pos.x - PITCH_WIDTH * 0.5;
  const wz = p.pos.y - PITCH_HEIGHT * 0.5;
  rig.root.position.set(wx, 0, wz);

  const basePivotY = 0.94 * Math.sin(UPRIGHT_TILT_RAD) + 0.03;
  let extraY = 0;
  let tiltX = UPRIGHT_TILT_RAD;
  let tiltZ = 0;
  let extraSpinY = 0;

  const activeCelebrate = isCelebrating && celebrationPhase !== 'RESETTING';
  if (activeCelebrate) {
    if (isScorer && celebrationStyle === 'KNEE_SLIDE') {
      extraY = -0.22;
      tiltX = UPRIGHT_TILT_RAD - 0.34;
    } else if (isScorer && celebrationStyle === 'AIRPLANE') {
      extraY = Math.abs(Math.sin(elapsed * 6.5)) * 0.25;
      tiltZ = Math.sin(elapsed * 5.2) * 0.38;
    } else if (isScorer && celebrationStyle === 'SPIN_JUMP') {
      extraY = Math.abs(Math.sin(elapsed * 7.5)) * 0.65;
      extraSpinY = elapsed * 10.5;
    } else {
      extraY = Math.abs(Math.sin(elapsed * 9.5 + p.stridePhase)) * 0.45;
    }
  } else if (p.slideTackleTimer > 0) {
    extraY = -0.16;
    tiltX = UPRIGHT_TILT_RAD - 0.22;
  } else if (p.isGK && p.diveTimer > 0) {
    const diveFrac = Math.min(1, p.diveTimer / 0.48);
    extraY = p.diveZ * 0.9 + Math.sin(diveFrac * Math.PI) * 0.14;
    // Keep circular disc proportions intact — gentle lean without distorting circle silhouette
    tiltZ = p.diveDirY * 0.22 * diveFrac;
  } else if (p.wallJumpTimer > 0 || p.wallJumpZ > 0.02) {
    extraY = p.wallJumpZ * 0.92;
    tiltX = UPRIGHT_TILT_RAD - 0.12;
  } else if (Math.hypot(p.vel.x, p.vel.y) < 0.35) {
    extraY = Math.sin(elapsed * 2.5 + p.number * 0.73) * 0.022;
    tiltZ = Math.cos(elapsed * 1.9 + p.number * 0.51) * 0.024;
  }

  let discScale = 1;
  if (p.savePopTimer > 0) {
    const u = 1 - Math.max(0, Math.min(1, p.savePopTimer / 0.52));
    const popArc = Math.sin(u * Math.PI);
    discScale = 1 + popArc * 0.30;
    extraY += popArc * 0.20;
  }

  rig.puckMesh.rotation.y = -p.facing + extraSpinY;
  rig.discPivot.rotation.x = tiltX;
  rig.discPivot.rotation.z = tiltZ;
  rig.discPivot.position.y = basePivotY + extraY;
  rig.discPivot.scale.setScalar(discScale);

  if (rig.yellowCardSprite) {
    rig.yellowCardSprite.visible = p.yellowCards > 0;
  }

  if (rig.nameSprite) {
    rig.nameSprite.visible = isBallOwner;
  }

  if (rig.passTargetRing) {
    rig.passTargetRing.visible = isPassTarget;
    if (isPassTarget) {
      rig.passTargetRing.scale.setScalar(1 + Math.sin(elapsed * 7) * 0.04);
    }
  }

  if (p.isUser) {
    if (rig.userRing) {
      rig.userRing.rotation.y = elapsed * (Math.PI * 0.45);
    }
    if (rig.userArrowSprite) {
      rig.userArrowSprite.position.y = (isBallOwner ? 3.12 : 2.58) + Math.sin(elapsed * 5) * 0.14;
    }
    if (rig.powerMeterMesh) {
      const charging = chargeAction !== 'NONE' && chargePower > 0.02;
      rig.powerMeterMesh.visible = charging;
      if (charging) {
        if (
          Math.abs((rig.lastPowerDrawn ?? -1) - chargePower) > 0.015 ||
          rig.lastActionDrawn !== chargeAction
        ) {
          redrawPowerMeter(rig, chargeAction, chargePower);
          rig.lastPowerDrawn = chargePower;
          rig.lastActionDrawn = chargeAction;
        }
      }
    }
    if (rig.callSprite) {
      rig.callSprite.visible = p.callPassTimer > 0;
    }
  }
}

function redrawRefCallout(rig: PlayerTokenRig, kind: RefCalloutKind, text: string) {
  if (!rig.refCalloutCtx || !rig.refCalloutCanvas || !rig.refCalloutTex) return;
  const ctx = rig.refCalloutCtx;
  const w = rig.refCalloutCanvas.width;
  const h = rig.refCalloutCanvas.height;
  ctx.clearRect(0, 0, w, h);

  const label = text.toUpperCase();
  ctx.font = '900 58px "Barlow Condensed", sans-serif';
  const metrics = ctx.measureText(label);
  const hasCardBadge = kind === 'YELLOW' || kind === 'RED';
  const hasFlagBadge = kind === 'OFFSIDE';
  const iconSpace = hasCardBadge || hasFlagBadge ? 54 : 0;
  const boxW = Math.min(608, Math.max(250, metrics.width + 88 + iconSpace));
  const boxX = (w - boxW) * 0.5;
  const boxY = 20;
  const boxH = 132;

  let strokeColor = '#f8fafc';
  let textColor = '#ffffff';
  let bgTop = 'rgba(15, 23, 42, 0.97)';
  let bgBot = 'rgba(30, 41, 59, 0.97)';
  let accentBar = '#94a3b8';

  if (kind === 'YELLOW') {
    strokeColor = '#facc15';
    textColor = '#fef08a';
    bgTop = 'rgba(42, 28, 4, 0.97)';
    bgBot = 'rgba(18, 13, 3, 0.98)';
    accentBar = '#facc15';
  } else if (kind === 'RED') {
    strokeColor = '#ff3b3b';
    textColor = '#ffffff';
    bgTop = 'rgba(127, 29, 29, 0.97)';
    bgBot = 'rgba(56, 10, 14, 0.98)';
    accentBar = '#ef4444';
  } else if (kind === 'PENALTY') {
    strokeColor = '#fb7185';
    textColor = '#ffffff';
    bgTop = 'rgba(136, 19, 55, 0.97)';
    bgBot = 'rgba(58, 9, 26, 0.98)';
    accentBar = '#f43f5e';
  } else if (kind === 'OFFSIDE') {
    strokeColor = '#fbbf24';
    textColor = '#fef08a';
    bgTop = 'rgba(51, 32, 4, 0.97)';
    bgBot = 'rgba(20, 14, 4, 0.98)';
    accentBar = '#fbbf24';
  } else if (kind === 'VAR') {
    strokeColor = '#818cf8';
    textColor = '#eef2ff';
    bgTop = 'rgba(49, 46, 129, 0.97)';
    bgBot = 'rgba(18, 17, 56, 0.98)';
    accentBar = '#818cf8';
  } else if (kind === 'ADDED_TIME') {
    strokeColor = '#34d399';
    textColor = '#ecfdf5';
    bgTop = 'rgba(6, 78, 59, 0.97)';
    bgBot = 'rgba(4, 34, 27, 0.98)';
    accentBar = '#34d399';
  } else if (kind === 'FOUL') {
    strokeColor = '#f97316';
    textColor = '#ffedd5';
    bgTop = 'rgba(67, 20, 7, 0.97)';
    bgBot = 'rgba(26, 10, 5, 0.98)';
    accentBar = '#f97316';
  }

  ctx.save();
  ctx.shadowColor = strokeColor;
  ctx.shadowBlur = 18;
  const grad = ctx.createLinearGradient(0, boxY, 0, boxY + boxH);
  grad.addColorStop(0, bgTop);
  grad.addColorStop(1, bgBot);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 20);
  ctx.fill();
  ctx.restore();

  // Crisp left accent stripe + thick glowing frame border
  ctx.fillStyle = accentBar;
  ctx.beginPath();
  ctx.roundRect(boxX + 3, boxY + 3, 12, boxH - 6, [14, 0, 0, 14]);
  ctx.fill();

  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, 20);
  ctx.stroke();

  const contentCenterX = w * 0.5 + iconSpace * 0.38 + 4;
  const centerY = boxY + boxH * 0.5 + 1;

  if (hasCardBadge) {
    const cardX = contentCenterX - metrics.width * 0.5 - 46;
    ctx.save();
    ctx.translate(cardX + 16, centerY);
    ctx.rotate(-0.12);
    ctx.fillStyle = kind === 'RED' ? '#ef4444' : '#facc15';
    ctx.beginPath();
    ctx.roundRect(-16, -28, 32, 56, 5);
    ctx.fill();
    ctx.strokeStyle = '#090d16';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();
  } else if (hasFlagBadge) {
    const flagX = contentCenterX - metrics.width * 0.5 - 46;
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(flagX + 6, centerY + 30);
    ctx.lineTo(flagX + 6, centerY - 28);
    ctx.stroke();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(flagX + 9, centerY - 28, 30, 22);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(flagX + 9, centerY - 28, 15, 11);
    ctx.fillRect(flagX + 24, centerY - 17, 15, 11);
  }

  ctx.font = '900 58px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 7;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';
  ctx.strokeText(label, contentCenterX, centerY);
  ctx.fillStyle = textColor;
  ctx.fillText(label, contentCenterX, centerY);

  rig.refCalloutTex.needsUpdate = true;
}

function redrawSubBoard(rig: PlayerTokenRig, outNum: number, inNum: number) {
  if (!rig.subBoardCtx || !rig.subBoardCanvas || !rig.subBoardTex) return;
  const ctx = rig.subBoardCtx;
  const w = rig.subBoardCanvas.width;
  const h = rig.subBoardCanvas.height;

  ctx.fillStyle = '#070b14';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  // Subtle vertical divider
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(w * 0.5 - 2, 16, 4, h - 32);

  // OUT (left - glowing red)
  ctx.fillStyle = '#ef4444';
  ctx.font = '900 72px "Barlow Condensed", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(outNum).padStart(2, '0'), w * 0.25, h * 0.56);
  ctx.font = '800 20px "Barlow Condensed", sans-serif';
  ctx.fillStyle = '#fca5a5';
  ctx.fillText('ÇIKAN', w * 0.25, 24);

  // IN (right - glowing green)
  ctx.fillStyle = '#22c55e';
  ctx.font = '900 72px "Barlow Condensed", sans-serif';
  ctx.fillText(String(inNum).padStart(2, '0'), w * 0.75, h * 0.56);
  ctx.font = '800 20px "Barlow Condensed", sans-serif';
  ctx.fillStyle = '#86efac';
  ctx.fillText('GİREN', w * 0.75, 24);

  rig.subBoardTex.needsUpdate = true;
}

export function updateRefereeTokenRig(
  rig: PlayerTokenRig,
  r: RefereeEntity,
  elapsed: number,
  callout?: { kind: RefCalloutKind; text: string } | null,
  subBoard?: { outNumber: number; inNumber: number } | null
) {
  const wx = r.pos.x - PITCH_WIDTH * 0.5;
  const wz = r.pos.y - PITCH_HEIGHT * 0.5;
  rig.root.position.set(wx, 0, wz);

  rig.puckMesh.rotation.y = -r.facing;

  if (rig.subBoardGroup) {
    if (subBoard) {
      const key = `${subBoard.outNumber}:${subBoard.inNumber}`;
      if (rig.lastSubBoardKey !== key) {
        redrawSubBoard(rig, subBoard.outNumber, subBoard.inNumber);
        rig.lastSubBoardKey = key;
      }
      rig.subBoardGroup.visible = true;
      rig.subBoardGroup.position.y = 1.92 + Math.sin(elapsed * 4.2) * 0.05;
    } else {
      rig.subBoardGroup.visible = false;
    }
  }
  if (rig.flagGroup) {
    rig.flagGroup.visible = true;
    if (r.flagRaiseTimer > 0) {
      rig.flagGroup.position.y = 1.05;
      rig.flagGroup.rotation.z = Math.sin(elapsed * 14) * 0.34;
      rig.flagGroup.rotation.x = -0.25 + Math.cos(elapsed * 14) * 0.16;
    } else {
      rig.flagGroup.position.y = 0.16;
      rig.flagGroup.rotation.z = 1.15;
      rig.flagGroup.rotation.x = 0;
    }
  }

  if (r.kind === 'CENTER' && rig.refCalloutSprite) {
    if (callout && callout.text) {
      const key = `${callout.kind}:${callout.text}`;
      if (rig.lastRefCalloutKey !== key) {
        redrawRefCallout(rig, callout.kind, callout.text);
        rig.lastRefCalloutKey = key;
      }
      rig.refCalloutSprite.visible = true;
      const pulse = 1 + Math.sin(elapsed * 7.0) * 0.045;
      rig.refCalloutSprite.scale.set(5.2 * pulse, 1.44 * pulse, 1);
      rig.refCalloutSprite.position.y = 2.62 + Math.sin(elapsed * 5.2) * 0.08;
    } else {
      rig.refCalloutSprite.visible = false;
    }
  }
}

export function createBallRig(maxAnisotropy: number, isSoftwareGl: boolean): BallRig {
  const disposables: Array<{ dispose: () => void }> = [];

  const ballTex = createFootballTexture(maxAnisotropy);
  const ballGeo = new THREE.SphereGeometry(0.34, 24, 18);
  const ballMat = new THREE.MeshStandardMaterial({
    map: ballTex,
    roughness: 0.48,
    metalness: 0.02,
    envMapIntensity: 0.2,
  });
  const ballMesh = new THREE.Mesh(ballGeo, ballMat);
  ballMesh.castShadow = false;
  disposables.push(ballTex, ballGeo, ballMat);

  const shadowGeo = new THREE.CircleGeometry(0.4, 18);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    color: 0x000000,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
  });
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.y = 0.025;
  disposables.push(shadowGeo, shadowMat);

  const airRingGeo = new THREE.RingGeometry(0.35, 0.5, 24);
  airRingGeo.rotateX(-Math.PI / 2);
  const airRingMat = new THREE.MeshBasicMaterial({
    color: 0xfbbf24,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
  });
  const airRingMesh = new THREE.Mesh(airRingGeo, airRingMat);
  airRingMesh.position.y = 0.03;
  airRingMesh.visible = false;
  disposables.push(airRingGeo, airRingMat);

  const lineGeo = new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(0, 0.03, 0),
    new THREE.Vector3(0, 1, 0),
  ]);
  const lineMat = new THREE.LineBasicMaterial({
    color: 0xfde68a,
    transparent: true,
    opacity: 0.45,
  });
  const dropLine = new THREE.Line(lineGeo, lineMat);
  dropLine.visible = false;
  disposables.push(lineGeo, lineMat);

  const MAX_TRAIL_POINTS = 22;
  const ribbonPositions = new Float32Array(MAX_TRAIL_POINTS * 2 * 3);
  const ribbonColors = new Float32Array(MAX_TRAIL_POINTS * 2 * 3);
  const ribbonIndices: number[] = [];
  for (let i = 0; i < MAX_TRAIL_POINTS - 1; i++) {
    const a = i * 2;
    const b = i * 2 + 1;
    const c = (i + 1) * 2;
    const d = (i + 1) * 2 + 1;
    ribbonIndices.push(a, b, c, c, b, d);
  }
  const ribbonGeo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(ribbonPositions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  const colAttr = new THREE.BufferAttribute(ribbonColors, 3);
  colAttr.setUsage(THREE.DynamicDrawUsage);
  ribbonGeo.setAttribute('position', posAttr);
  ribbonGeo.setAttribute('color', colAttr);
  ribbonGeo.setIndex(ribbonIndices);

  const ribbonMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.82,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const trailRibbonMesh = new THREE.Mesh(ribbonGeo, ribbonMat);
  trailRibbonMesh.frustumCulled = false;
  trailRibbonMesh.visible = false;
  disposables.push(ribbonGeo, ribbonMat);

  const trailMeshes: THREE.Mesh[] = [trailRibbonMesh];

  return {
    ballMesh,
    shadowMesh,
    airRingMesh,
    dropLine,
    trailMeshes,
    trailRibbonMesh,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

export function updateBallRig(
  rig: BallRig,
  bx: number,
  by: number,
  bz: number,
  vx: number,
  vy: number,
  trail: Array<{ x: number; y: number; z: number; alpha: number }>,
  dt: number,
  isShot = false
) {
  const wx = bx - PITCH_WIDTH * 0.5;
  const wz = by - PITCH_HEIGHT * 0.5;
  const ballRadius = 0.34;
  const worldY = ballRadius + bz;

  rig.ballMesh.position.set(wx, worldY, wz);

  const speed = Math.hypot(vx, vy);
  if (speed > 0.15) {
    _axisVec.set(vy / speed, 0, -(vx / speed)).normalize();
    const angle = (speed * dt) / ballRadius;
    _rotQuat.setFromAxisAngle(_axisVec, angle);
    rig.ballMesh.quaternion.premultiply(_rotQuat);
  }

  rig.shadowMesh.position.set(wx - 0.15 - bz * 0.14, 0.025, wz + 0.12 + bz * 0.11);
  const shadowScale = Math.max(0.28, 1 - bz * 0.075);
  rig.shadowMesh.scale.setScalar(shadowScale);
  (rig.shadowMesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0.14, 0.48 - bz * 0.042);

  const isAirborne = bz > 0.35;
  rig.airRingMesh.visible = isAirborne;
  rig.dropLine.visible = isAirborne;
  if (isAirborne) {
    rig.airRingMesh.position.set(wx, 0.032, wz);
    const ringScale = Math.max(0.62, Math.min(1.45, 0.85 + bz * 0.055));
    rig.airRingMesh.scale.setScalar(ringScale);
    (rig.airRingMesh.material as THREE.MeshBasicMaterial).opacity = Math.min(0.84, 0.28 + bz * 0.1);

    const posAttr = rig.dropLine.geometry.attributes.position as THREE.BufferAttribute;
    posAttr.setXYZ(0, wx, 0.03, wz);
    posAttr.setXYZ(1, wx, worldY - ballRadius, wz);
    posAttr.needsUpdate = true;
  }

  // Tapered broadcast ball-flight tracer ribbon
  const activeCount = Math.min(21, trail.length);
  if (activeCount >= 1) {
    const totalPts = activeCount + 1; // trail points + current ball head
    const startIdx = trail.length - activeCount;
    const ribbonGeo = rig.trailRibbonMesh.geometry;
    const posAttr = ribbonGeo.attributes.position as THREE.BufferAttribute;
    const colAttr = ribbonGeo.attributes.color as THREE.BufferAttribute;

    const headR = isShot ? 1.0 : 0.85;
    const headG = isShot ? 0.88 : 0.95;
    const headB = isShot ? 0.42 : 1.0;
    const maxHalfWidth = isShot ? 0.34 : 0.22;

    for (let i = 0; i < totalPts; i++) {
      const pt =
        i < activeCount
          ? trail[startIdx + i]
          : { x: bx, y: by, z: bz, alpha: Math.min(1, trail[trail.length - 1].alpha + 0.18) };
      const px = pt.x - PITCH_WIDTH * 0.5;
      const py = ballRadius + pt.z;
      const pz = pt.y - PITCH_HEIGHT * 0.5;

      const prev =
        i > 0
          ? trail[startIdx + i - 1]
          : pt;
      const next =
        i + 1 < activeCount
          ? trail[startIdx + i + 1]
          : { x: bx, y: by, z: bz, alpha: 1 };

      let tx = (next.x - prev.x);
      let tz = (next.y - prev.y);
      const tLen = Math.hypot(tx, tz);
      if (tLen > 0.001) {
        tx /= tLen;
        tz /= tLen;
      } else {
        tx = 1;
        tz = 0;
      }

      const perpX = -tz;
      const perpZ = tx;
      const frac = i / (totalPts - 1);
      const halfW = maxHalfWidth * Math.pow(frac, 1.35) + 0.015;
      const glow = Math.pow(frac, 1.45) * Math.max(0, Math.min(1, pt.alpha * 1.35));

      const vLeft = i * 2;
      const vRight = i * 2 + 1;
      posAttr.setXYZ(vLeft, px - perpX * halfW, py, pz - perpZ * halfW);
      posAttr.setXYZ(vRight, px + perpX * halfW, py, pz + perpZ * halfW);
      colAttr.setXYZ(vLeft, headR * glow, headG * glow, headB * glow);
      colAttr.setXYZ(vRight, headR * glow, headG * glow, headB * glow);
    }

    posAttr.needsUpdate = true;
    colAttr.needsUpdate = true;
    ribbonGeo.setDrawRange(0, (totalPts - 1) * 6);
    rig.trailRibbonMesh.visible = true;
  } else {
    rig.trailRibbonMesh.visible = false;
  }
}
