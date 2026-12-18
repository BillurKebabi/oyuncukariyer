import { useEffect, useRef, useState } from 'react';
import { MatchHud } from './components/MatchHud';
import { matchAudio } from './engine/audio';
import { MatchRenderer3D } from './engine/renderer3d';
import {
  createInitialMatchState,
  getSetPieceDefaultPower,
  requestUserSubstitution,
  resolveSetPieceChoice,
  startSecondHalf,
  stepMatchSimulation,
  triggerTestScenario,
} from './engine/simulation';
import {
  CameraTiltLevel,
  Difficulty,
  InputState,
  Language,
  MatchState,
  PITCH_HEIGHT,
  PITCH_WIDTH,
  PlayerEntity,
  TestScenarioKind,
  UserRole,
} from './engine/types';

function clampSkillPower(p: PlayerEntity | undefined): number {
  if (!p) return 0.62;
  const rating = (p.shooting * 0.55 + p.skills.finishing * 0.45);
  return Math.max(0.46, Math.min(0.79, 0.46 + ((rating - 55) / 42) * 0.33));
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const renderer3dRef = useRef<MatchRenderer3D | null>(null);

  const stateRef = useRef<MatchState>(createInitialMatchState('CAM', 'PRO', 0.7));
  const inputRef = useRef<InputState>({
    up: false,
    down: false,
    left: false,
    right: false,
    sprint: false,
    passQueued: false,
    throughQueued: false,
    skillQueued: false,
    slideQueued: false,
    chargeAction: 'NONE',
    chargePower: 0,
    passReleaseQueued: false,
    passReleasePower: 0,
    throughReleaseQueued: false,
    throughReleasePower: 0,
    shootHeld: false,
    shootPower: 0,
    shootReleaseQueued: false,
    shootReleasePower: 0,
    chipReleaseQueued: false,
    chipReleasePower: 0,
    firstTouchAction: 'NONE',
    firstTouchPower: 0,
    firstTouchTimer: 0,
    mousePitchPos: null,
    clickTargetPos: null,
  });

  const [lang, setLang] = useState<Language>('tr');
  const langRef = useRef<Language>('tr');
  langRef.current = lang;
  const [muted, setMuted] = useState(false);
  const [sfxVolume, setSfxVolume] = useState(0.85);
  const [crowdVolume, setCrowdVolume] = useState(0.75);
  const [contextLost, setContextLost] = useState(false);
  const [, setUiTick] = useState(0);

  // Initialize Three.js 3D stadium & continuous game loop
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const renderer3d = new MatchRenderer3D(container, stateRef.current);
    renderer3dRef.current = renderer3d;

    const domEl = renderer3d.renderer.domElement;
    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const onContextRestored = () => {
      setContextLost(false);
    };
    domEl.addEventListener('webglcontextlost', onContextLost);
    domEl.addEventListener('webglcontextrestored', onContextRestored);

    const onResize = () => {
      renderer3d.resize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', onResize);

    let frameId = 0;
    let timerId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let hudSyncAccum = 0;

    const tick = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      const input = inputRef.current;
      const state = stateRef.current;
      const user = state.players.find((p) => p.isUser);
      const userHasBall = Boolean(user && state.ball.ownerId === user.id);
      const distToBall = user ? Math.hypot(user.pos.x - state.ball.pos.x, user.pos.y - state.ball.pos.y) : 99;
      const canFirstTouchCharge =
        Boolean(user) &&
        !userHasBall &&
        !state.ball.ownerId &&
        state.playState === 'OPEN_PLAY' &&
        distToBall < 10.5;

      if (input.firstTouchTimer > 0) {
        input.firstTouchTimer = Math.max(0, input.firstTouchTimer - dt);
        if (input.firstTouchTimer <= 0) {
          input.firstTouchAction = 'NONE';
          input.firstTouchPower = 0;
        }
      }

      const chargeRate = state.playState === 'SET_PIECE' ? 1.15 : 1.45;
      if (input.chargeAction !== 'NONE') {
        if (!userHasBall && !canFirstTouchCharge) {
          input.chargeAction = 'NONE';
          input.chargePower = 0;
          input.shootHeld = false;
          input.shootPower = 0;
        } else {
          input.chargePower = Math.min(1, input.chargePower + dt * chargeRate);
          if (input.chargeAction === 'SHOOT') {
            input.shootPower = input.chargePower;
          }
          if (canFirstTouchCharge) {
            input.firstTouchAction = input.chargeAction;
            input.firstTouchPower = input.chargePower;
            input.firstTouchTimer = 0.45;
          }
        }
      } else if (input.shootHeld) {
        input.shootPower = Math.min(1, input.shootPower + dt * chargeRate);
      }

      stepMatchSimulation(state, dt, input);
      renderer3d.render(state, input, dt, langRef.current);
      matchAudio.updateAmbient(
        state.crowdExcitement,
        !state.paused && (state.phase === 'FIRST_HALF' || state.phase === 'SECOND_HALF')
      );

      hudSyncAccum += dt;
      if (hudSyncAccum >= 0.08) {
        hudSyncAccum = 0;
        setUiTick((t) => (t + 1) % 100000);
      }

      if (renderer3d.isSoftwareGl) {
        timerId = renderer3d.afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    frameId = requestAnimationFrame(tick);

    return () => {
      disposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(timerId);
      window.removeEventListener('resize', onResize);
      domEl.removeEventListener('webglcontextlost', onContextLost);
      domEl.removeEventListener('webglcontextrestored', onContextRestored);
      renderer3d.dispose();
      renderer3dRef.current = null;
    };
  }, []);

  // Keyboard listeners
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      matchAudio.unlock();
      const code = e.code;
      const inp = inputRef.current;
      const st = stateRef.current;

      if (code === 'AltLeft') {
        e.preventDefault();
        if (!e.repeat) {
          st.cameraTarget = st.cameraTarget === 'BALL' ? 'PLAYER' : 'BALL';
          setUiTick((t) => t + 1);
        }
        return;
      }

      if (st.pendingSetPieceChoice) {
        if (!e.repeat && (code === 'KeyE' || code === 'Digit1')) {
          e.preventDefault();
          resolveSetPieceChoice(st, true);
          setUiTick((t) => t + 1);
        } else if (!e.repeat && (code === 'KeyQ' || code === 'KeyF' || code === 'Digit2')) {
          e.preventDefault();
          resolveSetPieceChoice(st, false);
          setUiTick((t) => t + 1);
        }
        return;
      }

      if (code === 'KeyW' || code === 'ArrowUp') inp.up = true;
      if (code === 'KeyS' || code === 'ArrowDown') inp.down = true;
      if (code === 'KeyA' || code === 'ArrowLeft') inp.left = true;
      if (code === 'KeyD' || code === 'ArrowRight') inp.right = true;
      if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyZ') inp.sprint = true;

      const blockedSetPieceSetup = st.playState === 'SET_PIECE' && !st.setPiece?.waitingKick;
      const user = st.players.find((p) => p.isUser);
      const hasBall = Boolean(user && st.ball.ownerId === user.id);
      const distToBall = user ? Math.hypot(user.pos.x - st.ball.pos.x, user.pos.y - st.ball.pos.y) : 99;
      const looseNearUser = !hasBall && !st.ball.ownerId && st.playState === 'OPEN_PLAY' && distToBall < 10.5;

      const userInOppBox = Boolean(
        user &&
          st.playState === 'OPEN_PLAY' &&
          (st.homeAttacksRight ? user.pos.x > PITCH_WIDTH - 17.0 : user.pos.x < 17.0) &&
          Math.abs(user.pos.y - PITCH_HEIGHT * 0.5) < 20.5
      );
      const isSetPieceReady = st.playState === 'SET_PIECE' && Boolean(st.setPiece?.waitingKick);
      const setPieceStartPwr =
        isSetPieceReady && st.setPiece ? getSetPieceDefaultPower(st, st.setPiece) : 0.36;

      if (code === 'Space') {
        e.preventDefault();
        if (!e.repeat && !blockedSetPieceSetup) {
          if (hasBall && userInOppBox) {
            const shootSkill = clampSkillPower(user);
            inp.chargeAction = 'NONE';
            inp.chargePower = 0;
            inp.shootHeld = false;
            inp.shootPower = 0;
            inp.shootReleaseQueued = true;
            inp.shootReleasePower = shootSkill;
          } else if (hasBall) {
            const initPwr = isSetPieceReady ? setPieceStartPwr : 0.16;
            inp.chargeAction = 'SHOOT';
            inp.chargePower = initPwr;
            inp.shootHeld = true;
            inp.shootPower = initPwr;
          } else if (looseNearUser) {
            const shootSkill = userInOppBox ? clampSkillPower(user) : 0.58;
            inp.chargeAction = userInOppBox ? 'NONE' : 'SHOOT';
            inp.chargePower = userInOppBox ? 0 : 0.28;
            inp.shootHeld = !userInOppBox;
            inp.shootPower = userInOppBox ? 0 : 0.28;
            inp.firstTouchAction = 'SHOOT';
            inp.firstTouchPower = shootSkill;
            inp.firstTouchTimer = 0.55;
          } else {
            inp.shootReleaseQueued = true;
            inp.shootReleasePower = 0.6;
          }
        }
      }
      if (code === 'KeyE') {
        if (!e.repeat && !blockedSetPieceSetup) {
          if (hasBall) {
            inp.chargeAction = 'PASS';
            inp.chargePower = isSetPieceReady ? setPieceStartPwr : 0.14;
          } else if (looseNearUser) {
            inp.chargeAction = 'PASS';
            inp.chargePower = 0.24;
            inp.firstTouchAction = 'PASS';
            inp.firstTouchPower = 0.50;
            inp.firstTouchTimer = 0.55;
          } else {
            inp.passQueued = true;
          }
        }
      }
      if (code === 'KeyF' || code === 'KeyQ') {
        if (!e.repeat && !blockedSetPieceSetup) {
          if (hasBall) {
            inp.chargeAction = 'THROUGH';
            inp.chargePower = isSetPieceReady ? setPieceStartPwr : 0.16;
          } else if (looseNearUser) {
            inp.chargeAction = 'THROUGH';
            inp.chargePower = 0.26;
            inp.firstTouchAction = 'THROUGH';
            inp.firstTouchPower = 0.58;
            inp.firstTouchTimer = 0.55;
          } else {
            inp.throughQueued = true;
          }
        }
      }
      if (code === 'KeyX' || code === 'KeyT') {
        if (!e.repeat && !blockedSetPieceSetup) {
          if (hasBall) {
            inp.chargeAction = 'CHIP';
            inp.chargePower = isSetPieceReady ? setPieceStartPwr : 0.18;
          } else if (looseNearUser) {
            inp.chargeAction = 'CHIP';
            inp.chargePower = 0.26;
            inp.firstTouchAction = 'CHIP';
            inp.firstTouchPower = 0.56;
            inp.firstTouchTimer = 0.55;
          }
        }
      }
      if (code === 'KeyC') {
        if (!e.repeat && !blockedSetPieceSetup) {
          if (hasBall) {
            inp.skillQueued = true;
          } else {
            inp.slideQueued = true;
          }
        }
      }
      if (code === 'Escape' || code === 'KeyP') {
        if (st.phase === 'FIRST_HALF' || st.phase === 'SECOND_HALF') {
          st.paused = !st.paused;
          setUiTick((t) => t + 1);
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const code = e.code;
      const inp = inputRef.current;
      const st = stateRef.current;
      if (code === 'KeyW' || code === 'ArrowUp') inp.up = false;
      if (code === 'KeyS' || code === 'ArrowDown') inp.down = false;
      if (code === 'KeyA' || code === 'ArrowLeft') inp.left = false;
      if (code === 'KeyD' || code === 'ArrowRight') inp.right = false;
      if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyZ') inp.sprint = false;
      if (code === 'AltLeft') {
        e.preventDefault();
      }

      const user = st.players.find((p) => p.isUser);
      const hasBall = Boolean(user && st.ball.ownerId === user.id);
      const distToBall = user ? Math.hypot(user.pos.x - st.ball.pos.x, user.pos.y - st.ball.pos.y) : 99;
      const looseNearUser = !hasBall && !st.ball.ownerId && st.playState === 'OPEN_PLAY' && distToBall < 10.5;

      if (code === 'KeyE' && inp.chargeAction === 'PASS') {
        if (hasBall) {
          inp.passReleaseQueued = true;
          inp.passReleasePower = inp.chargePower;
        } else if (looseNearUser) {
          inp.firstTouchAction = 'PASS';
          inp.firstTouchPower = inp.chargePower;
          inp.firstTouchTimer = 0.55;
        }
        inp.chargeAction = 'NONE';
        inp.chargePower = 0;
      }
      if ((code === 'KeyF' || code === 'KeyQ') && inp.chargeAction === 'THROUGH') {
        if (hasBall) {
          inp.throughReleaseQueued = true;
          inp.throughReleasePower = inp.chargePower;
        } else if (looseNearUser) {
          inp.firstTouchAction = 'THROUGH';
          inp.firstTouchPower = inp.chargePower;
          inp.firstTouchTimer = 0.55;
        }
        inp.chargeAction = 'NONE';
        inp.chargePower = 0;
      }
      if ((code === 'KeyX' || code === 'KeyT') && inp.chargeAction === 'CHIP') {
        if (hasBall) {
          inp.chipReleaseQueued = true;
          inp.chipReleasePower = inp.chargePower;
        } else if (looseNearUser) {
          inp.firstTouchAction = 'CHIP';
          inp.firstTouchPower = inp.chargePower;
          inp.firstTouchTimer = 0.55;
        }
        inp.chargeAction = 'NONE';
        inp.chargePower = 0;
      }
      if (code === 'Space' && (inp.chargeAction === 'SHOOT' || inp.shootHeld)) {
        const power = inp.chargeAction === 'SHOOT' ? inp.chargePower : inp.shootPower;
        inp.shootHeld = false;
        inp.shootPower = 0;
        inp.chargeAction = 'NONE';
        inp.chargePower = 0;
        if (hasBall) {
          inp.shootReleaseQueued = true;
          inp.shootReleasePower = power;
        } else if (looseNearUser) {
          inp.firstTouchAction = 'SHOOT';
          inp.firstTouchPower = power;
          inp.firstTouchTimer = 0.55;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const handlePointerDown = () => {
    matchAudio.unlock();
  };

  const handleSelectRole = (role: UserRole) => {
    const cur = stateRef.current;
    stateRef.current = createInitialMatchState(role, cur.difficulty, cur.cameraZoom, cur.cameraTilt);
    setUiTick((t) => t + 1);
  };

  const handleSelectDifficulty = (diff: Difficulty) => {
    stateRef.current.difficulty = diff;
    setUiTick((t) => t + 1);
  };

  const handleStartSecondHalf = () => {
    matchAudio.unlock();
    startSecondHalf(stateRef.current);
    setUiTick((t) => t + 1);
  };

  const handleRestartMatch = () => {
    matchAudio.unlock();
    const cur = stateRef.current;
    stateRef.current = createInitialMatchState(cur.userRole, cur.difficulty, cur.cameraZoom, cur.cameraTilt);
    setUiTick((t) => t + 1);
  };

  const handleTogglePause = () => {
    matchAudio.unlock();
    stateRef.current.paused = !stateRef.current.paused;
    setUiTick((t) => t + 1);
  };

  const handleAdjustZoom = (delta: number) => {
    matchAudio.unlock();
    const next = Math.max(0.7, Math.min(1.4, Number((stateRef.current.cameraZoom + delta).toFixed(2))));
    stateRef.current.cameraZoom = next;
    setUiTick((t) => t + 1);
  };

  const handleSelectTilt = (level: CameraTiltLevel) => {
    matchAudio.unlock();
    stateRef.current.cameraTilt = level;
    setUiTick((t) => t + 1);
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (Math.abs(e.deltaY) < 1) return;
    handleAdjustZoom(e.deltaY < 0 ? 0.1 : -0.1);
  };

  const handleToggleCameraTarget = () => {
    matchAudio.unlock();
    stateRef.current.cameraTarget = stateRef.current.cameraTarget === 'BALL' ? 'PLAYER' : 'BALL';
    setUiTick((t) => t + 1);
  };

  const handleToggleGuide = () => {
    stateRef.current.showTacticalGuide = !stateRef.current.showTacticalGuide;
    setUiTick((t) => t + 1);
  };

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    matchAudio.setMuted(next);
  };

  const handleChangeSfxVolume = (val: number) => {
    matchAudio.unlock();
    setSfxVolume(val);
    matchAudio.setEffectsVolume(val);
  };

  const handleChangeCrowdVolume = (val: number) => {
    matchAudio.unlock();
    setCrowdVolume(val);
    matchAudio.setCrowdVolume(val);
  };

  const handleTriggerTestScenario = (kind: TestScenarioKind, takerSide: 'USER' | 'AI') => {
    matchAudio.unlock();
    triggerTestScenario(stateRef.current, kind, takerSide);
    setUiTick((t) => t + 1);
  };

  const handleMakeSubstitution = (outPlayerId: string, inBenchId: string) => {
    matchAudio.unlock();
    requestUserSubstitution(stateRef.current, outPlayerId, inBenchId);
    setUiTick((t) => t + 1);
  };

  const handleResolveSetPieceChoice = (userTakesIt: boolean) => {
    matchAudio.unlock();
    resolveSetPieceChoice(stateRef.current, userTakesIt);
    setUiTick((t) => t + 1);
  };

  const handleMobileActionStart = (action: 'PASS' | 'THROUGH' | 'SHOOT' | 'CHIP' | 'SKILL' | 'SLIDE') => {
    matchAudio.unlock();
    const inp = inputRef.current;
    const st = stateRef.current;
    if (st.pendingSetPieceChoice || (st.playState === 'SET_PIECE' && !st.setPiece?.waitingKick)) {
      return;
    }
    const user = st.players.find((p) => p.isUser);
    const userHasBall = Boolean(user && st.ball.ownerId === user.id);
    const distToBall = user ? Math.hypot(user.pos.x - st.ball.pos.x, user.pos.y - st.ball.pos.y) : 99;
    const looseNearUser = !userHasBall && !st.ball.ownerId && st.playState === 'OPEN_PLAY' && distToBall < 10.5;

    const userInOppBox = Boolean(
      user &&
        st.playState === 'OPEN_PLAY' &&
        (st.homeAttacksRight ? user.pos.x > PITCH_WIDTH - 17.0 : user.pos.x < 17.0) &&
        Math.abs(user.pos.y - PITCH_HEIGHT * 0.5) < 20.5
    );
    const isSetPieceReady = st.playState === 'SET_PIECE' && Boolean(st.setPiece?.waitingKick);
    const setPieceStartPwr =
      isSetPieceReady && st.setPiece ? getSetPieceDefaultPower(st, st.setPiece) : 0.36;

    if (action === 'SKILL') {
      inp.skillQueued = true;
      return;
    }
    if (action === 'SLIDE') {
      inp.slideQueued = true;
      return;
    }
    if (!userHasBall && !looseNearUser) {
      if (action === 'PASS') inp.passQueued = true;
      if (action === 'THROUGH') inp.throughQueued = true;
      if (action === 'SHOOT') {
        inp.shootReleaseQueued = true;
        inp.shootReleasePower = 0.6;
      }
      return;
    }

    if (action === 'SHOOT' && userHasBall && userInOppBox) {
      inp.chargeAction = 'NONE';
      inp.chargePower = 0;
      inp.shootHeld = false;
      inp.shootPower = 0;
      inp.shootReleaseQueued = true;
      inp.shootReleasePower = clampSkillPower(user);
      return;
    }

    inp.chargeAction = action;
    inp.chargePower = looseNearUser ? 0.28 : isSetPieceReady ? setPieceStartPwr : 0.16;
    if (action === 'SHOOT') {
      inp.shootHeld = true;
      inp.shootPower = inp.chargePower;
    }
    if (looseNearUser) {
      inp.firstTouchAction = action;
      inp.firstTouchPower = action === 'SHOOT' && userInOppBox ? clampSkillPower(user) : 0.58;
      inp.firstTouchTimer = 0.55;
    }
  };

  const handleMobileActionEnd = (action: 'PASS' | 'THROUGH' | 'SHOOT' | 'CHIP' | 'SKILL' | 'SLIDE') => {
    const inp = inputRef.current;
    const st = stateRef.current;
    const user = st.players.find((p) => p.isUser);
    const userHasBall = Boolean(user && st.ball.ownerId === user.id);
    const distToBall = user ? Math.hypot(user.pos.x - st.ball.pos.x, user.pos.y - st.ball.pos.y) : 99;
    const looseNearUser = !userHasBall && !st.ball.ownerId && st.playState === 'OPEN_PLAY' && distToBall < 10.5;

    if (action === 'PASS' && inp.chargeAction === 'PASS') {
      if (userHasBall) {
        inp.passReleaseQueued = true;
        inp.passReleasePower = inp.chargePower;
      } else if (looseNearUser) {
        inp.firstTouchAction = 'PASS';
        inp.firstTouchPower = inp.chargePower;
        inp.firstTouchTimer = 0.55;
      }
      inp.chargeAction = 'NONE';
      inp.chargePower = 0;
    } else if (action === 'THROUGH' && inp.chargeAction === 'THROUGH') {
      if (userHasBall) {
        inp.throughReleaseQueued = true;
        inp.throughReleasePower = inp.chargePower;
      } else if (looseNearUser) {
        inp.firstTouchAction = 'THROUGH';
        inp.firstTouchPower = inp.chargePower;
        inp.firstTouchTimer = 0.55;
      }
      inp.chargeAction = 'NONE';
      inp.chargePower = 0;
    } else if (action === 'CHIP' && inp.chargeAction === 'CHIP') {
      if (userHasBall) {
        inp.chipReleaseQueued = true;
        inp.chipReleasePower = inp.chargePower;
      } else if (looseNearUser) {
        inp.firstTouchAction = 'CHIP';
        inp.firstTouchPower = inp.chargePower;
        inp.firstTouchTimer = 0.55;
      }
      inp.chargeAction = 'NONE';
      inp.chargePower = 0;
    } else if (action === 'SHOOT' && (inp.chargeAction === 'SHOOT' || inp.shootHeld)) {
      const power = inp.chargeAction === 'SHOOT' ? inp.chargePower : inp.shootPower;
      inp.shootHeld = false;
      inp.shootPower = 0;
      inp.chargeAction = 'NONE';
      inp.chargePower = 0;
      if (userHasBall) {
        inp.shootReleaseQueued = true;
        inp.shootReleasePower = power;
      } else if (looseNearUser) {
        inp.firstTouchAction = 'SHOOT';
        inp.firstTouchPower = power;
        inp.firstTouchTimer = 0.55;
      }
    }
  };

  const st = stateRef.current;
  const user = st.players.find((p) => p.isUser);
  const hasBall = Boolean(user && st.ball.ownerId === user.id);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#0b1019]">
      <div
        ref={mountRef}
        onPointerDown={handlePointerDown}
        onWheel={handleWheel}
        className="w-full h-full cursor-default"
      />

      {contextLost && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-[#0b1019]/95 text-slate-200 text-sm">
          {lang === 'tr' ? '3D grafik bağlamı yeniden başlatılıyor...' : 'Restoring 3D graphics context...'}
        </div>
      )}

      <MatchHud
        state={st}
        lang={lang}
        muted={muted}
        sfxVolume={sfxVolume}
        crowdVolume={crowdVolume}
        hasBall={hasBall}
        onToggleLang={() => setLang((l) => (l === 'tr' ? 'en' : 'tr'))}
        onToggleMute={handleToggleMute}
        onChangeSfxVolume={handleChangeSfxVolume}
        onChangeCrowdVolume={handleChangeCrowdVolume}
        onTogglePause={handleTogglePause}
        onZoomIn={() => handleAdjustZoom(0.1)}
        onZoomOut={() => handleAdjustZoom(-0.1)}
        onSelectTilt={handleSelectTilt}
        onToggleCameraTarget={handleToggleCameraTarget}
        onToggleGuide={handleToggleGuide}
        onSelectRole={handleSelectRole}
        onSelectDifficulty={handleSelectDifficulty}
        onStartSecondHalf={handleStartSecondHalf}
        onRestartMatch={handleRestartMatch}
        onTriggerTestScenario={handleTriggerTestScenario}
        onMakeSubstitution={handleMakeSubstitution}
        onResolveSetPieceChoice={handleResolveSetPieceChoice}
        onMobileActionStart={handleMobileActionStart}
        onMobileActionEnd={handleMobileActionEnd}
      />
    </main>
  );
}
