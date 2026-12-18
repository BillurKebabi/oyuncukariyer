import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  BallRig,
  createBallRig,
  createPlayerTokenRig,
  PlayerTokenRig,
  updateBallRig,
  updatePlayerTokenRig,
  updateRefereeTokenRig,
} from './actors3d';
import { TEAM_BRANDING } from './formations';
import { computeSetPieceKickPlan, getSetPieceDefaultPower, predictSetPieceTrajectory } from './simulation';
import { animateStadiumBundle, buildStadium3D, StadiumBundle } from './stadium3d';
import { InputState, Language, MatchState, PITCH_HEIGHT, PITCH_WIDTH, PitchTurfStyle, PlayerEntity, TrajectoryPoint, Vec2 } from './types';

const _raycaster = new THREE.Raycaster();
const _ndc = new THREE.Vector2();
const _groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const _hitPoint = new THREE.Vector3();
const _p0 = new THREE.Vector3();
const _p1 = new THREE.Vector3();
const _tangent = new THREE.Vector3();
const _upRef = new THREE.Vector3(0, 1, 0);
const _sideVec = new THREE.Vector3();
const _normVec = new THREE.Vector3();
const _endTangent = new THREE.Vector3(1, -0.35, 0);
const _headPos = new THREE.Vector3();

function detectSoftwareGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export class MatchRenderer3D {
  public readonly renderer: THREE.WebGLRenderer;
  public readonly isSoftwareGl: boolean;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;

  private container: HTMLElement;
  private stadium: StadiumBundle;
  private playerRigs = new Map<string, PlayerTokenRig>();
  private refRigs = new Map<string, PlayerTokenRig>();
  private ballRig: BallRig;
  private offsideLineMesh: THREE.Mesh;
  private offsideGlowMesh: THREE.Mesh;
  private offsidePinMesh: THREE.Group;
  private setPieceAimGroup: THREE.Group;
  private setPieceAimTubeMesh: THREE.Mesh;
  private setPieceAimTubeGeo: THREE.BufferGeometry;
  private setPieceAimHead: THREE.Mesh;
  private setPieceAimRing: THREE.Mesh;
  private setPieceAimDot: THREE.Mesh;
  private setPieceAimMat: THREE.MeshBasicMaterial;
  private setPieceAimRingMat: THREE.MeshBasicMaterial;
  private setPieceTrajPoints: TrajectoryPoint[] = Array.from({ length: 65 }, () => ({ x: 0, y: 0, z: 0 }));
  private subPhantomRigs: Array<{ key: string; rig: PlayerTokenRig }> = [];
  private envTexture: THREE.Texture;
  private maxAnisotropy: number;
  private elapsed = 0;

  private camPos = new THREE.Vector3(0, 104, 98);
  private camLook = new THREE.Vector3(0, 0, 1.5);
  private spZoomMult = 1;
  private spTiltOffset = 0;
  private smoothedSpPower = 0.54;
  private currentRoleKey = '';
  private currentTurfStyle: PitchTurfStyle;

  constructor(container: HTMLElement, initialState: MatchState) {
    this.container = container;
    this.isSoftwareGl = detectSoftwareGl();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.78;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.shadowMap.enabled = false;
    this.renderer.setSize(container.clientWidth || window.innerWidth, container.clientHeight || window.innerHeight);

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x090d14);
    this.scene.fog = new THREE.FogExp2(0x090d14, 0.0012);

    const aspect = (container.clientWidth || window.innerWidth) / Math.max(1, container.clientHeight || window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(34, aspect, 0.5, 480);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    // Studio / Stadium reflections via RoomEnvironment
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.envTexture;
    pmrem.dispose();

    // Balanced Stadium Lighting (natural broadcast contrast without harsh glare)
    const hemi = new THREE.HemisphereLight(0xcbd5e1, 0x162910, 0.62);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.18);
    keyLight.position.set(64, 62, -44);
    keyLight.castShadow = false;
    keyLight.shadow.mapSize.width = 2048;
    keyLight.shadow.mapSize.height = 2048;
    keyLight.shadow.camera.near = 10;
    keyLight.shadow.camera.far = 200;
    keyLight.shadow.camera.left = -76;
    keyLight.shadow.camera.right = 76;
    keyLight.shadow.camera.top = 56;
    keyLight.shadow.camera.bottom = -56;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.03;
    this.scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.32);
    rimLight.position.set(-48, 36, 46);
    this.scene.add(rimLight);

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    const maxTexSize = this.renderer.capabilities.maxTextureSize;
    this.maxAnisotropy = maxAniso;

    // Stadium, Pitch, Stands, Crowd, Corner Flags & Nets
    this.currentTurfStyle = initialState.pitchTurf;
    this.stadium = buildStadium3D(maxAniso, this.isSoftwareGl, maxTexSize, initialState.pitchTurf);
    this.scene.add(this.stadium.group);

    // Ball
    this.ballRig = createBallRig(maxAniso, this.isSoftwareGl);
    this.scene.add(this.ballRig.ballMesh, this.ballRig.shadowMesh, this.ballRig.airRingMesh, this.ballRig.dropLine);
    for (const tm of this.ballRig.trailMeshes) {
      this.scene.add(tm);
    }

    // Full-width Yellow Offside Line & Linesman Marker
    const offGeo = new THREE.PlaneGeometry(0.28, PITCH_HEIGHT);
    offGeo.rotateX(-Math.PI / 2);
    const offMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    this.offsideLineMesh = new THREE.Mesh(offGeo, offMat);
    this.offsideLineMesh.position.y = 0.032;
    this.offsideLineMesh.visible = false;
    this.scene.add(this.offsideLineMesh);

    const glowGeo = new THREE.PlaneGeometry(1.15, PITCH_HEIGHT);
    glowGeo.rotateX(-Math.PI / 2);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
    });
    this.offsideGlowMesh = new THREE.Mesh(glowGeo, glowMat);
    this.offsideGlowMesh.position.y = 0.028;
    this.offsideGlowMesh.visible = false;
    this.scene.add(this.offsideGlowMesh);

    this.offsidePinMesh = new THREE.Group();
    const pinFillGeo = new THREE.CircleGeometry(1.35, 32);
    pinFillGeo.rotateX(-Math.PI / 2);
    const pinFillMat = new THREE.MeshBasicMaterial({
      color: 0x0b0f17,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const pinRingGeo = new THREE.RingGeometry(1.35, 1.62, 32);
    pinRingGeo.rotateX(-Math.PI / 2);
    const pinRingMat = new THREE.MeshBasicMaterial({
      color: 0xfacc15,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const pinFill = new THREE.Mesh(pinFillGeo, pinFillMat);
    const pinRing = new THREE.Mesh(pinRingGeo, pinRingMat);
    this.offsidePinMesh.add(pinFill, pinRing);
    this.offsidePinMesh.position.set(0, 0.034, -(PITCH_HEIGHT * 0.5 + 1.15));
    this.offsidePinMesh.visible = false;
    this.scene.add(this.offsidePinMesh);

    // Pre-allocated Curved 3D White Set-Piece Trajectory, Arrowhead & Concentric Target Ring
    this.setPieceAimGroup = new THREE.Group();
    this.setPieceAimMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.setPieceAimRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    const ARC_STEPS = 28;
    const RADIAL_SIDES = 6;
    const vertCount = (ARC_STEPS + 1) * RADIAL_SIDES;
    const positions = new Float32Array(vertCount * 3);
    const indices: number[] = [];
    for (let i = 0; i < ARC_STEPS; i++) {
      for (let j = 0; j < RADIAL_SIDES; j++) {
        const nextJ = (j + 1) % RADIAL_SIDES;
        const a = i * RADIAL_SIDES + j;
        const b = i * RADIAL_SIDES + nextJ;
        const c = (i + 1) * RADIAL_SIDES + nextJ;
        const d = (i + 1) * RADIAL_SIDES + j;
        indices.push(a, b, c, a, c, d);
      }
    }
    this.setPieceAimTubeGeo = new THREE.BufferGeometry();
    this.setPieceAimTubeGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.setPieceAimTubeGeo.setIndex(indices);
    this.setPieceAimTubeMesh = new THREE.Mesh(this.setPieceAimTubeGeo, this.setPieceAimMat);
    this.setPieceAimTubeMesh.frustumCulled = false;
    this.setPieceAimGroup.add(this.setPieceAimTubeMesh);

    const headGeo = new THREE.ConeGeometry(0.46, 1.15, 16);
    this.setPieceAimHead = new THREE.Mesh(headGeo, this.setPieceAimMat);
    this.setPieceAimGroup.add(this.setPieceAimHead);

    const aimRingGeo = new THREE.RingGeometry(1.12, 1.40, 32);
    aimRingGeo.rotateX(-Math.PI / 2);
    this.setPieceAimRing = new THREE.Mesh(aimRingGeo, this.setPieceAimRingMat);
    this.setPieceAimRing.position.y = 0.046;
    this.setPieceAimGroup.add(this.setPieceAimRing);

    const aimDotGeo = new THREE.CircleGeometry(0.42, 24);
    aimDotGeo.rotateX(-Math.PI / 2);
    this.setPieceAimDot = new THREE.Mesh(aimDotGeo, this.setPieceAimRingMat);
    this.setPieceAimDot.position.y = 0.048;
    this.setPieceAimGroup.add(this.setPieceAimDot);

    this.setPieceAimGroup.visible = false;
    this.scene.add(this.setPieceAimGroup);

    this.syncRigs(initialState);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  private buildPlayerRigFor(p: PlayerEntity): PlayerTokenRig {
    // Embroidered circular team patches (colors dynamically driven per team/role)
    let primaryHex = TEAM_BRANDING.HOME.primaryColor;
    let accentCrescentHex = TEAM_BRANDING.HOME.secondaryColor;
    let stitchHex = '#f8fafc';
    let numberHex = '#ffffff';

    if (p.team === 'HOME' && p.isGK) {
      primaryHex = '#0284c7';
      accentCrescentHex = '#f8fafc';
      stitchHex = '#e0f2fe';
      numberHex = '#ffffff';
    } else if (p.team === 'AWAY' && p.isGK) {
      primaryHex = '#10b981';
      accentCrescentHex = '#0f172a';
      stitchHex = '#d1fae5';
      numberHex = '#ffffff';
    } else if (p.team === 'AWAY') {
      primaryHex = TEAM_BRANDING.AWAY.primaryColor;
      accentCrescentHex = TEAM_BRANDING.AWAY.secondaryColor;
      stitchHex = '#fef08a';
      numberHex = TEAM_BRANDING.AWAY.secondaryColor;
    }

    const displayName = p.isUser ? 'Sen' : p.name.split(' ').pop() || p.name;

    return createPlayerTokenRig({
      primaryHex,
      accentCrescentHex,
      stitchHex,
      numberText: String(p.number),
      numberHex,
      playerName: displayName,
      maxAnisotropy: this.maxAnisotropy,
      isUser: p.isUser,
      isSoftwareGl: this.isSoftwareGl,
    });
  }

  public syncRigs(state: MatchState) {
    const key = `${state.userRole}_${state.players.map((p) => p.id + (p.isUser ? 'U' : '')).join(',')}`;
    if (this.currentRoleKey === key) return;
    this.currentRoleKey = key;

    // Clear previous player rigs
    this.playerRigs.forEach((rig) => {
      this.scene.remove(rig.root);
      rig.dispose();
    });
    this.playerRigs.clear();

    state.players.forEach((p) => {
      const rig = this.buildPlayerRigFor(p);
      this.playerRigs.set(p.id, rig);
      this.scene.add(rig.root);
    });

    // Clear & rebuild referee rigs
    this.refRigs.forEach((rig) => {
      this.scene.remove(rig.root);
      rig.dispose();
    });
    this.refRigs.clear();

    for (const r of state.referees) {
      const rig = createPlayerTokenRig({
        primaryHex: '#111827',
        accentCrescentHex: '#facc15',
        stitchHex: '#facc15',
        numberText: r.kind === 'CENTER' ? 'H' : r.kind === 'FOURTH_OFFICIAL' ? '4' : '',
        numberHex: '#facc15',
        maxAnisotropy: this.maxAnisotropy,
        isReferee: true,
        isCenterRef: r.kind === 'CENTER',
        hasFlag: r.kind === 'LINESMAN_TOP' || r.kind === 'LINESMAN_BOTTOM',
        hasSubBoard: r.kind === 'FOURTH_OFFICIAL',
        isSoftwareGl: this.isSoftwareGl,
      });
      this.refRigs.set(r.id, rig);
      this.scene.add(rig.root);
    }
  }

  public resize(width: number, height: number) {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
  }

  public screenToPitch(clientX: number, clientY: number): Vec2 {
    const rect = this.renderer.domElement.getBoundingClientRect();
    _ndc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    _ndc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;

    _raycaster.setFromCamera(_ndc, this.camera);
    const hit = _raycaster.ray.intersectPlane(_groundPlane, _hitPoint);
    if (!hit) {
      return { x: PITCH_WIDTH * 0.5, y: PITCH_HEIGHT * 0.5 };
    }
    return {
      x: THREE.MathUtils.clamp(hit.x + PITCH_WIDTH * 0.5, 0, PITCH_WIDTH),
      y: THREE.MathUtils.clamp(hit.z + PITCH_HEIGHT * 0.5, 0, PITCH_HEIGHT),
    };
  }

  public render(state: MatchState, input: InputState, dt: number, lang: Language = 'tr') {
    this.elapsed += dt;
    this.syncRigs(state);
    if (state.pitchTurf !== this.currentTurfStyle) {
      this.stadium.setTurfStyle(state.pitchTurf);
      this.currentTurfStyle = state.pitchTurf;
    }

    // 1. Update Stadium Animations (crowd, LEDs, corner flags, goal net ripple)
    animateStadiumBundle(
      this.stadium,
      dt,
      this.elapsed,
      state.crowdExcitement,
      state.netRippleLeft,
      state.netRippleRight
    );

    // 2. Update Circular Player Discs
    const celebratingTeam = state.playState === 'GOAL_CELEBRATION' ? state.goalBanner?.team : undefined;
    const celebrationStyle = state.goalBanner?.celebrationStyle;
    const scorerId = state.goalBanner?.scorerId;
    for (const p of state.players) {
      const rig = this.playerRigs.get(p.id);
      if (rig) {
        updatePlayerTokenRig(
          rig,
          p,
          state.passTargetId === p.id,
          state.ball.ownerId === p.id,
          input.chargeAction,
          input.chargePower,
          Boolean(celebratingTeam && p.team === celebratingTeam),
          this.elapsed,
          celebrationStyle,
          scorerId === p.id,
          state.celebrationPhase
        );
      }
    }

    // 3. Update Referees, Overhead Callout, Assistant Linesmen & LED Sub Board
    const activeCallout = state.refCallout
      ? {
          kind: state.refCallout.kind,
          text: lang === 'tr' ? state.refCallout.textTr : state.refCallout.textEn,
        }
      : null;
    const activeSubBoard = state.subSequence
      ? { outNumber: state.subSequence.outNumber, inNumber: state.subSequence.inNumber }
      : null;
    for (const r of state.referees) {
      const rig = this.refRigs.get(r.id);
      if (rig) {
        updateRefereeTokenRig(
          rig,
          r,
          this.elapsed,
          r.kind === 'CENTER' ? activeCallout : null,
          r.kind === 'FOURTH_OFFICIAL' ? activeSubBoard : null
        );
      }
    }

    // 3b. Touchline Substitution Second Player Tokens (simultaneous slots supported without overlap)
    const subSeq = state.subSequence;
    if (subSeq && subSeq.items && subSeq.items.length > 0) {
      const desiredKeys = subSeq.items.map((item) => {
        const showNum = item.swapped ? item.outNumber : item.inNumber;
        const showName = item.swapped ? item.outName : item.inName;
        return `${item.team}_${item.outPlayerId}_${showNum}_${showName}`;
      });
      const currentKeyStr = this.subPhantomRigs.map((entry) => entry.key).join('|');
      const desiredKeyStr = desiredKeys.join('|');
      if (currentKeyStr !== desiredKeyStr) {
        for (const entry of this.subPhantomRigs) {
          this.scene.remove(entry.rig.root);
          entry.rig.dispose();
        }
        this.subPhantomRigs = subSeq.items.map((item, idx) => {
          const showNum = item.swapped ? item.outNumber : item.inNumber;
          const showName = item.swapped ? item.outName : item.inName;
          const brand = TEAM_BRANDING[item.team];
          const primaryHex = brand.primaryColor;
          const accentCrescentHex = brand.secondaryColor;
          const stitchHex = item.team === 'HOME' ? '#f8fafc' : '#fef08a';
          const numberHex = item.team === 'HOME' ? '#ffffff' : brand.secondaryColor;
          const rig = createPlayerTokenRig({
            primaryHex,
            accentCrescentHex,
            stitchHex,
            numberText: String(showNum),
            numberHex,
            playerName: showName,
            maxAnisotropy: this.maxAnisotropy,
            isSoftwareGl: this.isSoftwareGl,
          });
          this.scene.add(rig.root);
          return { key: desiredKeys[idx], rig };
        });
      }
      for (let idx = 0; idx < subSeq.items.length; idx++) {
        const item = subSeq.items[idx];
        const entry = this.subPhantomRigs[idx];
        if (!entry) continue;
        entry.rig.root.visible = true;
        const pos = item.swapped ? item.exitingPos : item.incomingPos;
        entry.rig.root.position.set(pos.x - PITCH_WIDTH * 0.5, 0, pos.y - PITCH_HEIGHT * 0.5);
        entry.rig.puckMesh.rotation.y = item.swapped ? -Math.PI * 0.5 : Math.PI * 0.5;
        entry.rig.discPivot.rotation.set(0.65, 0, 0);
        entry.rig.discPivot.scale.setScalar(1);
        if (entry.rig.nameSprite) {
          entry.rig.nameSprite.visible = true;
        }
      }
    } else if (this.subPhantomRigs.length > 0) {
      for (const entry of this.subPhantomRigs) {
        entry.rig.root.visible = false;
      }
    }

    // 4. Update 3D Spinning Ball & Airborne Height Guides
    updateBallRig(
      this.ballRig,
      state.ball.pos.x,
      state.ball.pos.y,
      state.ball.z,
      state.ball.vel.x,
      state.ball.vel.y,
      state.ball.trail,
      dt,
      state.ball.isShot
    );

    // 5. Full-width Yellow Offside Line
    if (state.offsideLine && state.offsideLine.timer > 0) {
      const ox = state.offsideLine.x - PITCH_WIDTH * 0.5;
      const pulse = 0.72 + Math.sin(this.elapsed * 10) * 0.2;
      this.offsideLineMesh.visible = true;
      this.offsideGlowMesh.visible = true;
      this.offsidePinMesh.visible = true;
      this.offsideLineMesh.position.x = ox;
      this.offsideGlowMesh.position.x = ox;
      const linesmanOnHalf = state.offsideLine.x >= PITCH_WIDTH * 0.5 ? state.referees[1] : state.referees[2];
      this.offsidePinMesh.position.set(
        ox,
        0.034,
        linesmanOnHalf ? linesmanOnHalf.pos.y - PITCH_HEIGHT * 0.5 : -(PITCH_HEIGHT * 0.5 + 1.15)
      );
      (this.offsideLineMesh.material as THREE.MeshBasicMaterial).opacity = pulse;
      (this.offsideGlowMesh.material as THREE.MeshBasicMaterial).opacity = pulse * 0.26;
    } else {
      this.offsideLineMesh.visible = false;
      this.offsideGlowMesh.visible = false;
      this.offsidePinMesh.visible = false;
    }

    // 6. Curved 3D White Set-Piece Aiming Trajectory Arc + Concentric Landing Target
    const userPlayer = state.players.find((p) => p.isUser);
    const sp = state.setPiece;
    const showSetPieceAim = Boolean(
      state.playState === 'SET_PIECE' &&
        sp &&
        sp.waitingKick &&
        !state.pendingSetPieceChoice &&
        sp.kind !== 'DROP_BALL' &&
        userPlayer &&
        sp.takerId === userPlayer.id
    );
    if (showSetPieceAim && sp && userPlayer) {
      const defaultPwr = getSetPieceDefaultPower(state, sp);
      if (input.chargeAction === 'NONE') {
        this.smoothedSpPower = defaultPwr;
      } else {
        this.smoothedSpPower = THREE.MathUtils.damp(this.smoothedSpPower, input.chargePower, 22, dt);
      }
      const plan = computeSetPieceKickPlan(
        state,
        sp,
        userPlayer,
        input.chargeAction,
        input.chargeAction === 'NONE' ? defaultPwr : this.smoothedSpPower
      );
      predictSetPieceTrajectory(plan, this.setPieceTrajPoints);

      const hexColor = plan.isOverpower ? 0xfca5a5 : 0xffffff;
      this.setPieceAimMat.color.setHex(hexColor);
      this.setPieceAimMat.opacity = 0.94;
      this.setPieceAimRingMat.color.setHex(hexColor);
      this.setPieceAimRingMat.opacity = 0.92;

      this.setPieceAimGroup.visible = true;
      this.setPieceAimGroup.position.set(
        sp.pos.x - PITCH_WIDTH * 0.5,
        0,
        sp.pos.y - PITCH_HEIGHT * 0.5
      );
      this.setPieceAimGroup.rotation.y = 0;

      const ARC_STEPS = 28;
      const RADIAL_SIDES = 6;
      const lastTrajIdx = this.setPieceTrajPoints.length - 1;
      const posAttr = this.setPieceAimTubeGeo.attributes.position as THREE.BufferAttribute;
      _endTangent.set(1, -0.35, 0).normalize();

      const sampleCurve = (u: number, out: THREE.Vector3) => {
        const fIdx = THREE.MathUtils.clamp(u, 0, 1) * lastTrajIdx;
        const lo = Math.floor(fIdx);
        const hi = Math.min(lastTrajIdx, lo + 1);
        const frac = fIdx - lo;
        const pLo = this.setPieceTrajPoints[lo];
        const pHi = this.setPieceTrajPoints[hi];
        const px = THREE.MathUtils.lerp(pLo.x, pHi.x, frac) - sp.pos.x;
        const py = THREE.MathUtils.lerp(pLo.z, pHi.z, frac);
        const pz = THREE.MathUtils.lerp(pLo.y, pHi.y, frac) - sp.pos.y;
        out.set(px, py, pz);
      };

      for (let i = 0; i <= ARC_STEPS; i++) {
        // Stop tube right at u = 0.96 so arrowhead cone caps cleanly into the exact predicted endpoint
        const u = (i / ARC_STEPS) * 0.96;
        const uNext = Math.min(1.0, u + 0.025);
        sampleCurve(u, _p0);
        sampleCurve(uNext, _p1);
        _tangent.subVectors(_p1, _p0);
        if (_tangent.lengthSq() < 1e-6) {
          _tangent.copy(_endTangent);
        } else {
          _tangent.normalize();
        }
        if (i === ARC_STEPS) {
          _endTangent.copy(_tangent);
          _headPos.copy(_p0);
        }

        _sideVec.crossVectors(_tangent, _upRef);
        if (_sideVec.lengthSq() < 1e-5) _sideVec.set(1, 0, 0);
        else _sideVec.normalize();
        _normVec.crossVectors(_sideVec, _tangent).normalize();

        const r = 0.095 + 0.025 * Math.sin((i / ARC_STEPS) * Math.PI);
        for (let j = 0; j < RADIAL_SIDES; j++) {
          const ang = (j / RADIAL_SIDES) * Math.PI * 2;
          const ca = Math.cos(ang) * r;
          const sa = Math.sin(ang) * r;
          const vIdx = i * RADIAL_SIDES + j;
          posAttr.setXYZ(
            vIdx,
            _p0.x + _sideVec.x * ca + _normVec.x * sa,
            _p0.y + _sideVec.y * ca + _normVec.y * sa,
            _p0.z + _sideVec.z * ca + _normVec.z * sa
          );
        }
      }
      posAttr.needsUpdate = true;

      this.setPieceAimHead.position.copy(_headPos).addScaledVector(_endTangent, 0.25);
      this.setPieceAimHead.quaternion.setFromUnitVectors(_upRef, _endTangent);

      const finalPt = this.setPieceTrajPoints[lastTrajIdx];
      const endX = finalPt.x - sp.pos.x;
      const endZ = finalPt.y - sp.pos.y;
      const showLandingRing = !plan.isGoalTargeted;
      this.setPieceAimRing.visible = showLandingRing;
      this.setPieceAimDot.visible = showLandingRing;
      this.setPieceAimRing.position.set(endX, 0.046, endZ);
      this.setPieceAimDot.position.set(endX, 0.048, endZ);
      const ringScale = 0.95 + Math.sin(this.elapsed * 5) * 0.06;
      this.setPieceAimRing.scale.setScalar(ringScale);
      this.setPieceAimDot.scale.setScalar(ringScale);
    } else {
      this.smoothedSpPower = 0.54;
      this.setPieceAimGroup.visible = false;
    }

    // 7. Wide Stadium Broadcast Angle + Tailored Set-Piece Framing + Opposite-Touchline Substitution Zoom
    const followPlayer = state.cameraTarget === 'PLAYER' && Boolean(userPlayer && !userPlayer.sentOff);
    let baseFocusX = followPlayer && userPlayer ? userPlayer.pos.x : state.ball.pos.x;
    let baseFocusY = followPlayer && userPlayer ? userPlayer.pos.y : state.ball.pos.y;
    let targetSpZoomMult = 1.0;
    let targetSpTiltOffset = 0;
    let isSetPieceCam = false;

    if (state.playState === 'SET_PIECE' && sp && !subSeq) {
      isSetPieceCam = true;
      const spAttackRight = sp.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight;
      const spGoalX = spAttackRight ? PITCH_WIDTH : 0;
      const midY = PITCH_HEIGHT * 0.5;
      if (sp.kind === 'PENALTY') {
        baseFocusX = THREE.MathUtils.lerp(sp.pos.x, spGoalX, 0.44);
        baseFocusY = midY;
        targetSpZoomMult = 0.72;
        targetSpTiltOffset = -6;
      } else if (sp.kind === 'CORNER') {
        const boxTargetX = sp.pos.x < PITCH_WIDTH * 0.5 ? 12.5 : PITCH_WIDTH - 12.5;
        baseFocusX = THREE.MathUtils.lerp(sp.pos.x, boxTargetX, 0.62);
        baseFocusY = THREE.MathUtils.lerp(sp.pos.y, midY, 0.72);
        targetSpZoomMult = 1.04;
        targetSpTiltOffset = -2;
      } else if (sp.kind === 'FREE_KICK' || sp.kind === 'OFFSIDE') {
        const fkGoalDist = Math.hypot(spGoalX - sp.pos.x, midY - sp.pos.y);
        if (fkGoalDist < 42) {
          baseFocusX = THREE.MathUtils.lerp(sp.pos.x, spGoalX, 0.36);
          baseFocusY = THREE.MathUtils.lerp(sp.pos.y, midY, 0.34);
          targetSpZoomMult = 0.80;
          targetSpTiltOffset = -4;
        } else {
          baseFocusX = sp.pos.x;
          baseFocusY = THREE.MathUtils.lerp(sp.pos.y, midY, 0.25);
          targetSpZoomMult = 0.90;
        }
      } else if (sp.kind === 'GOAL_KICK') {
        baseFocusX = THREE.MathUtils.lerp(sp.pos.x, PITCH_WIDTH * 0.5, 0.28);
        baseFocusY = THREE.MathUtils.lerp(sp.pos.y, midY, 0.35);
        targetSpZoomMult = 1.02;
      } else if (sp.kind === 'THROW_IN') {
        baseFocusX = sp.pos.x;
        baseFocusY = THREE.MathUtils.lerp(sp.pos.y, midY, 0.18);
        targetSpZoomMult = 0.88;
      }
    }

    this.spZoomMult = THREE.MathUtils.damp(this.spZoomMult, targetSpZoomMult, 3.0, dt);
    this.spTiltOffset = THREE.MathUtils.damp(this.spTiltOffset, targetSpTiltOffset, 3.0, dt);

    let subBlend = 0;
    if (subSeq) {
      if (subSeq.timer < 5.0) {
        subBlend = THREE.MathUtils.smoothstep(subSeq.timer, 0, 1.35);
      } else {
        subBlend = 1 - THREE.MathUtils.smoothstep(subSeq.timer, 5.0, 6.4);
      }
    }

    const subFocusX = subSeq ? subSeq.touchlineX : baseFocusX;
    const subFocusY = subSeq ? PITCH_HEIGHT - 1.2 : baseFocusY;
    const focusX = THREE.MathUtils.lerp(baseFocusX, subFocusX, subBlend);
    const focusY = THREE.MathUtils.lerp(baseFocusY, subFocusY, subBlend);

    const focusWX = focusX - PITCH_WIDTH * 0.5;
    const focusWZ = focusY - PITCH_HEIGHT * 0.5;

    // Narrow viewport guard so pitch framing remains balanced on smaller aspect ratios
    const aspectScale = Math.max(1, 1.72 / Math.max(0.85, this.camera.aspect));
    // Subtle ~9% zoom-in when focus moves into left or right wing/penalty area
    const sideZoomRatio = THREE.MathUtils.smoothstep(Math.abs(focusWX), 18, 62);
    const sideZoomScale = 1 - sideZoomRatio * 0.09;

    const zoomAmt = THREE.MathUtils.clamp(state.cameraZoom, 0.7, 1.4);
    const t = (zoomAmt - 0.5) / 0.9;
    const normalZoomDistScale = THREE.MathUtils.lerp(1.0, 0.50, t) * this.spZoomMult;
    const zoomDistScale = THREE.MathUtils.lerp(normalZoomDistScale, 0.40, subBlend);
    const panX = THREE.MathUtils.lerp(
      isSetPieceCam
        ? 0.84
        : followPlayer
          ? THREE.MathUtils.lerp(0.36, 0.78, t)
          : THREE.MathUtils.lerp(0.22, 0.72, t),
      1.0,
      subBlend
    );
    const lookPanX = THREE.MathUtils.lerp(
      isSetPieceCam
        ? 0.88
        : followPlayer
          ? THREE.MathUtils.lerp(0.42, 0.80, t)
          : THREE.MathUtils.lerp(0.28, 0.74, t),
      1.0,
      subBlend
    );
    const panZ = THREE.MathUtils.lerp(
      isSetPieceCam
        ? 0.62
        : followPlayer
          ? THREE.MathUtils.lerp(0.26, 0.56, t)
          : THREE.MathUtils.lerp(0.16, 0.52, t),
      1.0,
      subBlend
    );
    const lookPanZ = THREE.MathUtils.lerp(
      isSetPieceCam
        ? 0.66
        : followPlayer
          ? THREE.MathUtils.lerp(0.30, 0.58, t)
          : THREE.MathUtils.lerp(0.18, 0.54, t),
      1.0,
      subBlend
    );
    const dampLambda = THREE.MathUtils.lerp(THREE.MathUtils.lerp(2.4, 3.2, t), 2.1, subBlend);

    const baseTiltDeg = state.cameraTilt === 3 ? 36 : state.cameraTilt === 2 ? 41 : 47;
    const tiltDeg = Math.max(28, baseTiltDeg + this.spTiltOffset);
    const theta = (tiltDeg * Math.PI) / 180;
    const baseRadius = Math.hypot(104, 98);
    const scaledRadius = baseRadius * aspectScale * sideZoomScale * zoomDistScale;

    const targetCamX = focusWX * panX;
    const targetCamY = Math.sin(theta) * scaledRadius;
    const targetCamZ = Math.cos(theta) * scaledRadius + focusWZ * panZ;
    const targetLookX = focusWX * lookPanX;
    const targetLookY = subBlend * 0.9;
    const targetLookZ = (1 - subBlend) * 1.5 + focusWZ * lookPanZ;

    this.camPos.x = THREE.MathUtils.damp(this.camPos.x, targetCamX, dampLambda, dt);
    this.camPos.y = THREE.MathUtils.damp(this.camPos.y, targetCamY, dampLambda, dt);
    this.camPos.z = THREE.MathUtils.damp(this.camPos.z, targetCamZ, dampLambda, dt);

    this.camLook.x = THREE.MathUtils.damp(this.camLook.x, targetLookX, dampLambda, dt);
    this.camLook.y = THREE.MathUtils.damp(this.camLook.y, targetLookY, dampLambda, dt);
    this.camLook.z = THREE.MathUtils.damp(this.camLook.z, targetLookZ, dampLambda, dt);

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);

    this.renderer.render(this.scene, this.camera);
  }

  public afterDraw(cb: () => void): number {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (status === gl.UNSIGNALED) {
        window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        window.setTimeout(cb, 80);
      }
    };
    return window.setTimeout(poll, 5);
  }

  public dispose() {
    this.stadium.dispose();
    this.ballRig.dispose();
    this.playerRigs.forEach((r) => r.dispose());
    this.refRigs.forEach((r) => r.dispose());
    this.offsideLineMesh.geometry.dispose();
    (this.offsideLineMesh.material as THREE.Material).dispose();
    this.offsideGlowMesh.geometry.dispose();
    (this.offsideGlowMesh.material as THREE.Material).dispose();
    this.offsidePinMesh.children.forEach((ch) => {
      const mesh = ch as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    });
    for (const entry of this.subPhantomRigs) {
      entry.rig.dispose();
    }
    this.subPhantomRigs = [];
    this.setPieceAimTubeGeo.dispose();
    this.setPieceAimHead.geometry.dispose();
    this.setPieceAimRing.geometry.dispose();
    this.setPieceAimDot.geometry.dispose();
    this.setPieceAimMat.dispose();
    this.setPieceAimRingMat.dispose();
    this.envTexture.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
