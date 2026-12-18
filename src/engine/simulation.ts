import { matchAudio } from './audio';
import {
  createMatchPlayers,
  createMatchReferees,
  createTeamBench,
  getKickoffTargetPos,
  resetPlayersForKickoff,
} from './formations';
import {
  BenchPlayer,
  CameraTiltLevel,
  CelebrationStyle,
  ChargeAction,
  Difficulty,
  GOAL_HEIGHT,
  GOAL_WIDTH,
  InputState,
  MatchEvent,
  MatchState,
  PITCH_HEIGHT,
  PITCH_WIDTH,
  PenaltyInfractionKind,
  PitchTurfStyle,
  PlayerEntity,
  RefCalloutKind,
  SetPieceFoulCeremony,
  SetPieceKickPlan,
  SubSequenceItem,
  TeamSide,
  TestScenarioKind,
  TrajectoryPoint,
  UserRole,
  VarReviewInfo,
  Vec2,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function normalize(vx: number, vy: number): Vec2 {
  const len = Math.hypot(vx, vy);
  if (len < 1e-6) return { x: 0, y: 0 };
  return { x: vx / len, y: vy / len };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function dot2(a: Vec2, b: Vec2): number {
  return a.x * b.x + a.y * b.y;
}

function normalizeAngle(rad: number): number {
  let diff = ((rad + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function lerpAngle(a: number, b: number, t: number): number {
  const diff = normalizeAngle(b - a);
  return a + diff * Math.min(1, t);
}

function smoothHeading(vx: number, vy: number, currentFacing: number): number {
  const len = Math.hypot(vx, vy);
  if (len < 0.04) return currentFacing;
  return Math.atan2(vy, vx);
}

function getGoalX(team: TeamSide, homeAttacksRight: boolean): { attackX: number; defendX: number } {
  const attacksRight = team === 'HOME' ? homeAttacksRight : !homeAttacksRight;
  return {
    attackX: attacksRight ? PITCH_WIDTH : 0,
    defendX: attacksRight ? 0 : PITCH_WIDTH,
  };
}

function isInPenaltyBox(state: MatchState, defendingTeam: TeamSide, p: Vec2): boolean {
  const { defendX } = getGoalX(defendingTeam, state.homeAttacksRight);
  const inX = defendX === 0 ? p.x < 16.5 : p.x > PITCH_WIDTH - 16.5;
  return inX && Math.abs(p.y - PITCH_HEIGHT * 0.5) < 20.16;
}

function getOffsideLineX(state: MatchState, attackingTeam: TeamSide): number {
  const { attackX } = getGoalX(attackingTeam, state.homeAttacksRight);
  const attacksRight = attackX > PITCH_WIDTH * 0.5;
  const xs = state.players
    .filter((o) => o.team !== attackingTeam && !o.sentOff)
    .map((o) => o.pos.x)
    .sort((a, b) => a - b);

  if (xs.length < 2) return PITCH_WIDTH * 0.5;
  if (attacksRight) {
    return Math.max(xs[xs.length - 2], state.ball.pos.x, PITCH_WIDTH * 0.5);
  }
  return Math.min(xs[1], state.ball.pos.x, PITCH_WIDTH * 0.5);
}

function snapLinesmenToState(state: MatchState) {
  const homeOffsideX = getOffsideLineX(state, 'HOME');
  const awayOffsideX = getOffsideLineX(state, 'AWAY');
  const activeLockX =
    state.offsideLine && state.offsideLine.timer > 0 ? state.offsideLine.x : null;
  const rightHalfX =
    activeLockX !== null && activeLockX >= PITCH_WIDTH * 0.5
      ? activeLockX
      : clamp(state.homeAttacksRight ? homeOffsideX : awayOffsideX, PITCH_WIDTH * 0.5, PITCH_WIDTH - 1);
  const leftHalfX =
    activeLockX !== null && activeLockX < PITCH_WIDTH * 0.5
      ? activeLockX
      : clamp(state.homeAttacksRight ? awayOffsideX : homeOffsideX, 1, PITCH_WIDTH * 0.5);
  for (const ref of state.referees) {
    if (ref.kind === 'LINESMAN_TOP') {
      ref.pos.x = rightHalfX;
      ref.pos.y = -1.15;
      ref.vel.x = 0;
      ref.vel.y = 0;
      ref.facing = Math.PI / 2;
    } else if (ref.kind === 'LINESMAN_BOTTOM') {
      ref.pos.x = leftHalfX;
      ref.pos.y = PITCH_HEIGHT + 1.15;
      ref.vel.x = 0;
      ref.vel.y = 0;
      ref.facing = -Math.PI / 2;
    }
  }
}

function calculateUserRating(p: PlayerEntity): number {
  const s = p.stats;
  const passBonus = s.passesCompleted * 0.04 - (s.passesAttempted - s.passesCompleted) * 0.05;
  const cardPenalty = p.yellowCards * 0.35 + (p.sentOff ? 1.5 : 0);
  const raw =
    6.3 +
    s.goals * 1.15 +
    s.assists * 0.75 +
    s.keyPasses * 0.28 +
    s.shotsOnTarget * 0.22 +
    s.tacklesWon * 0.18 +
    s.interceptions * 0.14 +
    s.dribblesCompleted * 0.1 -
    s.dispossessions * 0.15 +
    passBonus -
    cardPenalty;
  return Number(clamp(raw, 1.0, 10.0).toFixed(1));
}

function setRefCallout(
  state: MatchState,
  kind: RefCalloutKind,
  textTr: string,
  textEn: string,
  timer = 2.8
) {
  state.refCallout = { kind, textTr, textEn, timer };
}

function isDangerousAttackActive(state: MatchState): boolean {
  if (state.playState === 'GOAL_CELEBRATION' || state.playState === 'VAR_REVIEW') {
    return true;
  }
  if (state.playState === 'SET_PIECE' && state.setPiece) {
    const sp = state.setPiece;
    if (sp.kind === 'PENALTY' || sp.kind === 'CORNER') return true;
    if (sp.kind === 'FREE_KICK') {
      const { attackX } = getGoalX(sp.team, state.homeAttacksRight);
      if (dist(sp.pos, { x: attackX, y: PITCH_HEIGHT * 0.5 }) < 38) return true;
    }
    return false;
  }

  const ball = state.ball;
  if (ball.isShot) return true;

  const owner = getPlayerById(state.players, ball.ownerId);
  const inLeftDanger = ball.pos.x < 34;
  const inRightDanger = ball.pos.x > PITCH_WIDTH - 34;
  if (!inLeftDanger && !inRightDanger) return false;

  const defendGoalX = inLeftDanger ? 0 : PITCH_WIDTH;
  if (owner && owner.isGK && Math.abs(owner.pos.x - defendGoalX) < 18) {
    return false;
  }
  if (!owner && Math.hypot(ball.vel.x, ball.vel.y) > 7.5) {
    const clearedMidfield = inLeftDanger ? ball.vel.x > 6.5 : ball.vel.x < -6.5;
    if (clearedMidfield) return false;
  }
  return true;
}

function pushEvent(state: MatchState, event: Omit<MatchEvent, 'id' | 'minute'>) {
  const minute = Math.min(99, Math.max(1, Math.floor(state.matchSeconds / 60) + 1));
  const created: MatchEvent = {
    ...event,
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    minute,
  };
  state.events.unshift(created);
  if (state.events.length > 24) {
    state.events.length = 24;
  }
  // Notification bar under scoreboard is reserved exclusively for GOAL celebrations
  if (created.type === 'GOAL') {
    state.activeNotification = {
      event: created,
      timer: 5.2,
    };
  }
}

export function createInitialMatchState(
  userRole: UserRole = 'CAM',
  difficulty: Difficulty = 'PRO',
  cameraZoom = 0.7,
  cameraTilt: CameraTiltLevel = 1,
  pitchTurf: PitchTurfStyle = 'CLASSIC_STRIPES'
): MatchState {
  const homeAttacksRight = true;
  const players = createMatchPlayers(userRole, homeAttacksRight);
  resetPlayersForKickoff(players, homeAttacksRight, 'HOME');

  return {
    phase: 'FIRST_HALF',
    playState: 'KICKOFF',
    half: 1,
    matchSeconds: 0,
    addedMinutes: -1,
    halfDurationRealSeconds: 210,
    speedMultiplier: 1,
    paused: false,
    difficulty,
    userRole,
    cameraZoom: clamp(cameraZoom, 0.7, 1.4),
    cameraTilt,
    cameraTarget: 'BALL',
    pitchTurf,
    showTacticalGuide: true,
    homeAttacksRight,
    players,
    homeBench: createTeamBench('HOME'),
    awayBench: createTeamBench('AWAY'),
    homeSubsUsed: 0,
    awaySubsUsed: 0,
    maxSubs: 5,
    pendingSubs: [],
    referees: createMatchReferees(),
    ball: {
      pos: { x: PITCH_WIDTH / 2, y: PITCH_HEIGHT / 2 },
      vel: { x: 0, y: 0 },
      z: 0,
      vz: 0,
      swerve: 0,
      topspinDip: 0,
      freeKickShieldTimer: 0,
      ownerId: null,
      lastTouchId: null,
      lastTouchTeam: null,
      kickerId: null,
      assistCandidateId: null,
      pickupLockTimer: 0,
      gkHoldTimer: 0,
      isShot: false,
      shotOriginDist: 0,
      indirectOnly: false,
      offsideCandidateIds: [],
      tightOffsideGoalCheck: null,
      lastKickOffsideLineX: PITCH_WIDTH / 2,
      spin: 0,
      trail: [],
      refHit: null,
    },
    netRippleLeft: { intensity: 0, impactY: PITCH_HEIGHT / 2, impactZ: 1.0 },
    netRippleRight: { intensity: 0, impactY: PITCH_HEIGHT / 2, impactZ: 1.0 },
    stats: {
      homeGoals: 0,
      awayGoals: 0,
      homePossessionTicks: 1,
      awayPossessionTicks: 1,
      homeShots: 0,
      awayShots: 0,
      homeShotsOnTarget: 0,
      awayShotsOnTarget: 0,
      homeXG: 0,
      awayXG: 0,
      homePasses: 0,
      awayPasses: 0,
    },
    events: [
      {
        id: 'init',
        minute: 1,
        type: 'WHISTLE',
        textTr: 'Maç başladı! Başlama vuruşuyla mücadele başlıyor.',
        textEn: 'Kick-off! The match is underway.',
      },
    ],
    activeNotification: null,
    refCallout: null,
    activeSubstitution: null,
    subSequence: null,
    offsideLine: null,
    setPiece: null,
    pendingSetPieceChoice: null,
    varReview: null,
    penaltyWatch: null,
    kickoffTeam: 'HOME',
    kickoffTimer: 0.75,
    kickoffBuildUpTimer: 0,
    lastUserPassTarget: null,
    celebrationTimer: 0,
    celebrationPhase: undefined,
    goalBanner: null,
    crowdExcitement: 0.25,
    passTargetId: null,
    tacticalGhostPos: null,
    cameraPos: { x: PITCH_WIDTH / 2, y: PITCH_HEIGHT / 2 },
    soloPracticeMode: false,
  };
}

export function startMatch(state: MatchState) {
  state.phase = 'FIRST_HALF';
  state.playState = 'KICKOFF';
  state.kickoffTeam = 'HOME';
  state.kickoffTimer = 0.75;
  state.paused = false;
  state.soloPracticeMode = false;
  state.addedMinutes = -1;
  state.offsideLine = null;
  state.activeNotification = null;
  state.refCallout = null;
  state.activeSubstitution = null;
  state.subSequence = null;
  state.pendingSetPieceChoice = null;
  state.kickoffBuildUpTimer = 0;
  state.lastUserPassTarget = null;
  state.celebrationPhase = undefined;
  state.ball.pos = { x: PITCH_WIDTH / 2, y: PITCH_HEIGHT / 2 };
  state.ball.vel = { x: 0, y: 0 };
  state.ball.z = 0;
  state.ball.vz = 0;
  state.ball.swerve = 0;
  state.ball.topspinDip = 0;
  state.ball.freeKickShieldTimer = 0;
  state.ball.ownerId = null;
  state.ball.trail = [];
  state.ball.offsideCandidateIds = [];
  state.ball.tightOffsideGoalCheck = null;
  state.ball.shotOriginDist = 0;
  state.ball.indirectOnly = false;
  state.ball.refHit = null;
  state.varReview = null;
  state.penaltyWatch = null;
  state.homeBench = createTeamBench('HOME');
  state.awayBench = createTeamBench('AWAY');
  state.homeSubsUsed = 0;
  state.awaySubsUsed = 0;
  state.maxSubs = 5;
  state.pendingSubs = [];
  resetPlayersForKickoff(state.players, state.homeAttacksRight, 'HOME');
  snapLinesmenToState(state);
  matchAudio.unlock();
  matchAudio.playWhistle('SHORT');
  pushEvent(state, {
    type: 'WHISTLE',
    textTr: 'Hakem ilk düdüğü çaldı, mücadele başladı!',
    textEn: 'The referee blows the whistle and we are underway!',
  });
}

export function startSecondHalf(state: MatchState) {
  state.phase = 'SECOND_HALF';
  state.half = 2;
  state.matchSeconds = 45 * 60;
  state.addedMinutes = -1;
  state.homeAttacksRight = false;
  state.playState = 'KICKOFF';
  state.kickoffTeam = 'AWAY';
  state.kickoffTimer = 0.75;
  state.paused = false;
  state.soloPracticeMode = false;
  state.goalBanner = null;
  state.celebrationPhase = undefined;
  state.setPiece = null;
  state.pendingSetPieceChoice = null;
  state.kickoffBuildUpTimer = 0;
  state.lastUserPassTarget = null;
  state.varReview = null;
  state.penaltyWatch = null;
  state.offsideLine = null;
  state.activeNotification = null;
  state.refCallout = null;
  state.activeSubstitution = null;
  state.subSequence = null;
  state.ball.pos = { x: PITCH_WIDTH / 2, y: PITCH_HEIGHT / 2 };
  state.ball.vel = { x: 0, y: 0 };
  state.ball.z = 0;
  state.ball.vz = 0;
  state.ball.swerve = 0;
  state.ball.topspinDip = 0;
  state.ball.freeKickShieldTimer = 0;
  state.ball.ownerId = null;
  state.ball.trail = [];
  state.ball.offsideCandidateIds = [];
  state.ball.tightOffsideGoalCheck = null;
  state.ball.shotOriginDist = 0;
  state.ball.indirectOnly = false;
  state.ball.refHit = null;
  resetPlayersForKickoff(state.players, state.homeAttacksRight, 'AWAY');
  snapLinesmenToState(state);
  matchAudio.playWhistle('SHORT');
  pushEvent(state, {
    type: 'WHISTLE',
    textTr: 'İkinci yarı başladı! Takımlar saha değiştirdi.',
    textEn: 'Second half underway! Teams have switched ends.',
  });
}

function executeSubstitution(
  state: MatchState,
  team: TeamSide,
  outPlayer: PlayerEntity,
  benchPlayer: BenchPlayer
): boolean {
  if (benchPlayer.used || outPlayer.sentOff || outPlayer.isGK || outPlayer.isUser) return false;
  const usedCount = team === 'HOME' ? state.homeSubsUsed : state.awaySubsUsed;
  if (usedCount >= state.maxSubs) return false;

  const oldId = outPlayer.id;
  const outNumber = outPlayer.number;
  const outSurname = (outPlayer.name.split(' ').pop() || outPlayer.name).toUpperCase();
  const inSurname = (benchPlayer.name.split(' ').pop() || benchPlayer.name).toUpperCase();

  outPlayer.id = benchPlayer.id;
  outPlayer.number = benchPlayer.number;
  outPlayer.name = benchPlayer.name;
  outPlayer.roleLabel = benchPlayer.roleLabel;
  outPlayer.pace = benchPlayer.pace;
  outPlayer.passing = benchPlayer.passing;
  outPlayer.shooting = benchPlayer.shooting;
  outPlayer.defending = benchPlayer.defending;
  outPlayer.skills = { ...benchPlayer.skills };
  outPlayer.stamina = 100;
  outPlayer.yellowCards = 0;
  outPlayer.foulsCommitted = 0;
  outPlayer.wallJumpTimer = 0;
  outPlayer.wallJumpZ = 0;
  outPlayer.wallJumpVz = 0;
  outPlayer.actionCooldown = 0.25;

  if (state.ball.ownerId === oldId) state.ball.ownerId = outPlayer.id;
  if (state.ball.lastTouchId === oldId) state.ball.lastTouchId = outPlayer.id;
  if (state.ball.kickerId === oldId) state.ball.kickerId = outPlayer.id;
  if (state.ball.assistCandidateId === oldId) state.ball.assistCandidateId = outPlayer.id;
  if (state.setPiece?.takerId === oldId) state.setPiece.takerId = outPlayer.id;
  if (state.setPiece?.encroachPlayerId === oldId) state.setPiece.encroachPlayerId = outPlayer.id;

  benchPlayer.used = true;
  if (team === 'HOME') state.homeSubsUsed += 1;
  else state.awaySubsUsed += 1;

  const minute = Math.min(99, Math.max(1, Math.floor(state.matchSeconds / 60) + 1));
  state.activeSubstitution = {
    minute,
    team,
    outNumber,
    outName: outSurname,
    inNumber: benchPlayer.number,
    inName: inSurname,
    timer: 5.5,
  };
  pushEvent(state, {
    type: 'WHISTLE',
    team,
    textTr: `Oyuncu değişikliği (${team === 'HOME' ? 'Aslan SK' : 'Kanarya SK'}): #${outNumber} ${outSurname} çıktı, #${benchPlayer.number} ${inSurname} girdi.`,
    textEn: `Substitution (${team === 'HOME' ? 'Aslan SK' : 'Kanarya SK'}): #${outNumber} ${outSurname} off, #${benchPlayer.number} ${inSurname} on.`,
  });
  return true;
}

function startSubSequenceBatch(
  state: MatchState,
  entries: Array<{ team: TeamSide; outPlayer: PlayerEntity; benchPlayer: BenchPlayer }>
): boolean {
  if (state.subSequence || entries.length === 0) return false;

  const touchlineX = PITCH_WIDTH * 0.5;
  const touchlineY = PITCH_HEIGHT + 1.15;
  const slotOffsets = entries.length === 1 ? [0] : entries.length === 2 ? [-1.55, 1.55] : [-2.25, 0, 2.25];
  const items: SubSequenceItem[] = [];
  const usedTeamCounts: Record<TeamSide, number> = {
    HOME: state.homeSubsUsed,
    AWAY: state.awaySubsUsed,
  };

  for (let i = 0; i < Math.min(3, entries.length); i++) {
    const { team, outPlayer, benchPlayer } = entries[i];
    if (benchPlayer.used || outPlayer.sentOff || outPlayer.isGK || outPlayer.isUser) continue;
    if (usedTeamCounts[team] >= state.maxSubs) continue;
    usedTeamCounts[team] += 1;

    const slotOffsetX = slotOffsets[i] ?? 0;
    const slotX = touchlineX + slotOffsetX;
    const outSurname = (outPlayer.name.split(' ').pop() || outPlayer.name).toUpperCase();
    const inSurname = (benchPlayer.name.split(' ').pop() || benchPlayer.name).toUpperCase();
    items.push({
      team,
      outPlayerId: outPlayer.id,
      outNumber: outPlayer.number,
      outName: outSurname,
      outRoleLabel: outPlayer.roleLabel,
      inBenchId: benchPlayer.id,
      inNumber: benchPlayer.number,
      inName: inSurname,
      inRoleLabel: benchPlayer.roleLabel,
      outStartPos: { x: outPlayer.pos.x, y: outPlayer.pos.y },
      outReturnPos: { x: outPlayer.pos.x, y: outPlayer.pos.y },
      incomingPos: { x: slotX + 0.95, y: touchlineY + 0.35 },
      exitingPos: { x: slotX - 0.75, y: touchlineY },
      slotOffsetX,
      swapped: false,
    });
  }

  if (items.length === 0) return false;
  const first = items[0];
  state.subSequence = {
    team: first.team,
    outPlayerId: first.outPlayerId,
    outNumber: first.outNumber,
    outName: first.outName,
    outRoleLabel: first.outRoleLabel,
    inBenchId: first.inBenchId,
    inNumber: first.inNumber,
    inName: first.inName,
    inRoleLabel: first.inRoleLabel,
    stage: 'BOARD_UP',
    timer: 0,
    touchlineX,
    touchlineY,
    outStartPos: { ...first.outStartPos },
    outReturnPos: { ...first.outReturnPos },
    incomingPos: { ...first.incomingPos },
    exitingPos: { ...first.exitingPos },
    swapped: false,
    resumePlayState: state.playState,
    items,
  };
  return true;
}

function startSubSequence(
  state: MatchState,
  team: TeamSide,
  outPlayer: PlayerEntity,
  benchPlayer: BenchPlayer
): boolean {
  return startSubSequenceBatch(state, [{ team, outPlayer, benchPlayer }]);
}

function stepSubSequence(state: MatchState, dt: number) {
  const sub = state.subSequence;
  if (!sub) return;

  sub.timer += dt;
  const swapTime = 3.6;
  const totalDuration = 6.4;
  const edgeY = sub.touchlineY;
  const activeParticipantIds = new Set<string>();
  for (const item of sub.items) {
    activeParticipantIds.add(item.outPlayerId);
    activeParticipantIds.add(item.inBenchId);
  }

  // Freeze other players calmly while camera zooms toward the touchline substitution
  for (const p of state.players) {
    if (p.sentOff) continue;
    if (activeParticipantIds.has(p.id)) continue;
    p.vel.x = 0;
    p.vel.y = 0;
  }

  // Cycle 4th official LED board cleanly when batching multiple simultaneous subs
  if (sub.items.length > 1) {
    const boardIdx = Math.floor(sub.timer / 1.35) % sub.items.length;
    const shown = sub.items[boardIdx];
    sub.outNumber = shown.outNumber;
    sub.inNumber = shown.inNumber;
    sub.outName = shown.outName;
    sub.inName = shown.inName;
  }

  if (!sub.swapped) {
    sub.stage = 'BOARD_UP';
    const tWalk = clamp(sub.timer / swapTime, 0, 1);
    const ease = tWalk * tWalk * (3 - 2 * tWalk);

    for (const item of sub.items) {
      const outP = getPlayerById(state.players, item.outPlayerId);
      const slotX = sub.touchlineX + item.slotOffsetX;
      const targetX = slotX - 0.75;
      const targetY = edgeY - 0.15;

      if (outP) {
        const dx = targetX - outP.pos.x;
        const dy = targetY - outP.pos.y;
        outP.pos.x = lerp(item.outStartPos.x, targetX, ease);
        outP.pos.y = lerp(item.outStartPos.y, targetY, ease);
        outP.vel.x = dx * 1.8;
        outP.vel.y = dy * 1.8;
        outP.facing = lerpAngle(outP.facing, smoothHeading(dx, dy, Math.PI * 0.5), 10 * dt);
        outP.stridePhase += dt * 7.5;
      }
    }

    if (sub.timer >= swapTime) {
      sub.swapped = true;
      sub.stage = 'SWAP_RUN';
      for (const item of sub.items) {
        item.swapped = true;
        const slotX = sub.touchlineX + item.slotOffsetX;
        item.exitingPos = { x: slotX - 0.75, y: edgeY };
        const outP = getPlayerById(state.players, item.outPlayerId);
        const benchPool = item.team === 'HOME' ? state.homeBench : state.awayBench;
        const benchP = benchPool.find((b) => b.id === item.inBenchId && !b.used);
        if (outP && benchP) {
          outP.pos.x = slotX + 0.95;
          outP.pos.y = edgeY;
          outP.facing = -Math.PI * 0.5;
          executeSubstitution(state, item.team, outP, benchP);
        }
      }
    }
  } else {
    sub.stage = 'SWAP_RUN';
    const tEnter = clamp((sub.timer - swapTime) / Math.max(0.4, totalDuration - swapTime), 0, 1);
    const easeIn = tEnter * tEnter * (3 - 2 * tEnter);
    for (const item of sub.items) {
      const slotX = sub.touchlineX + item.slotOffsetX;
      const inP = getPlayerById(state.players, item.inBenchId) ?? getPlayerById(state.players, item.outPlayerId);
      if (inP) {
        const enterStartX = slotX + 0.95;
        const enterStartY = edgeY;
        const dx = item.outReturnPos.x - inP.pos.x;
        const dy = item.outReturnPos.y - inP.pos.y;
        inP.pos.x = lerp(enterStartX, item.outReturnPos.x, easeIn);
        inP.pos.y = lerp(enterStartY, item.outReturnPos.y, easeIn);
        inP.vel.x = dx * 1.8;
        inP.vel.y = dy * 1.8;
        inP.facing = lerpAngle(inP.facing, smoothHeading(dx, dy, -Math.PI * 0.5), 10 * dt);
        inP.stridePhase += dt * 8.5;
      }
      item.exitingPos = {
        x: slotX - 0.75 - tEnter * 1.3,
        y: edgeY + tEnter * 2.4,
      };
    }
    sub.exitingPos = sub.items[0].exitingPos;
  }

  if (sub.timer >= totalDuration) {
    for (const item of sub.items) {
      const finalP = getPlayerById(state.players, item.inBenchId) ?? getPlayerById(state.players, item.outPlayerId);
      if (finalP) {
        finalP.pos.x = clamp(item.outReturnPos.x, 0.5, PITCH_WIDTH - 0.5);
        finalP.pos.y = clamp(item.outReturnPos.y, 0.5, PITCH_HEIGHT - 0.5);
        finalP.vel.x = 0;
        finalP.vel.y = 0;
      }
    }
    state.subSequence = null;
  }
}

function getSubRoleCompatibility(outRole: string, inRole: string): number {
  if (outRole === inRole) return 0;
  const isDef = (r: string) => r === 'DC' || r === 'DL' || r === 'DR';
  const isMid = (r: string) => r === 'DM' || r === 'CM' || r === 'CAM';
  const isFwd = (r: string) => r === 'LW' || r === 'RW' || r === 'ST';
  if ((isDef(outRole) && isDef(inRole)) || (isMid(outRole) && isMid(inRole)) || (isFwd(outRole) && isFwd(inRole))) {
    return 1;
  }
  return 2;
}

export function requestUserSubstitution(
  state: MatchState,
  outPlayerId: string,
  inBenchId: string
): 'APPLIED' | 'QUEUED' | 'INVALID' {
  const outPlayer = state.players.find(
    (p) => p.id === outPlayerId && p.team === 'HOME' && !p.sentOff && !p.isGK && !p.isUser
  );
  const benchPlayer = state.homeBench.find((b) => b.id === inBenchId && !b.used);
  if (!outPlayer || !benchPlayer) return 'INVALID';

  if (state.phase === 'HALFTIME') {
    if (state.homeSubsUsed >= state.maxSubs) return 'INVALID';
    const applied = executeSubstitution(state, 'HOME', outPlayer, benchPlayer);
    if (!applied) return 'INVALID';
    state.pendingSubs = state.pendingSubs.filter(
      (s) => s.outPlayerId !== outPlayerId && s.inBenchId !== inBenchId
    );
    return 'APPLIED';
  }

  state.pendingSubs = state.pendingSubs.filter(
    (s) => s.outPlayerId !== outPlayerId && s.inBenchId !== inBenchId
  );
  const queuedHomeCount = state.pendingSubs.filter((s) => s.team === 'HOME').length;
  if (state.homeSubsUsed + queuedHomeCount >= state.maxSubs) return 'INVALID';

  state.pendingSubs.push({ team: 'HOME', outPlayerId, inBenchId });
  if (!state.subSequence && (state.playState === 'SET_PIECE' || state.playState === 'KICKOFF')) {
    processPendingSubstitutions(state);
    return 'APPLIED';
  }
  return 'QUEUED';
}

function processPendingSubstitutions(state: MatchState) {
  if (state.pendingSubs.length === 0) return;

  if (state.phase === 'HALFTIME') {
    for (const item of state.pendingSubs) {
      const outP = state.players.find((p) => p.id === item.outPlayerId && p.team === item.team && !p.sentOff && !p.isGK);
      const benchPool = item.team === 'HOME' ? state.homeBench : state.awayBench;
      const inB = benchPool.find((b) => b.id === item.inBenchId && !b.used);
      if (outP && inB) {
        executeSubstitution(state, item.team, outP, inB);
      }
    }
    state.pendingSubs = [];
    return;
  }

  if (state.subSequence) return;
  const batchEntries: Array<{ team: TeamSide; outPlayer: PlayerEntity; benchPlayer: BenchPlayer }> = [];
  const remaining: typeof state.pendingSubs = [];
  const seenOut = new Set<string>();
  const seenBench = new Set<string>();

  for (const item of state.pendingSubs) {
    if (batchEntries.length >= 3) {
      remaining.push(item);
      continue;
    }
    const outP = state.players.find(
      (p) => p.id === item.outPlayerId && p.team === item.team && !p.sentOff && !p.isGK && !p.isUser
    );
    const benchPool = item.team === 'HOME' ? state.homeBench : state.awayBench;
    const inB = benchPool.find((b) => b.id === item.inBenchId && !b.used);
    if (!outP || !inB || seenOut.has(outP.id) || seenBench.has(inB.id)) {
      continue;
    }
    seenOut.add(outP.id);
    seenBench.add(inB.id);
    batchEntries.push({ team: item.team, outPlayer: outP, benchPlayer: inB });
  }

  if (batchEntries.length > 0 && startSubSequenceBatch(state, batchEntries)) {
    state.pendingSubs = remaining;
  }
}

function maybePerformAISubstitutions(state: MatchState) {
  const minute = Math.floor(state.matchSeconds / 60) + 1;
  if (minute < 56 || state.activeSubstitution || state.subSequence) return;

  const batchEntries: Array<{ team: TeamSide; outPlayer: PlayerEntity; benchPlayer: BenchPlayer }> = [];
  const teamsToCheck: TeamSide[] = minute >= 66 ? ['AWAY', 'HOME'] : ['AWAY'];
  for (const team of teamsToCheck) {
    if (batchEntries.length >= 3) break;
    const used = team === 'HOME' ? state.homeSubsUsed : state.awaySubsUsed;
    const pendingForTeam = state.pendingSubs.filter((s) => s.team === team).length;
    if (used + pendingForTeam >= state.maxSubs) continue;

    // Stagger AI subs naturally across 56'..88' while allowing double changes when multiple players tire
    const minTargetUsed = minute >= 83 ? 4 : minute >= 75 ? 3 : minute >= 66 ? 2 : 1;
    if (used >= minTargetUsed && Math.random() > 0.16) continue;

    const maxToPick = Math.min(2, state.maxSubs - used - pendingForTeam, 3 - batchEntries.length);
    const benchPool = (team === 'HOME' ? state.homeBench : state.awayBench).filter((b) => !b.used && b.roleLabel !== 'GK');
    if (benchPool.length === 0) continue;

    const candidates = state.players
      .filter((p) => !p.sentOff && p.team === team && !p.isGK && !p.isUser && (p.stamina < 72 || (p.yellowCards > 0 && minute >= 64)))
      .sort((a, b) => (a.stamina - a.yellowCards * 14) - (b.stamina - b.yellowCards * 14));

    const takenBenchIds = new Set<string>();
    for (const cand of candidates) {
      if (batchEntries.filter((e) => e.team === team).length >= maxToPick) break;
      const availBench = benchPool.filter((b) => !takenBenchIds.has(b.id));
      const sortedBench = [...availBench].sort((a, b) => {
        const ca = getSubRoleCompatibility(cand.roleLabel, a.roleLabel);
        const cb = getSubRoleCompatibility(cand.roleLabel, b.roleLabel);
        if (ca !== cb) return ca - cb;
        return (b.pace + b.passing + b.shooting + b.defending) - (a.pace + a.passing + a.shooting + a.defending);
      });
      const bestForCand = sortedBench[0];
      if (!bestForCand) continue;
      const compat = getSubRoleCompatibility(cand.roleLabel, bestForCand.roleLabel);
      if (compat <= 1) {
        takenBenchIds.add(bestForCand.id);
        batchEntries.push({ team, outPlayer: cand, benchPlayer: bestForCand });
      }
    }
  }

  if (batchEntries.length > 0) {
    startSubSequenceBatch(state, batchEntries);
  }
}

function getPlayerById(players: PlayerEntity[], id: string | null): PlayerEntity | undefined {
  if (!id) return undefined;
  return players.find((p) => p.id === id);
}

function getDynamicAnchor(
  state: MatchState,
  p: PlayerEntity,
  ballPos: Vec2,
  possessionTeam: TeamSide | null,
  homeAttacksRight: boolean,
  players: PlayerEntity[],
  matchSeconds: number
): Vec2 {
  const attacksRight = p.team === 'HOME' ? homeAttacksRight : !homeAttacksRight;
  const dirSign = attacksRight ? 1 : -1;
  const baseX = attacksRight ? p.baseAnchor.x : PITCH_WIDTH - p.baseAnchor.x;
  const baseY = attacksRight ? p.baseAnchor.y : PITCH_HEIGHT - p.baseAnchor.y;

  if (p.isGK) {
    const angleShift = clamp((ballPos.y - PITCH_HEIGHT / 2) * 0.24, -3.5, 3.5);
    const stepOut = clamp(Math.abs(ballPos.x - (attacksRight ? 0 : PITCH_WIDTH)) * 0.06, 1.8, 4.8);
    return {
      x: attacksRight ? stepOut : PITCH_WIDTH - stepOut,
      y: clamp(PITCH_HEIGHT / 2 + angleShift, PITCH_HEIGHT / 2 - 3.6, PITCH_HEIGHT / 2 + 3.6),
    };
  }

  const ballShiftX = ballPos.x - PITCH_WIDTH / 2;
  const ballShiftY = ballPos.y - PITCH_HEIGHT / 2;
  const teamHasBall = possessionTeam === p.team;
  const offsideLine = getOffsideLineX(state, p.team);
  const ballDist = dist(p.pos, ballPos);

  let targetX = baseX;
  let targetY = baseY;

  if (teamHasBall) {
    const ballInWideFinalThird =
      (attacksRight ? ballPos.x > PITCH_WIDTH - 36 : ballPos.x < 36) &&
      Math.abs(ballPos.y - PITCH_HEIGHT * 0.5) > 13.5;

    // IN POSSESSION: Structured triangles, channel runs, byline sprints, box runs for crosses, and realistic offside-shoulder bursts
    if (p.roleLabel === 'DC') {
      targetX = clamp(ballPos.x - dirSign * 22, 12, PITCH_WIDTH - 14);
      targetX = attacksRight ? Math.min(targetX, PITCH_WIDTH * 0.56) : Math.max(targetX, PITCH_WIDTH * 0.44);
      const side = baseY < PITCH_HEIGHT / 2 ? -1 : 1;
      targetY = clamp(PITCH_HEIGHT / 2 + side * 11.5 + ballShiftY * 0.28, 10, PITCH_HEIGHT - 10);
    } else if (p.roleLabel === 'DL' || p.roleLabel === 'DR') {
      const isTopFB = baseY < PITCH_HEIGHT / 2;
      const ballOnMyFlank = (isTopFB && ballPos.y < PITCH_HEIGHT * 0.5) || (!isTopFB && ballPos.y >= PITCH_HEIGHT * 0.5);
      const overlapAdvance = ballOnMyFlank && (ballPos.x - PITCH_WIDTH * 0.5) * dirSign > 6 ? dirSign * 14 : -dirSign * 4;
      targetX = clamp(ballPos.x + overlapAdvance + ballShiftX * 0.16, 15, PITCH_WIDTH - 7.5);
      const side = isTopFB ? -1 : 1;
      targetY = clamp(PITCH_HEIGHT / 2 + side * (PITCH_HEIGHT * 0.42), 4.5, PITCH_HEIGHT - 4.5);
    } else if (p.roleLabel === 'DM' || p.roleLabel === 'CM') {
      const triangleAngle = baseY < PITCH_HEIGHT / 2 ? -1 : 1;
      targetX = clamp(lerp(baseX, ballPos.x - dirSign * 3.5, 0.58) + p.runOffset.x * 0.35, 18, PITCH_WIDTH - 15);
      targetY = clamp(lerp(baseY, ballPos.y + triangleAngle * 12, 0.48) + p.runOffset.y * 0.35, 8, PITCH_HEIGHT - 8);
    } else if (p.roleLabel === 'CAM') {
      if (ballInWideFinalThird) {
        const boxTargetX = attacksRight
          ? Math.min(offsideLine - 1.1, PITCH_WIDTH - 13.0)
          : Math.max(offsideLine + 1.1, 13.0);
        targetX = boxTargetX;
        targetY = PITCH_HEIGHT * 0.5 + (ballPos.y < PITCH_HEIGHT * 0.5 ? 2.5 : -2.5);
      } else {
        targetX = clamp(ballPos.x + dirSign * 16 + p.runOffset.x * 0.45, 24, PITCH_WIDTH - 10);
        const pocketSide = ballPos.y > PITCH_HEIGHT / 2 ? -10 : 10;
        targetY = clamp(lerp(PITCH_HEIGHT / 2 + pocketSide, ballPos.y + pocketSide, 0.35) + p.runOffset.y * 0.4, 9, PITCH_HEIGHT - 9);
      }
    } else if (p.roleLabel === 'LW' || p.roleLabel === 'RW') {
      const isTopWing = baseY < PITCH_HEIGHT / 2;
      const ballOnMySide = (isTopWing && ballPos.y < PITCH_HEIGHT / 2) || (!isTopWing && ballPos.y >= PITCH_HEIGHT / 2);
      if (ballInWideFinalThird && !ballOnMySide) {
        // Opposite winger attacks the back post for incoming aerial cross / cutback!
        const postX = attacksRight
          ? Math.min(offsideLine - 1.0, PITCH_WIDTH - 8.5)
          : Math.max(offsideLine + 1.0, 8.5);
        targetX = postX;
        targetY = PITCH_HEIGHT * 0.5 + (isTopWing ? -4.8 : 4.8);
      } else {
        // Deep byline / channel run ("son çizgi koşusu") when ball is in middle/attacking third
        const slipPush = p.offsideSlipTimer > 0 ? 1.55 : -1.15;
        const wingShoulder = attacksRight ? offsideLine + slipPush : offsideLine - slipPush;
        const bylinePush = (ballPos.x - PITCH_WIDTH * 0.5) * dirSign > 2 ? 24 : 18;
        const naturalAdvance = ballPos.x + dirSign * (ballOnMySide ? bylinePush - 2 : bylinePush + 4) + p.runOffset.x * 0.35;
        targetX = attacksRight
          ? clamp(Math.min(naturalAdvance, wingShoulder), 24, PITCH_WIDTH - 3.6)
          : clamp(Math.max(naturalAdvance, wingShoulder), 3.6, PITCH_WIDTH - 24);
        targetY = isTopWing
          ? ballOnMySide ? 6.2 : 13.5
          : ballOnMySide ? PITCH_HEIGHT - 6.2 : PITCH_HEIGHT - 13.5;
      }
    } else if (p.roleLabel === 'ST') {
      if (ballInWideFinalThird) {
        const crossSpotX = attacksRight
          ? Math.min(offsideLine - 0.9, PITCH_WIDTH - 9.0)
          : Math.max(offsideLine + 0.9, 9.0);
        targetX = crossSpotX;
        targetY = PITCH_HEIGHT * 0.5 + (ballPos.y < PITCH_HEIGHT * 0.5 ? -1.4 : 1.4);
      } else {
        const channelY = PITCH_HEIGHT / 2 + Math.sin(matchSeconds * 0.065 + (p.number % 3)) * 10.5;
        const wantsTimingBurst = ballDist < 42 && (p.runOffset.x * dirSign > 1.6 || p.offsideSlipTimer > 0);
        const earlySlip = p.offsideSlipTimer > 0;
        const marginFromLine = earlySlip ? -1.45 : wantsTimingBurst ? 0.55 : 1.75;

        const shoulderX = attacksRight ? offsideLine - marginFromLine : offsideLine + marginFromLine;
        const safeFloor = attacksRight ? Math.max(ballPos.x + 8, PITCH_WIDTH * 0.54) : Math.min(ballPos.x - 8, PITCH_WIDTH * 0.46);
        targetX = attacksRight
          ? clamp(Math.max(safeFloor, shoulderX), 20, PITCH_WIDTH - 4.2)
          : clamp(Math.min(safeFloor, shoulderX), 4.2, PITCH_WIDTH - 20);
        targetY = clamp(lerp(channelY, PITCH_HEIGHT / 2 - ballShiftY * 0.15, 0.25) + p.runOffset.y * 0.35, 13, PITCH_HEIGHT - 13);
      }
    }

    // Step back onside unless actively making a timing slip run
    if (!p.isUser && p.offsideSlipTimer <= 0) {
      if (p.roleLabel !== 'ST') {
        const safeMargin = 1.05;
        targetX = attacksRight ? Math.min(targetX, offsideLine - safeMargin) : Math.max(targetX, offsideLine + safeMargin);
      } else {
        const currentlyOffside = attacksRight ? p.pos.x > offsideLine + 0.35 : p.pos.x < offsideLine - 0.35;
        if (currentlyOffside) {
          targetX = attacksRight ? offsideLine - 1.4 : offsideLine + 1.4;
        }
      }
    }
  } else {
    // OUT OF POSSESSION: Coherent, compact back-4 line + midfield screen (never collapsing or pulling CBs onto wings)
    const { defendX } = getGoalX(p.team, homeAttacksRight);
    const ballFromDefGoal = Math.abs(ballPos.x - defendX);

    // Find opponent's furthest valid attacking line so defenders never step ahead of dangerous runners
    const oppGoal = getGoalX(p.team === 'HOME' ? 'AWAY' : 'HOME', homeAttacksRight);
    void oppGoal;
    const dangerAttackers = players.filter((o) => !o.sentOff && o.team !== p.team && !o.isGK);
    let furthestOppX = ballPos.x;
    for (const o of dangerAttackers) {
      if (attacksRight ? o.pos.x < furthestOppX : o.pos.x > furthestOppX) {
        furthestOppX = o.pos.x;
      }
    }

    // Logical back-4 line X: steps up higher into midfield when ball is far upfield to enable authentic counter-attacks & balls in behind
    const desiredBackDist = clamp(ballFromDefGoal * 0.62, 9.5, PITCH_WIDTH * 0.475);
    const rawLineX = attacksRight ? defendX + desiredBackDist : defendX - desiredBackDist;
    const ballInOppHalf = ballFromDefGoal > PITCH_WIDTH * 0.54;
    const guardSlack = ballInOppHalf ? 8.5 : 2.2;
    const runnerGuardX = attacksRight ? Math.min(rawLineX, furthestOppX - guardSlack) : Math.max(rawLineX, furthestOppX + guardSlack);
    const defLineX = attacksRight
      ? clamp(runnerGuardX, 9.0, PITCH_WIDTH * 0.495)
      : clamp(runnerGuardX, PITCH_WIDTH * 0.505, PITCH_WIDTH - 9.0);

    const activeShiftX = Math.sin(matchSeconds * 0.28 + p.number * 1.1) * 0.7;
    const activeShiftY = Math.cos(matchSeconds * 0.24 + p.number * 0.9) * 0.7;
    const lateralBallShift = clamp((ballPos.y - PITCH_HEIGHT * 0.5) * 0.36, -12, 12);

    if (p.roleLabel === 'DC') {
      const isTopDC = baseY < PITCH_HEIGHT * 0.5;
      targetX = clamp(defLineX + activeShiftX, 6.5, PITCH_WIDTH - 6.5);
      targetY = clamp(PITCH_HEIGHT * 0.5 + (isTopDC ? -6.2 : 6.2) + lateralBallShift * 0.72 + activeShiftY, 12, PITCH_HEIGHT - 12);
    } else if (p.roleLabel === 'DL' || p.roleLabel === 'DR') {
      const isTopFB = baseY < PITCH_HEIGHT * 0.5;
      const ballOnMySide = (isTopFB && ballPos.y < PITCH_HEIGHT * 0.5) || (!isTopFB && ballPos.y >= PITCH_HEIGHT * 0.5);
      const zoneX = clamp(defLineX + (ballOnMySide ? dirSign * 2.2 : -dirSign * 0.4) + activeShiftX, 7.5, PITCH_WIDTH - 7.5);
      const flankWidth = ballOnMySide ? 21.5 : 15.5;
      const zoneY = clamp(PITCH_HEIGHT * 0.5 + (isTopFB ? -flankWidth : flankWidth) + lateralBallShift * 0.45, 5.5, PITCH_HEIGHT - 5.5);

      // Lock onto opposing winger / wide runner operating on this flank so fullbacks never drift aimlessly
      let flankOpp: PlayerEntity | null = null;
      let bestScore = Infinity;
      for (const o of dangerAttackers) {
        const onMyFlank = isTopFB ? o.pos.y < PITCH_HEIGHT * 0.55 : o.pos.y > PITCH_HEIGHT * 0.45;
        if (!onMyFlank) continue;
        const depthFromDef = (o.pos.x - defendX) * dirSign;
        if (depthFromDef > PITCH_WIDTH * 0.72) continue;
        const isWinger = o.roleLabel === 'LW' || o.roleLabel === 'RW';
        const isWide = isTopFB ? o.pos.y < 20.0 : o.pos.y > PITCH_HEIGHT - 20.0;
        if (!isWinger && !isWide) continue;
        const score = dist(o.pos, { x: zoneX, y: zoneY }) - (isWinger ? 12 : 0);
        if (score < bestScore) {
          bestScore = score;
          flankOpp = o;
        }
      }

      if (flankOpp) {
        const goalSideLeadX = flankOpp.pos.x - dirSign * (ballOnMySide ? 2.4 : 3.4);
        const boundedX = attacksRight
          ? clamp(Math.min(goalSideLeadX, defLineX + 14.5), 6.5, PITCH_WIDTH * 0.62)
          : clamp(Math.max(goalSideLeadX, defLineX - 14.5), PITCH_WIDTH * 0.38, PITCH_WIDTH - 6.5);
        const insideShadeY = clamp(flankOpp.pos.y + (isTopFB ? 1.55 : -1.55), 4.5, PITCH_HEIGHT - 4.5);
        const tuckY = clamp(PITCH_HEIGHT * 0.5 + (isTopFB ? -14.5 : 14.5), 5.5, PITCH_HEIGHT - 5.5);
        const markX = ballOnMySide ? boundedX : lerp(zoneX, boundedX, 0.58);
        const markY = ballOnMySide ? insideShadeY : lerp(insideShadeY, tuckY, 0.36);
        const markBlend = ballOnMySide ? 0.86 : 0.64;
        targetX = lerp(zoneX, markX, markBlend);
        targetY = lerp(zoneY, markY, markBlend);
      } else {
        targetX = zoneX;
        targetY = zoneY;
      }
    } else if (p.roleLabel === 'DM') {
      targetX = clamp(defLineX + dirSign * 9.5 + activeShiftX, 14, PITCH_WIDTH - 14);
      targetY = clamp(PITCH_HEIGHT * 0.5 + lateralBallShift * 0.85 + activeShiftY, 11, PITCH_HEIGHT - 11);
    } else if (p.roleLabel === 'CM' || p.roleLabel === 'CAM') {
      const isTopMid = baseY < PITCH_HEIGHT * 0.5;
      const lineOffset = p.roleLabel === 'CAM' ? 23.0 : 17.0;
      targetX = clamp(defLineX + dirSign * lineOffset + activeShiftX, 16, PITCH_WIDTH - 16);
      targetY = clamp(PITCH_HEIGHT * 0.5 + (isTopMid ? -9.5 : 9.5) + lateralBallShift * 0.65 + activeShiftY, 9, PITCH_HEIGHT - 9);
    } else if (p.roleLabel === 'LW' || p.roleLabel === 'RW') {
      const isTopWing = baseY < PITCH_HEIGHT * 0.5;
      targetX = clamp(defLineX + dirSign * 27.5 + activeShiftX, 20, PITCH_WIDTH - 14);
      targetY = clamp(PITCH_HEIGHT * 0.5 + (isTopWing ? -20.5 : 20.5) + lateralBallShift * 0.5, 6.5, PITCH_HEIGHT - 6.5);
    } else if (p.roleLabel === 'ST') {
      const counterX = attacksRight
        ? clamp(Math.min(offsideLine - 1.1, Math.max(defLineX + 35, ballPos.x + 16)), 20, PITCH_WIDTH - 12)
        : clamp(Math.max(offsideLine + 1.1, Math.min(defLineX - 35, ballPos.x - 16)), 12, PITCH_WIDTH - 20);
      targetX = counterX;
      targetY = clamp(PITCH_HEIGHT / 2 + ballShiftY * 0.25 + p.runOffset.y * 0.35, 18, PITCH_HEIGHT - 18);
    } else {
      targetX = clamp(baseX + ballShiftX * 0.45, 8, PITCH_WIDTH - 8);
      targetY = clamp(lerp(baseY, PITCH_HEIGHT / 2, 0.28) + ballShiftY * 0.45, 6, PITCH_HEIGHT - 6);
    }
  }

  // Spatial separation from nearest teammate so players keep clean passing lanes & never bunch up
  for (const mate of players) {
    if (mate.sentOff || mate.team !== p.team || mate.id === p.id || mate.isGK) continue;
    const dx = targetX - mate.pos.x;
    const dy = targetY - mate.pos.y;
    const d = Math.hypot(dx, dy);
    if (d > 0.01 && d < 6.8) {
      const push = (6.8 - d) * 0.45;
      targetX = clamp(targetX + (dx / d) * push, 4.5, PITCH_WIDTH - 4.5);
      targetY = clamp(targetY + (dy / d) * push, 4, PITCH_HEIGHT - 4);
    }
  }

  return { x: targetX, y: targetY };
}

function isLaneClear(
  from: Vec2,
  to: Vec2,
  players: PlayerEntity[],
  ownTeam: TeamSide,
  widthTol = 2.6,
  ignoreGK = false
): boolean {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 0.5) return true;
  const nx = dx / len;
  const ny = dy / len;

  for (const opp of players) {
    if (opp.sentOff || opp.team === ownTeam) continue;
    if (ignoreGK && opp.isGK) continue;
    const apx = opp.pos.x - from.x;
    const apy = opp.pos.y - from.y;
    const proj = apx * nx + apy * ny;
    if (proj > 1.2 && proj < len - 1.0) {
      const perp = Math.abs(apx * -ny + apy * nx);
      if (perp < widthTol) return false;
    }
  }
  return true;
}

function findBestPassTarget(
  passer: PlayerEntity,
  players: PlayerEntity[],
  aimDir: Vec2 | null,
  homeAttacksRight: boolean,
  forUser: boolean,
  offsideLineX?: number,
  preferLong = false
): PlayerEntity | null {
  const { attackX } = getGoalX(passer.team, homeAttacksRight);
  const attacksRight = attackX > PITCH_WIDTH / 2;
  const dirSign = attacksRight ? 1 : -1;
  const teammates = players.filter((t) => !t.sentOff && t.team === passer.team && t.id !== passer.id);
  const inAttackHalf = (passer.pos.x - PITCH_WIDTH * 0.5) * dirSign > 0;

  let best: PlayerEntity | null = null;
  let bestScore = -Infinity;

  for (const t of teammates) {
    const d = dist(passer.pos, t.pos);
    const minDist = forUser ? 1.6 : 3.5;
    if (d < minDist || d > 72) continue;

    const toMate = normalize(t.pos.x - passer.pos.x, t.pos.y - passer.pos.y);

    if (forUser && aimDir) {
      const alignment = toMate.x * aimDir.x + toMate.y * aimDir.y;
      if (alignment < (preferLong ? 0.15 : 0.28)) continue;
      const distPref = preferLong ? -Math.abs(d - 32) * 0.35 : -Math.abs(d - 14) * 0.42;
      const score = alignment * 56 + distPref + (t.isGK ? -24 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = t;
      }
      continue;
    }

    const forwardDelta = (t.pos.x - passer.pos.x) * dirSign;
    const forwardProgress = forwardDelta * 1.05;
    const backwardPenalty =
      forwardDelta < -1.5 ? forwardDelta * 1.25 - (inAttackHalf ? 14 : 5) : 0;
    const isOffsidePos =
      offsideLineX !== undefined &&
      (attacksRight ? t.pos.x > offsideLineX + 0.3 : t.pos.x < offsideLineX - 0.3);

    let minEnemyDistToTarget = 25;
    let laneBlocked = 0;
    for (const opp of players) {
      if (opp.sentOff || opp.team === passer.team) continue;
      const oppDist = dist(t.pos, opp.pos);
      if (oppDist < minEnemyDistToTarget) minEnemyDistToTarget = oppDist;

      const apx = opp.pos.x - passer.pos.x;
      const apy = opp.pos.y - passer.pos.y;
      const proj = apx * toMate.x + apy * toMate.y;
      if (proj > 1.0 && proj < d - 1.0) {
        const perp = Math.abs(apx * -toMate.y + apy * toMate.x);
        if (perp < 2.75) laneBlocked += proj < 6.5 ? 72 : 48;
      }
    }

    const tightMarkPenalty = minEnemyDistToTarget < 2.4 ? -40 : 0;
    const forwardRunBonus =
      forwardDelta > 3 && minEnemyDistToTarget > 3.2
        ? 15 + (t.vel.x * dirSign > 1.8 ? 14 : 0) + (t.aiRoleState === 'RUN_IN_BEHIND' ? 10 : 0)
        : 0;
    const bylineRunBonus =
      (attackX - t.pos.x) * dirSign < 26 && Math.abs(t.pos.y - PITCH_HEIGHT * 0.5) > 13 && minEnemyDistToTarget > 3.4
        ? 16
        : 0;
    const wingSwitch = Math.abs(t.pos.y - passer.pos.y) > 22 && minEnemyDistToTarget > 6.0 ? (preferLong ? 28 : 14) : 0;
    // Moderate offside penalty so smart passers mostly avoid offsides, yet late timing runs still cause ~3 natural offsides/match
    const offsidePenalty = isOffsidePos ? (t.vel.x * dirSign > 2.2 ? -10 : -24) : 0;
    const isUserCallingLofted = t.isUser && t.callPassTimer > 0 && t.callPassKind === 'LOFTED';
    const isUserCallingGround = t.isUser && t.callPassTimer > 0 && t.callPassKind !== 'LOFTED';
    const callBonus = isUserCallingLofted
      ? 145
      : isUserCallingGround
        ? laneBlocked > 45
          ? 90
          : 132
        : t.isUser
          ? 7
          : 0;
    const gkPenalty = t.isGK ? -38 : 0;
    const distanceSweetSpot = preferLong || isUserCallingLofted ? -Math.abs(d - 34) * 0.35 : -Math.abs(d - 16) * 0.42;
    const effectiveBlock = preferLong || isUserCallingLofted ? laneBlocked * 0.18 : laneBlocked;
    const score =
      forwardProgress +
      backwardPenalty +
      forwardRunBonus +
      bylineRunBonus +
      minEnemyDistToTarget * 1.9 -
      effectiveBlock +
      tightMarkPenalty +
      distanceSweetSpot +
      wingSwitch +
      offsidePenalty +
      callBonus +
      gkPenalty;

    if (score > bestScore) {
      bestScore = score;
      best = t;
    }
  }

  if (!forUser && bestScore < -22) {
    return null;
  }

  return best;
}

function kickBall(
  state: MatchState,
  kicker: PlayerEntity,
  targetPos: Vec2,
  speed: number,
  loftVz: number,
  isShot: boolean,
  swerve = 0,
  topspinDip = 0
) {
  // Record offside candidates unless restarting from throw-in, goal-kick, or corner
  state.ball.offsideCandidateIds = [];
  if (!isShot) {
    state.ball.tightOffsideGoalCheck = null;
  }
  const spKind = state.setPiece?.kind;
  const isThrowIn = state.playState === 'SET_PIECE' && spKind === 'THROW_IN';
  const offsideExempt = state.playState === 'SET_PIECE' && (spKind === 'THROW_IN' || spKind === 'GOAL_KICK' || spKind === 'CORNER');
  if (!offsideExempt) {
    const offsideLine = getOffsideLineX(state, kicker.team);
    state.ball.lastKickOffsideLineX = offsideLine;
    const attacksRight = getGoalX(kicker.team, state.homeAttacksRight).attackX > PITCH_WIDTH * 0.5;
    for (const o of state.players) {
      if (o.sentOff || o.team !== kicker.team || o.id === kicker.id) continue;
      const margin = attacksRight ? o.pos.x - offsideLine : offsideLine - o.pos.x;
      if (margin > 0.28) {
        // Tight offsides (0.28..1.15m) can let play finish & go to VAR if a goal is scored (~42%)
        if (margin < 1.15 && Math.random() < 0.42) {
          state.ball.tightOffsideGoalCheck = {
            isOffside: true,
            lineX: offsideLine,
            attackingTeam: kicker.team,
          };
        } else {
          state.ball.offsideCandidateIds.push(o.id);
        }
      } else if (margin > -0.6 && !isShot) {
        // Very tight onside run that VAR may check if a goal follows (~22%)
        if (Math.random() < 0.22) {
          state.ball.tightOffsideGoalCheck = {
            isOffside: false,
            lineX: offsideLine,
            attackingTeam: kicker.team,
          };
        }
      }
    }
  }

  if (state.playState === 'SET_PIECE' && spKind === 'PENALTY' && state.setPiece) {
    state.penaltyWatch = {
      team: state.setPiece.team,
      spot: { ...state.setPiece.pos },
      infraction: state.setPiece.penaltyInfraction ?? 'NONE',
      timer: 2.35,
      takerId: kicker.id,
    };
  }

  if (spKind !== 'THROW_IN' && spKind !== 'OFFSIDE') {
    state.ball.indirectOnly = false;
  }

  if (isThrowIn) {
    // Launch cleanly inward from outside touchline overhead hand height so it enters play smoothly
    state.ball.pos.x = clamp(state.ball.pos.x, 1.0, PITCH_WIDTH - 1.0);
    state.ball.pos.y = clamp(state.ball.pos.y, -1.0, PITCH_HEIGHT + 1.0);
    state.ball.z = 1.45;
  } else {
    state.ball.z = Math.max(state.ball.z, 0.06);
    if (kicker.isGK && !isShot) {
      const { defendX } = getGoalX(kicker.team, state.homeAttacksRight);
      if (Math.abs(state.ball.pos.x - defendX) < 2.2) {
        state.ball.pos.x = defendX === 0 ? 2.2 : PITCH_WIDTH - 2.2;
      }
    }
  }

  const dir = normalize(targetPos.x - state.ball.pos.x, targetPos.y - state.ball.pos.y);

  state.ball.ownerId = null;
  state.ball.pickupLockTimer = isThrowIn ? 0.24 : 0.16;
  state.ball.gkHoldTimer = 0;
  state.ball.lastTouchId = kicker.id;
  state.ball.kickerId = kicker.id;
  state.ball.lastTouchTeam = kicker.team;
  state.ball.vel.x = dir.x * speed;
  state.ball.vel.y = dir.y * speed;
  state.ball.vz = loftVz;
  state.ball.swerve = swerve;
  state.ball.topspinDip = topspinDip;
  state.ball.freeKickShieldTimer = state.playState === 'SET_PIECE' && spKind === 'FREE_KICK' ? 0.55 : 0;
  if (state.playState === 'SET_PIECE' && state.setPiece?.kind === 'FREE_KICK') {
    const wallIds = getFreeKickWallIds(state, state.setPiece);
    if (wallIds.length > 0) {
      const wallSet = new Set(wallIds);
      for (const o of state.players) {
        if (!o.sentOff && wallSet.has(o.id)) {
          o.wallJumpTimer = 0.56;
          o.wallJumpVz = 3.95;
          o.wallJumpZ = 0.04;
        }
      }
    }
  }
  state.ball.isShot = isShot;
  const { attackX: kickAttackX } = getGoalX(kicker.team, state.homeAttacksRight);
  const kickGoalDist = isShot ? dist(state.ball.pos, { x: kickAttackX, y: PITCH_HEIGHT * 0.5 }) : 0;
  state.ball.shotOriginDist = kickGoalDist;
  state.ball.refHit = null;

  kicker.actionCooldown = isThrowIn ? 1.45 : 0.45;
  kicker.kickAnimTimer = 0.34;
  kicker.touchFlashTimer = 0.25;
  kicker.facing = smoothHeading(dir.x, dir.y, kicker.facing);

  if (!isThrowIn) {
    matchAudio.playKick(clamp((speed - 14) / 22, 0.25, 1));
  }

  if (isShot) {
    kicker.stats.shots += 1;
    const shotDist = dist(kicker.pos, { x: kickAttackX, y: PITCH_HEIGHT / 2 });
    const xg = clamp(0.45 * Math.exp(-shotDist / 19), 0.02, 0.68);
    if (kicker.team === 'HOME') {
      state.stats.homeShots += 1;
      state.stats.homeXG += xg;
    } else {
      state.stats.awayShots += 1;
      state.stats.awayXG += xg;
    }
    state.crowdExcitement = Math.max(state.crowdExcitement, 0.72);
  }
}

export function resolveSetPieceChoice(state: MatchState, userTakesIt: boolean) {
  const choice = state.pendingSetPieceChoice;
  if (!choice) return;
  state.pendingSetPieceChoice = null;
  const chosenTaker = userTakesIt
    ? state.players.find((p) => p.isUser && !p.sentOff)
    : getPlayerById(state.players, choice.teammateId);
  awardSetPiece(
    state,
    choice.kind,
    choice.team,
    choice.pos,
    chosenTaker,
    undefined,
    true,
    choice.foulCeremony
  );
}

function awardSetPiece(
  state: MatchState,
  kind: 'THROW_IN' | 'CORNER' | 'GOAL_KICK' | 'FREE_KICK' | 'PENALTY' | 'OFFSIDE' | 'DROP_BALL',
  team: TeamSide,
  spot: Vec2,
  preferredTaker?: PlayerEntity,
  forcedPenaltyInfraction?: PenaltyInfractionKind,
  skipChoicePrompt = false,
  foulCeremony?: SetPieceFoulCeremony
) {
  let effectiveTeam = team;
  let clampedSpot =
    kind === 'THROW_IN'
      ? {
          x: clamp(spot.x, 1.5, PITCH_WIDTH - 1.5),
          y: spot.y < PITCH_HEIGHT * 0.5 ? -1.35 : PITCH_HEIGHT + 1.35,
        }
      : {
          x: clamp(spot.x, 0.4, PITCH_WIDTH - 0.4),
          y: clamp(spot.y, 0.4, PITCH_HEIGHT - 0.4),
        };

  // FIFA Law 9: if ball hits referee inside a penalty area, dropped ball goes to the defending goalkeeper
  let dropToGK = false;
  if (kind === 'DROP_BALL') {
    if (isInPenaltyBox(state, 'HOME', clampedSpot)) {
      effectiveTeam = 'HOME';
      dropToGK = true;
    } else if (isInPenaltyBox(state, 'AWAY', clampedSpot)) {
      effectiveTeam = 'AWAY';
      dropToGK = true;
    }
    clampedSpot = {
      x: clamp(clampedSpot.x, 2.2, PITCH_WIDTH - 2.2),
      y: clamp(clampedSpot.y, 2.2, PITCH_HEIGHT - 2.2),
    };
  }

  // Only GOAL_KICK and THROW_IN carry live out-roll/toss; CORNER starts placed directly at corner spot!
  const isOutBall = kind === 'GOAL_KICK' || kind === 'THROW_IN';
  if (!isOutBall) {
    state.ball.pos = { ...clampedSpot };
    state.ball.vel = { x: 0, y: 0 };
    state.ball.z = 0;
    state.ball.vz = 0;
  }
  state.ball.swerve = 0;
  state.ball.topspinDip = 0;
  state.ball.freeKickShieldTimer = 0;
  state.ball.ownerId = null;
  state.ball.isShot = false;
  state.ball.gkHoldTimer = 0;
  state.ball.indirectOnly = kind === 'THROW_IN' || kind === 'OFFSIDE';
  state.ball.offsideCandidateIds = [];
  state.ball.tightOffsideGoalCheck = null;
  state.ball.refHit = null;
  state.penaltyWatch = null;

  const user = state.players.find((p) => p.isUser);
  if (
    user &&
    !user.sentOff &&
    (kind === 'FREE_KICK' || kind === 'CORNER' || kind === 'PENALTY' || kind === 'THROW_IN')
  ) {
    user.stamina = Math.min(100, user.stamina + 14);
  }
  const eligible = state.players.filter((p) => !p.sentOff && p.team === effectiveTeam);
  const outfieldNoUser = eligible.filter((p) => !p.isGK && !p.isUser);
  const specPool = outfieldNoUser.length > 0 ? outfieldNoUser : eligible;

  const findSpecialistTeammate = (): PlayerEntity | undefined => {
    if (kind === 'FREE_KICK') {
      const { attackX } = getGoalX(effectiveTeam, state.homeAttacksRight);
      const fkDist = dist(clampedSpot, { x: attackX, y: PITCH_HEIGHT * 0.5 });
      if (fkDist < 38) {
        return specPool.reduce<PlayerEntity | undefined>(
          (best, p) => (!best || p.skills.freeKick > best.skills.freeKick ? p : best),
          undefined
        );
      }
      return specPool.reduce<PlayerEntity | undefined>(
        (best, p) => (!best || dist(p.pos, clampedSpot) < dist(best.pos, clampedSpot) ? p : best),
        undefined
      );
    }
    if (kind === 'CORNER') {
      return specPool.reduce<PlayerEntity | undefined>(
        (best, p) => (!best || p.skills.crossing + p.skills.freeKick > best.skills.crossing + best.skills.freeKick ? p : best),
        undefined
      );
    }
    if (kind === 'PENALTY') {
      return (
        specPool.find((p) => p.roleLabel === 'ST') ??
        specPool.reduce<PlayerEntity | undefined>(
          (best, p) => (!best || p.skills.finishing + p.shooting > best.skills.finishing + best.shooting ? p : best),
          undefined
        )
      );
    }
    if (kind === 'THROW_IN') {
      const flankBack = specPool.find((p) =>
        clampedSpot.y < PITCH_HEIGHT * 0.5 ? p.roleLabel === 'DL' : p.roleLabel === 'DR'
      );
      const closest = specPool.reduce<PlayerEntity | undefined>(
        (best, p) => (!best || dist(p.pos, clampedSpot) < dist(best.pos, clampedSpot) ? p : best),
        undefined
      );
      return flankBack && dist(flankBack.pos, clampedSpot) < 16 && (!closest || dist(flankBack.pos, clampedSpot) < dist(closest.pos, clampedSpot) + 7)
        ? flankBack
        : closest;
    }
    return specPool[0];
  };

  // Pause and ask the user whether they want to take HOME set pieces themselves or leave it to teammate
  if (
    !skipChoicePrompt &&
    effectiveTeam === 'HOME' &&
    user &&
    !user.sentOff &&
    (kind === 'FREE_KICK' || kind === 'CORNER' || kind === 'PENALTY' || kind === 'THROW_IN')
  ) {
    const teammate = findSpecialistTeammate();
    if (teammate && teammate.id !== user.id) {
      state.playState = 'SET_PIECE';
      state.setPiece = null;
      state.pendingSetPieceChoice = {
        kind,
        team: effectiveTeam,
        pos: clampedSpot,
        teammateId: teammate.id,
        teammateName: teammate.name,
        teammateNumber: teammate.number,
        userSkill:
          kind === 'PENALTY'
            ? user.skills.finishing
            : kind === 'CORNER'
              ? user.skills.crossing
              : kind === 'FREE_KICK'
                ? user.skills.freeKick
                : user.passing,
        teammateSkill:
          kind === 'PENALTY'
            ? teammate.skills.finishing
            : kind === 'CORNER'
              ? teammate.skills.crossing
              : kind === 'FREE_KICK'
                ? teammate.skills.freeKick
                : teammate.passing,
        foulCeremony,
      };
      return;
    }
  }

  let taker: PlayerEntity | undefined;
  if (preferredTaker && !preferredTaker.sentOff && preferredTaker.team === effectiveTeam) {
    taker = preferredTaker;
  } else if (kind === 'GOAL_KICK' || (kind === 'DROP_BALL' && dropToGK)) {
    taker = eligible.find((p) => p.isGK) ?? eligible[0];
  } else if (kind === 'DROP_BALL') {
    const outfield = eligible.filter((p) => !p.isGK);
    const pool = outfield.length > 0 ? outfield : eligible;
    taker = pool.reduce<PlayerEntity | undefined>(
      (best, p) => (!best || dist(p.pos, clampedSpot) < dist(best.pos, clampedSpot) ? p : best),
      undefined
    );
  } else if (kind === 'OFFSIDE') {
    taker = specPool.reduce<PlayerEntity | undefined>(
      (best, p) => (!best || dist(p.pos, clampedSpot) < dist(best.pos, clampedSpot) ? p : best),
      undefined
    );
  } else {
    taker = findSpecialistTeammate();
  }

  let penaltyInfraction: PenaltyInfractionKind = 'NONE';
  let encroachPlayerId: string | null = null;
  if (kind === 'PENALTY') {
    if (forcedPenaltyInfraction) {
      penaltyInfraction = forcedPenaltyInfraction;
    } else if (Math.random() < 0.14) {
      const r = Math.random();
      penaltyInfraction = r < 0.55 ? 'GK_ENCROACH' : r < 0.85 ? 'DEF_ENCROACH' : 'ATK_ENCROACH';
    }
    const defTeam: TeamSide = effectiveTeam === 'HOME' ? 'AWAY' : 'HOME';
    if (penaltyInfraction === 'GK_ENCROACH') {
      encroachPlayerId = state.players.find((p) => !p.sentOff && p.team === defTeam && p.isGK)?.id ?? null;
    } else if (penaltyInfraction === 'DEF_ENCROACH') {
      encroachPlayerId =
        state.players.find((p) => !p.sentOff && p.team === defTeam && !p.isGK && (p.roleLabel === 'DC' || p.roleLabel === 'DM'))?.id ?? null;
    } else if (penaltyInfraction === 'ATK_ENCROACH') {
      encroachPlayerId =
        state.players.find((p) => !p.sentOff && p.team === effectiveTeam && !p.isGK && p.id !== taker?.id)?.id ?? null;
    }
  }

  const stageDuration = isOutBall
    ? kind === 'THROW_IN'
      ? 0.9
      : 1.25
    : kind === 'OFFSIDE'
      ? 1.5
      : kind === 'FREE_KICK'
        ? 1.65
        : kind === 'DROP_BALL'
          ? 1.05
          : kind === 'PENALTY'
            ? 1.6
            : kind === 'CORNER'
              ? 1.4
              : 1.1;

  state.playState = 'SET_PIECE';
  state.setPiece = {
    kind,
    team: effectiveTeam,
    pos: clampedSpot,
    takerId: taker?.id ?? null,
    timer: stageDuration,
    waitingKick: false,
    stage: foulCeremony ? 'FOUL_CEREMONY' : isOutBall ? 'OUT_ROLL' : 'APPROACH',
    stageTimer: 0,
    stageDuration,
    penaltyInfraction,
    encroachPlayerId,
    foulCeremony,
    whistleBlown: false,
    settleTimer: 0.25,
  };
  state.setPiece.aimAngle = getSetPieceDefaultAimAngle(state, state.setPiece);
}

function triggerDroppedBall(
  state: MatchState,
  hitPos: Vec2,
  prevTeam: TeamSide | null,
  reason: 'GOAL' | 'POSSESSION' | 'ADVANTAGE'
) {
  const fallbackTeam: TeamSide = prevTeam ?? 'HOME';
  matchAudio.playWhistle('SHORT');
  awardSetPiece(state, 'DROP_BALL', fallbackTeam, hitPos);
  const textTr =
    reason === 'GOAL'
      ? 'Top hakeme çarpıp ağlara gitti! FIFA kuralı gereği hakem atışı.'
      : reason === 'POSSESSION'
        ? 'Top hakeme çarpıp takım değiştirdi — Hakem atışı!'
        : 'Hakeme çarpan top avantaj doğurdu — Hakem atışı!';
  const textEn =
    reason === 'GOAL'
      ? 'Ball struck the referee before entering goal — Dropped ball!'
      : reason === 'POSSESSION'
        ? 'Ball hit the referee and changed possession — Dropped ball!'
        : 'Ball hit the referee creating an advantage — Dropped ball!';
  pushEvent(state, {
    type: 'SET_PIECE',
    team: state.setPiece?.team ?? fallbackTeam,
    textTr,
    textEn,
  });
  setRefCallout(state, 'DROP_BALL', 'HAKEM ATIŞI!', 'DROPPED BALL!', 2.8);
}

function claimBall(state: MatchState, p: PlayerEntity) {
  const ball = state.ball;

  // FIFA Law 9: check if ball struck the center referee and changed possession or created an advantage
  if (ball.refHit && ball.refHit.timer > 0) {
    const hitInfo = ball.refHit;
    if (hitInfo.prevTeam && p.team !== hitInfo.prevTeam) {
      triggerDroppedBall(state, hitInfo.pos, hitInfo.prevTeam, 'POSSESSION');
      return;
    }
    if (hitInfo.prevTeam && p.team === hitInfo.prevTeam) {
      const { attackX } = getGoalX(p.team, state.homeAttacksRight);
      const dirSign = attackX > PITCH_WIDTH * 0.5 ? 1 : -1;
      const forwardGain = (p.pos.x - hitInfo.pos.x) * dirSign;
      const oppGoalDist = dist(p.pos, { x: attackX, y: PITCH_HEIGHT * 0.5 });
      const hitGoalDist = dist(hitInfo.pos, { x: attackX, y: PITCH_HEIGHT * 0.5 });
      if (forwardGain > 4.2 || (oppGoalDist < 26 && oppGoalDist < hitGoalDist - 1.5)) {
        triggerDroppedBall(state, hitInfo.pos, hitInfo.prevTeam, 'ADVANTAGE');
        return;
      }
    }
    ball.refHit = null;
  }

  // Offside violation check
  if (ball.offsideCandidateIds.includes(p.id)) {
    const offsideLineX = ball.lastKickOffsideLineX;
    const flagIndex = offsideLineX >= PITCH_WIDTH * 0.5 ? 1 : 2;
    const ref = state.referees[flagIndex];
    if (ref) {
      ref.flagRaiseTimer = 3.4;
      ref.pos.x = offsideLineX;
      ref.vel.x = 0;
    }
    state.offsideLine = { x: offsideLineX, timer: 3.4 };
    const defendingTeam: TeamSide = p.team === 'HOME' ? 'AWAY' : 'HOME';
    matchAudio.playWhistle('SHORT');
    awardSetPiece(state, 'OFFSIDE', defendingTeam, p.pos);
    pushEvent(state, {
      type: 'OFFSIDE',
      team: p.team,
      textTr: `OFSAYT! ${p.name} ofsayt pozisyonunda yakalandı.`,
      textEn: `OFFSIDE! ${p.name} is caught offside.`,
    });
    setRefCallout(state, 'OFFSIDE', 'OFSAYT!', 'OFFSIDE!', 3.0);
    return;
  }

  ball.offsideCandidateIds = [];
  if (p.id !== ball.kickerId) {
    ball.indirectOnly = false;
  }

  const isBackPass = ball.kickerId !== null && ball.kickerId !== p.id && ball.lastTouchTeam === p.team;

  if (ball.lastTouchTeam === p.team && ball.lastTouchId !== p.id) {
    if (p.team === 'HOME') state.stats.homePasses += 1;
    else state.stats.awayPasses += 1;
    const passer = getPlayerById(state.players, ball.lastTouchId);
    if (passer && !ball.isShot) {
      if (passer.stats.passesCompleted < passer.stats.passesAttempted) {
        passer.stats.passesCompleted += 1;
      }
      const { attackX } = getGoalX(p.team, state.homeAttacksRight);
      if (dist(p.pos, { x: attackX, y: PITCH_HEIGHT / 2 }) < 24) {
        passer.stats.keyPasses += 1;
      }
      if (passer.isUser && p.team === 'HOME') {
        passer.stats.rating = calculateUserRating(passer);
      }
    }
  } else if (ball.lastTouchTeam && ball.lastTouchTeam !== p.team) {
    p.stats.interceptions += 1;
    ball.assistCandidateId = null;
    ball.tightOffsideGoalCheck = null;
  }

  const wasShot = ball.isShot;
  ball.ownerId = p.id;
  ball.lastTouchId = p.id;
  ball.lastTouchTeam = p.team;
  ball.isShot = false;
  p.touchFlashTimer = 0.22;
  p.duelTimer = 0;
  p.aiDecisionTimer = p.isGK ? 1.15 : 0.88 + Math.random() * 0.58;

  // Goalkeeper hand-catch protection inside own box unless back-pass
  if (p.isGK && !isBackPass && isInPenaltyBox(state, p.team, p.pos)) {
    ball.gkHoldTimer = 3.2;
    p.aiDecisionTimer = 2.55;
    if (wasShot) {
      p.savePopTimer = 0.55;
    }
  }
}

function evaluateTackle(
  state: MatchState,
  tackler: PlayerEntity,
  carrier: PlayerEntity,
  isSlide: boolean,
  stationarySteal = false,
  duelDecided = false
) {
  // Enforce true physical contact distance — no phantom fouls or steals from across the grass
  const maxContactDist = isSlide ? 1.65 : 1.50;
  if (!stationarySteal && !duelDecided && dist(tackler.pos, carrier.pos) > maxContactDist) {
    tackler.actionCooldown = 0.65;
    return;
  }

  const carrierSpeedSq = carrier.vel.x * carrier.vel.x + carrier.vel.y * carrier.vel.y;
  const toTackler = normalize(tackler.pos.x - carrier.pos.x, tackler.pos.y - carrier.pos.y);
  const cDir =
    carrierSpeedSq > 0.35
      ? normalize(carrier.vel.x, carrier.vel.y)
      : { x: Math.cos(carrier.facing), y: Math.sin(carrier.facing) };
  const posDot = toTackler.x * cDir.x + toTackler.y * cDir.y;
  const fromBehind = posDot < -0.35;
  const fromFront = posDot > 0.42;

  // Defender behind the carrier cannot cleanly win the ball — only risks a foul or fails!
  if (!stationarySteal && !duelDecided && fromBehind) {
    const behindFoulChance = isSlide ? 0.72 : 0.38;
    if (Math.random() >= behindFoulChance) {
      tackler.actionCooldown = 0.85;
      return;
    }
  }

  const foulChance = stationarySteal || duelDecided
    ? 0
    : isSlide
      ? fromBehind
        ? 0.72
        : 0.25
      : tackler.isUser
        ? fromBehind
          ? 0.38
          : 0.13
        : fromBehind
          ? 0.40
          : 0.14;

  if (Math.random() >= foulChance) {
    // Chance-based 1v1 challenge when defender challenges from the front (~25% carrier beats lunge)
    if (fromFront && !stationarySteal && !duelDecided && !isSlide) {
      const defEdge = clamp((tackler.defending - carrier.pace) * 0.008, -0.14, 0.14);
      const missChance = clamp(0.26 - defEdge + (carrier.skillTimer > 0 ? 0.22 : 0), 0.12, 0.55);
      if (Math.random() < missChance) {
        tackler.actionCooldown = 0.95;
        carrier.duelTimer = 0;
        return;
      }
    }

    if (stationarySteal || duelDecided || !tackler.isUser || Math.random() < 0.82) {
      const knockLoose = !stationarySteal && !isSlide && Math.random() < 0.36;
      if (knockLoose) {
        const pokeDir = normalize(
          tackler.pos.x - carrier.pos.x + (Math.random() - 0.5) * 0.7,
          tackler.pos.y - carrier.pos.y + (Math.random() - 0.5) * 0.7
        );
        const pokeSpot = {
          x: clamp(carrier.pos.x + pokeDir.x * 3.8, 1.5, PITCH_WIDTH - 1.5),
          y: clamp(carrier.pos.y + pokeDir.y * 3.8, 1.5, PITCH_HEIGHT - 1.5),
        };
        kickBall(state, tackler, pokeSpot, 7.5 + Math.random() * 2.5, 0.35, false, 0);
        state.ball.pickupLockTimer = 0.24;
        carrier.actionCooldown = 0.52;
        tackler.actionCooldown = 0.58;
        carrier.duelTimer = 0;
        matchAudio.playTackle();
        return;
      }

      carrier.stats.dispossessions += 1;
      carrier.actionCooldown = 0.9;
      carrier.duelTimer = 0;
      tackler.stats.tacklesWon += 1;
      claimBall(state, tackler);
      matchAudio.playTackle();
      if (tackler.isUser || carrier.isUser) {
        pushEvent(state, {
          type: 'TACKLE',
          team: tackler.team,
          textTr: `${tackler.name} temiz bir müdahaleyle topu kazandı.`,
          textEn: `${tackler.name} wins possession with a clean tackle.`,
        });
      }
    }
    return;
  }

  // Foul committed ONLY on an unsuccessful illegal tackle attempt!
  tackler.foulsCommitted += 1;
  const foulPos = { x: carrier.pos.x, y: carrier.pos.y };
  const { defendX } = getGoalX(tackler.team, state.homeAttacksRight);
  const distFromGoalLine = Math.abs(foulPos.x - defendX);
  const nearBoxLine =
    distFromGoalLine >= 15.2 &&
    distFromGoalLine <= 18.6 &&
    Math.abs(foulPos.y - PITCH_HEIGHT * 0.5) < 21.0;
  const isPenalty = isInPenaltyBox(state, tackler.team, foulPos);
  const penaltySpot = { x: defendX === 0 ? 11 : PITCH_WIDTH - 11, y: PITCH_HEIGHT * 0.5 };

  matchAudio.playWhistle('SHORT');

  // IFAB Law 12 Disciplinary Criteria: genuine DOGSO 1v1 vs SPA vs Serious Foul Play vs Careless
  const distCarrierToGoal = Math.hypot(foulPos.x - defendX, foulPos.y - PITCH_HEIGHT * 0.5);
  const dirToDefGoal = normalize(defendX - foulPos.x, PITCH_HEIGHT * 0.5 - foulPos.y);
  const movingTowardGoal = dot2(cDir, dirToDefGoal) > 0.35;
  const oppGoalXDist = Math.abs(foulPos.x - defendX);
  const coveringDefenders = state.players.filter(
    (d) =>
      !d.sentOff &&
      d.team === tackler.team &&
      !d.isGK &&
      d.id !== tackler.id &&
      Math.abs(d.pos.x - defendX) < oppGoalXDist + 0.6 &&
      Math.abs(d.pos.y - foulPos.y) < 11.5
  );

  // Strict DOGSO: true 1v1 vs keeper (< 30m, 0 covering defenders)
  const isDogso =
    !tackler.isGK &&
    distCarrierToGoal < 30 &&
    Math.abs(foulPos.y - PITCH_HEIGHT * 0.5) < 18 &&
    movingTowardGoal &&
    coveringDefenders.length === 0;

  // SPA: Stopping a Promising Attack
  const isSpa =
    !tackler.isGK &&
    !isDogso &&
    oppGoalXDist < 54 &&
    movingTowardGoal &&
    (fromBehind || isSlide) &&
    (distCarrierToGoal < 30 || coveringDefenders.length <= 2);

  const tacklerSpeed = Math.hypot(tackler.vel.x, tackler.vel.y);
  const isSeriousFoulPlay = isSlide && fromBehind && tacklerSpeed > 8.6 && oppGoalXDist < 60 && Math.random() < 0.12;

  let cardKind: 'NONE' | 'YELLOW' | 'RED' = 'NONE';
  let reasonTr = 'Sert faul';
  let reasonEn = 'Reckless foul';

  if (!tackler.isGK) {
    if (isDogso) {
      if (isPenalty && !fromBehind) {
        // IFAB Double-Jeopardy exception: genuine play attempt inside box -> Yellow Card
        cardKind = tackler.yellowCards >= 1 ? 'RED' : 'YELLOW';
        reasonTr =
          cardKind === 'RED'
            ? `2. sarıdan kırmızı (#${tackler.number}): Ceza sahası son adam müdahalesi`
            : `Sarı kart (#${tackler.number}): Ceza sahasında bariz gol şansı ihlali`;
        reasonEn =
          cardKind === 'RED'
            ? `2nd yellow -> Red (#${tackler.number}): Penalty area DOGSO challenge`
            : `Yellow card (#${tackler.number}): Penalty area DOGSO challenge`;
      } else {
        cardKind = 'RED';
        reasonTr = `Doğrudan kırmızı kart (#${tackler.number}): Kaleciyle karşı karşıya son adam faulü`;
        reasonEn = `Direct red card (#${tackler.number}): 1v1 DOGSO foul`;
      }
    } else if (isSeriousFoulPlay) {
      cardKind = 'RED';
      reasonTr = `Doğrudan kırmızı kart (#${tackler.number}): Arkadan sert ve tehlikeli müdahale`;
      reasonEn = `Direct red card (#${tackler.number}): Serious foul play from behind`;
    } else if (isSpa || (isSlide && fromBehind)) {
      cardKind = tackler.yellowCards >= 1 ? 'RED' : 'YELLOW';
      reasonTr =
        cardKind === 'RED'
          ? `2. sarıdan kırmızı (#${tackler.number}): Umut vadeden atağı kesme`
          : `Sarı kart (#${tackler.number}): Umut vadeden atağı kesme`;
      reasonEn =
        cardKind === 'RED'
          ? `2nd yellow -> Red (#${tackler.number}): Stopping promising attack`
          : `Yellow card (#${tackler.number}): Stopping a promising attack`;
    } else if (tackler.foulsCommitted === 1) {
      if (isSlide && tacklerSpeed > 7.6 && Math.random() < 0.18) {
        cardKind = tackler.yellowCards >= 1 ? 'RED' : 'YELLOW';
        reasonTr = `Sarı kart (#${tackler.number}): Kontrolsüz kayarak müdahale`;
        reasonEn = `Yellow card (#${tackler.number}): Reckless sliding tackle`;
      }
    } else if (tackler.foulsCommitted >= 3 && tackler.yellowCards === 0) {
      cardKind = 'YELLOW';
      reasonTr = `Sarı kart (#${tackler.number}): Sürekli faul ihlali`;
      reasonEn = `Yellow card (#${tackler.number}): Persistent infringement`;
    } else if (tackler.foulsCommitted >= 2) {
      const giveY = isSlide ? Math.random() < 0.32 : Math.random() < 0.16;
      if (giveY) {
        cardKind = tackler.yellowCards >= 1 ? 'RED' : 'YELLOW';
        reasonTr =
          cardKind === 'RED'
            ? `2. sarıdan kırmızı (#${tackler.number}): Tekrarlanan faul`
            : `Sarı kart (#${tackler.number}): Sert faul`;
        reasonEn =
          cardKind === 'RED'
            ? `2nd yellow -> Red (#${tackler.number}): Repeated foul`
            : `Yellow card (#${tackler.number}): Reckless foul`;
      }
    }
  }

  // Borderline penalty-box foul goes to VAR Check (~35% when right on the 16.5m line)
  if (nearBoxLine && Math.random() < 0.35) {
    const insideLine = isPenalty || (distFromGoalLine < 17.2 && Math.random() < 0.55);
    if (cardKind !== 'NONE') {
      tackler.yellowCards += 1;
      if (cardKind === 'RED') {
        tackler.sentOff = true;
        tackler.pos = { x: -80, y: -80 };
        tackler.vel = { x: 0, y: 0 };
      }
    }
    state.ball.ownerId = null;
    state.ball.vel = { x: 0, y: 0 };
    state.playState = 'VAR_REVIEW';
    state.varReview = {
      reason: 'BOX_FOUL_CHECK',
      stage: 'CHECKING',
      timer: 2.1,
      checkingTitleTr: 'VAR KONTROLÜ: Olası Penaltı İnceleniyor',
      checkingTitleEn: 'VAR CHECK: Potential Penalty Review',
      decisionTr: insideLine ? 'VAR KARARI: PENALTI!' : 'VAR KARARI: Çizgi Dışında — Serbest Vuruş',
      decisionEn: insideLine ? 'VAR DECISION: PENALTY AWARDED!' : 'VAR DECISION: Outside Box — Free Kick',
      outcome: insideLine ? 'PENALTY_AWARDED' : 'CONFIRMED',
      team: carrier.team,
      spot: insideLine ? penaltySpot : foulPos,
    };
    pushEvent(state, {
      type: 'VAR',
      team: carrier.team,
      textTr: `VAR incelemesi: Faul ceza sahası içinde mi?${cardKind !== 'NONE' ? ` · ${reasonTr}` : ''}`,
      textEn: `VAR review: Was the foul inside the penalty area?${cardKind !== 'NONE' ? ` · ${reasonEn}` : ''}`,
    });
    if (cardKind === 'RED') {
      setRefCallout(state, 'RED', `KIRMIZI KART #${tackler.number}`, `RED CARD #${tackler.number}`, 3.4);
    } else if (cardKind === 'YELLOW') {
      setRefCallout(state, 'YELLOW', `SARI KART #${tackler.number}`, `YELLOW CARD #${tackler.number}`, 3.2);
    } else {
      setRefCallout(state, 'VAR', 'VAR KONTROLÜ', 'VAR CHECK', 2.8);
    }
    return;
  }

  // Live FOUL_CEREMONY when a yellow or red card is issued (no instant off-pitch teleport!)
  const foulCeremony: SetPieceFoulCeremony | undefined =
    cardKind !== 'NONE'
      ? {
          offenderId: tackler.id,
          card: cardKind,
          reasonTr,
          reasonEn,
          phase: 'REF_JOG',
          phaseTimer: 0,
          cardShown: false,
        }
      : undefined;

  awardSetPiece(
    state,
    isPenalty ? 'PENALTY' : 'FREE_KICK',
    carrier.team,
    isPenalty ? penaltySpot : foulPos,
    carrier,
    undefined,
    false,
    foulCeremony
  );

  if (cardKind === 'NONE') {
    pushEvent(state, {
      type: 'FOUL',
      team: carrier.team,
      textTr: isPenalty ? 'PENALTI! Ceza sahası içinde faul.' : 'Faul, serbest vuruş.',
      textEn: isPenalty ? 'PENALTY! Foul inside the box.' : 'Foul, free kick awarded.',
    });
    if (isPenalty) {
      setRefCallout(state, 'PENALTY', 'PENALTI!', 'PENALTY!', 3.2);
    } else {
      setRefCallout(state, 'FOUL', 'FAUL!', 'FOUL!', 2.4);
    }
  } else {
    setRefCallout(state, 'FOUL', 'FAUL!', 'FOUL!', 1.5);
  }
}

function getSetPieceDefaultAimAngle(
  state: MatchState,
  sp: Pick<NonNullable<MatchState['setPiece']>, 'kind' | 'team' | 'pos'>
): number {
  const { attackX } = getGoalX(sp.team, state.homeAttacksRight);
  const goalCenter = { x: attackX, y: PITCH_HEIGHT * 0.5 };

  if (sp.kind === 'THROW_IN') {
    return sp.pos.y < PITCH_HEIGHT * 0.5 ? Math.PI * 0.5 : -Math.PI * 0.5;
  }
  if (sp.kind === 'GOAL_KICK') {
    return sp.pos.x < PITCH_WIDTH * 0.5 ? 0 : Math.PI;
  }
  if (sp.kind === 'CORNER') {
    const cornerLeft = sp.pos.x < PITCH_WIDTH * 0.5;
    const boxAim = { x: cornerLeft ? 11.2 : PITCH_WIDTH - 11.2, y: PITCH_HEIGHT * 0.5 };
    return smoothHeading(boxAim.x - sp.pos.x, boxAim.y - sp.pos.y, 0);
  }
  if (sp.kind === 'DROP_BALL') {
    return sp.pos.x < PITCH_WIDTH * 0.5 ? 0 : Math.PI;
  }
  const toGoal = normalize(goalCenter.x - sp.pos.x, goalCenter.y - sp.pos.y);
  return smoothHeading(toGoal.x, toGoal.y, 0);
}

function getSetPieceTakerStandPos(
  state: MatchState,
  sp: NonNullable<MatchState['setPiece']>,
  facingHint?: number
): { x: number; y: number; facing: number } {
  const defaultFacing = getSetPieceDefaultAimAngle(state, sp);

  if (sp.kind === 'THROW_IN') {
    return { x: sp.pos.x, y: sp.pos.y, facing: facingHint ?? defaultFacing };
  }

  if (sp.kind === 'DROP_BALL') {
    const x = clamp(sp.pos.x + (sp.pos.x < PITCH_WIDTH * 0.5 ? -1.4 : 1.4), 1.5, PITCH_WIDTH - 1.5);
    const y = sp.pos.y;
    return { x, y, facing: facingHint ?? defaultFacing };
  }

  if (sp.kind === 'GOAL_KICK') {
    const behindSign = sp.pos.x < PITCH_WIDTH * 0.5 ? -1 : 1;
    return {
      x: sp.pos.x + behindSign * 1.45,
      y: sp.pos.y,
      facing: facingHint ?? defaultFacing,
    };
  }

  if (sp.kind === 'CORNER') {
    const cornerLeft = sp.pos.x < PITCH_WIDTH * 0.5;
    const cornerTop = sp.pos.y < PITCH_HEIGHT * 0.5;
    const standX = sp.pos.x + (cornerLeft ? -1.08 : 1.08);
    const standY = sp.pos.y + (cornerTop ? -1.08 : 1.08);
    return { x: standX, y: standY, facing: facingHint ?? defaultFacing };
  }

  // FREE_KICK, PENALTY, OFFSIDE: anchor taker 1.45m BEHIND the ball along defaultFacing so they NEVER slide sideways while aiming!
  const fx = Math.cos(defaultFacing);
  const fy = Math.sin(defaultFacing);
  return {
    x: clamp(sp.pos.x - fx * 1.45, -0.9, PITCH_WIDTH + 0.9),
    y: clamp(sp.pos.y - fy * 1.45, -0.9, PITCH_HEIGHT + 0.9),
    facing: facingHint ?? defaultFacing,
  };
}

function getFreeKickWallIds(
  state: MatchState,
  sp: NonNullable<MatchState['setPiece']>
): string[] {
  if (sp.kind !== 'FREE_KICK' || state.soloPracticeMode) return [];
  const { attackX } = getGoalX(sp.team, state.homeAttacksRight);
  const midY = PITCH_HEIGHT * 0.5;
  const fkGoalDist = dist(sp.pos, { x: attackX, y: midY });
  if (fkGoalDist >= 54) return [];

  const isShootingZone = fkGoalDist < 32 && Math.abs(sp.pos.y - midY) < 22;
  const wallCount = isShootingZone ? 4 : 2;

  const anchorPos = (o: PlayerEntity): Vec2 => {
    const attacksRight = o.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight;
    return {
      x: attacksRight ? o.baseAnchor.x : PITCH_WIDTH - o.baseAnchor.x,
      y: attacksRight ? o.baseAnchor.y : PITCH_HEIGHT - o.baseAnchor.y,
    };
  };

  // Deterministic role & base-anchor ordering so wall slots never flicker frame-to-frame
  return state.players
    .filter((o) => !o.sentOff && o.team !== sp.team && !o.isGK)
    .sort((a, b) => {
      const pri = (r: string) => (r === 'DM' || r === 'CM' || r === 'DC' ? 0 : r === 'CAM' || r === 'ST' ? 1 : 2);
      const pa = pri(a.roleLabel);
      const pb = pri(b.roleLabel);
      if (pa !== pb) return pa - pb;
      return dist(anchorPos(a), sp.pos) - dist(anchorPos(b), sp.pos);
    })
    .slice(0, wallCount)
    .map((o) => o.id);
}

function getSetPieceTargetPos(
  state: MatchState,
  p: PlayerEntity,
  sp: NonNullable<MatchState['setPiece']>,
  fallbackAnchor: Vec2
): Vec2 {
  if (p.id === sp.takerId || p.isGK) return fallbackAnchor;

  const { attackX, defendX } = getGoalX(sp.team, state.homeAttacksRight);
  const dirSign = attackX > PITCH_WIDTH * 0.5 ? 1 : -1;

  if (sp.kind === 'THROW_IN') {
    const topSide = sp.pos.y < PITCH_HEIGHT * 0.5;
    const inwardSign = topSide ? 1 : -1;
    const touchY = topSide ? 0 : PITCH_HEIGHT;
    const staticAnchor = (pl: PlayerEntity): Vec2 => {
      const ar = pl.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight;
      return {
        x: ar ? pl.baseAnchor.x : PITCH_WIDTH - pl.baseAnchor.x,
        y: ar ? pl.baseAnchor.y : PITCH_HEIGHT - pl.baseAnchor.y,
      };
    };

    if (p.team === sp.team) {
      const mates = state.players
        .filter((m) => !m.sentOff && m.team === sp.team && !m.isGK && m.id !== sp.takerId)
        .sort((a, b) => {
          const dd = dist(staticAnchor(a), sp.pos) - dist(staticAnchor(b), sp.pos);
          return Math.abs(dd) > 0.2 ? dd : a.number - b.number;
        });
      const slot = mates.findIndex((m) => m.id === p.id);
      if (slot === 0) {
        return {
          x: clamp(sp.pos.x + dirSign * 9.0, 4, PITCH_WIDTH - 4),
          y: clamp(touchY + inwardSign * 5.6, 4, PITCH_HEIGHT - 4),
        };
      }
      if (slot === 1) {
        return {
          x: clamp(sp.pos.x + dirSign * 2.2, 4, PITCH_WIDTH - 4),
          y: clamp(touchY + inwardSign * 12.2, 4, PITCH_HEIGHT - 4),
        };
      }
      if (slot === 2) {
        return {
          x: clamp(sp.pos.x - dirSign * 8.2, 4, PITCH_WIDTH - 4),
          y: clamp(touchY + inwardSign * 6.8, 4, PITCH_HEIGHT - 4),
        };
      }
      const sa = staticAnchor(p);
      return {
        x: clamp(lerp(sa.x, sp.pos.x, 0.22), 5, PITCH_WIDTH - 5),
        y: clamp(lerp(sa.y, touchY + inwardSign * 18, 0.30), 4, PITCH_HEIGHT - 4),
      };
    } else {
      const opps = state.players
        .filter((o) => !o.sentOff && o.team !== sp.team && !o.isGK)
        .sort((a, b) => {
          const dd = dist(staticAnchor(a), sp.pos) - dist(staticAnchor(b), sp.pos);
          return Math.abs(dd) > 0.2 ? dd : a.number - b.number;
        });
      const slot = opps.findIndex((o) => o.id === p.id);
      if (slot === 0) {
        return {
          x: clamp(sp.pos.x + dirSign * 7.2, 4, PITCH_WIDTH - 4),
          y: clamp(touchY + inwardSign * 6.8, 4, PITCH_HEIGHT - 4),
        };
      }
      if (slot === 1) {
        return {
          x: clamp(sp.pos.x + dirSign * 1.4, 4, PITCH_WIDTH - 4),
          y: clamp(touchY + inwardSign * 13.4, 4, PITCH_HEIGHT - 4),
        };
      }
      if (slot === 2) {
        return {
          x: clamp(sp.pos.x - dirSign * 7.0, 4, PITCH_WIDTH - 4),
          y: clamp(touchY + inwardSign * 8.0, 4, PITCH_HEIGHT - 4),
        };
      }
      const sa = staticAnchor(p);
      return {
        x: clamp(lerp(sa.x, sp.pos.x, 0.14), 5, PITCH_WIDTH - 5),
        y: clamp(sa.y, 4, PITCH_HEIGHT - 4),
      };
    }
  }

  if (sp.kind === 'CORNER') {
    const cornerX = sp.pos.x < PITCH_WIDTH * 0.5 ? 0 : PITCH_WIDTH;
    const intoPitchSign = cornerX === 0 ? 1 : -1;
    const fromTop = sp.pos.y < PITCH_HEIGHT * 0.5;
    const fromTopSign = fromTop ? -1 : 1;
    const midY = PITCH_HEIGHT * 0.5;
    const oppGoal = { x: cornerX, y: midY };

    const atkRolePri = (r: string) =>
      r === 'ST' || r === 'DC' ? 0 : r === 'CAM' || r === 'CM' ? 1 : r === 'LW' || r === 'RW' ? 2 : 3;
    const attackers = state.players
      .filter((m) => !m.sentOff && m.team === sp.team && !m.isGK && m.id !== sp.takerId)
      .sort((a, b) => {
        const pa = atkRolePri(a.roleLabel);
        const pb = atkRolePri(b.roleLabel);
        return pa !== pb ? pa - pb : a.number - b.number;
      });
    const cornerAtkSpots: Vec2[] = [
      // 6 dangerous, cleanly separated box/D-arc targets + 1 short wing + 2 midfield rest-defense covers
      { x: cornerX + intoPitchSign * 6.8, y: midY + fromTopSign * 3.8 },
      { x: cornerX + intoPitchSign * 11.2, y: midY - fromTopSign * 0.4 },
      { x: cornerX + intoPitchSign * 8.2, y: midY - fromTopSign * 4.8 },
      { x: cornerX + intoPitchSign * 13.8, y: midY + fromTopSign * 4.6 },
      { x: cornerX + intoPitchSign * 14.8, y: midY - fromTopSign * 6.2 },
      { x: cornerX + intoPitchSign * 19.8, y: midY + fromTopSign * 1.6 },
      { x: cornerX + intoPitchSign * 10.5, y: fromTop ? 8.5 : PITCH_HEIGHT - 8.5 },
      { x: clamp(PITCH_WIDTH * 0.5 - intoPitchSign * 3.5, 16, PITCH_WIDTH - 16), y: PITCH_HEIGHT * 0.28 },
      { x: clamp(PITCH_WIDTH * 0.5 - intoPitchSign * 3.5, 16, PITCH_WIDTH - 16), y: PITCH_HEIGHT * 0.72 },
    ];

    if (p.team === sp.team) {
      const idx = attackers.findIndex((m) => m.id === p.id);
      if (idx >= 0 && idx < cornerAtkSpots.length) {
        return {
          x: clamp(cornerAtkSpots[idx].x, 2, PITCH_WIDTH - 2),
          y: clamp(cornerAtkSpots[idx].y, 4, PITCH_HEIGHT - 4),
        };
      }
      return {
        x: clamp(PITCH_WIDTH * 0.5 - intoPitchSign * (8 + (idx % 3) * 5), 14, PITCH_WIDTH - 14),
        y: clamp(14 + ((idx * 17) % (PITCH_HEIGHT - 28)), 8, PITCH_HEIGHT - 8),
      };
    } else {
      const defRolePri = (r: string) =>
        r === 'DC' ? 0 : r === 'DM' || r === 'DL' || r === 'DR' ? 1 : r === 'CM' || r === 'CAM' ? 2 : 3;
      const defenders = state.players
        .filter((o) => !o.sentOff && o.team !== sp.team && !o.isGK)
        .sort((a, b) => {
          const pa = defRolePri(a.roleLabel);
          const pb = defRolePri(b.roleLabel);
          return pa !== pb ? pa - pb : a.number - b.number;
        });
      const idx = defenders.findIndex((o) => o.id === p.id);
      // Slot 0 guards the near post zonally; Slots 1..6 perform strict goal-side man-to-man marking on dangerous attackers 0..5
      if (idx === 0) {
        return {
          x: clamp(cornerX + intoPitchSign * 3.8, 2, PITCH_WIDTH - 2),
          y: clamp(midY + fromTopSign * 4.1, 4, PITCH_HEIGHT - 4),
        };
      }
      if (idx >= 1 && idx <= 6) {
        const markTarget = cornerAtkSpots[idx - 1];
        const toGoal = normalize(oppGoal.x - markTarget.x, oppGoal.y - markTarget.y);
        return {
          x: clamp(markTarget.x + toGoal.x * 1.55, 2.2, PITCH_WIDTH - 2.2),
          y: clamp(markTarget.y + toGoal.y * 1.55, 4, PITCH_HEIGHT - 4),
        };
      }
      if (idx === 7) {
        return {
          x: clamp(cornerX + intoPitchSign * 22.0, 10, PITCH_WIDTH - 10),
          y: clamp(fromTop ? 15.0 : PITCH_HEIGHT - 15.0, 5, PITCH_HEIGHT - 5),
        };
      }
      return {
        x: clamp(PITCH_WIDTH * 0.5 + intoPitchSign * 5.0, 16, PITCH_WIDTH - 16),
        y: clamp(idx === 8 ? PITCH_HEIGHT * 0.36 : PITCH_HEIGHT * 0.64, 6, PITCH_HEIGHT - 6),
      };
    }
  }

  if (sp.kind === 'FREE_KICK') {
    const oppGoal = { x: attackX, y: PITCH_HEIGHT * 0.5 };
    const fkGoalDist = dist(sp.pos, oppGoal);
    const midY = PITCH_HEIGHT * 0.5;
    const attacksRight = attackX > PITCH_WIDTH * 0.5;
    const fromTop = sp.pos.y < midY;
    const inwardSignY = fromTop ? 1 : -1;

    if (fkGoalDist < 84) {
      const offsideLine = getOffsideLineX(state, sp.team);

      // Build attacker roles/slots first so defenders can mark every box runner 1-for-1 goal-side
      const atkPool = state.players.filter((m) => !m.sentOff && m.team === sp.team && !m.isGK && m.id !== sp.takerId);
      const restDefenders =
        fkGoalDist >= 24
          ? atkPool
              .filter((m) => m.roleLabel === 'DL' || m.roleLabel === 'DR' || m.roleLabel === 'DC')
              .sort((a, b) => a.number - b.number)
              .slice(0, 2)
          : [];
      const shortDuo =
        fkGoalDist >= 24
          ? atkPool
              .filter((m) => !restDefenders.some((r) => r.id === m.id) && (m.roleLabel === 'DM' || m.roleLabel === 'CM'))
              .sort((a, b) => a.number - b.number)
              .slice(0, fkGoalDist >= 52 ? 2 : 1)
          : [];
      const boxAttackers = atkPool
        .filter((m) => !restDefenders.some((r) => r.id === m.id) && !shortDuo.some((s) => s.id === m.id))
        .sort((a, b) => {
          const pri = (r: string) => (r === 'ST' ? 0 : r === 'CAM' || r === 'LW' || r === 'RW' ? 1 : 2);
          const pa = pri(a.roleLabel);
          const pb = pri(b.roleLabel);
          return pa !== pb ? pa - pb : a.number - b.number;
        });

      const baseLineDist = fkGoalDist < 25 ? 16.2 : fkGoalDist < 54 ? 14.5 : 21.5;
      const boxSlotsRaw: Vec2[] =
        fkGoalDist < 25
          ? [
              { x: attackX - dirSign * 16.2, y: midY - 5.2 },
              { x: attackX - dirSign * 16.2, y: midY + 5.2 },
              { x: attackX - dirSign * 18.8, y: midY },
              { x: attackX - dirSign * 21.0, y: midY - 10.2 },
              { x: attackX - dirSign * 21.0, y: midY + 10.2 },
              { x: attackX - dirSign * 24.5, y: midY },
            ]
          : [
              // Wide, half-space, central, and D-arc lanes separated by 6-7m so attackers never clump
              { x: attackX - dirSign * (baseLineDist - 1.2), y: midY + (fromTop ? -12.5 : 12.5) },
              { x: attackX - dirSign * (baseLineDist + 0.6), y: midY + (fromTop ? -5.8 : 5.8) },
              { x: attackX - dirSign * (baseLineDist + 1.4), y: midY + (fromTop ? 0.8 : -0.8) },
              { x: attackX - dirSign * (baseLineDist + 0.8), y: midY + (fromTop ? 7.6 : -7.6) },
              { x: attackX - dirSign * (baseLineDist + 2.4), y: midY + (fromTop ? 14.2 : -14.2) },
              { x: attackX - dirSign * (baseLineDist + 6.4), y: midY },
              { x: attackX - dirSign * (baseLineDist + 7.2), y: midY + (fromTop ? -8.5 : 8.5) },
            ];

      const resolvedBoxAtkSpots: Vec2[] = boxSlotsRaw.map((raw) => {
        const safeX = attacksRight ? Math.min(raw.x, offsideLine - 1.15) : Math.max(raw.x, offsideLine + 1.15);
        return {
          x: clamp(safeX, 3, PITCH_WIDTH - 3),
          y: clamp(raw.y, 4.5, PITCH_HEIGHT - 4.5),
        };
      });

      if (p.team === sp.team) {
        const restIdx = restDefenders.findIndex((m) => m.id === p.id);
        if (restIdx >= 0) {
          const restX =
            fkGoalDist < 54
              ? clamp(PITCH_WIDTH * 0.5 - dirSign * 7.5, 16, PITCH_WIDTH - 16)
              : clamp(lerp(sp.pos.x, defendX, 0.36), 14, PITCH_WIDTH - 14);
          return {
            x: restX,
            y: restIdx === 0 ? PITCH_HEIGHT * 0.32 : PITCH_HEIGHT * 0.68,
          };
        }
        const shortIdx = shortDuo.findIndex((m) => m.id === p.id);
        if (shortIdx >= 0) {
          return shortIdx === 0
            ? {
                x: clamp(sp.pos.x - dirSign * 1.8, 6, PITCH_WIDTH - 6),
                y: clamp(sp.pos.y + inwardSignY * 8.2, 6, PITCH_HEIGHT - 6),
              }
            : {
                x: clamp(sp.pos.x - dirSign * 4.8, 6, PITCH_WIDTH - 6),
                y: clamp(sp.pos.y + inwardSignY * 15.5, 8, PITCH_HEIGHT - 8),
              };
        }
        const atkIdx = boxAttackers.findIndex((m) => m.id === p.id);
        if (atkIdx >= 0 && atkIdx < resolvedBoxAtkSpots.length) {
          return resolvedBoxAtkSpots[atkIdx];
        }
        return fallbackAnchor;
      }

      // Defending team positioning: wall + goal-side man-to-man marking + compact D-arc/midfield screen
      const wallIds = fkGoalDist < 58 ? getFreeKickWallIds(state, sp) : [];
      const wallIdx = wallIds.indexOf(p.id);
      if (wallIdx >= 0) {
        const wallCount = wallIds.length;
        const nearPostSide = sp.pos.y <= midY ? -1 : 1;
        const wallAimPoint = fkGoalDist < 38 ? { x: attackX, y: midY + nearPostSide * 2.05 } : oppGoal;
        const toWallTarget = normalize(wallAimPoint.x - sp.pos.x, wallAimPoint.y - sp.pos.y);
        const perp = { x: -toWallTarget.y, y: toWallTarget.x };
        const lateralOffset = (wallIdx - (wallCount - 1) * 0.5) * 0.88;
        return {
          x: clamp(sp.pos.x + toWallTarget.x * 9.35 + perp.x * lateralOffset, 2, PITCH_WIDTH - 2),
          y: clamp(sp.pos.y + toWallTarget.y * 9.35 + perp.y * lateralOffset, 2, PITCH_HEIGHT - 2),
        };
      }

      const wallSet = new Set(wallIds);
      const defPri = (r: string) =>
        r === 'DC' ? 0 : r === 'DM' || r === 'DL' || r === 'DR' ? 1 : r === 'CM' || r === 'CAM' ? 2 : 3;
      const nonWallDefenders = state.players
        .filter((o) => !o.sentOff && o.team !== sp.team && !o.isGK && !wallSet.has(o.id))
        .sort((a, b) => {
          const pa = defPri(a.roleLabel);
          const pb = defPri(b.roleLabel);
          return pa !== pb ? pa - pb : a.number - b.number;
        });
      const defIdx = nonWallDefenders.findIndex((o) => o.id === p.id);
      if (defIdx >= 0) {
        const numBoxMarks = Math.min(boxAttackers.length, resolvedBoxAtkSpots.length);
        if (defIdx < numBoxMarks) {
          // Strict goal-side man-to-man mark on this attacker's assigned slot
          const atkSpot = resolvedBoxAtkSpots[defIdx];
          const toGoal = normalize(oppGoal.x - atkSpot.x, oppGoal.y - atkSpot.y);
          return {
            x: clamp(atkSpot.x + toGoal.x * 1.65, 2.5, PITCH_WIDTH - 2.5),
            y: clamp(atkSpot.y + toGoal.y * 1.65, 4.5, PITCH_HEIGHT - 4.5),
          };
        }
        // Extra defenders hold a compact midfield / D-arc screen between ball and defensive line (never drifting to corners)
        const extraIdx = defIdx - numBoxMarks;
        const screenX = clamp(lerp(attackX - dirSign * baseLineDist, sp.pos.x, 0.38), 10, PITCH_WIDTH - 10);
        const screenYs = [midY, midY - 11.5, midY + 11.5, midY - 21.0, midY + 21.0];
        return {
          x: screenX,
          y: clamp(screenYs[extraIdx % screenYs.length], 6, PITCH_HEIGHT - 6),
        };
      }
      return fallbackAnchor;
    }

    // Very deep own-half free kick (>= 84m from opp goal): crisp nearby passing lanes & compact opponent block
    if (p.team === sp.team) {
      const staticAnchor = (pl: PlayerEntity): Vec2 => {
        const ar = pl.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight;
        return {
          x: ar ? pl.baseAnchor.x : PITCH_WIDTH - pl.baseAnchor.x,
          y: ar ? pl.baseAnchor.y : PITCH_HEIGHT - pl.baseAnchor.y,
        };
      };
      const mates = state.players
        .filter((m) => !m.sentOff && m.team === sp.team && !m.isGK && m.id !== sp.takerId)
        .sort((a, b) => dist(staticAnchor(a), sp.pos) - dist(staticAnchor(b), sp.pos));
      const idx = mates.findIndex((m) => m.id === p.id);
      if (idx === 0) {
        return {
          x: clamp(sp.pos.x + dirSign * 4.5, 6, PITCH_WIDTH - 6),
          y: clamp(sp.pos.y + inwardSignY * 9.5, 5, PITCH_HEIGHT - 5),
        };
      }
      if (idx === 1) {
        return {
          x: clamp(sp.pos.x - dirSign * 2.5, 6, PITCH_WIDTH - 6),
          y: clamp(sp.pos.y - inwardSignY * 9.5, 5, PITCH_HEIGHT - 5),
        };
      }
      if (idx === 2) {
        return {
          x: clamp(sp.pos.x + dirSign * 14.0, 8, PITCH_WIDTH - 8),
          y: clamp(sp.pos.y + inwardSignY * 5.0, 5, PITCH_HEIGHT - 5),
        };
      }
      return fallbackAnchor;
    } else {
      return {
        x: clamp(lerp(fallbackAnchor.x, sp.pos.x + dirSign * 18, 0.25), 8, PITCH_WIDTH - 8),
        y: clamp(fallbackAnchor.y, 6, PITCH_HEIGHT - 6),
      };
    }
  }

  if (sp.kind === 'PENALTY') {
    const midY = PITCH_HEIGHT * 0.5;
    const spotRight = sp.pos.x > PITCH_WIDTH * 0.5;
    const boxEdgeX = spotRight ? PITCH_WIDTH - 17.3 : 17.3;

    if (p.team === sp.team) {
      // Attacking team's attackers wait right along the 18-yard penalty box line (strictly outside the 9.15m arc)
      const atkWaiting = state.players
        .filter((m) => !m.sentOff && m.team === sp.team && !m.isGK && m.id !== sp.takerId)
        .sort((a, b) => {
          const pri = (r: string) => (r === 'ST' || r === 'CAM' || r === 'LW' || r === 'RW' ? 0 : 1);
          return pri(a.roleLabel) - pri(b.roleLabel);
        });
      const idx = atkWaiting.findIndex((m) => m.id === p.id);
      const atkSpots: Vec2[] = [
        { x: boxEdgeX, y: midY - 7.4 },
        { x: boxEdgeX, y: midY + 7.4 },
        { x: boxEdgeX, y: midY - 11.2 },
        { x: boxEdgeX, y: midY + 11.2 },
        { x: boxEdgeX - dirSign * 3.8, y: midY - 4.5 },
        { x: boxEdgeX - dirSign * 3.8, y: midY + 4.5 },
      ];
      if (idx >= 0 && idx < atkSpots.length) {
        return atkSpots[idx];
      }
      return {
        x: clamp(PITCH_WIDTH * 0.5 - dirSign * 8, 22, PITCH_WIDTH - 22),
        y: idx % 2 === 0 ? midY - 10 : midY + 10,
      };
    } else {
      // Defending team's defenders + at least 2 midfielders wait right along the 18-yard penalty box line
      const defWaiting = state.players
        .filter((o) => !o.sentOff && o.team !== sp.team && !o.isGK)
        .sort((a, b) => {
          const pri = (r: string) =>
            r === 'DC' || r === 'DL' || r === 'DR' ? 0 : r === 'DM' || r === 'CM' ? 1 : 2;
          return pri(a.roleLabel) - pri(b.roleLabel);
        });
      const idx = defWaiting.findIndex((o) => o.id === p.id);
      const defSpots: Vec2[] = [
        { x: boxEdgeX, y: midY - 9.2 },
        { x: boxEdgeX, y: midY + 9.2 },
        { x: boxEdgeX, y: midY - 13.0 },
        { x: boxEdgeX, y: midY + 13.0 },
        { x: boxEdgeX, y: midY - 15.8 },
        { x: boxEdgeX, y: midY + 15.8 },
        { x: boxEdgeX - dirSign * 3.2, y: midY - 7.8 },
        { x: boxEdgeX - dirSign * 3.2, y: midY + 7.8 },
      ];
      if (idx >= 0 && idx < defSpots.length) {
        return defSpots[idx];
      }
      return {
        x: clamp(PITCH_WIDTH * 0.5, 22, PITCH_WIDTH - 22),
        y: idx % 2 === 0 ? midY - 12 : midY + 12,
      };
    }
  }

  if (sp.kind === 'GOAL_KICK') {
    const gkOwnRight = sp.pos.x > PITCH_WIDTH * 0.5;
    const gkOwnX = gkOwnRight ? PITCH_WIDTH : 0;
    const gkOutDir = gkOwnRight ? -1 : 1; // direction moving out of GK's own penalty box into midfield
    const midY = PITCH_HEIGHT * 0.5;

    if (p.team === sp.team) {
      if (p.roleLabel === 'DC') {
        const dcs = state.players.filter((m) => !m.sentOff && m.team === sp.team && m.roleLabel === 'DC');
        const idx = dcs.findIndex((m) => m.id === p.id);
        return {
          x: clamp(gkOwnX + gkOutDir * 14.5, 8, PITCH_WIDTH - 8),
          y: idx === 0 ? PITCH_HEIGHT * 0.30 : PITCH_HEIGHT * 0.70,
        };
      }
      if (p.roleLabel === 'DL' || p.roleLabel === 'DR') {
        return {
          x: clamp(gkOwnX + gkOutDir * 27.0, 10, PITCH_WIDTH - 10),
          y: p.roleLabel === 'DL' ? 8.0 : PITCH_HEIGHT - 8.0,
        };
      }
      if (p.roleLabel === 'DM') {
        return {
          x: clamp(gkOwnX + gkOutDir * 33.5, 16, PITCH_WIDTH - 16),
          y: midY,
        };
      }
      if (p.roleLabel === 'CM' || p.roleLabel === 'CAM') {
        const isCam = p.roleLabel === 'CAM';
        return {
          x: clamp(PITCH_WIDTH * 0.5 - gkOutDir * (isCam ? 2.5 : 13.0), 18, PITCH_WIDTH - 18),
          y: isCam ? midY - 6.0 : midY + 9.5,
        };
      }
      if (p.roleLabel === 'LW' || p.roleLabel === 'RW') {
        const isTop = p.roleLabel === 'LW';
        return {
          x: clamp(PITCH_WIDTH * 0.5 + gkOutDir * 4.5, 22, PITCH_WIDTH - 22),
          y: isTop ? 12.5 : PITCH_HEIGHT - 12.5,
        };
      }
      if (p.roleLabel === 'ST') {
        return {
          x: clamp(PITCH_WIDTH * 0.5 + gkOutDir * 12.5, 24, PITCH_WIDTH - 24),
          y: midY + 2.5,
        };
      }
    } else {
      // Defending team: realistic compact midfield block & top-of-box press (NEVER camped inside opponent box)
      if (p.roleLabel === 'ST') {
        return {
          x: clamp(gkOwnX + gkOutDir * 21.5, 18, PITCH_WIDTH - 18),
          y: midY,
        };
      }
      if (p.roleLabel === 'LW' || p.roleLabel === 'RW') {
        return {
          x: clamp(gkOwnX + gkOutDir * 26.5, 20, PITCH_WIDTH - 20),
          y: p.roleLabel === 'LW' ? 16.5 : PITCH_HEIGHT - 16.5,
        };
      }
      if (p.roleLabel === 'CAM' || p.roleLabel === 'CM' || p.roleLabel === 'DM') {
        const xOff = p.roleLabel === 'CAM' ? -16.5 : p.roleLabel === 'CM' ? -5.0 : 5.5;
        const yOff = p.roleLabel === 'CAM' ? -7.5 : p.roleLabel === 'CM' ? 8.5 : 0;
        return {
          x: clamp(PITCH_WIDTH * 0.5 + gkOutDir * xOff, 24, PITCH_WIDTH - 24),
          y: midY + yOff,
        };
      }
      if (p.roleLabel === 'DL' || p.roleLabel === 'DR') {
        return {
          x: clamp(PITCH_WIDTH * 0.5 + gkOutDir * 16.5, 22, PITCH_WIDTH - 22),
          y: p.roleLabel === 'DL' ? 14.5 : PITCH_HEIGHT - 14.5,
        };
      }
      if (p.roleLabel === 'DC') {
        const dcs = state.players.filter((m) => !m.sentOff && m.team !== sp.team && m.roleLabel === 'DC');
        const idx = dcs.findIndex((m) => m.id === p.id);
        return {
          x: clamp(PITCH_WIDTH * 0.5 + gkOutDir * 24.5, 20, PITCH_WIDTH - 20),
          y: idx === 0 ? PITCH_HEIGHT * 0.36 : PITCH_HEIGHT * 0.64,
        };
      }
    }
  }

  return fallbackAnchor;
}

function areSetPiecePlayersPositioned(
  state: MatchState,
  sp: NonNullable<MatchState['setPiece']>
): boolean {
  if (
    sp.kind !== 'FREE_KICK' &&
    sp.kind !== 'CORNER' &&
    sp.kind !== 'PENALTY' &&
    sp.kind !== 'GOAL_KICK' &&
    sp.kind !== 'THROW_IN'
  ) {
    return true;
  }
  for (const p of state.players) {
    if (p.sentOff || p.id === sp.takerId || p.isUser) continue;
    if (state.soloPracticeMode && !p.isGK) continue;
    if (p.isGK) {
      if (sp.kind === 'PENALTY' && p.team !== sp.team) {
        const { defendX } = getGoalX(p.team, state.homeAttacksRight);
        const lineX = defendX === 0 ? 0.35 : PITCH_WIDTH - 0.35;
        if (dist(p.pos, { x: lineX, y: PITCH_HEIGHT * 0.5 }) > 1.4) return false;
      }
      continue;
    }
    const baseAnchor = getDynamicAnchor(
      state,
      p,
      sp.pos,
      sp.team,
      state.homeAttacksRight,
      state.players,
      state.matchSeconds
    );
    const spTarget = enforceSetPieceDistance(state, p, getSetPieceTargetPos(state, p, sp, baseAnchor));
    if (dist(p.pos, spTarget) > 1.85) {
      return false;
    }
  }
  return true;
}

function enforceSetPieceDistance(state: MatchState, p: PlayerEntity, target: Vec2): Vec2 {
  const sp = state.setPiece;
  if (!sp || p.id === sp.takerId || p.id === state.ball.ownerId) return target;
  const kicker = getPlayerById(state.players, sp.takerId ?? state.ball.ownerId);
  if (!kicker || p.id === kicker.id) return target;

  if (sp.kind === 'GOAL_KICK') {
    // Opponents (and the user player) cannot enter the active penalty box until the goal kick is taken
    if (p.team !== sp.team || p.isUser) {
      const { defendX } = getGoalX(sp.team, state.homeAttacksRight);
      const boxMarginX = 17.3;
      const boxMarginY = 20.95;
      const midY = PITCH_HEIGHT * 0.5;
      const inBoxX = defendX === 0 ? target.x < boxMarginX : target.x > PITCH_WIDTH - boxMarginX;
      const inBoxY = Math.abs(target.y - midY) < boxMarginY;
      if (inBoxX && inBoxY) {
        const frontX = defendX === 0 ? boxMarginX : PITCH_WIDTH - boxMarginX;
        const distToFront = Math.abs(target.x - frontX);
        const sideY = target.y < midY ? midY - boxMarginY : midY + boxMarginY;
        const distToSide = Math.abs(target.y - sideY);
        if (distToFront <= distToSide + 1.5) {
          return { x: frontX, y: target.y };
        }
        return { x: target.x, y: clamp(sideY, 1.5, PITCH_HEIGHT - 1.5) };
      }
    }
    return target;
  }

  if (sp.kind === 'PENALTY') {
    const defendingTeam: TeamSide = kicker.team === 'HOME' ? 'AWAY' : 'HOME';
    const { defendX } = getGoalX(defendingTeam, state.homeAttacksRight);
    const isEncroacher = sp.waitingKick && sp.encroachPlayerId === p.id;
    if (p.isGK && p.team === defendingTeam) {
      const lineX = defendX === 0 ? 0.35 : PITCH_WIDTH - 0.35;
      const encroachX = defendX === 0 ? 2.45 : PITCH_WIDTH - 2.45;
      return { x: isEncroacher && sp.penaltyInfraction === 'GK_ENCROACH' ? encroachX : lineX, y: PITCH_HEIGHT * 0.5 };
    }
    if (isEncroacher && (sp.penaltyInfraction === 'DEF_ENCROACH' || sp.penaltyInfraction === 'ATK_ENCROACH')) {
      return {
        x: sp.pos.x > PITCH_WIDTH * 0.5 ? PITCH_WIDTH - 14.8 : 14.8,
        y: clamp(target.y, PITCH_HEIGHT * 0.5 - 12, PITCH_HEIGHT * 0.5 + 12),
      };
    }
    const spotRight = sp.pos.x > PITCH_WIDTH * 0.5;
    let clampedX = spotRight ? Math.min(target.x, PITCH_WIDTH - 17.2) : Math.max(target.x, 17.2);
    let clampedY = target.y;
    const dSpot = Math.hypot(clampedX - sp.pos.x, clampedY - sp.pos.y);
    if (dSpot < 9.55) {
      const away = dSpot > 0.01 ? { x: (clampedX - sp.pos.x) / dSpot, y: (clampedY - sp.pos.y) / dSpot } : { x: spotRight ? -1 : 1, y: 0 };
      clampedX = sp.pos.x + away.x * 9.55;
      clampedY = sp.pos.y + away.y * 9.55;
      clampedX = spotRight ? Math.min(clampedX, PITCH_WIDTH - 17.2) : Math.max(clampedX, 17.2);
    }
    return { x: clampedX, y: clamp(clampedY, 1.5, PITCH_HEIGHT - 1.5) };
  }

  if (sp.kind === 'DROP_BALL') {
    const dx = target.x - sp.pos.x;
    const dy = target.y - sp.pos.y;
    const d = Math.hypot(dx, dy);
    if (d < 4.2) {
      const dir = d > 0.01 ? { x: dx / d, y: dy / d } : { x: 1, y: 0 };
      return {
        x: clamp(sp.pos.x + dir.x * 4.2, 1.5, PITCH_WIDTH - 1.5),
        y: clamp(sp.pos.y + dir.y * 4.2, 1.5, PITCH_HEIGHT - 1.5),
      };
    }
    return target;
  }

  if (p.team === kicker.team) return target;
  const minDist = sp.kind === 'THROW_IN' ? 3.8 : 9.45;
  const dx = target.x - sp.pos.x;
  const dy = target.y - sp.pos.y;
  const d = Math.hypot(dx, dy);
  if (d < minDist) {
    const fallbackX = sp.pos.x < PITCH_WIDTH * 0.5 ? 1 : -1;
    const fallbackY = sp.pos.y < PITCH_HEIGHT * 0.5 ? 1 : -1;
    const dir = d > 0.01 ? { x: dx / d, y: dy / d } : normalize(fallbackX * 0.5, fallbackY);
    return {
      x: clamp(sp.pos.x + dir.x * minDist, 1.2, PITCH_WIDTH - 1.2),
      y: clamp(sp.pos.y + dir.y * minDist, 1.5, PITCH_HEIGHT - 1.5),
    };
  }
  return target;
}

function getInwardCornerSwerve(cornerPos: Vec2, targetPos: Vec2, mag: number): number {
  const cx = PITCH_WIDTH * 0.5 - cornerPos.x;
  const cy = PITCH_HEIGHT * 0.5 - cornerPos.y;
  const dx = targetPos.x - cornerPos.x;
  const dy = targetPos.y - cornerPos.y;
  // Positive swerve bends velocity counter-clockwise (dvx = -vy*s, dvy = +vx*s);
  // bend strictly toward pitch center so corner trajectory NEVER exits goal line or touchline.
  const cross = dx * cy - dy * cx;
  const inwardSign = cross >= 0 ? 1 : -1;
  return inwardSign * Math.abs(mag);
}

export function stepMatchSimulation(state: MatchState, dtRaw: number, input: InputState) {
  if (state.paused || state.phase === 'PRE_MATCH' || state.phase === 'HALFTIME' || state.phase === 'FULL_TIME') {
    return;
  }

  const dt = Math.min(dtRaw, 0.05);
  state.crowdExcitement = Math.max(0.2, state.crowdExcitement - dt * 0.15);
  state.netRippleLeft.intensity = Math.max(0, state.netRippleLeft.intensity - dt * 1.15);
  state.netRippleRight.intensity = Math.max(0, state.netRippleRight.intensity - dt * 1.15);
  state.kickoffBuildUpTimer = Math.max(0, state.kickoffBuildUpTimer - dt);
  if (state.lastUserPassTarget) {
    state.lastUserPassTarget.timer -= dt;
    if (state.lastUserPassTarget.timer <= 0) {
      state.lastUserPassTarget = null;
    }
  }

  if (state.offsideLine) {
    state.offsideLine.timer -= dt;
    if (state.offsideLine.timer <= 0) state.offsideLine = null;
  }
  if (state.activeNotification) {
    state.activeNotification.timer -= dt;
    if (state.activeNotification.timer <= 0) state.activeNotification = null;
  }
  if (state.refCallout) {
    state.refCallout.timer -= dt;
    if (state.refCallout.timer <= 0) state.refCallout = null;
  }
  if (state.activeSubstitution) {
    state.activeSubstitution.timer -= dt;
    if (state.activeSubstitution.timer <= 0) state.activeSubstitution = null;
  }

  // Keep pitch alive & fluid while user selects set-piece taker (no frozen statues or mid-air ball freeze)
  if (state.pendingSetPieceChoice) {
    const choice = state.pendingSetPieceChoice;
    input.passQueued = false;
    input.throughQueued = false;
    input.passReleaseQueued = false;
    input.throughReleaseQueued = false;
    input.skillQueued = false;
    input.slideQueued = false;
    input.shootReleaseQueued = false;
    input.chipReleaseQueued = false;
    input.chargeAction = 'NONE';
    input.chargePower = 0;
    input.shootHeld = false;
    input.shootPower = 0;
    input.firstTouchAction = 'NONE';
    input.firstTouchPower = 0;
    input.firstTouchTimer = 0;

    for (const t of state.ball.trail) {
      t.alpha -= dt * 3.2;
    }
    state.ball.trail = state.ball.trail.filter((t) => t.alpha > 0.02);

    const ball = state.ball;
    const bSpd = Math.hypot(ball.vel.x, ball.vel.y);
    if (bSpd > 0.05 || ball.z > 0.02 || ball.vz !== 0) {
      if (ball.z > 0 || ball.vz !== 0) {
        ball.vz -= 12.5 * dt;
        ball.z += ball.vz * dt;
        if (ball.z <= 0) {
          ball.z = 0;
          ball.vz = ball.vz < -1.5 ? -ball.vz * 0.5 : 0;
          ball.vel.x *= 0.82;
          ball.vel.y *= 0.82;
        }
      } else {
        const drag = (2.4 + bSpd * 0.35) * dt;
        const nSpd = Math.max(0, bSpd - drag);
        if (bSpd > 0.001) {
          ball.vel.x = (ball.vel.x / bSpd) * nSpd;
          ball.vel.y = (ball.vel.y / bSpd) * nSpd;
        }
      }
      ball.pos.x = clamp(ball.pos.x + ball.vel.x * dt, -6.5, PITCH_WIDTH + 6.5);
      ball.pos.y = clamp(ball.pos.y + ball.vel.y * dt, -3.5, PITCH_HEIGHT + 3.5);
      ball.spin += bSpd * dt * 0.55;
    }

    const previewSp: NonNullable<MatchState['setPiece']> = {
      kind: choice.kind,
      team: choice.team,
      pos: choice.pos,
      takerId: null,
      timer: 0,
      waitingKick: false,
      stage: 'APPROACH',
      stageTimer: 0,
      stageDuration: 1,
    };
    const centerRef = state.referees.find((r) => r.kind === 'CENTER');
    for (const p of state.players) {
      if (p.sentOff) continue;
      p.stamina = Math.min(100, p.stamina + (p.isUser ? 26.0 : 12.0) * dt);
      if (choice.foulCeremony?.offenderId === p.id) {
        p.vel.x *= 0.8;
        p.vel.y *= 0.8;
        if (centerRef) {
          p.facing = lerpAngle(
            p.facing,
            smoothHeading(centerRef.pos.x - p.pos.x, centerRef.pos.y - p.pos.y, p.facing),
            8 * dt
          );
        }
        continue;
      }
      if (p.isGK) {
        const { defendX } = getGoalX(p.team, state.homeAttacksRight);
        const gkSpot = { x: defendX === 0 ? 2.1 : PITCH_WIDTH - 2.1, y: PITCH_HEIGHT * 0.5 };
        const dGk = dist(p.pos, gkSpot);
        if (dGk > 0.3) {
          const dir = normalize(gkSpot.x - p.pos.x, gkSpot.y - p.pos.y);
          p.vel.x = lerp(p.vel.x, dir.x * Math.min(5.2, dGk * 3.0), 8 * dt);
          p.vel.y = lerp(p.vel.y, dir.y * Math.min(5.2, dGk * 3.0), 8 * dt);
          p.pos.x += p.vel.x * dt;
          p.pos.y += p.vel.y * dt;
          p.stridePhase += Math.hypot(p.vel.x, p.vel.y) * dt * 2.0;
        } else {
          p.vel.x *= 0.82;
          p.vel.y *= 0.82;
        }
        p.facing = lerpAngle(p.facing, smoothHeading(choice.pos.x - p.pos.x, choice.pos.y - p.pos.y, p.facing), 8 * dt);
      } else {
        const baseAnchor = getDynamicAnchor(
          state,
          p,
          choice.pos,
          choice.team,
          state.homeAttacksRight,
          state.players,
          state.matchSeconds
        );
        const spTarget = enforceSetPieceDistance(state, p, getSetPieceTargetPos(state, p, previewSp, baseAnchor));
        const d = dist(p.pos, spTarget);
        if (d > 0.55) {
          const dir = normalize(spTarget.x - p.pos.x, spTarget.y - p.pos.y);
          const spd = clamp(d * 2.6, 1.8, 5.4);
          p.vel.x = lerp(p.vel.x, dir.x * spd, 7 * dt);
          p.vel.y = lerp(p.vel.y, dir.y * spd, 7 * dt);
          p.pos.x += p.vel.x * dt;
          p.pos.y += p.vel.y * dt;
          const actSpd = Math.hypot(p.vel.x, p.vel.y);
          if (actSpd > 0.3) {
            p.facing = lerpAngle(p.facing, smoothHeading(p.vel.x, p.vel.y, p.facing), 8 * dt);
            p.stridePhase += actSpd * dt * 2.0;
          }
        } else {
          p.vel.x *= 0.82;
          p.vel.y *= 0.82;
          p.facing = lerpAngle(p.facing, smoothHeading(choice.pos.x - p.pos.x, choice.pos.y - p.pos.y, p.facing), 7 * dt);
        }
      }
    }
    updateReferees(state, dt);
    updateCamera(state, dt);
    return;
  }

  // VAR Review State Machine (Offside Goals, Penalty Encroachment Retakes, Box Fouls)
  if (state.playState === 'VAR_REVIEW' && state.varReview) {
    state.matchSeconds += dt;
    const vr = state.varReview;
    vr.timer -= dt;
    if (vr.offsideLineX !== undefined) {
      state.offsideLine = { x: vr.offsideLineX, timer: Math.max(0.2, vr.timer + 0.4) };
    }
    updateReferees(state, dt);
    updateCamera(state, dt);

    if (vr.stage === 'CHECKING' && vr.timer <= 0) {
      vr.stage = 'DECISION';
      vr.timer = 1.75;
      matchAudio.playWhistle('SHORT');
      pushEvent(state, {
        type: 'VAR',
        team: vr.team,
        textTr: vr.decisionTr,
        textEn: vr.decisionEn,
      });
      setRefCallout(
        state,
        vr.outcome === 'PENALTY_AWARDED' ? 'PENALTY' : 'VAR',
        vr.outcome === 'OVERTURNED' ? 'VAR: İPTAL!' : vr.outcome === 'RETAKE' ? 'VAR: TEKRAR!' : vr.outcome === 'PENALTY_AWARDED' ? 'VAR: PENALTI!' : 'VAR: GOL!',
        vr.outcome === 'OVERTURNED' ? 'VAR: NO GOAL!' : vr.outcome === 'RETAKE' ? 'VAR: RETAKE!' : vr.outcome === 'PENALTY_AWARDED' ? 'VAR: PENALTY!' : 'VAR: GOAL!',
        2.6
      );
    } else if (vr.stage === 'DECISION' && vr.timer <= 0) {
      const review = vr;
      state.varReview = null;
      if (review.reason === 'OFFSIDE_GOAL') {
        if (review.outcome === 'OVERTURNED') {
          if (review.team === 'HOME') state.stats.homeGoals = Math.max(0, state.stats.homeGoals - 1);
          else state.stats.awayGoals = Math.max(0, state.stats.awayGoals - 1);
          const sc = getPlayerById(state.players, review.scorerId ?? null);
          if (sc && !review.isOwnGoal) {
            sc.stats.goals = Math.max(0, sc.stats.goals - 1);
          }
          const ast = getPlayerById(state.players, review.assisterId ?? null);
          if (ast && ast.id !== sc?.id) {
            ast.stats.assists = Math.max(0, ast.stats.assists - 1);
          }
          state.goalBanner = null;
          const defTeam: TeamSide = review.team === 'HOME' ? 'AWAY' : 'HOME';
          awardSetPiece(state, 'OFFSIDE', defTeam, review.spot);
        } else {
          // Goal confirmed -> quick celebration finish then smooth reset
          state.playState = 'GOAL_CELEBRATION';
          state.celebrationTimer = 3.2;
          state.celebrationPhase = 'CELEBRATE';
          matchAudio.playGoalRoar();
        }
      } else if (review.reason === 'PENALTY_GK_ENCROACH' || review.reason === 'PENALTY_BOX_ENCROACH') {
        awardSetPiece(state, 'PENALTY', review.team, review.spot, undefined, 'NONE');
      } else if (review.reason === 'BOX_FOUL_CHECK') {
        awardSetPiece(
          state,
          review.outcome === 'PENALTY_AWARDED' ? 'PENALTY' : 'FREE_KICK',
          review.team,
          review.spot
        );
      }
    }
    return;
  }

  // Goal Celebration: Phase 1 (~3.7s) style-specific celebration while conceding team immediately jogs back;
  // Phase 2 (~1.9s) smooth accelerated glide back into kickoff formation before kickoff whistle
  if (state.playState === 'GOAL_CELEBRATION') {
    state.matchSeconds += dt;
    state.celebrationTimer -= dt;
    const isResetPhase = state.celebrationTimer <= 1.9;
    state.celebrationPhase = isResetPhase ? 'RESETTING' : 'CELEBRATE';
    const concedingTeam: TeamSide = state.goalBanner?.team === 'HOME' ? 'AWAY' : 'HOME';
    const scoringTeam: TeamSide = concedingTeam === 'HOME' ? 'AWAY' : 'HOME';
    const style = state.goalBanner?.celebrationStyle ?? 'CORNER_MOB';

    if (!isResetPhase) {
      stepBallPhysics(state, dt * 0.7);
    } else {
      state.ball.trail = [];
      const centerPos = { x: PITCH_WIDTH * 0.5, y: PITCH_HEIGHT * 0.5 };
      const bDist = dist(state.ball.pos, centerPos);
      const bSpeed = Math.min(34, Math.max(12, bDist / Math.max(0.25, state.celebrationTimer)));
      if (bDist > 0.25) {
        const bDir = normalize(centerPos.x - state.ball.pos.x, centerPos.y - state.ball.pos.y);
        state.ball.pos.x += bDir.x * Math.min(bDist, bSpeed * dt);
        state.ball.pos.y += bDir.y * Math.min(bDist, bSpeed * dt);
        state.ball.z = Math.max(0, state.ball.z - 6 * dt);
        state.ball.vel = { x: bDir.x * bSpeed, y: bDir.y * bSpeed };
      } else {
        state.ball.pos = centerPos;
        state.ball.vel = { x: 0, y: 0 };
        state.ball.z = 0;
        state.ball.vz = 0;
      }
    }

    const scorer = getPlayerById(state.players, state.goalBanner?.scorerId ?? null);
    const celebrators = scorer
      ? state.players
          .filter((m) => !m.sentOff && m.team === scoringTeam && !m.isGK && m.id !== scorer.id)
          .sort((a, b) => dist(a.pos, scorer.pos) - dist(b.pos, scorer.pos))
          .slice(0, 4)
      : [];
    const celebratorIds = new Set(celebrators.map((c) => c.id));
    const elapsedInPhase = Math.max(0, 5.6 - state.celebrationTimer);

    for (const p of state.players) {
      if (p.sentOff) continue;

      const kickoffSpot = getKickoffTargetPos(p, state.players, state.homeAttacksRight, concedingTeam);

      if (isResetPhase) {
        const dKick = dist(p.pos, kickoffSpot);
        if (dKick > 0.12) {
          const toSpot = normalize(kickoffSpot.x - p.pos.x, kickoffSpot.y - p.pos.y);
          const accelSpeed = clamp(dKick / Math.max(0.28, state.celebrationTimer * 0.72), 10.5, 29.5);
          p.vel.x = lerp(p.vel.x, toSpot.x * accelSpeed, 14 * dt);
          p.vel.y = lerp(p.vel.y, toSpot.y * accelSpeed, 14 * dt);
          p.pos.x += p.vel.x * dt;
          p.pos.y += p.vel.y * dt;
          p.facing = lerpAngle(p.facing, smoothHeading(toSpot.x, toSpot.y, p.facing), 12 * dt);
          p.stridePhase += Math.hypot(p.vel.x, p.vel.y) * dt * 2.1;
        } else {
          p.pos.x = kickoffSpot.x;
          p.pos.y = kickoffSpot.y;
          p.vel.x = 0;
          p.vel.y = 0;
          const teamAttacksRight = p.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight;
          p.facing = lerpAngle(p.facing, teamAttacksRight ? 0 : Math.PI, 12 * dt);
        }
        continue;
      }

      // Phase 1: Conceding team immediately jogs back to kickoff positions while scoring team celebrates!
      if (p.team === concedingTeam) {
        const dKick = dist(p.pos, kickoffSpot);
        if (dKick > 0.45) {
          const toSpot = normalize(kickoffSpot.x - p.pos.x, kickoffSpot.y - p.pos.y);
          const jogSpeed = dKick > 22 ? 6.2 : 5.0;
          p.vel.x = lerp(p.vel.x, toSpot.x * jogSpeed, 7 * dt);
          p.vel.y = lerp(p.vel.y, toSpot.y * jogSpeed, 7 * dt);
          p.pos.x += p.vel.x * dt;
          p.pos.y += p.vel.y * dt;
          p.facing = lerpAngle(p.facing, smoothHeading(toSpot.x, toSpot.y, p.facing), 9 * dt);
          p.stridePhase += Math.hypot(p.vel.x, p.vel.y) * dt * 2.0;
        } else {
          p.vel.x *= 0.72;
          p.vel.y *= 0.72;
          const teamAttacksRight = p.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight;
          p.facing = lerpAngle(p.facing, teamAttacksRight ? 0 : Math.PI, 8 * dt);
        }
        continue;
      }

      if (p.isGK || !scorer || scorer.sentOff) continue;

      if (p.id === scorer.id) {
        const cornerY = scorer.pos.y < PITCH_HEIGHT * 0.5 ? 3.5 : PITCH_HEIGHT - 3.5;
        const cornerX = clamp(scorer.pos.x + (scorer.pos.x > PITCH_WIDTH * 0.5 ? -5.0 : 5.0), 6, PITCH_WIDTH - 6);
        let targetSpot = { x: cornerX, y: cornerY };
        let runSpd = 5.8;
        if (style === 'KNEE_SLIDE') {
          const slideX = clamp(scorer.pos.x + (scorer.pos.x > PITCH_WIDTH * 0.5 ? -4.2 : 4.2), 5, PITCH_WIDTH - 5);
          const slideY = clamp(scorer.pos.y + (scorer.pos.y < PITCH_HEIGHT * 0.5 ? -3.0 : 3.0), 4, PITCH_HEIGHT - 4);
          targetSpot = { x: slideX, y: slideY };
          runSpd = elapsedInPhase < 1.2 ? 6.8 : elapsedInPhase < 2.2 ? 4.4 : 0.4;
        } else if (style === 'AIRPLANE') {
          const sway = Math.sin(elapsedInPhase * 3.8) * 3.2;
          targetSpot = {
            x: clamp(cornerX, 8, PITCH_WIDTH - 8),
            y: clamp(scorer.pos.y + sway + (scorer.pos.y < PITCH_HEIGHT * 0.5 ? -2.2 : 2.2), 4, PITCH_HEIGHT - 4),
          };
          runSpd = 6.2;
        } else if (style === 'SPIN_JUMP') {
          targetSpot = {
            x: clamp(scorer.pos.x + (scorer.pos.x > PITCH_WIDTH * 0.5 ? -3.6 : 3.6), 7, PITCH_WIDTH - 7),
            y: clamp(scorer.pos.y, 6, PITCH_HEIGHT - 6),
          };
          runSpd = 4.6;
        }
        const d = dist(p.pos, targetSpot);
        if (d > 1.0 && runSpd > 0.6) {
          const dir = normalize(targetSpot.x - p.pos.x, targetSpot.y - p.pos.y);
          p.vel.x = lerp(p.vel.x, dir.x * runSpd, 7 * dt);
          p.vel.y = lerp(p.vel.y, dir.y * runSpd, 7 * dt);
          p.pos.x += p.vel.x * dt;
          p.pos.y += p.vel.y * dt;
          p.facing = lerpAngle(p.facing, smoothHeading(dir.x, dir.y, p.facing), 9 * dt);
          p.stridePhase += Math.hypot(p.vel.x, p.vel.y) * dt * 2.2;
        } else {
          p.vel.x *= 0.82;
          p.vel.y *= 0.82;
        }
      } else if (celebratorIds.has(p.id)) {
        const d = dist(p.pos, scorer.pos);
        if (d > 2.2) {
          const dir = normalize(scorer.pos.x - p.pos.x, scorer.pos.y - p.pos.y);
          p.vel.x = lerp(p.vel.x, dir.x * 6.0, 7 * dt);
          p.vel.y = lerp(p.vel.y, dir.y * 6.0, 7 * dt);
          p.pos.x += p.vel.x * dt;
          p.pos.y += p.vel.y * dt;
          p.facing = lerpAngle(p.facing, smoothHeading(dir.x, dir.y, p.facing), 9 * dt);
          p.stridePhase += Math.hypot(p.vel.x, p.vel.y) * dt * 2.2;
        } else {
          p.vel.x *= 0.8;
          p.vel.y *= 0.8;
        }
      } else {
        // Non-mobbing scoring teammates drift gradually toward midfield
        const midSpot = {
          x: lerp(p.pos.x, kickoffSpot.x, 0.35),
          y: lerp(p.pos.y, kickoffSpot.y, 0.35),
        };
        const dMid = dist(p.pos, midSpot);
        if (dMid > 0.8) {
          const dir = normalize(midSpot.x - p.pos.x, midSpot.y - p.pos.y);
          p.pos.x += dir.x * 2.8 * dt;
          p.pos.y += dir.y * 2.8 * dt;
          p.facing = lerpAngle(p.facing, smoothHeading(dir.x, dir.y, p.facing), 7 * dt);
        }
      }
    }

    updateReferees(state, dt);
    if (state.celebrationTimer <= 0) {
      state.goalBanner = null;
      state.celebrationPhase = undefined;
      if (state.soloPracticeMode) {
        const u = state.players.find((p) => p.isUser && !p.sentOff);
        const dirSign = state.homeAttacksRight ? 1 : -1;
        const attackX = state.homeAttacksRight ? PITCH_WIDTH : 0;
        const shootSpot = { x: clamp(attackX - dirSign * 20.5, 16, PITCH_WIDTH - 16), y: PITCH_HEIGHT * 0.5 };
        state.playState = 'OPEN_PLAY';
        state.ball.vel = { x: 0, y: 0 };
        state.ball.z = 0;
        state.ball.vz = 0;
        state.ball.swerve = 0;
        state.ball.topspinDip = 0;
        state.ball.trail = [];
        if (u) {
          u.pos = { ...shootSpot };
          u.vel = { x: 0, y: 0 };
          u.facing = smoothHeading(attackX - shootSpot.x, PITCH_HEIGHT * 0.5 - shootSpot.y, 0);
          state.ball.pos = {
            x: shootSpot.x + Math.cos(u.facing) * 0.72,
            y: shootSpot.y + Math.sin(u.facing) * 0.72,
          };
          state.ball.ownerId = u.id;
          state.ball.lastTouchId = u.id;
          state.ball.lastTouchTeam = 'HOME';
          state.ball.kickerId = u.id;
        }
        const oppGK = state.players.find((p) => !p.sentOff && p.team === 'AWAY' && p.isGK);
        if (oppGK) {
          oppGK.pos = { x: attackX - dirSign * 1.8, y: PITCH_HEIGHT * 0.5 };
          oppGK.vel = { x: 0, y: 0 };
        }
      } else {
        state.playState = 'KICKOFF';
        state.kickoffTeam = concedingTeam;
        state.kickoffTimer = 0.85;
        state.ball.pos = { x: PITCH_WIDTH / 2, y: PITCH_HEIGHT / 2 };
        state.ball.vel = { x: 0, y: 0 };
        state.ball.z = 0;
        state.ball.vz = 0;
        state.ball.swerve = 0;
        state.ball.topspinDip = 0;
        state.ball.ownerId = null;
        state.ball.trail = [];
        resetPlayersForKickoff(state.players, state.homeAttacksRight, concedingTeam);
        matchAudio.playWhistle('SHORT');
      }
    }
    updateCamera(state, dt);
    return;
  }

  // Authentic Kickoff setup: ONLY the kicking striker stands inside the center circle.
  // WASD / Arrows ONLY aim direction; kick keys (E / F / Space) trigger the kickoff!
  if (state.playState === 'KICKOFF') {
    state.matchSeconds += dt;
    const centerX = PITCH_WIDTH * 0.5;
    const centerY = PITCH_HEIGHT * 0.5;
    state.ball.pos = { x: centerX, y: centerY };
    state.ball.vel = { x: 0, y: 0 };
    state.ball.z = 0;
    state.ball.vz = 0;
    state.ball.swerve = 0;
    const taker =
      state.players.find((p) => !p.sentOff && p.team === state.kickoffTeam && p.roleLabel === 'ST') ??
      state.players.find((p) => !p.sentOff && p.team === state.kickoffTeam && !p.isGK);

    state.ball.ownerId = taker?.isUser ? taker.id : null;

    if (taker) {
      const takerAttacksRight = taker.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight;
      if (taker.isUser) {
        const mxAim = (input.right ? 1 : 0) - (input.left ? 1 : 0);
        const myAim = (input.down ? 1 : 0) - (input.up ? 1 : 0);
        if (mxAim !== 0 || myAim !== 0) {
          const targetAngle = Math.atan2(myAim, mxAim);
          const diff = normalizeAngle(targetAngle - taker.facing);
          const maxStep = 2.3 * dt;
          if (Math.abs(diff) <= maxStep) {
            taker.facing = targetAngle;
          } else {
            taker.facing = normalizeAngle(taker.facing + Math.sign(diff) * maxStep);
          }
        }
      } else {
        taker.facing = takerAttacksRight ? 0 : Math.PI;
      }
      const orbitRadius = 0.98;
      taker.pos.x = centerX - Math.cos(taker.facing) * orbitRadius;
      taker.pos.y = centerY - Math.sin(taker.facing) * orbitRadius;
      taker.vel.x = 0;
      taker.vel.y = 0;
    }

    // Allow user to reposition in own half strictly outside center circle when NOT the kickoff taker
    const userK = state.players.find((p) => p.isUser);
    if (userK && !userK.sentOff && userK.id !== taker?.id) {
      const mx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
      const my = (input.down ? 1 : 0) - (input.up ? 1 : 0);
      if (mx !== 0 || my !== 0) {
        const norm = normalize(mx, my);
        const uAttacksRight = userK.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight;
        let nx = clamp(userK.pos.x + norm.x * 5.2 * dt, 1, PITCH_WIDTH - 1);
        let ny = clamp(userK.pos.y + norm.y * 5.2 * dt, 1, PITCH_HEIGHT - 1);
        nx = uAttacksRight ? Math.min(nx, centerX - 1.2) : Math.max(nx, centerX + 1.2);
        const dCenter = Math.hypot(nx - centerX, ny - centerY);
        if (dCenter < 10.6) {
          const awayDir = normalize(nx - centerX, ny - centerY);
          nx = uAttacksRight
            ? Math.min(centerX + awayDir.x * 10.6, centerX - 1.2)
            : Math.max(centerX + awayDir.x * 10.6, centerX + 1.2);
          ny = centerY + awayDir.y * 10.6;
        }
        userK.pos.x = nx;
        userK.pos.y = ny;
        userK.facing = lerpAngle(userK.facing, smoothHeading(norm.x, norm.y, userK.facing), 10 * dt);
      }
    }

    // Keep non-taker players subtly alive & facing the ball instead of frozen during kickoff wait
    for (const kp of state.players) {
      if (kp.sentOff || kp.id === taker?.id || (kp.isUser && (input.up || input.down || input.left || input.right))) continue;
      kp.facing = lerpAngle(kp.facing, smoothHeading(centerX - kp.pos.x, centerY - kp.pos.y, kp.facing), 6 * dt);
    }

    state.kickoffTimer -= dt;
    if (taker) {
      const takerAttacksRight = taker.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight;
      const backSign = takerAttacksRight ? -1 : 1;
      const backPartner =
        state.players.find(
          (m) =>
            !m.sentOff &&
            m.team === taker.team &&
            m.id !== taker.id &&
            !m.isGK &&
            (m.pos.x - centerX) * backSign > 1.5 &&
            (m.roleLabel === 'CM' || m.roleLabel === 'DM' || m.roleLabel === 'CAM')
        ) ??
        state.players.find(
          (m) =>
            !m.sentOff &&
            m.team === taker.team &&
            m.id !== taker.id &&
            !m.isGK &&
            (m.pos.x - centerX) * backSign > 1.0
        );

      if (taker.isUser) {
        const triggerKickoff =
          input.passReleaseQueued ||
          input.passQueued ||
          input.throughReleaseQueued ||
          input.throughQueued ||
          input.shootReleaseQueued ||
          input.chipReleaseQueued;

        if (triggerKickoff) {
          const aimVec = { x: Math.cos(taker.facing), y: Math.sin(taker.facing) };
          const pwr = input.shootReleaseQueued
            ? input.shootReleasePower
            : input.throughReleaseQueued
              ? input.throughReleasePower
              : input.passReleaseQueued
                ? input.passReleasePower
                : 0.45;
          const kickDist = 11.5 + clamp(pwr, 0.1, 1.0) * 14.0;
          const isLoftedKick = Boolean(input.throughReleaseQueued || input.throughQueued);
          const isShotKick = Boolean(input.shootReleaseQueued);
          const aimedMate = findBestPassTarget(taker, state.players, aimVec, state.homeAttacksRight, true, undefined, isLoftedKick);
          const mateAligned =
            aimedMate && dot2(normalize(aimedMate.pos.x - centerX, aimedMate.pos.y - centerY), aimVec) > 0.88;
          const targetSpot = mateAligned
            ? aimedMate.pos
            : {
                x: clamp(centerX + aimVec.x * kickDist, 3, PITCH_WIDTH - 3),
                y: clamp(centerY + aimVec.y * kickDist, 3, PITCH_HEIGHT - 3),
              };
          taker.stats.passesAttempted += 1;
          kickBall(
            state,
            taker,
            targetSpot,
            isShotKick ? 18.0 + clamp(pwr, 0.2, 1.0) * 8.0 : isLoftedKick ? 15.5 + pwr * 4.5 : 11.8 + pwr * 4.2,
            isShotKick ? 1.4 + pwr * 1.8 : isLoftedKick ? 5.6 + pwr * 2.2 : 0.14,
            false,
            0
          );
          taker.actionCooldown = 1.05;
          state.kickoffBuildUpTimer = 7.5;
          state.playState = 'OPEN_PLAY';
        }
      } else if (state.kickoffTimer <= 0) {
        const targetSpot = backPartner
          ? backPartner.pos
          : { x: centerX + backSign * 11.5, y: centerY };
        taker.stats.passesAttempted += 1;
        kickBall(state, taker, targetSpot, 12.2, 0.12, false, 0);
        taker.actionCooldown = 1.05;
        state.kickoffBuildUpTimer = 7.5;
        state.playState = 'OPEN_PLAY';
      }
    }

    input.passQueued = false;
    input.throughQueued = false;
    input.passReleaseQueued = false;
    input.throughReleaseQueued = false;
    input.skillQueued = false;
    input.slideQueued = false;
    input.shootReleaseQueued = false;
    input.chipReleaseQueued = false;
    input.firstTouchAction = 'NONE';
    input.firstTouchPower = 0;
    input.firstTouchTimer = 0;
    updateReferees(state, dt);
    updateCamera(state, dt);
    return;
  }

  // Advance match clock (1x real time during set pieces & substitutions) + stoppage time roll (45' & 90')
  const isDeadBallClock = state.playState === 'SET_PIECE' || Boolean(state.subSequence);
  const matchSecPerRealSec = isDeadBallClock ? 1.0 : (45 * 60) / state.halfDurationRealSeconds;
  state.matchSeconds += dt * matchSecPerRealSec;

  const baseHalfEnd = (state.half === 1 ? 45 : 90) * 60;
  if (state.addedMinutes < 0 && state.matchSeconds >= baseHalfEnd) {
    state.addedMinutes = 1 + Math.floor(Math.random() * 4);
    pushEvent(state, {
      type: 'WHISTLE',
      textTr: `Uzatma süresi: +${state.addedMinutes} dakika`,
      textEn: `Added time: +${state.addedMinutes} min`,
    });
    setRefCallout(
      state,
      'ADDED_TIME',
      `+${state.addedMinutes} DK UZATMA`,
      `+${state.addedMinutes} MIN ADDED`,
      3.2
    );
  }

  const endSeconds = baseHalfEnd + Math.max(0, state.addedMinutes) * 60;
  const allowEndWhistle =
    state.addedMinutes >= 0 &&
    state.matchSeconds >= endSeconds &&
    !state.subSequence &&
    state.setPiece?.kind !== 'PENALTY' &&
    (!isDangerousAttackActive(state) || state.matchSeconds >= endSeconds + 180);

  if (allowEndWhistle) {
    if (state.half === 1) {
      state.matchSeconds = 45 * 60;
      state.phase = 'HALFTIME';
      processPendingSubstitutions(state);
      matchAudio.playWhistle('DOUBLE');
      pushEvent(state, {
        type: 'WHISTLE',
        textTr: 'İlk yarı sona erdi. Devre arası!',
        textEn: 'Half-time! The referee brings the first half to a close.',
      });
    } else {
      state.matchSeconds = 90 * 60;
      state.phase = 'FULL_TIME';
      matchAudio.playWhistle('FULLTIME');
      pushEvent(state, {
        type: 'WHISTLE',
        textTr: 'Maç sona erdi! Hakem bitiş düdüğünü çaldı.',
        textEn: 'Full-time! The referee blows the final whistle.',
      });
    }
    return;
  }

  if (state.subSequence) {
    stepSubSequence(state, dt);
    updateReferees(state, dt);
    updateCamera(state, dt);
    input.passQueued = false;
    input.throughQueued = false;
    input.passReleaseQueued = false;
    input.throughReleaseQueued = false;
    input.skillQueued = false;
    input.slideQueued = false;
    input.shootReleaseQueued = false;
    input.chipReleaseQueued = false;
    input.firstTouchAction = 'NONE';
    input.firstTouchPower = 0;
    input.firstTouchTimer = 0;
    return;
  }

  if (state.playState === 'SET_PIECE') {
    processPendingSubstitutions(state);
    maybePerformAISubstitutions(state);
  }

  const user = state.players.find((p) => p.isUser)!;

  // Set piece setup: wait for ALL players + taker behind ball to position cleanly BEFORE countdown begins
  if (state.playState === 'SET_PIECE' && state.setPiece && !state.setPiece.waitingKick) {
    const sp = state.setPiece;
    const taker = getPlayerById(state.players, sp.takerId);
    // Clear all kick/charge inputs until whistle blows & waitingKick becomes true
    input.passQueued = false;
    input.throughQueued = false;
    input.passReleaseQueued = false;
    input.throughReleaseQueued = false;
    input.skillQueued = false;
    input.slideQueued = false;
    input.shootReleaseQueued = false;
    input.chipReleaseQueued = false;
    input.chargeAction = 'NONE';
    input.chargePower = 0;
    input.shootHeld = false;
    input.shootPower = 0;
    input.firstTouchAction = 'NONE';
    input.firstTouchPower = 0;
    input.firstTouchTimer = 0;

    // Do NOT decrement sp.timer while positioning — timer starts ONLY once sp.waitingKick becomes true!
    sp.stageTimer += dt;

    for (const t of state.ball.trail) {
      t.alpha -= dt * 3.2;
    }
    state.ball.trail = state.ball.trail.filter((t) => t.alpha > 0.02);

    if (sp.stage === 'FOUL_CEREMONY' && sp.foulCeremony) {
      const fc = sp.foulCeremony;
      fc.phaseTimer += dt;
      const offender = getPlayerById(state.players, fc.offenderId);
      const centerRef = state.referees.find((r) => r.kind === 'CENTER');

      if (fc.phase === 'REF_JOG') {
        if (offender && !offender.sentOff && centerRef) {
          offender.vel.x *= 0.72;
          offender.vel.y *= 0.72;
          offender.facing = lerpAngle(
            offender.facing,
            smoothHeading(centerRef.pos.x - offender.pos.x, centerRef.pos.y - offender.pos.y, offender.facing),
            9 * dt
          );
        }
        const refDist = offender && centerRef ? dist(centerRef.pos, offender.pos) : 0;
        if (!offender || offender.sentOff || refDist <= 3.4 || fc.phaseTimer >= 1.35) {
          fc.phase = 'SHOW_CARD';
          fc.phaseTimer = 0;
          if (!fc.cardShown && fc.card !== 'NONE' && offender && !offender.sentOff) {
            fc.cardShown = true;
            offender.yellowCards += 1;
            pushEvent(state, {
              type: 'CARD',
              team: offender.team,
              textTr: fc.reasonTr,
              textEn: fc.reasonEn,
            });
            setRefCallout(
              state,
              fc.card,
              fc.card === 'RED' ? `KIRMIZI KART #${offender.number}` : `SARI KART #${offender.number}`,
              fc.card === 'RED' ? `RED CARD #${offender.number}` : `YELLOW CARD #${offender.number}`,
              3.2
            );
          }
        }
      } else if (fc.phase === 'SHOW_CARD') {
        if (offender && !offender.sentOff && centerRef) {
          offender.vel.x = 0;
          offender.vel.y = 0;
          offender.facing = lerpAngle(
            offender.facing,
            smoothHeading(centerRef.pos.x - offender.pos.x, centerRef.pos.y - offender.pos.y, offender.facing),
            10 * dt
          );
        }
        if (fc.phaseTimer >= 1.35) {
          if (fc.card === 'RED' && offender && !offender.sentOff) {
            fc.phase = 'RED_EXIT';
            fc.phaseTimer = 0;
            fc.exitTarget = {
              x: clamp(offender.pos.x, 12, PITCH_WIDTH - 12),
              y: PITCH_HEIGHT + 3.0,
            };
          } else {
            sp.foulCeremony = undefined;
            sp.stage = 'APPROACH';
            sp.stageTimer = 0;
          }
        }
      } else if (fc.phase === 'RED_EXIT') {
        if (offender && !offender.sentOff) {
          const exitSpot = fc.exitTarget ?? { x: PITCH_WIDTH * 0.5, y: PITCH_HEIGHT + 3.0 };
          const toExit = normalize(exitSpot.x - offender.pos.x, exitSpot.y - offender.pos.y);
          offender.vel.x = lerp(offender.vel.x, toExit.x * 5.4, 8 * dt);
          offender.vel.y = lerp(offender.vel.y, toExit.y * 5.4, 8 * dt);
          offender.pos.x += offender.vel.x * dt;
          offender.pos.y += offender.vel.y * dt;
          offender.facing = lerpAngle(offender.facing, smoothHeading(toExit.x, toExit.y, offender.facing), 10 * dt);
          offender.stridePhase += Math.hypot(offender.vel.x, offender.vel.y) * dt * 2.1;
          if (offender.pos.y >= PITCH_HEIGHT + 1.8 || fc.phaseTimer >= 6.5) {
            offender.sentOff = true;
            offender.pos = { x: -80, y: -80 };
            offender.vel = { x: 0, y: 0 };
            sp.foulCeremony = undefined;
            sp.stage = 'APPROACH';
            sp.stageTimer = 0;
          }
        } else {
          sp.foulCeremony = undefined;
          sp.stage = 'APPROACH';
          sp.stageTimer = 0;
        }
      }
    } else if (sp.stage === 'OUT_ROLL') {
      // Let out-of-bounds ball continue flying/rolling naturally past goal line / touchline without invisible wall bounce!
      const ball = state.ball;
      const spd = Math.hypot(ball.vel.x, ball.vel.y);
      if (ball.z > 0 || ball.vz !== 0) {
        ball.vz -= 12.5 * dt;
        ball.z += ball.vz * dt;
        if (ball.z <= 0) {
          ball.z = 0;
          if (ball.vz < -1.6) {
            ball.vz = -ball.vz * 0.52;
            ball.vel.x *= 0.82;
            ball.vel.y *= 0.82;
          } else {
            ball.vz = 0;
          }
        }
        ball.vel.x *= Math.max(0, 1 - 0.14 * dt);
        ball.vel.y *= Math.max(0, 1 - 0.14 * dt);
      } else {
        const drag = (2.4 + spd * 0.35) * dt;
        const newSpd = Math.max(0, spd - drag);
        if (spd > 0.001) {
          ball.vel.x = (ball.vel.x / spd) * newSpd;
          ball.vel.y = (ball.vel.y / spd) * newSpd;
        }
      }
      ball.pos.x += ball.vel.x * dt;
      ball.pos.y += ball.vel.y * dt;
      ball.spin += spd * dt * 0.55;

      // Soft outer stand boundary well behind the goal & ad boards
      if (ball.pos.x < -6.8) {
        ball.pos.x = -6.8;
        ball.vel.x *= -0.25;
      } else if (ball.pos.x > PITCH_WIDTH + 6.8) {
        ball.pos.x = PITCH_WIDTH + 6.8;
        ball.vel.x *= -0.25;
      }
      if (ball.pos.y < -3.8) {
        ball.pos.y = -3.8;
        ball.vel.y *= -0.25;
      } else if (ball.pos.y > PITCH_HEIGHT + 3.8) {
        ball.pos.y = PITCH_HEIGHT + 3.8;
        ball.vel.y *= -0.25;
      }

      // Move taker behind set-piece spot while ball finishes rolling out
      if (taker && !taker.sentOff) {
        const approachSpot = getSetPieceTakerStandPos(state, sp);
        const dTaker = dist(taker.pos, approachSpot);
        if (dTaker > 0.35) {
          const toSpot = normalize(approachSpot.x - taker.pos.x, approachSpot.y - taker.pos.y);
          taker.vel.x = lerp(taker.vel.x, toSpot.x * 8.2, 10 * dt);
          taker.vel.y = lerp(taker.vel.y, toSpot.y * 8.2, 10 * dt);
          taker.pos.x += taker.vel.x * dt;
          taker.pos.y += taker.vel.y * dt;
          taker.facing = lerpAngle(taker.facing, smoothHeading(taker.vel.x, taker.vel.y, taker.facing), 10 * dt);
        } else {
          taker.vel.x = 0;
          taker.vel.y = 0;
          taker.facing = lerpAngle(taker.facing, approachSpot.facing, 12 * dt);
        }
      }

      const doneRolling =
        sp.stageTimer >= sp.stageDuration || (sp.stageTimer >= 0.65 && spd < 1.3 && ball.z <= 0.06);
      if (doneRolling) {
        if (sp.kind === 'GOAL_KICK' || sp.kind === 'CORNER') {
          const isLeftEnd = sp.pos.x < PITCH_WIDTH * 0.5;
          const boardX = isLeftEnd ? -5.0 : PITCH_WIDTH + 5.0;
          const boardY =
            sp.kind === 'GOAL_KICK'
              ? sp.pos.y < PITCH_HEIGHT * 0.5
                ? PITCH_HEIGHT * 0.28
                : PITCH_HEIGHT * 0.72
              : sp.pos.y < PITCH_HEIGHT * 0.5
                ? 2.2
                : PITCH_HEIGHT - 2.2;

          sp.stage = 'BALL_BOY_TOSS';
          sp.stageTimer = 0;
          sp.stageDuration = sp.kind === 'GOAL_KICK' ? 1.05 : 0.85;
          sp.tossStart = { x: boardX, y: boardY };
          sp.tossEnd = taker ? { x: taker.pos.x, y: taker.pos.y } : { ...sp.pos };
          state.ball.pos = { ...sp.tossStart };
          state.ball.z = 1.65;
          state.ball.vz = 0;
          state.ball.vel = { x: 0, y: 0 };
          state.ball.trail = [];
        } else {
          sp.stage = 'APPROACH';
          sp.stageTimer = 0;
          sp.stageDuration = 0.45;
        }
      }
    } else if (sp.stage === 'BALL_BOY_TOSS') {
      // Smooth parabolic lob from behind LED boards, OR center-referee dropped ball
      if (sp.kind === 'DROP_BALL') {
        if (taker && !taker.sentOff) {
          const waitSpot = getSetPieceTakerStandPos(state, sp);
          taker.pos.x = lerp(taker.pos.x, waitSpot.x, 10 * dt);
          taker.pos.y = lerp(taker.pos.y, waitSpot.y, 10 * dt);
          taker.vel.x = 0;
          taker.vel.y = 0;
          taker.facing = lerpAngle(
            taker.facing,
            smoothHeading(sp.pos.x - taker.pos.x, sp.pos.y - taker.pos.y, taker.facing),
            12 * dt
          );
        }
        const tDrop = clamp(sp.stageTimer / Math.max(0.1, sp.stageDuration), 0, 1);
        state.ball.pos = { ...sp.pos };
        state.ball.vel = { x: 0, y: 0 };
        state.ball.z =
          tDrop < 0.72
            ? lerp(1.28, 0, Math.pow(tDrop / 0.72, 2))
            : Math.sin(((tDrop - 0.72) / 0.28) * Math.PI) * 0.26;
        if (tDrop >= 1) {
          state.ball.z = 0;
          state.ball.vz = 0;
          sp.stage = 'REF_RETREAT';
          sp.stageTimer = 0;
          sp.stageDuration = 2.2;
          matchAudio.playWhistle('SHORT');
        }
      } else {
        if (taker && !taker.sentOff) {
          const standSpot = getSetPieceTakerStandPos(state, sp);
          const dStand = dist(taker.pos, standSpot);
          if (dStand > 0.35) {
            const toSpot = normalize(standSpot.x - taker.pos.x, standSpot.y - taker.pos.y);
            taker.vel.x = lerp(taker.vel.x, toSpot.x * 7.6, 10 * dt);
            taker.vel.y = lerp(taker.vel.y, toSpot.y * 7.6, 10 * dt);
            taker.pos.x += taker.vel.x * dt;
            taker.pos.y += taker.vel.y * dt;
          } else {
            taker.vel.x = 0;
            taker.vel.y = 0;
          }
          if (sp.kind === 'GOAL_KICK') {
            sp.tossEnd = { x: taker.pos.x, y: taker.pos.y };
          }
          taker.facing = lerpAngle(
            taker.facing,
            smoothHeading(state.ball.pos.x - taker.pos.x, state.ball.pos.y - taker.pos.y, taker.facing),
            10 * dt
          );
        }

        const t = clamp(sp.stageTimer / Math.max(0.1, sp.stageDuration), 0, 1);
        const start = sp.tossStart ?? { x: sp.pos.x, y: sp.pos.y };
        const end = sp.tossEnd ?? sp.pos;
        const endZ = sp.kind === 'GOAL_KICK' ? 1.05 : 0.06;
        const arcPeak = sp.kind === 'GOAL_KICK' ? 3.25 : 2.35;

        state.ball.pos.x = lerp(start.x, end.x, t);
        state.ball.pos.y = lerp(start.y, end.y, t);
        state.ball.z = lerp(1.65, endZ, t) + 4 * arcPeak * t * (1 - t);
        state.ball.vel.x = (end.x - start.x) / sp.stageDuration;
        state.ball.vel.y = (end.y - start.y) / sp.stageDuration;
        state.ball.spin += 7 * dt;

        if (t >= 1) {
          if (sp.kind === 'GOAL_KICK') {
            sp.stage = 'PLACE_BALL';
            sp.stageTimer = 0;
            sp.stageDuration = 0.5;
            state.ball.vel = { x: 0, y: 0 };
          } else {
            sp.stage = 'APPROACH';
            sp.stageTimer = 0;
            sp.stageDuration = 0.35;
            state.ball.pos = { ...sp.pos };
            state.ball.z = 0;
            state.ball.vel = { x: 0, y: 0 };
          }
        }
      }
    } else if (sp.stage === 'REF_RETREAT') {
      // Dropped ball has landed: referee steps back ~8.5m into match-control position BEFORE play resumes!
      state.ball.pos = { ...sp.pos };
      state.ball.vel = { x: 0, y: 0 };
      state.ball.z = 0;
      if (taker && !taker.sentOff) {
        const waitSpot = getSetPieceTakerStandPos(state, sp);
        taker.pos.x = lerp(taker.pos.x, waitSpot.x, 8 * dt);
        taker.pos.y = lerp(taker.pos.y, waitSpot.y, 8 * dt);
        taker.vel.x = 0;
        taker.vel.y = 0;
        taker.facing = lerpAngle(
          taker.facing,
          smoothHeading(sp.pos.x - taker.pos.x, sp.pos.y - taker.pos.y, taker.facing),
          10 * dt
        );
      }
      const centerRef = state.referees.find((r) => r.kind === 'CENTER');
      const refDist = centerRef ? dist(centerRef.pos, sp.pos) : 10;
      if ((refDist >= 7.6 && sp.stageTimer >= 0.75) || sp.stageTimer >= sp.stageDuration) {
        if (taker && !taker.sentOff) {
          state.ball.ownerId = taker.id;
          state.ball.lastTouchId = taker.id;
          state.ball.lastTouchTeam = taker.team;
          state.ball.kickerId = taker.id;
          state.ball.gkHoldTimer = 0;
          taker.aiDecisionTimer = 0.75;
        }
        state.setPiece = null;
        state.playState = 'OPEN_PLAY';
      }
    } else if (sp.stage === 'PLACE_BALL') {
      // Goalkeeper bends down and places the caught ball smoothly onto the 6-yard goal-kick spot
      const t = clamp(sp.stageTimer / Math.max(0.1, sp.stageDuration), 0, 1);
      if (taker && !taker.sentOff) {
        const kickPos = getSetPieceTakerStandPos(state, sp);
        taker.pos.x = lerp(taker.pos.x, kickPos.x, 12 * dt);
        taker.pos.y = lerp(taker.pos.y, kickPos.y, 12 * dt);
        taker.vel.x = 0;
        taker.vel.y = 0;
        taker.facing = lerpAngle(taker.facing, kickPos.facing, 12 * dt);
      }

      state.ball.pos.x = lerp(state.ball.pos.x, sp.pos.x, Math.min(1, 14 * dt));
      state.ball.pos.y = lerp(state.ball.pos.y, sp.pos.y, Math.min(1, 14 * dt));
      state.ball.z = lerp(1.05, 0, t * t);
      state.ball.vel = { x: 0, y: 0 };

      const playersReady = areSetPiecePlayersPositioned(state, sp) || sp.stageTimer >= 8.5;
      if (t >= 1 && playersReady) {
        state.ball.pos = { ...sp.pos };
        state.ball.z = 0;
        state.ball.vz = 0;
        state.ball.vel = { x: 0, y: 0 };
        sp.stage = 'SETTLE';
        sp.stageTimer = 0;
        sp.settleTimer = 0.25;
      }
    } else if (sp.stage === 'SETTLE') {
      state.ball.pos = { ...sp.pos };
      state.ball.vel = { x: 0, y: 0 };
      state.ball.z = sp.kind === 'THROW_IN' ? 1.45 : 0;
      state.ball.vz = 0;
      if (taker && !taker.sentOff) {
        const stand = getSetPieceTakerStandPos(state, sp, sp.aimAngle);
        taker.pos.x = lerp(taker.pos.x, stand.x, 12 * dt);
        taker.pos.y = lerp(taker.pos.y, stand.y, 12 * dt);
        taker.vel.x = 0;
        taker.vel.y = 0;
        taker.facing = lerpAngle(taker.facing, stand.facing, 12 * dt);
      }
      sp.settleTimer = Math.max(0, (sp.settleTimer ?? 0.25) - dt);
      const everyoneReady = areSetPiecePlayersPositioned(state, sp) || sp.stageTimer >= 1.5;
      if (sp.settleTimer <= 0 && everyoneReady) {
        if (taker && !taker.sentOff) {
          sp.waitingKick = true;
          sp.stage = 'READY';
          sp.timer = taker.isUser ? 15.0 : 12.0;
          sp.aimAngle = getSetPieceDefaultAimAngle(state, sp);
          const stand = getSetPieceTakerStandPos(state, sp, sp.aimAngle);
          taker.pos.x = stand.x;
          taker.pos.y = stand.y;
          taker.facing = sp.aimAngle;
          state.ball.ownerId = taker.id;
          state.ball.kickerId = taker.id;
          state.ball.gkHoldTimer = 1.6;
          state.ball.z = sp.kind === 'THROW_IN' ? 1.45 : 0;
          taker.aiDecisionTimer = 1.25 + Math.random() * 0.15;
          if (!sp.whistleBlown) {
            sp.whistleBlown = true;
            matchAudio.playWhistle('SHORT');
          }
          if (taker.isUser) {
            pushEvent(state, {
              type: 'SET_PIECE',
              team: taker.team,
              textTr: 'Düdük çaldı! WASD ile yön ver, Space/E/F ile kullan.',
              textEn: 'Whistle blown! Aim with WASD, kick with Space/E/F.',
            });
          }
        } else {
          state.setPiece = null;
          state.playState = 'OPEN_PLAY';
        }
      }
    } else {
      // Standard APPROACH stage (OFFSIDE, FREE_KICK, PENALTY, DROP_BALL, THROW_IN finish, CORNER finish)
      const toSpotBall = normalize(sp.pos.x - state.ball.pos.x, sp.pos.y - state.ball.pos.y);
      const ballDistToSpot = dist(state.ball.pos, sp.pos);
      if (ballDistToSpot > 0.35) {
        const step = Math.min(ballDistToSpot, 22 * dt);
        state.ball.pos.x += toSpotBall.x * step;
        state.ball.pos.y += toSpotBall.y * step;
      } else {
        state.ball.pos = { ...sp.pos };
      }
      state.ball.z = sp.kind === 'DROP_BALL' ? lerp(state.ball.z, 1.28, 6 * dt) : Math.max(0, state.ball.z - 8 * dt);

      if (taker && !taker.sentOff) {
        const approachSpot = getSetPieceTakerStandPos(state, sp);
        const dTaker = dist(taker.pos, approachSpot);
        const approachSpd =
          sp.kind === 'THROW_IN' ? (dTaker > 4.0 ? 8.8 : 5.4) : 9.4;
        if (dTaker > 0.32) {
          const toSpot = normalize(approachSpot.x - taker.pos.x, approachSpot.y - taker.pos.y);
          taker.vel.x = lerp(taker.vel.x, toSpot.x * approachSpd, 10 * dt);
          taker.vel.y = lerp(taker.vel.y, toSpot.y * approachSpd, 10 * dt);
          taker.pos.x += taker.vel.x * dt;
          taker.pos.y += taker.vel.y * dt;
          taker.facing = lerpAngle(taker.facing, smoothHeading(taker.vel.x, taker.vel.y, taker.facing), 10 * dt);
        } else {
          taker.pos.x = approachSpot.x;
          taker.pos.y = approachSpot.y;
          taker.vel.x = 0;
          taker.vel.y = 0;
          taker.facing = lerpAngle(taker.facing, approachSpot.facing, 12 * dt);
        }
        const centerRef = state.referees.find((r) => r.kind === 'CENTER');
        const refReady =
          sp.kind !== 'DROP_BALL' || !centerRef || dist(centerRef.pos, sp.pos) < 2.2 || sp.stageTimer >= 2.2;
        const playersPositioned =
          sp.kind === 'DROP_BALL' ||
          areSetPiecePlayersPositioned(state, sp) ||
          sp.stageTimer >= 8.5;

        if (sp.stageTimer >= sp.stageDuration && ballDistToSpot < 0.6 && dTaker < 0.75 && refReady && playersPositioned) {
          if (sp.kind === 'DROP_BALL') {
            sp.stage = 'BALL_BOY_TOSS';
            sp.stageTimer = 0;
            sp.stageDuration = 0.55;
            state.ball.pos = { ...sp.pos };
            state.ball.z = 1.28;
          } else {
            sp.stage = 'SETTLE';
            sp.stageTimer = 0;
            sp.settleTimer = 0.25;
            taker.pos.x = approachSpot.x;
            taker.pos.y = approachSpot.y;
          }
        }
      } else if (sp.stageTimer >= sp.stageDuration) {
        state.setPiece = null;
        state.playState = 'OPEN_PLAY';
      }
    }

    // Move teammates and opponents swiftly into realistic set-piece roles before timer starts
    for (const p of state.players) {
      if (p.sentOff) continue;
      p.stamina = Math.min(100, p.stamina + (p.isUser ? 26.0 : 12.0) * dt);
      if (p.id === sp.takerId || p.id === sp.foulCeremony?.offenderId) continue;
      if (p.isUser) {
        const mx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
        const my = (input.down ? 1 : 0) - (input.up ? 1 : 0);
        if (mx !== 0 || my !== 0) {
          const norm = normalize(mx, my);
          const nextPos = enforceSetPieceDistance(state, p, {
            x: clamp(p.pos.x + norm.x * 5.6 * dt, 0.8, PITCH_WIDTH - 0.8),
            y: clamp(p.pos.y + norm.y * 5.6 * dt, 0.8, PITCH_HEIGHT - 0.8),
          });
          p.pos = nextPos;
          p.facing = lerpAngle(p.facing, smoothHeading(norm.x, norm.y, p.facing), 10 * dt);
        }
      } else if (p.isGK) {
        const { defendX } = getGoalX(p.team, state.homeAttacksRight);
        let gkTarget = { x: defendX === 0 ? 2.2 : PITCH_WIDTH - 2.2, y: PITCH_HEIGHT * 0.5 };
        if (sp.kind === 'PENALTY' && p.team !== sp.team) {
          gkTarget = enforceSetPieceDistance(state, p, gkTarget);
        } else if (sp.kind === 'FREE_KICK' && p.team !== sp.team) {
          const gkFarSign = sp.pos.y < PITCH_HEIGHT * 0.5 ? 1 : -1;
          gkTarget = { x: defendX === 0 ? 0.95 : PITCH_WIDTH - 0.95, y: PITCH_HEIGHT * 0.5 + gkFarSign * 1.35 };
        }
        const dGk = dist(p.pos, gkTarget);
        if (dGk > 0.2) {
          const dir = normalize(gkTarget.x - p.pos.x, gkTarget.y - p.pos.y);
          p.pos.x += dir.x * Math.min(8.5, dGk * 4.5) * dt;
          p.pos.y += dir.y * Math.min(8.5, dGk * 4.5) * dt;
        }
        p.facing = lerpAngle(p.facing, smoothHeading(sp.pos.x - p.pos.x, sp.pos.y - p.pos.y, p.facing), 10 * dt);
      } else if (state.soloPracticeMode) {
        const userDefendX = state.homeAttacksRight ? 0 : PITCH_WIDTH;
        const uSign = userDefendX === 0 ? 1 : -1;
        const slotIdx = p.number % 5;
        const parkX =
          p.team === 'AWAY'
            ? clamp(userDefendX + uSign * (12 + (p.number % 4) * 5.5), 6, PITCH_WIDTH - 6)
            : clamp(userDefendX + uSign * (24 + (p.number % 4) * 5.5), 8, PITCH_WIDTH - 8);
        const parkY = clamp(8 + slotIdx * 13.5, 5, PITCH_HEIGHT - 5);
        p.pos = { x: parkX, y: parkY };
        p.vel = { x: 0, y: 0 };
        p.facing = smoothHeading(sp.pos.x - p.pos.x, sp.pos.y - p.pos.y, p.facing);
      } else {
        const baseAnchor = getDynamicAnchor(
          state,
          p,
          sp.pos,
          sp.team,
          state.homeAttacksRight,
          state.players,
          state.matchSeconds
        );
        const spAnchor = enforceSetPieceDistance(state, p, getSetPieceTargetPos(state, p, sp, baseAnchor));
        const d = dist(p.pos, spAnchor);
        if (d > 0.35) {
          const dir = normalize(spAnchor.x - p.pos.x, spAnchor.y - p.pos.y);
          const targetSpd = clamp(d * 4.2, 0, sp.kind === 'THROW_IN' ? 7.8 : 9.6);
          p.vel.x = lerp(p.vel.x, dir.x * targetSpd, 11 * dt);
          p.vel.y = lerp(p.vel.y, dir.y * targetSpd, 11 * dt);
          p.pos.x += p.vel.x * dt;
          p.pos.y += p.vel.y * dt;
          const actSpd = Math.hypot(p.vel.x, p.vel.y);
          if (actSpd > 0.35) {
            p.facing = lerpAngle(p.facing, smoothHeading(p.vel.x, p.vel.y, p.facing), 10 * dt);
            p.stridePhase += actSpd * dt * 2.1;
          }
        } else {
          p.vel.x = 0;
          p.vel.y = 0;
          const lookBall = smoothHeading(sp.pos.x - p.pos.x, sp.pos.y - p.pos.y, p.facing);
          p.facing = lerpAngle(p.facing, lookBall, 10 * dt);
        }
        if (p.team !== sp.team) {
          p.pos = enforceSetPieceDistance(state, p, p.pos);
        }
      }
    }

    updateReferees(state, dt);
    updateCamera(state, dt);
    return;
  }

  if (state.playState === 'SET_PIECE' && state.setPiece?.waitingKick) {
    state.setPiece.timer = Math.max(0, state.setPiece.timer - dt);
  }

  // Track penalty encroachment VAR watch right after a penalty kick is struck
  if (state.playState === 'OPEN_PLAY' && state.penaltyWatch) {
    const pw = state.penaltyWatch;
    pw.timer -= dt;
    const kickOwner = getPlayerById(state.players, state.ball.ownerId);
    const savedByGK = Boolean(kickOwner && kickOwner.isGK && kickOwner.team !== pw.team);
    const ballSlowOrCleared =
      (Math.hypot(state.ball.vel.x, state.ball.vel.y) < 3.0 && !state.ball.ownerId) ||
      Boolean(kickOwner && kickOwner.team !== pw.team);
    if (savedByGK || ballSlowOrCleared || pw.timer <= 0) {
      if (pw.infraction === 'GK_ENCROACH' || pw.infraction === 'DEF_ENCROACH') {
        const isGk = pw.infraction === 'GK_ENCROACH';
        state.penaltyWatch = null;
        state.ball.ownerId = null;
        state.ball.vel = { x: 0, y: 0 };
        state.playState = 'VAR_REVIEW';
        state.varReview = {
          reason: isGk ? 'PENALTY_GK_ENCROACH' : 'PENALTY_BOX_ENCROACH',
          stage: 'CHECKING',
          timer: 2.2,
          checkingTitleTr: isGk
            ? 'VAR KONTROLÜ: Kaleci Çizgi İhlali İnceleniyor'
            : 'VAR KONTROLÜ: Ceza Sahası İhlali İnceleniyor',
          checkingTitleEn: isGk
            ? 'VAR CHECK: Goalkeeper Off-Line Encroachment'
            : 'VAR CHECK: Penalty Area Encroachment',
          decisionTr: isGk
            ? 'VAR KARARI: Kaleci öne çıktı — PENALTI TEKRARI!'
            : 'VAR KARARI: Savunma erken girdi — PENALTI TEKRARI!',
          decisionEn: isGk
            ? 'VAR DECISION: Keeper off line early — PENALTY RETAKE!'
            : 'VAR DECISION: Defender encroached — PENALTY RETAKE!',
          outcome: 'RETAKE',
          team: pw.team,
          spot: { ...pw.spot },
        };
        matchAudio.playWhistle('SHORT');
        pushEvent(state, {
          type: 'VAR',
          team: pw.team,
          textTr: isGk ? 'VAR incelemesi: Kaleci penaltıda çizgiden erken mi çıktı?' : 'VAR incelemesi: Ceza sahasına erken giriş!',
          textEn: isGk ? 'VAR review: Did the goalkeeper leave the line early?' : 'VAR review: Encroachment into the penalty box!',
        });
        return;
      }
      state.penaltyWatch = null;
    }
  }

  const ballOwner = getPlayerById(state.players, state.ball.ownerId);

  if (ballOwner) {
    if (ballOwner.team === 'HOME') state.stats.homePossessionTicks += 1;
    else state.stats.awayPossessionTicks += 1;
    if (ballOwner.team === user.team && !ballOwner.isUser && user.callPassTimer > 0) {
      ballOwner.aiDecisionTimer = Math.min(ballOwner.aiDecisionTimer, 0.14);
    }
  }

  const possessionTeam: TeamSide | null = ballOwner?.team ?? state.ball.lastTouchTeam;

  state.tacticalGhostPos = getDynamicAnchor(
    state,
    user,
    state.ball.pos,
    possessionTeam,
    state.homeAttacksRight,
    state.players,
    state.matchSeconds
  );

  let userMoveDir = {
    x: (input.right ? 1 : 0) - (input.left ? 1 : 0),
    y: (input.down ? 1 : 0) - (input.up ? 1 : 0),
  };
  if (Math.hypot(userMoveDir.x, userMoveDir.y) > 0.01) {
    userMoveDir = normalize(userMoveDir.x, userMoveDir.y);
  } else {
    userMoveDir = { x: Math.cos(user.facing), y: Math.sin(user.facing) };
  }

  if (user.id === state.ball.ownerId) {
    const previewTarget = findBestPassTarget(user, state.players, userMoveDir, state.homeAttacksRight, true);
    state.passTargetId = previewTarget?.id ?? null;
  } else {
    state.passTargetId = null;
  }

  const homePressers = findPressAndCoverIds(state, 'HOME', true);
  const awayPressers = findPressAndCoverIds(state, 'AWAY', false);

  // Update all active players
  for (const p of state.players) {
    if (p.sentOff) continue;

    p.actionCooldown = Math.max(0, p.actionCooldown - dt);
    p.tackleTimer = Math.max(0, p.tackleTimer - dt);
    p.slideTackleTimer = Math.max(0, p.slideTackleTimer - dt);
    p.skillTimer = Math.max(0, p.skillTimer - dt);
    p.callPassTimer = Math.max(0, p.callPassTimer - dt);
    p.diveTimer = Math.max(0, p.diveTimer - dt);
    p.savePopTimer = Math.max(0, p.savePopTimer - dt);
    p.kickAnimTimer = Math.max(0, p.kickAnimTimer - dt);
    p.touchFlashTimer = Math.max(0, p.touchFlashTimer - dt);
    p.aiDecisionTimer = Math.max(0, p.aiDecisionTimer - dt);
    p.offsideSlipTimer = Math.max(0, p.offsideSlipTimer - dt);
    p.wallJumpTimer = Math.max(0, p.wallJumpTimer - dt);
    if (p.wallJumpZ > 0 || p.wallJumpVz !== 0) {
      p.wallJumpVz -= 13.5 * dt;
      p.wallJumpZ += p.wallJumpVz * dt;
      if (p.wallJumpZ <= 0) {
        p.wallJumpZ = 0;
        p.wallJumpVz = 0;
      }
    }

    // Refresh tactical off-ball channel runs smoothly every 1.3 - 2.3s so players stay alive
    p.runTimer -= dt;
    if (p.runTimer <= 0) {
      p.runTimer = 1.3 + Math.random() * 1.0;
      const forwardBias =
        p.roleLabel === 'ST' ? 9 : p.roleLabel === 'CAM' || p.roleLabel === 'LW' || p.roleLabel === 'RW' ? 7 : 3.5;
      const dirSign = (p.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight) ? 1 : -1;
      p.runOffset = {
        x: (-0.25 + Math.random() * 1.15) * forwardBias * dirSign,
        y: (Math.random() - 0.5) * 11,
      };
      // Natural offside timing slip (~3 offsides/match on average across both teams)
      if (
        state.playState === 'OPEN_PLAY' &&
        !p.isGK &&
        !p.isUser &&
        possessionTeam === p.team &&
        (p.roleLabel === 'ST' || p.roleLabel === 'LW' || p.roleLabel === 'RW' || p.roleLabel === 'CAM') &&
        (p.pos.x - PITCH_WIDTH * 0.5) * dirSign > 2.0 &&
        p.offsideSlipTimer <= 0 &&
        Math.random() < 0.085
      ) {
        p.offsideSlipTimer = 1.4 + Math.random() * 1.3;
      }
    }

    // Track 1v1 physical duel pressure on current ball carrier (both stationary and side-by-side running)
    if (ballOwner?.id === p.id) {
      const pSpeed = Math.hypot(p.vel.x, p.vel.y);
      let closeOpp = false;
      for (const opp of state.players) {
        if (opp.sentOff || opp.team === p.team || opp.isGK) continue;
        if (dist(p.pos, opp.pos) < 2.25) {
          closeOpp = true;
          break;
        }
      }
      if (closeOpp) {
        p.duelTimer += dt * (pSpeed < 1.1 ? 1.45 : 1.0);
      } else {
        p.duelTimer = Math.max(0, p.duelTimer - dt * 2.5);
      }
    } else {
      p.duelTimer = 0;
    }

    if (p.isUser) {
      updateUserPlayer(state, p, dt, input, userMoveDir);
    } else {
      const isPrimaryPress = p.id === homePressers.pressId || p.id === awayPressers.pressId;
      const isCover = p.id === homePressers.coverId || p.id === awayPressers.coverId;
      const pDirSign = (p.team === 'HOME' ? state.homeAttacksRight : !state.homeAttacksRight) ? 1 : -1;
      const isForwardRunner =
        possessionTeam === p.team &&
        ballOwner?.id !== p.id &&
        (p.roleLabel === 'ST' || p.roleLabel === 'LW' || p.roleLabel === 'RW' || p.roleLabel === 'CAM') &&
        (p.pos.x - state.ball.pos.x) * pDirSign > 2.5;
      p.aiRoleState = isPrimaryPress
        ? 'PRESS'
        : isCover
          ? 'COVER'
          : isForwardRunner
            ? 'RUN_IN_BEHIND'
            : possessionTeam === p.team
              ? 'SUPPORT'
              : 'HOLD';
      updateAIPlayer(state, p, dt, ballOwner, possessionTeam, isPrimaryPress, isCover);
    }

    const moveSpeed = Math.hypot(p.vel.x, p.vel.y);
    if (moveSpeed > 0.25) {
      p.stridePhase += moveSpeed * dt * 2.35;
    }
  }

  updateReferees(state, dt);

  // Soft body separation so teammates & opponents never stack (free-kick wall stands tight shoulder-to-shoulder)
  const fkWallSet =
    state.playState === 'SET_PIECE' && state.setPiece?.kind === 'FREE_KICK'
      ? new Set(getFreeKickWallIds(state, state.setPiece))
      : null;
  for (let i = 0; i < state.players.length; i++) {
    const a = state.players[i];
    if (a.sentOff) continue;
    for (let j = i + 1; j < state.players.length; j++) {
      const b = state.players[j];
      if (b.sentOff) continue;
      const dx = b.pos.x - a.pos.x;
      const dy = b.pos.y - a.pos.y;
      const d = Math.hypot(dx, dy);
      const bothInWall = Boolean(fkWallSet && fkWallSet.has(a.id) && fkWallSet.has(b.id));
      const minDist = bothInWall ? 0.90 : a.team === b.team ? 2.1 : 1.52;
      if (d > 0.001 && d < minDist) {
        const push = (minDist - d) * 0.45;
        const nx = dx / d;
        const ny = dy / d;
        a.pos.x -= nx * push;
        a.pos.y -= ny * push;
        b.pos.x += nx * push;
        b.pos.y += ny * push;
      }
    }
  }

  // Solid center referee body separation: players cannot pass through the referee
  const centerRefBody = state.referees.find((r) => r.kind === 'CENTER');
  if (centerRefBody) {
    for (const p of state.players) {
      if (p.sentOff) continue;
      const dx = p.pos.x - centerRefBody.pos.x;
      const dy = p.pos.y - centerRefBody.pos.y;
      const d = Math.hypot(dx, dy);
      const minRefDist = 1.65;
      if (d > 0.001 && d < minRefDist) {
        const push = minRefDist - d;
        const nx = dx / d;
        const ny = dy / d;
        p.pos.x += nx * push * 0.72;
        p.pos.y += ny * push * 0.72;
        centerRefBody.pos.x = clamp(centerRefBody.pos.x - nx * push * 0.28, 2, PITCH_WIDTH - 2);
        centerRefBody.pos.y = clamp(centerRefBody.pos.y - ny * push * 0.28, 2, PITCH_HEIGHT - 2);
      }
    }
  }

  // Keep players strictly inside pitch boundaries during open-play duels (set-piece takers may step slightly behind sideline/corner)
  for (const p of state.players) {
    if (p.sentOff) continue;
    const sp = state.playState === 'SET_PIECE' ? state.setPiece : null;
    const isTakerOutside = sp && sp.takerId === p.id && (sp.kind === 'THROW_IN' || sp.kind === 'CORNER' || sp.kind === 'FREE_KICK');
    if (isTakerOutside) {
      p.pos.x = clamp(p.pos.x, -1.75, PITCH_WIDTH + 1.75);
      p.pos.y = clamp(p.pos.y, -1.85, PITCH_HEIGHT + 1.85);
    } else {
      p.pos.x = clamp(p.pos.x, 0.35, PITCH_WIDTH - 0.35);
      p.pos.y = clamp(p.pos.y, 0.35, PITCH_HEIGHT - 0.35);
    }
  }

  stepBallPhysics(state, dt, input);

  user.stats.rating = calculateUserRating(user);

  input.passQueued = false;
  input.throughQueued = false;
  input.passReleaseQueued = false;
  input.throughReleaseQueued = false;
  input.skillQueued = false;
  input.slideQueued = false;
  input.shootReleaseQueued = false;
  input.chipReleaseQueued = false;

  updateCamera(state, dt);
}

function findPressAndCoverIds(
  state: MatchState,
  team: TeamSide,
  excludeUser: boolean
): { pressId: string | null; coverId: string | null } {
  let pressId: string | null = null;
  let coverId: string | null = null;
  let d1 = Infinity;
  let d2 = Infinity;
  const ballPred = {
    x: clamp(state.ball.pos.x + state.ball.vel.x * 0.24, 1, PITCH_WIDTH - 1),
    y: clamp(state.ball.pos.y + state.ball.vel.y * 0.24, 1, PITCH_HEIGHT - 1),
  };
  const isLooseTeamPass =
    !state.ball.ownerId && state.ball.lastTouchTeam === team && state.ball.kickerId !== null;

  for (const p of state.players) {
    if (p.sentOff || p.team !== team || p.isGK) continue;
    if (excludeUser && p.isUser) continue;
    // Brief exclusion right after own pass unless ball stayed right next to them
    if (isLooseTeamPass && p.id === state.ball.kickerId && p.actionCooldown > 0.1) continue;

    const rawD = dist(p.pos, ballPred);
    const effectiveD = p.aiRoleState === 'PRESS' ? rawD - 1.5 : rawD;
    if (effectiveD < d1) {
      d2 = d1;
      coverId = pressId;
      d1 = effectiveD;
      pressId = p.id;
    } else if (effectiveD < d2) {
      d2 = effectiveD;
      coverId = p.id;
    }
  }
  return { pressId, coverId };
}

function executeChipShot(
  state: MatchState,
  shooter: PlayerEntity,
  goalTarget: Vec2,
  power = 0.62,
  lowStamina = 0
) {
  const { attackX } = getGoalX(shooter.team, state.homeAttacksRight);
  const clampedTarget: Vec2 = {
    x: attackX,
    y: clamp(goalTarget.y, PITCH_HEIGHT * 0.5 - (GOAL_WIDTH * 0.5 - 0.55), PITCH_HEIGHT * 0.5 + (GOAL_WIDTH * 0.5 - 0.55)),
  };
  const dGoal = Math.max(6, dist(shooter.pos, clampedTarget));
  const pwr = clamp(power, 0.15, 1.0);
  const finishBonus = clamp((shooter.skills.finishing - 60) / 38, 0, 1);

  const chipSpeed = clamp(12.2 + dGoal * 0.19 + (pwr - 0.5) * 3.4, 12.6, 19.2) * (1 - lowStamina * 0.18);
  const topspinDip = 4.65;
  const gEff = 11.2 + topspinDip;
  const tGoal = dGoal / Math.max(10, chipSpeed);
  const targetGoalZ = clamp(GOAL_HEIGHT * 0.48 + (pwr - 0.52) * (GOAL_HEIGHT * 0.45) - finishBonus * 0.14, 0.95, GOAL_HEIGHT - 0.35);
  const loftVz = clamp((targetGoalZ + 0.5 * gEff * tGoal * tGoal) / Math.max(0.38, tGoal), 6.5, 12.8);
  const swerve = (Math.random() - 0.5) * 0.12;
  const spread = (Math.random() - 0.5) * (0.85 - finishBonus * 0.45 + lowStamina * 2.4);

  kickBall(
    state,
    shooter,
    { x: clampedTarget.x, y: clampedTarget.y + spread },
    chipSpeed,
    loftVz,
    true,
    swerve,
    topspinDip
  );
}

function clampSetPieceAimAngle(
  state: MatchState,
  sp: NonNullable<MatchState['setPiece']>,
  desiredAngle: number
): number {
  const baseAim = getSetPieceDefaultAimAngle(state, sp);
  const diff = normalizeAngle(desiredAngle - baseAim);

  if (sp.kind === 'PENALTY') {
    return baseAim + clamp(diff, -0.44, 0.44);
  }
  if (sp.kind === 'THROW_IN') {
    return baseAim + clamp(diff, -1.48, 1.48);
  }
  if (sp.kind === 'CORNER') {
    const intoPitchX = sp.pos.x < PITCH_WIDTH * 0.5 ? 1 : -1;
    const intoPitchY = sp.pos.y < PITCH_HEIGHT * 0.5 ? 1 : -1;
    const diagAngle = Math.atan2(intoPitchY, intoPitchX);
    const dDiag = normalizeAngle(desiredAngle - diagAngle);
    // Full corner quadrant from touchline to goal line inside pitch bounds (~87 deg sweep)
    return diagAngle + clamp(dDiag, -0.76, 0.76);
  }
  if (sp.kind === 'GOAL_KICK') {
    return baseAim + clamp(diff, -1.38, 1.38);
  }
  return desiredAngle;
}

export function getSetPieceDefaultPower(
  state: MatchState,
  sp: NonNullable<MatchState['setPiece']>
): number {
  if (sp.kind === 'PENALTY') return 0.46;
  if (sp.kind === 'FREE_KICK') {
    const { attackX } = getGoalX(sp.team, state.homeAttacksRight);
    const distGoal = dist(sp.pos, { x: attackX, y: PITCH_HEIGHT * 0.5 });
    return distGoal < 29 ? 0.48 : 0.40;
  }
  return 0.36;
}

export function computeSetPieceKickPlan(
  state: MatchState,
  sp: NonNullable<MatchState['setPiece']>,
  kicker: PlayerEntity,
  requestedAction: ChargeAction,
  powerInput: number
): SetPieceKickPlan {
  const { attackX } = getGoalX(sp.team, state.homeAttacksRight);
  const oppGoal = { x: attackX, y: PITCH_HEIGHT * 0.5 };
  const distGoal = dist(sp.pos, oppGoal);
  const isThrowIn = sp.kind === 'THROW_IN';
  const startPos: TrajectoryPoint = isThrowIn
    ? { x: clamp(sp.pos.x, 1.0, PITCH_WIDTH - 1.0), y: clamp(sp.pos.y, -1.0, PITCH_HEIGHT + 1.0), z: 1.45 }
    : { x: sp.pos.x, y: sp.pos.y, z: 0.06 };

  const aimAngle = sp.aimAngle ?? getSetPieceDefaultAimAngle(state, sp);
  const dirX = Math.cos(aimAngle);
  const dirY = Math.sin(aimAngle);
  const lowStam = kicker.stamina < 15 ? clamp((15 - kicker.stamina) / 15, 0, 1) : 0;
  const speedFatigueMult = 1 - lowStam * 0.22;

  const isPreview = requestedAction === 'NONE';
  let action: Exclude<ChargeAction, 'NONE'>;
  if (isPreview) {
    if (sp.kind === 'PENALTY') action = 'SHOOT';
    else if (sp.kind === 'FREE_KICK') action = distGoal < 29 ? 'SHOOT' : 'THROUGH';
    else if (sp.kind === 'CORNER' || sp.kind === 'GOAL_KICK') action = 'THROUGH';
    else action = 'PASS';
  } else {
    action = requestedAction;
  }

  const pwr = isPreview ? getSetPieceDefaultPower(state, sp) : clamp(powerInput, 0.05, 1.0);

  let speed = 15;
  let vz = 0.5;
  let swerve = 0;
  let topspinDip = 0;
  let isShot = false;
  let isGoalTargeted = false;
  let isOverpower = false;

  if (sp.kind === 'PENALTY') {
    isShot = true;
    isGoalTargeted = true;
    const dPen = Math.max(8, Math.abs(attackX - startPos.x) / Math.max(0.55, Math.abs(dirX)));
    if (action === 'CHIP') {
      speed = 11.4 + pwr * 1.8;
      topspinDip = 3.2;
      const gEff = 11.2 + topspinDip;
      const tGoal = dPen / Math.max(8.5, speed * 0.96);
      const targetGoalZ = clamp(GOAL_HEIGHT * 0.52 + (pwr - 0.35) * (GOAL_HEIGHT * 0.34), 1.15, GOAL_HEIGHT - 0.42);
      vz = clamp((targetGoalZ + 0.5 * gEff * tGoal * tGoal) / Math.max(0.45, tGoal), 6.2, 10.6);
    } else if (pwr < 0.22) {
      speed = 9.0 + pwr * 18.0;
      vz = 0.25 + pwr * 1.1;
    } else if (pwr <= 0.80) {
      const normP = (pwr - 0.22) / 0.58;
      speed = 16.5 + normP * 11.5;
      const targetGoalZ = lerp(0.55, GOAL_HEIGHT - 0.55, normP);
      const tGoal = dPen / Math.max(12, speed * 0.97);
      vz = (targetGoalZ + 0.5 * 11.2 * tGoal * tGoal) / tGoal;
    } else {
      isOverpower = true;
      const overP = (pwr - 0.80) / 0.20;
      speed = 27.5 + overP * 6.5;
      const targetGoalZ = GOAL_HEIGHT + 0.95 + overP * 2.5;
      const tGoal = dPen / Math.max(18, speed * 0.97);
      vz = (targetGoalZ + 0.5 * 11.2 * tGoal * tGoal) / tGoal;
    }
  } else if (sp.kind === 'FREE_KICK') {
    const towardGoalSign = attackX > sp.pos.x ? 1 : -1;
    const aimedAtGoal = dirX * towardGoalSign > 0.32;
    if (action === 'CHIP') {
      speed = (12.8 + pwr * 3.8) * speedFatigueMult;
      topspinDip = 3.6;
      vz = clamp(6.6 + pwr * 2.4, 6.4, 9.6);
      isShot = aimedAtGoal && distGoal < 34;
      isGoalTargeted = aimedAtGoal && distGoal < 28;
    } else if (action === 'SHOOT') {
      isShot = aimedAtGoal;
      isGoalTargeted = aimedAtGoal && distGoal < 29;
      if (distGoal < 29 && pwr >= 0.22 && pwr <= 0.85) {
        const fkSkill = clamp((kicker.skills.freeKick - 50) / 48, 0, 1);
        speed = lerp(21.0, 25.0, fkSkill) * (0.94 + pwr * 0.12) * speedFatigueMult;
        topspinDip = lerp(1.5, 4.9, fkSkill);
        const gEff = 11.2 + topspinDip;
        const flightDist = aimedAtGoal
          ? Math.abs(attackX - startPos.x) / Math.max(0.35, Math.abs(dirX))
          : distGoal;
        const tGoal = flightDist / Math.max(16, speed * 0.94);
        const targetGoalZ = lerp(GOAL_HEIGHT * 0.52, GOAL_HEIGHT - 0.52, clamp((pwr - 0.22) / 0.63, 0, 1));
        vz = clamp((targetGoalZ + 0.5 * gEff * tGoal * tGoal) / Math.max(0.45, tGoal), 5.6, 10.6);
        const nearSignY = sp.pos.y <= PITCH_HEIGHT * 0.5 ? -1 : 1;
        swerve = aimedAtGoal ? nearSignY * (attackX > PITCH_WIDTH * 0.5 ? 0.22 : -0.22) * (0.45 + fkSkill * 0.55) : 0;
      } else if (pwr < 0.22) {
        speed = (12.0 + pwr * 20.0) * speedFatigueMult;
        vz = 0.75 + pwr * 2.0;
      } else if (pwr <= 0.85) {
        // Distant free kicks (>= 29m): natural ballistic strike without automatic crossbar lock
        const fkSkill = clamp((kicker.skills.freeKick - 50) / 48, 0, 1);
        speed = lerp(20.5, 25.8, fkSkill) * (0.88 + pwr * 0.18) * speedFatigueMult;
        topspinDip = lerp(0.9, 2.5, fkSkill);
        vz = clamp(4.8 + pwr * 6.2 + clamp((distGoal - 29) * 0.10, 0, 0.95), 5.4, 11.8);
        const nearSignY = sp.pos.y <= PITCH_HEIGHT * 0.5 ? -1 : 1;
        swerve = aimedAtGoal ? nearSignY * (attackX > PITCH_WIDTH * 0.5 ? 0.18 : -0.18) * (0.35 + fkSkill * 0.55) : 0;
      } else {
        isOverpower = true;
        const overP = (pwr - 0.85) / 0.15;
        speed = (27.5 + overP * 6.5) * speedFatigueMult;
        vz = (distGoal >= 29 ? 11.4 : 6.0) + overP * 3.4;
      }
    } else if (action === 'THROUGH') {
      speed = (13.2 + pwr * 8.6) * speedFatigueMult;
      vz = 7.4 + pwr * 3.2;
      swerve = distGoal < 52 ? (sp.pos.y < PITCH_HEIGHT * 0.5 ? 1 : -1) * (attackX > PITCH_WIDTH * 0.5 ? -0.18 : 0.18) : 0;
    } else {
      speed = (10.5 + pwr * 12.0) * speedFatigueMult;
      vz = pwr > 0.72 ? 3.0 + (pwr - 0.72) * 5.0 : 0.25 + pwr * 0.45;
    }
  } else if (sp.kind === 'CORNER') {
    if (action === 'PASS') {
      speed = (10.5 + pwr * 9.5) * speedFatigueMult;
      vz = 0.35 + pwr * 2.8;
    } else {
      isShot = action === 'SHOOT';
      speed = (12.8 + pwr * 7.8) * speedFatigueMult;
      vz = 7.4 + pwr * 3.0;
      swerve = getInwardCornerSwerve(sp.pos, { x: sp.pos.x + dirX * 26, y: sp.pos.y + dirY * 26 }, 0.18);
    }
  } else if (sp.kind === 'GOAL_KICK') {
    if (action === 'PASS') {
      speed = (10.8 + pwr * 10.2) * speedFatigueMult;
      vz = 0.28 + pwr * 1.4;
    } else {
      speed = (14.5 + pwr * 9.5) * speedFatigueMult;
      vz = 7.8 + pwr * 3.6;
    }
  } else {
    // THROW_IN or OFFSIDE
    if (isThrowIn) {
      if (action === 'THROUGH') {
        speed = (9.8 + pwr * 7.2) * speedFatigueMult;
        vz = 3.2 + pwr * 2.2;
      } else {
        speed = (8.0 + pwr * 6.5) * speedFatigueMult;
        vz = 2.4 + pwr * 1.6;
      }
    } else {
      speed = (11.5 + pwr * 11.0) * speedFatigueMult;
      vz = action === 'THROUGH' ? 6.8 + pwr * 3.4 : 0.28 + pwr * 0.5;
    }
  }

  return {
    startPos,
    vx: dirX * speed,
    vy: dirY * speed,
    vz,
    swerve,
    topspinDip,
    isShot,
    isGoalTargeted,
    attackX,
    isOverpower,
  };
}

export function predictSetPieceTrajectory(
  plan: SetPieceKickPlan,
  outPoints: TrajectoryPoint[]
): number {
  const maxSamples = outPoints.length;
  if (maxSamples < 2) return 0;

  let x = plan.startPos.x;
  let y = plan.startPos.y;
  let z = plan.startPos.z;
  let vx = plan.vx;
  let vy = plan.vy;
  let vz = plan.vz;
  let swerve = plan.swerve;
  let topspinDip = plan.topspinDip;

  const isLowGroundPass = !plan.isGoalTargeted && plan.vz < 1.2;
  const dtSim = 0.0125;
  const maxSteps = 220; // up to 2.75s with fine sub-step precision
  const pathX: number[] = [x];
  const pathY: number[] = [y];
  const pathZ: number[] = [Math.max(0.06, z)];

  for (let s = 1; s <= maxSteps; s++) {
    const prevX = x;
    const prevY = y;
    const prevZ = z;
    const prevVx = vx;
    const prevVy = vy;

    if (z > 0 || vz !== 0) {
      vz -= (11.2 + topspinDip) * dtSim;
      z += vz * dtSim;
      vx *= Math.max(0, 1 - 0.12 * dtSim);
      vy *= Math.max(0, 1 - 0.12 * dtSim);
    } else {
      const spd = Math.hypot(vx, vy);
      const drag = (1.35 + spd * 0.26) * dtSim;
      const newSpd = Math.max(0, spd - drag);
      if (spd > 0.001) {
        vx = (vx / spd) * newSpd;
        vy = (vy / spd) * newSpd;
      }
      if (newSpd < 2.2) {
        break;
      }
    }

    if (Math.abs(swerve) > 0.001) {
      vx += -vy * swerve * dtSim;
      vy += vx * swerve * dtSim;
      swerve *= Math.max(0, 1 - dtSim);
    }

    x += vx * dtSim;
    y += vy * dtSim;

    if (!plan.isGoalTargeted && !isLowGroundPass && prevZ > 0 && z <= 0 && s > 2) {
      const hitFrac = clamp(prevZ / Math.max(1e-5, prevZ - z), 0, 1);
      pathX.push(lerp(prevX, x, hitFrac));
      pathY.push(lerp(prevY, y, hitFrac));
      pathZ.push(0.06);
      break;
    }

    if (z <= 0) {
      z = 0;
      topspinDip = 0;
      if (vz < -1.8) {
        vz = -vz * 0.56;
        vx = prevVx * 0.86;
        vy = prevVy * 0.86;
      } else {
        vz = 0;
      }
    }

    if (plan.isGoalTargeted || plan.isShot) {
      const crossedRight = plan.attackX > plan.startPos.x && prevX < plan.attackX && x >= plan.attackX;
      const crossedLeft = plan.attackX < plan.startPos.x && prevX > plan.attackX && x <= plan.attackX;
      if (crossedRight || crossedLeft) {
        const frac = clamp((plan.attackX - prevX) / ((x - prevX) || 1e-6), 0, 1);
        pathX.push(plan.attackX);
        pathY.push(lerp(prevY, y, frac));
        pathZ.push(Math.max(0.08, lerp(prevZ, z, frac)));
        break;
      }
    } else if (isLowGroundPass && s * dtSim >= 1.1) {
      pathX.push(x);
      pathY.push(y);
      pathZ.push(0.08);
      break;
    }

    pathX.push(x);
    pathY.push(y);
    pathZ.push(isLowGroundPass ? Math.max(0.16, z) : Math.max(0.06, z));
  }

  const total = pathX.length;
  for (let i = 0; i < maxSamples; i++) {
    const t = i / (maxSamples - 1);
    const fIdx = t * (total - 1);
    const lo = Math.floor(fIdx);
    const hi = Math.min(total - 1, lo + 1);
    const frac = fIdx - lo;
    outPoints[i].x = lerp(pathX[lo], pathX[hi], frac);
    outPoints[i].y = lerp(pathY[lo], pathY[hi], frac);
    outPoints[i].z = lerp(pathZ[lo], pathZ[hi], frac);
  }
  return total;
}

function executePlannedSetPieceKick(
  state: MatchState,
  user: PlayerEntity,
  sp: NonNullable<MatchState['setPiece']>,
  plan: SetPieceKickPlan
) {
  state.ball.pos.x = plan.startPos.x;
  state.ball.pos.y = plan.startPos.y;
  state.ball.z = plan.startPos.z;
  let kickVx = plan.vx;
  let kickVy = plan.vy;
  let kickVz = plan.vz;
  const fkDistGoal = dist(sp.pos, { x: plan.attackX, y: PITCH_HEIGHT * 0.5 });
  if (sp.kind === 'FREE_KICK' && plan.isShot && fkDistGoal >= 29) {
    const fkSkill = clamp((user.skills.freeKick - 50) / 48, 0, 1);
    const distFactor = clamp((fkDistGoal - 28) / 14, 0.15, 1.0);
    const spreadAngle = (Math.random() - 0.5) * lerp(0.085, 0.032, fkSkill) * distFactor;
    const cosA = Math.cos(spreadAngle);
    const sinA = Math.sin(spreadAngle);
    kickVx = plan.vx * cosA - plan.vy * sinA;
    kickVy = plan.vx * sinA + plan.vy * cosA;
    kickVz += (Math.random() - 0.42) * lerp(1.35, 0.45, fkSkill) * distFactor;
  }
  const speed = Math.hypot(kickVx, kickVy);
  const targetPos = {
    x: plan.startPos.x + kickVx,
    y: plan.startPos.y + kickVy,
  };
  if (!plan.isShot) {
    user.stats.passesAttempted += 1;
    state.ball.assistCandidateId = user.id;
  }
  kickBall(
    state,
    user,
    targetPos,
    speed,
    kickVz,
    plan.isShot,
    plan.swerve,
    plan.topspinDip
  );
  if (sp.kind === 'THROW_IN') {
    user.vel.x = 0;
    user.vel.y = 0;
  }
  state.setPiece = null;
  state.playState = 'OPEN_PLAY';
}

function updateUserPlayer(
  state: MatchState,
  user: PlayerEntity,
  dt: number,
  input: InputState,
  userMoveDir: Vec2
) {
  const mx = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const my = (input.down ? 1 : 0) - (input.up ? 1 : 0);
  input.clickTargetPos = null;

  const hasBall = state.ball.ownerId === user.id;
  const activeSetPiece =
    state.playState === 'SET_PIECE' &&
    state.setPiece?.waitingKick &&
    state.setPiece.takerId === user.id &&
    state.setPiece.kind !== 'DROP_BALL'
      ? state.setPiece
      : null;

  // During a set piece, the user stands COMPLETELY STATIONARY behind the ball — WASD only steers the directional aim arrow!
  if (hasBall && activeSetPiece) {
    user.vel.x = 0;
    user.vel.y = 0;
    user.skillTimer = 0;
    user.tackleTimer = 0;
    user.slideTackleTimer = 0;

    if (activeSetPiece.aimAngle === undefined) {
      activeSetPiece.aimAngle = getSetPieceDefaultAimAngle(state, activeSetPiece);
    }
    if (Math.hypot(mx, my) > 0.05) {
      let targetAim: number;
      if (activeSetPiece.kind === 'PENALTY') {
        const { attackX } = getGoalX(user.team, state.homeAttacksRight);
        const dirSign = attackX > PITCH_WIDTH * 0.5 ? 1 : -1;
        const penDirX = mx !== 0 && mx * dirSign > 0 ? mx : dirSign;
        targetAim = clampSetPieceAimAngle(state, activeSetPiece, Math.atan2(my, penDirX));
      } else {
        targetAim = clampSetPieceAimAngle(state, activeSetPiece, Math.atan2(my, mx));
      }
      const maxTurnRate = activeSetPiece.kind === 'PENALTY' ? 0.58 : 1.32;
      const diff = normalizeAngle(targetAim - activeSetPiece.aimAngle);
      const maxStep = maxTurnRate * dt;
      if (Math.abs(diff) <= maxStep) {
        activeSetPiece.aimAngle = targetAim;
      } else {
        activeSetPiece.aimAngle = normalizeAngle(activeSetPiece.aimAngle + Math.sign(diff) * maxStep);
      }
    }
    const standPos = getSetPieceTakerStandPos(state, activeSetPiece, activeSetPiece.aimAngle);
    user.pos.x = standPos.x;
    user.pos.y = standPos.y;
    user.facing = lerpAngle(user.facing, activeSetPiece.aimAngle, 12 * dt);
    user.stamina = Math.min(100, user.stamina + 26.0 * dt);

    // 15-second timeout: auto-execute a poor rushed kick if user delays
    if (activeSetPiece.timer <= 0) {
      const { attackX } = getGoalX(user.team, state.homeAttacksRight);
      const dirSign = attackX > PITCH_WIDTH * 0.5 ? 1 : -1;
      const errAngle = (Math.random() - 0.5) * 0.95;
      const cosE = Math.cos(errAngle);
      const sinE = Math.sin(errAngle);

      if (activeSetPiece.kind === 'PENALTY' || (activeSetPiece.kind === 'FREE_KICK' && dist(activeSetPiece.pos, { x: attackX, y: PITCH_HEIGHT / 2 }) < 30)) {
        const wildSpread = (Math.random() < 0.5 ? -1 : 1) * (2.6 + Math.random() * 3.8);
        kickBall(state, user, { x: attackX, y: PITCH_HEIGHT / 2 + wildSpread }, 15.5 + Math.random() * 4.5, 3.6 + Math.random() * 2.5, true, 0);
      } else {
        const fx = Math.cos(activeSetPiece.aimAngle);
        const fy = Math.sin(activeSetPiece.aimAngle);
        const badDirX = fx * cosE - fy * sinE;
        const badDirY = fx * sinE + fy * cosE;
        const poorSpot = {
          x: clamp(activeSetPiece.pos.x + (activeSetPiece.kind === 'THROW_IN' ? dirSign * 6 : badDirX * 14), 2, PITCH_WIDTH - 2),
          y: clamp(activeSetPiece.pos.y + (activeSetPiece.kind === 'THROW_IN' ? (activeSetPiece.pos.y < PITCH_HEIGHT * 0.5 ? 6 : -6) : badDirY * 14), 2, PITCH_HEIGHT - 2),
        };
        user.stats.passesAttempted += 1;
        kickBall(state, user, poorSpot, 10.5 + Math.random() * 3.5, activeSetPiece.kind === 'CORNER' ? 3.2 : 1.1, false, 0);
      }
      pushEvent(state, {
        type: 'SET_PIECE',
        team: user.team,
        textTr: '15 saniye doldu — aceleyle kötü vuruş yapıldı!',
        textEn: '15s expired — rushed poor kick taken!',
      });
      state.setPiece = null;
      state.playState = 'OPEN_PLAY';
      return;
    }
  } else {
    const moving = Math.hypot(mx, my) > 0.05;
    const sprinting = moving && input.sprint && user.stamina > 6;

    const baseSpeed = 5.15 + (user.pace - 70) * 0.042;
    let maxSpeed = sprinting ? baseSpeed * 1.30 : baseSpeed;
    if (hasBall) maxSpeed *= 0.94;
    // Physical 1v1 shoulder jostle when an opponent presses closely beside the user
    let inShoulderDuel = false;
    if (hasBall && state.playState === 'OPEN_PLAY') {
      for (const opp of state.players) {
        if (opp.sentOff || opp.team === user.team || opp.isGK) continue;
        if (dist(user.pos, opp.pos) < 2.1) {
          inShoulderDuel = true;
          break;
        }
      }
      if (inShoulderDuel) {
        maxSpeed *= user.skillTimer > 0 ? 1.02 : 0.89;
      }
    }
    // Progressive slowdown ONLY once stamina drops below 15%
    const speedFatigue = user.stamina < 15 ? clamp((15 - user.stamina) / 15, 0, 1) : 0;
    maxSpeed *= 1 - speedFatigue * 0.42;
    if (user.actionCooldown > 0.2) maxSpeed *= 0.72;
    if (user.skillTimer > 0) maxSpeed *= 1.22;
    if (user.tackleTimer > 0) maxSpeed *= 1.28;

    // Boosted stamina regeneration whenever not sprinting, plus lighter sprint cost
    if (sprinting) {
      user.stamina = Math.max(0, user.stamina - (hasBall ? 11.2 : 10.2) * dt);
    } else if (hasBall) {
      if (inShoulderDuel) {
        user.stamina = Math.max(0, user.stamina - 1.8 * dt);
      } else {
        user.stamina = Math.min(100, user.stamina + (moving ? 2.8 : 8.5) * dt);
      }
    } else {
      user.stamina = Math.min(100, user.stamina + (moving ? 12.0 : 22.0) * dt);
    }

    if (user.slideTackleTimer > 0) {
      const dirX = Math.cos(user.facing);
      const dirY = Math.sin(user.facing);
      user.vel.x = dirX * 9.8;
      user.vel.y = dirY * 9.8;
    } else if (moving) {
      const norm = normalize(mx, my);
      user.vel.x = lerp(user.vel.x, norm.x * maxSpeed, 8.8 * dt);
      user.vel.y = lerp(user.vel.y, norm.y * maxSpeed, 8.8 * dt);
      const targetFacing = smoothHeading(norm.x, norm.y, user.facing);
      user.facing = lerpAngle(user.facing, targetFacing, 10.5 * dt);
    } else {
      user.vel.x = lerp(user.vel.x, 0, 10.0 * dt);
      user.vel.y = lerp(user.vel.y, 0, 10.0 * dt);
    }

    user.pos.x += user.vel.x * dt;
    user.pos.y += user.vel.y * dt;

    if (state.playState === 'SET_PIECE') {
      user.pos = enforceSetPieceDistance(state, user, user.pos);
    }
  }

  // Actions WITH the ball
  if (hasBall) {
    const activeSetPieceKind = activeSetPiece ? activeSetPiece.kind : null;
    const spAimAngle = activeSetPiece?.aimAngle ?? user.facing;
    const effectiveAimDir = activeSetPiece
      ? { x: Math.cos(spAimAngle), y: Math.sin(spAimAngle) }
      : userMoveDir;
    const movingNow = !activeSetPieceKind && Math.hypot(mx, my) > 0.05;

    // Exhausted heavy-touch spill: when completely out of stamina while moving, the ball slips loose ahead
    if (!activeSetPieceKind && movingNow && user.stamina <= 2.5 && user.actionCooldown <= 0) {
      const fX = Math.cos(user.facing);
      const fY = Math.sin(user.facing);
      const wobble = (Math.random() - 0.5) * 0.65;
      const slipTarget = {
        x: clamp(user.pos.x + (fX - fY * wobble) * 6.5, 1, PITCH_WIDTH - 1),
        y: clamp(user.pos.y + (fY + fX * wobble) * 6.5, 1, PITCH_HEIGHT - 1),
      };
      const spillSpeed = Math.hypot(user.vel.x, user.vel.y) + 4.0;
      kickBall(state, user, slipTarget, spillSpeed, 0.08, false, 0);
      state.ball.pickupLockTimer = 0.36;
      user.actionCooldown = 0.72;
      return;
    }

    const lowStamina = user.stamina < 15 ? clamp((15 - user.stamina) / 15, 0, 1) : 0;

    if ((input.skillQueued || input.slideQueued) && user.actionCooldown <= 0 && !activeSetPieceKind) {
      user.skillTimer = 0.38;
      user.actionCooldown = 0.85;
      user.stats.dribblesCompleted += 1;
    }

    if (activeSetPiece) {
      if ((input.passReleaseQueued || input.passQueued) && user.actionCooldown <= 0) {
        const pwr = clamp(input.passReleaseQueued ? input.passReleasePower : 0.48, 0.05, 1.0);
        const plan = computeSetPieceKickPlan(state, activeSetPiece, user, 'PASS', pwr);
        executePlannedSetPieceKick(state, user, activeSetPiece, plan);
      } else if ((input.throughReleaseQueued || input.throughQueued) && user.actionCooldown <= 0) {
        const pwr = clamp(input.throughReleaseQueued ? input.throughReleasePower : 0.56, 0.05, 1.0);
        const plan = computeSetPieceKickPlan(state, activeSetPiece, user, 'THROUGH', pwr);
        executePlannedSetPieceKick(state, user, activeSetPiece, plan);
      } else if (input.chipReleaseQueued && user.actionCooldown <= 0) {
        const pwr = clamp(input.chipReleasePower, 0.15, 1.0);
        const plan = computeSetPieceKickPlan(state, activeSetPiece, user, 'CHIP', pwr);
        if (activeSetPiece.kind === 'PENALTY') {
          setRefCallout(state, 'PENALTY', 'PANENKA!', 'PANENKA!', 2.3);
          pushEvent(state, {
            type: 'CHANCE',
            team: user.team,
            textTr: `${user.name} penaltıda harika bir Panenka denedi!`,
            textEn: `${user.name} attempts an audacious Panenka penalty!`,
          });
        }
        executePlannedSetPieceKick(state, user, activeSetPiece, plan);
      } else if (input.shootReleaseQueued && user.actionCooldown <= 0) {
        const pwr = clamp(input.shootReleasePower, 0.05, 1.0);
        const plan = computeSetPieceKickPlan(state, activeSetPiece, user, 'SHOOT', pwr);
        executePlannedSetPieceKick(state, user, activeSetPiece, plan);
      }
      return;
    }

    if ((input.passReleaseQueued || input.passQueued) && user.actionCooldown <= 0) {
      const pwr = clamp(input.passReleaseQueued ? input.passReleasePower : 0.48, 0.05, 1.0);
      const target = findBestPassTarget(user, state.players, effectiveAimDir, state.homeAttacksRight, true);
      user.stats.passesAttempted += 1;
      const fatigueErr = (Math.random() - 0.5) * lowStamina * 3.4;
      const fatigueErrY = (Math.random() - 0.5) * lowStamina * 3.4;
      const speedFatigueMult = 1 - lowStamina * 0.22;
      if (target) {
        const d = dist(user.pos, target.pos);
        const leadPos = {
          x: clamp(target.pos.x + target.vel.x * 0.22 + (pwr > 0.92 ? (Math.random() - 0.5) * 1.8 : 0) + fatigueErr, 2.5, PITCH_WIDTH - 2.5),
          y: clamp(target.pos.y + target.vel.y * 0.22 + (pwr > 0.92 ? (Math.random() - 0.5) * 1.8 : 0) + fatigueErrY, 2.5, PITCH_HEIGHT - 2.5),
        };
        user.facing = smoothHeading(leadPos.x - user.pos.x, leadPos.y - user.pos.y, user.facing);
        const naturalSpeed = clamp(8.5 + d * 0.36 + pwr * 4.2, 9.5, 20.5) * speedFatigueMult;
        const loft = pwr > 0.72 ? 3.2 + (pwr - 0.72) * 8.5 : 0.18 + pwr * 0.35;
        kickBall(state, user, leadPos, naturalSpeed, loft, false, 0);
        state.ball.assistCandidateId = user.id;
        state.lastUserPassTarget = { id: target.id, timer: 3.6 };
      } else {
        const aimDist = 10 + pwr * 18;
        const targetPos = {
          x: clamp(user.pos.x + effectiveAimDir.x * aimDist + fatigueErr, 2, PITCH_WIDTH - 2),
          y: clamp(user.pos.y + effectiveAimDir.y * aimDist + fatigueErrY, 2, PITCH_HEIGHT - 2),
        };
        user.facing = smoothHeading(effectiveAimDir.x, effectiveAimDir.y, user.facing);
        const speed = (10.5 + pwr * 11.5) * speedFatigueMult;
        const loft = pwr > 0.72 ? 3.6 : 0.28;
        kickBall(state, user, targetPos, speed, loft, false, 0);
      }
      state.setPiece = null;
      state.playState = 'OPEN_PLAY';
    } else if ((input.throughReleaseQueued || input.throughQueued) && user.actionCooldown <= 0) {
      const pwr = clamp(input.throughReleaseQueued ? input.throughReleasePower : 0.58, 0.05, 1.0);
      const { attackX } = getGoalX(user.team, state.homeAttacksRight);
      const forwardSign = attackX > PITCH_WIDTH / 2 ? 1 : -1;
      const inWideCrossingZone =
        (attackX - user.pos.x) * forwardSign < 42 &&
        Math.abs(user.pos.y - PITCH_HEIGHT * 0.5) > 13.0;
      const boxAttacker = inWideCrossingZone
        ? state.players.find(
            (m) =>
              !m.sentOff &&
              m.team === user.team &&
              m.id !== user.id &&
              !m.isGK &&
              (attackX - m.pos.x) * forwardSign < 26 &&
              Math.abs(m.pos.y - PITCH_HEIGHT * 0.5) < 16
          )
        : undefined;
      const target = boxAttacker ?? findBestPassTarget(user, state.players, effectiveAimDir, state.homeAttacksRight, true, undefined, true);
      user.stats.passesAttempted += 1;
      const fatigueErr = (Math.random() - 0.5) * lowStamina * 4.2;
      const fatigueErrY = (Math.random() - 0.5) * lowStamina * 4.2;
      const speedFatigueMult = 1 - lowStamina * 0.22;
      if (inWideCrossingZone) {
        const crossSpot = boxAttacker
          ? {
              x: clamp(boxAttacker.pos.x + forwardSign * 1.4 + fatigueErr, 5, PITCH_WIDTH - 5),
              y: clamp(lerp(boxAttacker.pos.y, PITCH_HEIGHT * 0.5, 0.35) + fatigueErrY, 18, PITCH_HEIGHT - 18),
            }
          : {
              x: clamp(attackX - forwardSign * 10.5 + fatigueErr, 5, PITCH_WIDTH - 5),
              y: clamp(PITCH_HEIGHT * 0.5 + (Math.random() - 0.5) * 4 + fatigueErrY, 18, PITCH_HEIGHT - 18),
            };
        const dCross = dist(user.pos, crossSpot);
        const swerve = (user.pos.y < PITCH_HEIGHT * 0.5 ? 1 : -1) * (attackX > PITCH_WIDTH * 0.5 ? -0.22 : 0.22);
        kickBall(
          state,
          user,
          crossSpot,
          clamp(14.5 + dCross * 0.24 + pwr * 3.5, 14.5, 21.0) * speedFatigueMult,
          8.6 + pwr * 3.6,
          false,
          swerve
        );
        state.ball.assistCandidateId = user.id;
      } else if (target) {
        const mateForwardVel = clamp(target.vel.x * forwardSign, 0, 7.5);
        const leadDist = 2.4 + mateForwardVel * 0.55 + pwr * 5.2;
        const spaceLead = {
          x: clamp(target.pos.x + forwardSign * leadDist + target.vel.x * 0.32 + fatigueErr, 4, PITCH_WIDTH - 4),
          y: clamp(target.pos.y + target.vel.y * 0.34 + fatigueErrY, 3.5, PITCH_HEIGHT - 3.5),
        };
        user.facing = smoothHeading(spaceLead.x - user.pos.x, spaceLead.y - user.pos.y, user.facing);
        const d = dist(user.pos, spaceLead);
        const laneOpen = isLaneClear(user.pos, spaceLead, state.players, user.team, 1.8);
        const isGroundThrough = laneOpen && pwr < 0.7;
        const naturalSpeed = clamp(12.2 + d * 0.32 + pwr * 5.2, 13.0, 23.0) * speedFatigueMult;
        const loft = isGroundThrough ? 0.25 + pwr * 0.45 : 6.4 + pwr * 4.2;
        kickBall(state, user, spaceLead, naturalSpeed, loft, false, 0);
        state.ball.assistCandidateId = user.id;
        state.lastUserPassTarget = { id: target.id, timer: 3.6 };
      } else {
        kickBall(
          state,
          user,
          {
            x: clamp(user.pos.x + effectiveAimDir.x * (14 + pwr * 20) + fatigueErr, 3, PITCH_WIDTH - 3),
            y: clamp(user.pos.y + effectiveAimDir.y * (14 + pwr * 20) + fatigueErrY, 3, PITCH_HEIGHT - 3),
          },
          (13.5 + pwr * 10.5) * speedFatigueMult,
          7.8 + pwr * 4.2,
          false,
          0
        );
      }
      state.setPiece = null;
      state.playState = 'OPEN_PLAY';
    } else if (input.chipReleaseQueued && user.actionCooldown <= 0) {
      const { attackX } = getGoalX(user.team, state.homeAttacksRight);
      const pwr = clamp(input.chipReleasePower, 0.15, 1.0);
      const aimOffsetY = clamp(userMoveDir.y * (GOAL_WIDTH * 0.42), -(GOAL_WIDTH * 0.44), GOAL_WIDTH * 0.44);
      executeChipShot(state, user, { x: attackX, y: PITCH_HEIGHT / 2 + aimOffsetY }, pwr, lowStamina);
      state.setPiece = null;
      state.playState = 'OPEN_PLAY';
    } else if (input.shootReleaseQueued && user.actionCooldown <= 0) {
      const { attackX } = getGoalX(user.team, state.homeAttacksRight);
      const pwr = clamp(input.shootReleasePower, 0.04, 1.0);
      const dGoalNow = Math.max(4, dist(user.pos, { x: attackX, y: PITCH_HEIGHT / 2 }));
      const aimOffsetY = clamp(userMoveDir.y * (GOAL_WIDTH * 0.44), -(GOAL_WIDTH * 0.46), GOAL_WIDTH * 0.46);

      const oppTeam: TeamSide = user.team === 'HOME' ? 'AWAY' : 'HOME';
      const inOppBox = isInPenaltyBox(state, oppTeam, user.pos);
      const shotRating = user.shooting * 0.55 + user.skills.finishing * 0.45;
      const shotPowerScale = 0.88 + clamp((shotRating - 55) / 42, 0, 1) * 0.24;

      let shotSpeed: number;
      let loft: number;
      let missSpread: number;

      if (pwr < 0.22) {
        shotSpeed = (18.8 + pwr * 22.0) * shotPowerScale;
        loft = 0.55 + pwr * 1.5;
        missSpread = (Math.random() - 0.5) * 1.4;
      } else if (dGoalNow < 24 && pwr > 0.84) {
        const overP = (pwr - 0.84) / 0.16;
        shotSpeed = (26.5 + overP * 6.5) * shotPowerScale;
        const targetGoalZ = GOAL_HEIGHT + 0.85 + overP * 2.4;
        const tGoal = dGoalNow / Math.max(18, shotSpeed);
        loft = (targetGoalZ + 0.5 * 11.2 * tGoal * tGoal) / Math.max(0.24, tGoal);
        missSpread = (Math.random() < 0.5 ? -1 : 1) * (1.8 + overP * 3.6);
      } else if (pwr <= 0.80) {
        const normP = (pwr - 0.22) / 0.58;
        shotSpeed = (20.5 + normP * 11.5) * shotPowerScale;
        loft = 0.95 + normP * 2.55;
        missSpread = (Math.random() - 0.5) * (inOppBox ? 1.15 : 1.55);
      } else {
        const overP = (pwr - 0.80) / 0.20;
        shotSpeed = (28.0 + overP * 6.5) * shotPowerScale;
        loft = 4.0 + overP * 3.2;
        missSpread = (Math.random() - 0.5) * (3.0 + overP * 4.5);
      }

      const swerve = (Math.random() - 0.5) * 0.22;
      shotSpeed *= 1 - lowStamina * 0.20;
      missSpread += (Math.random() - 0.5) * lowStamina * 5.8;
      loft = Math.max(0.2, loft + (Math.random() - 0.3) * lowStamina * 2.6);

      const goalTarget = {
        x: attackX,
        y: PITCH_HEIGHT / 2 + aimOffsetY + missSpread,
      };
      kickBall(state, user, goalTarget, shotSpeed, loft, true, swerve, 0);
      state.setPiece = null;
      state.playState = 'OPEN_PLAY';
    } else if (state.playState === 'KICKOFF') {
      if (movingNow) state.playState = 'OPEN_PLAY';
    }
    return;
  }

  // Clear charge if user lost possession
  input.chargeAction = 'NONE';
  input.chargePower = 0;
  input.shootHeld = false;
  input.shootPower = 0;

  // Actions WITHOUT the ball: distinguish ground pass call [E] vs aerial lofted pass call [F/Q]
  if (input.throughQueued) {
    user.callPassTimer = 2.1;
    user.callPassKind = 'LOFTED';
    matchAudio.playCallPass();
  } else if (input.passQueued) {
    user.callPassTimer = 2.1;
    user.callPassKind = 'GROUND';
    matchAudio.playCallPass();
  }

  const ballOwner = getPlayerById(state.players, state.ball.ownerId);
  const canChallenge =
    ballOwner && ballOwner.team !== user.team && state.ball.gkHoldTimer <= 0 && !state.setPiece?.waitingKick;

  if (input.slideQueued && user.actionCooldown <= 0) {
    user.slideTackleTimer = 0.35;
    user.actionCooldown = 0.95;
    matchAudio.playTackle();
  }

  if (user.slideTackleTimer > 0 && canChallenge && ballOwner && dist(user.pos, ballOwner.pos) < 1.65) {
    user.slideTackleTimer = 0;
    user.actionCooldown = 1.0;
    evaluateTackle(state, user, ballOwner, true);
  } else if (input.shootReleaseQueued && user.actionCooldown <= 0) {
    user.tackleTimer = 0.28;
    user.actionCooldown = 0.65;
    const toBall = normalize(state.ball.pos.x - user.pos.x, state.ball.pos.y - user.pos.y);
    user.vel.x = toBall.x * 11.2;
    user.vel.y = toBall.y * 11.2;
    matchAudio.playTackle();
    if (canChallenge && ballOwner && dist(user.pos, ballOwner.pos) < 1.50) {
      evaluateTackle(state, user, ballOwner, false);
    }
  }
}

function updateAIPlayer(
  state: MatchState,
  p: PlayerEntity,
  dt: number,
  ballOwner: PlayerEntity | undefined,
  possessionTeam: TeamSide | null,
  isPrimaryPress: boolean,
  isCover: boolean
) {
  const hasBall = ballOwner?.id === p.id;
  const { attackX, defendX } = getGoalX(p.team, state.homeAttacksRight);
  const dirSign = attackX > PITCH_WIDTH / 2 ? 1 : -1;

  // Solo Shooting Lab mode: keep opposing outfielders & HOME teammates clear of the shooting zone
  if (state.soloPracticeMode && !p.isGK && !p.isUser) {
    const userDefendX = state.homeAttacksRight ? 0 : PITCH_WIDTH;
    const uSign = userDefendX === 0 ? 1 : -1;
    const slotIdx = p.number % 5;
    const parkX =
      p.team === 'AWAY'
        ? clamp(userDefendX + uSign * (12 + (p.number % 4) * 5.5), 6, PITCH_WIDTH - 6)
        : clamp(userDefendX + uSign * (24 + (p.number % 4) * 5.5), 8, PITCH_WIDTH - 8);
    const parkY = clamp(8 + slotIdx * 13.5, 5, PITCH_HEIGHT - 5);
    const dPark = dist(p.pos, { x: parkX, y: parkY });
    if (dPark > 0.6) {
      const toPark = normalize(parkX - p.pos.x, parkY - p.pos.y);
      p.vel.x = lerp(p.vel.x, toPark.x * 7.5, 8 * dt);
      p.vel.y = lerp(p.vel.y, toPark.y * 7.5, 8 * dt);
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.facing = lerpAngle(p.facing, smoothHeading(p.vel.x, p.vel.y, p.facing), 8 * dt);
      p.stridePhase += Math.hypot(p.vel.x, p.vel.y) * dt * 2.0;
    } else {
      p.vel.x *= 0.8;
      p.vel.y *= 0.8;
      p.facing = lerpAngle(p.facing, smoothHeading(state.ball.pos.x - p.pos.x, state.ball.pos.y - p.pos.y, p.facing), 6 * dt);
    }
    return;
  }

  if (hasBall) {
    if (state.playState === 'KICKOFF') {
      state.playState = 'OPEN_PLAY';
    }

    const goalPos = { x: attackX, y: PITCH_HEIGHT / 2 };
    const goalDist = dist(p.pos, goalPos);
    const nearestOpp = findNearestOpponent(p, state.players);
    const oppDist = nearestOpp ? dist(p.pos, nearestOpp.pos) : 25;

    // Handling set pieces (penalty, corner, throw-in, free kick, goal kick, drop ball)
    if (state.playState === 'SET_PIECE' && state.setPiece?.waitingKick) {
      const sp = state.setPiece;
      const stand = getSetPieceTakerStandPos(state, sp);
      p.pos.x = stand.x;
      p.pos.y = stand.y;
      p.vel.x = 0;
      p.vel.y = 0;
      p.facing = lerpAngle(p.facing, stand.facing, 12 * dt);
      if (p.aiDecisionTimer <= 0) {
        const spKind = sp.kind;
        if (spKind === 'DROP_BALL') {
          state.setPiece = null;
          state.playState = 'OPEN_PLAY';
          p.aiDecisionTimer = 0.45;
          return;
        }
        if (spKind === 'PENALTY') {
          const cornerY = PITCH_HEIGHT / 2 + (Math.random() < 0.5 ? -1 : 1) * (GOAL_WIDTH * 0.36);
          kickBall(state, p, { x: attackX, y: cornerY }, 25.5, 2.2, true, (Math.random() - 0.5) * 0.16);
          state.setPiece = null;
          state.playState = 'OPEN_PLAY';
          return;
        }

        if (spKind === 'THROW_IN') {
          const throwInmates = state.players
            .filter((m) => !m.sentOff && m.team === p.team && m.id !== p.id && !m.isGK && dist(p.pos, m.pos) < 28)
            .sort((a, b) => {
              const aUserBonus = a.isUser && a.callPassTimer > 0 ? -10 : 0;
              const bUserBonus = b.isUser && b.callPassTimer > 0 ? -10 : 0;
              return dist(p.pos, a.pos) + aUserBonus - (dist(p.pos, b.pos) + bUserBonus);
            });
          const target = throwInmates[0] ?? findBestPassTarget(p, state.players, null, state.homeAttacksRight, false);
          p.stats.passesAttempted += 1;
          const fallbackSpot = {
            x: clamp(p.pos.x + dirSign * 9, 4, PITCH_WIDTH - 4),
            y: sp.pos.y < PITCH_HEIGHT * 0.5 ? 7.5 : PITCH_HEIGHT - 7.5,
          };
          const throwTarget = target
            ? {
                x: clamp(target.pos.x + target.vel.x * 0.2, 3, PITCH_WIDTH - 3),
                y: clamp(target.pos.y + target.vel.y * 0.2, 2.5, PITCH_HEIGHT - 2.5),
              }
            : fallbackSpot;
          const d = dist(p.pos, throwTarget);
          const throwSpeed = clamp(8.6 + d * 0.26, 9.2, 13.5);
          const throwLoft = clamp(3.1 + d * 0.05, 3.2, 4.4);
          kickBall(state, p, throwTarget, throwSpeed, throwLoft, false, 0);
          p.vel.x = 0;
          p.vel.y = 0;
          state.setPiece = null;
          state.playState = 'OPEN_PLAY';
          return;
        }

        if (spKind === 'CORNER') {
          const boxTargets = state.players.filter(
            (m) => !m.sentOff && m.team === p.team && m.id !== p.id && !m.isGK && dist(m.pos, { x: attackX, y: PITCH_HEIGHT / 2 }) < 18
          );
          const chosen = boxTargets[Math.floor(Math.random() * Math.max(1, boxTargets.length))];
          const crossSpot = chosen
            ? {
                x: clamp(lerp(chosen.pos.x, attackX, 0.2), 3, PITCH_WIDTH - 3),
                y: clamp(chosen.pos.y, PITCH_HEIGHT / 2 - 7, PITCH_HEIGHT / 2 + 7),
              }
            : { x: attackX - dirSign * 9.5, y: PITCH_HEIGHT / 2 + (Math.random() - 0.5) * 4 };
          p.stats.passesAttempted += 1;
          const d = dist(p.pos, crossSpot);
          const swerveDir = getInwardCornerSwerve(sp.pos, crossSpot, 0.24);
          kickBall(state, p, crossSpot, clamp(15.2 + d * 0.22, 15.8, 21.0), 9.0 + Math.random() * 2.2, false, swerveDir);
          state.ball.assistCandidateId = p.id;
          state.setPiece = null;
          state.playState = 'OPEN_PLAY';
          return;
        }

        if (spKind === 'GOAL_KICK') {
          if (state.ball.z > 0.05) {
            return;
          }
          p.facing = dirSign > 0 ? 0 : Math.PI;
          const shortCandidates = state.players
            .filter(
              (m) =>
                !m.sentOff &&
                m.team === p.team &&
                m.id !== p.id &&
                !m.isGK &&
                dist(p.pos, m.pos) < 28 &&
                (m.roleLabel === 'DC' || m.roleLabel === 'DL' || m.roleLabel === 'DR' || m.roleLabel === 'DM')
            )
            .sort((a, b) => dist(p.pos, a.pos) - dist(p.pos, b.pos));

          const longCandidates = state.players
            .filter(
              (m) =>
                !m.sentOff &&
                m.team === p.team &&
                m.id !== p.id &&
                !m.isGK &&
                (m.pos.x - p.pos.x) * dirSign > 32
            )
            .sort((a, b) => {
              const aUserBoost = a.isUser && a.callPassTimer > 0 ? 18 : a.isUser ? 6 : 0;
              const bUserBoost = b.isUser && b.callPassTimer > 0 ? 18 : b.isUser ? 6 : 0;
              const aRoleBoost = a.roleLabel === 'ST' || a.roleLabel === 'CAM' ? 8 : 0;
              const bRoleBoost = b.roleLabel === 'ST' || b.roleLabel === 'CAM' ? 8 : 0;
              return (bUserBoost + bRoleBoost + (b.pos.x - p.pos.x) * dirSign * 0.25) -
                (aUserBoost + aRoleBoost + (a.pos.x - p.pos.x) * dirSign * 0.25);
            });

          const chooseShort = shortCandidates.length > 0 && Math.random() < 0.26;
          if (chooseShort) {
            const mate = shortCandidates[0];
            p.stats.passesAttempted += 1;
            const d = dist(p.pos, mate.pos);
            kickBall(state, p, mate.pos, clamp(10.5 + d * 0.30, 11.5, 16.5), 0.28, false, 0);
          } else {
            const centralLong = longCandidates.filter((m) => Math.abs(m.pos.y - PITCH_HEIGHT * 0.5) < 20);
            const target = centralLong[0] ?? longCandidates[0];
            const longSpot = target
              ? {
                  x: clamp(target.pos.x + (Math.random() - 0.5) * 4, 18, PITCH_WIDTH - 18),
                  y: clamp(target.pos.y + (Math.random() - 0.5) * 5, 13, PITCH_HEIGHT - 13),
                }
              : {
                  x: clamp(p.pos.x + dirSign * 56, 22, PITCH_WIDTH - 22),
                  y: clamp(PITCH_HEIGHT * 0.5 + (Math.random() - 0.5) * 18, 15, PITCH_HEIGHT - 15),
                };
            p.stats.passesAttempted += 1;
            const d = dist(p.pos, longSpot);
            kickBall(state, p, longSpot, clamp(17.2 + d * 0.12, 18.0, 22.8), 10.6 + Math.random() * 2.2, false, 0);
          }
          state.setPiece = null;
          state.playState = 'OPEN_PLAY';
          return;
        }

        if (spKind === 'FREE_KICK') {
          const fkSkill = clamp((p.skills.freeKick - 50) / 48, 0, 1);
          const inShootAngle = Math.abs(p.pos.y - PITCH_HEIGHT / 2) < (goalDist < 27.5 ? 20.0 : 14.5);
          const aiShootChance = goalDist < 24 ? 0.85 : goalDist < 27.5 ? 0.50 : goalDist < 34 && fkSkill > 0.32 ? 0.14 : 0;
          if (goalDist < 34 && inShootAngle && Math.random() < aiShootChance) {
            const sideSign = p.pos.y < PITCH_HEIGHT * 0.5 ? -1 : 1;
            const isDistantFk = goalDist >= 27.5;
            const cornerY = PITCH_HEIGHT / 2 + sideSign * (isDistantFk ? 1.7 + Math.random() * 1.1 : 2.25 + Math.random() * 0.85);
            const missJitter = (Math.random() - 0.5) * (isDistantFk ? lerp(4.2, 1.9, fkSkill) : lerp(2.6, 0.7, fkSkill));
            const shotSpeed = isDistantFk ? lerp(21.0, 26.0, fkSkill) : lerp(20.5, 25.0, fkSkill);
            const topspinDip = isDistantFk ? lerp(0.9, 2.5, fkSkill) : lerp(1.5, 5.0, fkSkill);
            const gEff = 11.2 + topspinDip;
            const tGoal = goalDist / Math.max(16, shotSpeed * 0.94);
            const targetZ = isDistantFk
              ? lerp(2.55, 1.85, fkSkill) + (Math.random() - 0.35) * 1.15
              : lerp(2.25, 1.72, fkSkill);
            const loftVz = clamp((targetZ + 0.5 * gEff * tGoal * tGoal) / Math.max(0.45, tGoal), 5.6, 11.4);
            const swerve = sideSign * (attackX > PITCH_WIDTH * 0.5 ? 0.24 : -0.24) * (0.40 + fkSkill * 0.65);
            kickBall(state, p, { x: attackX, y: cornerY + missJitter }, shotSpeed, loftVz, true, swerve, topspinDip);
            state.setPiece = null;
            state.playState = 'OPEN_PLAY';
            return;
          }

          // Crossing-distance free kicks: swing a true high aerial ball into the penalty box!
          if (goalDist >= 24 && goalDist < 52) {
            const boxTargets = state.players.filter(
              (m) =>
                !m.sentOff &&
                m.team === p.team &&
                m.id !== p.id &&
                !m.isGK &&
                dist(m.pos, { x: attackX, y: PITCH_HEIGHT / 2 }) < 19
            );
            if (boxTargets.length > 0 && (goalDist >= 29 || !inShootAngle)) {
              const chosen = boxTargets[Math.floor(Math.random() * boxTargets.length)];
              const crossSpot = {
                x: clamp(lerp(chosen.pos.x, attackX, 0.22), 4, PITCH_WIDTH - 4),
                y: clamp(lerp(chosen.pos.y, PITCH_HEIGHT / 2, 0.25) + (Math.random() - 0.5) * 1.8, PITCH_HEIGHT / 2 - 8, PITCH_HEIGHT / 2 + 8),
              };
              p.stats.passesAttempted += 1;
              const dCross = dist(p.pos, crossSpot);
              const swerveDir = (sp.pos.y < PITCH_HEIGHT * 0.5 ? 1 : -1) * (attackX > PITCH_WIDTH * 0.5 ? -0.22 : 0.22);
              kickBall(state, p, crossSpot, clamp(15.0 + dCross * 0.20, 15.5, 21.0), 8.8 + Math.random() * 2.0, false, swerveDir);
              state.ball.assistCandidateId = p.id;
              state.setPiece = null;
              state.playState = 'OPEN_PLAY';
              return;
            }
          }
        }

        const target = findBestPassTarget(p, state.players, null, state.homeAttacksRight, false);
        if (target) {
          p.stats.passesAttempted += 1;
          const d = dist(p.pos, target.pos);
          const loft = d > 22 ? 7.6 + Math.random() * 2.0 : 0.4;
          kickBall(state, p, target.pos, clamp(11.5 + d * 0.36, 12.5, 21.5), loft, false, 0);
          state.setPiece = null;
          state.playState = 'OPEN_PLAY';
          return;
        }
        state.setPiece = null;
        state.playState = 'OPEN_PLAY';
      }
      return;
    }

    // Goalkeeper holds ball calmly until opponents clear the box & teammates fan out before distributing
    if (p.isGK) {
      // In Solo Shooting mode, quickly return caught ball back out to the user so shooting drills stay seamless
      if (state.soloPracticeMode && p.team === 'AWAY') {
        p.vel.x *= 0.82;
        p.vel.y *= 0.82;
        const userTarget = state.players.find((m) => m.isUser && !m.sentOff);
        if (userTarget) {
          p.facing = lerpAngle(p.facing, smoothHeading(userTarget.pos.x - p.pos.x, userTarget.pos.y - p.pos.y, p.facing), 10 * dt);
          if (p.actionCooldown <= 0 && state.ball.gkHoldTimer < 2.2) {
            const dBack = dist(p.pos, userTarget.pos);
            kickBall(state, p, userTarget.pos, clamp(12.5 + dBack * 0.25, 13.0, 20.5), dBack > 24 ? 6.5 : 0.4, false, 0);
            p.aiDecisionTimer = 0.5;
          }
        }
        return;
      }

      const distOffGoalLine = Math.abs(p.pos.x - defendX);
      if (distOffGoalLine < 3.6) {
        const safePos = {
          x: defendX === 0 ? 3.8 : PITCH_WIDTH - 3.8,
          y: clamp(p.pos.y, PITCH_HEIGHT * 0.5 - 2.6, PITCH_HEIGHT * 0.5 + 2.6),
        };
        const toSafe = normalize(safePos.x - p.pos.x, safePos.y - p.pos.y);
        p.vel.x = lerp(p.vel.x, toSafe.x * 4.2, 10 * dt);
        p.vel.y = lerp(p.vel.y, toSafe.y * 4.2, 10 * dt);
        p.pos.x += p.vel.x * dt;
        p.pos.y += p.vel.y * dt;
        p.facing = lerpAngle(p.facing, defendX === 0 ? 0 : Math.PI, 12 * dt);
        p.stridePhase += Math.hypot(p.vel.x, p.vel.y) * dt * 2.0;
        return;
      }

      const walkForward = defendX === 0 ? 1 : -1;
      const calmWalkTargetX = defendX === 0 ? Math.min(8.2, p.pos.x + walkForward * 1.4) : Math.max(PITCH_WIDTH - 8.2, p.pos.x + walkForward * 1.4);
      const calmWalkTargetY = PITCH_HEIGHT * 0.5 + Math.sin(state.matchSeconds * 0.45) * 1.6;
      const toWalk = normalize(calmWalkTargetX - p.pos.x, calmWalkTargetY - p.pos.y);
      p.vel.x = lerp(p.vel.x, toWalk.x * 1.5, 6 * dt);
      p.vel.y = lerp(p.vel.y, toWalk.y * 1.5, 6 * dt);
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.stridePhase += Math.hypot(p.vel.x, p.vel.y) * dt * 2.0;
      p.facing = lerpAngle(p.facing, (defendX === 0 ? 0 : Math.PI) + Math.sin(state.matchSeconds * 0.7) * 0.25, 8 * dt);

      const oppTooClose = state.players.some(
        (o) => !o.sentOff && o.team !== p.team && dist(p.pos, o.pos) < 12.5
      );
      if (oppTooClose && state.ball.gkHoldTimer > 0.25) {
        return;
      }

      if (p.actionCooldown <= 0 && p.aiDecisionTimer <= 0) {
        const target = findBestPassTarget(p, state.players, null, state.homeAttacksRight, false, undefined, false);
        const targetDist = target ? dist(p.pos, target.pos) : 99;
        const cleanShortOption = Boolean(
          target &&
            (target.pos.x - p.pos.x) * (defendX === 0 ? 1 : -1) > 7.5 &&
            targetDist < 28 &&
            isLaneClear(p.pos, target.pos, state.players, p.team, 3.2, false) &&
            !state.players.some((o) => !o.sentOff && o.team !== p.team && dist(o.pos, target.pos) < 6.0)
        );
        const useLongPunt = !cleanShortOption || Math.random() < 0.56;
        const puntTargetCandidate = useLongPunt
          ? findBestPassTarget(p, state.players, null, state.homeAttacksRight, false, undefined, true)
          : target;
        const rawKickTarget =
          !useLongPunt && cleanShortOption && target
            ? target.pos
            : puntTargetCandidate && (puntTargetCandidate.pos.x - p.pos.x) * (defendX === 0 ? 1 : -1) > 18
              ? {
                  x: clamp(puntTargetCandidate.pos.x + (defendX === 0 ? 3.0 : -3.0), 18, PITCH_WIDTH - 18),
                  y: clamp(puntTargetCandidate.pos.y, 13, PITCH_HEIGHT - 13),
                }
              : {
                  x: clamp(p.pos.x + (defendX === 0 ? 44 : -44), 20, PITCH_WIDTH - 20),
                  y: PITCH_HEIGHT * 0.5 + (Math.random() - 0.5) * 18,
                };
        const kickTarget = {
          x: clamp(rawKickTarget.x, 16, PITCH_WIDTH - 16),
          y: clamp(rawKickTarget.y, 13, PITCH_HEIGHT - 13),
        };
        p.stats.passesAttempted += 1;
        const d = dist(p.pos, kickTarget);
        const isAerialPunt = useLongPunt || d > 24;
        kickBall(
          state,
          p,
          kickTarget,
          isAerialPunt ? clamp(17.4 + d * 0.13, 17.8, 22.4) : clamp(11.8 + d * 0.30, 12.8, 18.0),
          isAerialPunt ? 10.6 + Math.random() * 2.0 : 0.42,
          false,
          0
        );
        p.aiDecisionTimer = 0.55;
        return;
      }
      return;
    }

    // Wall-pass (give-and-go / verkaç): quick return pass ONLY to a nearby advancing teammate who just passed
    if (p.actionCooldown <= 0 && p.aiDecisionTimer > 0.3 && p.aiDecisionTimer < 0.78 && state.ball.assistCandidateId) {
      const giver = getPlayerById(state.players, state.ball.assistCandidateId);
      if (
        giver &&
        !giver.sentOff &&
        giver.team === p.team &&
        giver.id !== p.id &&
        !giver.isGK &&
        dist(p.pos, giver.pos) < 16 &&
        (giver.pos.x - p.pos.x) * dirSign > 0.5 &&
        (giver.isUser || Math.hypot(giver.vel.x, giver.vel.y) > 2.2) &&
        isLaneClear(p.pos, giver.pos, state.players, p.team, 1.8) &&
        (giver.isUser || Math.random() < 0.22)
      ) {
        p.stats.passesAttempted += 1;
        const wallLead = {
          x: clamp(giver.pos.x + dirSign * 2.4 + giver.vel.x * 0.28, 3, PITCH_WIDTH - 3),
          y: clamp(giver.pos.y + giver.vel.y * 0.28, 3, PITCH_HEIGHT - 3),
        };
        const dWall = dist(p.pos, wallLead);
        kickBall(state, p, wallLead, clamp(11 + dWall * 0.44, 12, 20), 0.28, false, 0);
        p.aiDecisionTimer = 0.45;
        return;
      }
    }

    if (oppDist < 3.2) {
      p.aiDecisionTimer = Math.min(p.aiDecisionTimer, 0.34);
    }

    const offsideLine = getOffsideLineX(state, p.team);
    const frontProbe = {
      x: clamp(p.pos.x + dirSign * 7.5, 2, PITCH_WIDTH - 2),
      y: p.pos.y,
    };
    const hasOpenFront = isLaneClear(p.pos, frontProbe, state.players, p.team, 2.3, true);

    if (p.actionCooldown <= 0 && p.aiDecisionTimer <= 0) {
      // Post-kickoff calm build-up phase: circulate clean short ground passes before probing deep
      if (state.kickoffBuildUpTimer > 0 && p.team === state.kickoffTeam && oppDist > 3.8 && goalDist > 34) {
        const buildUpTarget = findBestPassTarget(p, state.players, null, state.homeAttacksRight, false, undefined, false);
        if (buildUpTarget && dist(p.pos, buildUpTarget.pos) < 22 && isLaneClear(p.pos, buildUpTarget.pos, state.players, p.team, 1.65)) {
          const dBuild = dist(p.pos, buildUpTarget.pos);
          p.stats.passesAttempted += 1;
          const leadSpot = {
            x: clamp(buildUpTarget.pos.x + buildUpTarget.vel.x * 0.2, 3, PITCH_WIDTH - 3),
            y: clamp(buildUpTarget.pos.y + buildUpTarget.vel.y * 0.2, 3, PITCH_HEIGHT - 3),
          };
          kickBall(state, p, leadSpot, clamp(9.5 + dBuild * 0.30, 10.5, 16.5), 0.2, false, 0);
          state.ball.assistCandidateId = p.id;
          p.aiDecisionTimer = 0.68;
          return;
        }
      }

      // 1-2 return pass (verkaç): teammate who just received a pass from the user returns a crisp lead pass into space
      if (state.lastUserPassTarget && state.lastUserPassTarget.id === p.id && state.lastUserPassTarget.timer > 0) {
        const userReturn = state.players.find((u) => u.isUser && !u.sentOff && u.team === p.team);
        if (
          userReturn &&
          dist(p.pos, userReturn.pos) < 22 &&
          isLaneClear(p.pos, userReturn.pos, state.players, p.team, 1.75) &&
          (userReturn.callPassTimer > 0 || (userReturn.pos.x - p.pos.x) * dirSign > -1.5 || Math.hypot(userReturn.vel.x, userReturn.vel.y) > 2.4)
        ) {
          p.stats.passesAttempted += 1;
          const wallSpot = {
            x: clamp(userReturn.pos.x + dirSign * 2.8 + userReturn.vel.x * 0.32, 3, PITCH_WIDTH - 3),
            y: clamp(userReturn.pos.y + userReturn.vel.y * 0.32, 3, PITCH_HEIGHT - 3),
          };
          const dWall = dist(p.pos, wallSpot);
          kickBall(state, p, wallSpot, clamp(11.2 + dWall * 0.42, 12.0, 20.5), 0.25, false, 0);
          state.lastUserPassTarget = null;
          state.ball.assistCandidateId = p.id;
          p.aiDecisionTimer = 0.55;
          return;
        }
      }

      const shootRange = state.difficulty === 'WORLD_CLASS' ? 25 : state.difficulty === 'PRO' ? 23 : 21;
      const goalCenter = { x: attackX, y: PITCH_HEIGHT / 2 };
      const goalCornerOffset = GOAL_WIDTH * 0.36;
      const goalTopCorner = { x: attackX, y: PITCH_HEIGHT / 2 - goalCornerOffset };
      const goalBotCorner = { x: attackX, y: PITCH_HEIGHT / 2 + goalCornerOffset };

      const clearCenter = isLaneClear(p.pos, goalCenter, state.players, p.team, 1.35, true);
      const clearTop = isLaneClear(p.pos, goalTopCorner, state.players, p.team, 1.35, true);
      const clearBot = isLaneClear(p.pos, goalBotCorner, state.players, p.team, 1.35, true);
      const hasShotLane = clearCenter || clearTop || clearBot;

      const oppGK = state.players.find((g) => !g.sentOff && g.team !== p.team && g.isGK);

      // 1v1 Chip Shot ("aşırtma") when opposing goalkeeper rushes aggressively off the line!
      const gkRushingOut =
        oppGK &&
        Math.abs(oppGK.pos.x - attackX) > 4.6 &&
        Math.abs(p.pos.x - attackX) > Math.abs(oppGK.pos.x - attackX) + 1.4 &&
        dist(p.pos, oppGK.pos) < 16.5 &&
        dist(p.pos, oppGK.pos) > 2.2;
      if (
        gkRushingOut &&
        goalDist > 7.5 &&
        goalDist < 29 &&
        Math.abs(p.pos.y - PITCH_HEIGHT / 2) < 17.5 &&
        oppDist > 1.55
      ) {
        const chipCornerY = PITCH_HEIGHT / 2 + (oppGK.pos.y >= PITCH_HEIGHT / 2 ? -1 : 1) * (1.4 + Math.random() * 1.8);
        executeChipShot(state, p, { x: attackX, y: chipCornerY }, 0.56 + Math.random() * 0.16);
        p.aiDecisionTimer = 0.55;
        return;
      }

      const gkOutOfGoal =
        !oppGK ||
        Math.abs(oppGK.pos.x - attackX) > 5.8 ||
        Math.abs(oppGK.pos.y - PITCH_HEIGHT / 2) > GOAL_WIDTH * 0.42;

      const inFlankRedBox = (attackX - p.pos.x) * dirSign < 38 && Math.abs(p.pos.y - PITCH_HEIGHT * 0.5) > 13.5;

      // Empty / unguarded goal: shoot immediately even from long range or wider angles!
      if (
        gkOutOfGoal &&
        goalDist < 48 &&
        Math.abs(p.pos.y - PITCH_HEIGHT / 2) < (goalDist < 16 ? 23.5 : 29) &&
        (hasShotLane || Math.abs(p.pos.x - attackX) < 15)
      ) {
        const targetY = PITCH_HEIGHT / 2 + (Math.random() - 0.5) * (GOAL_WIDTH * 0.48);
        const shotSpeed = clamp(21.5 + (p.shooting / 100) * 8.5 + (goalDist > 28 ? 2.5 : 0), 21.5, 31.5);
        const shotLoft = goalDist > 26 ? clamp(4.2 + (goalDist - 26) * 0.14, 4.2, 7.2) : 1.0 + Math.random() * 1.8;
        kickBall(state, p, { x: attackX, y: targetY }, shotSpeed, shotLoft, true, (Math.random() - 0.5) * 0.16);
        p.aiDecisionTimer = 0.5;
        return;
      }

      // Close-range box chances & central/half-space finishes (suppress narrow-angle shots inside wide red flank rectangles!)
      const inCloseCentralBox = Math.abs(p.pos.x - attackX) < 19.5 && Math.abs(p.pos.y - PITCH_HEIGHT / 2) < 13.5;
      if (
        (!inFlankRedBox || goalDist < 11.0) &&
        ((inCloseCentralBox && (hasShotLane || goalDist < 15.5)) ||
          (goalDist < shootRange && Math.abs(p.pos.y - PITCH_HEIGHT / 2) < 14.5 && hasShotLane))
      ) {
        const gkSide = oppGK ? oppGK.pos.y - PITCH_HEIGHT / 2 : 0;
        const cornerBias = gkSide >= 0 ? -1 : 1;
        const spread = (Math.random() - 0.5) * 2.2;
        const targetY = PITCH_HEIGHT / 2 + cornerBias * (GOAL_WIDTH * 0.28 + Math.random() * 1.35) + spread;
        const shotSpeed = 20.5 + (p.shooting / 100) * 9.5;
        kickBall(state, p, { x: attackX, y: targetY }, shotSpeed, 1.3 + Math.random() * 2.7, true, (Math.random() - 0.5) * 0.24);
        p.aiDecisionTimer = 0.5;
        return;
      }

      // Rare long-range shots ONLY from central corridor when wide open (24m - 33m)
      if (
        !inFlankRedBox &&
        goalDist >= shootRange &&
        goalDist < 33 &&
        Math.abs(p.pos.y - PITCH_HEIGHT / 2) < 11.5 &&
        oppDist > 4.6 &&
        hasShotLane &&
        Math.random() < 0.075
      ) {
        const targetY = PITCH_HEIGHT / 2 + (Math.random() - 0.5) * 5.8;
        const shotSpeed = 22.0 + (p.shooting / 100) * 8.5;
        kickBall(state, p, { x: attackX, y: targetY }, shotSpeed, 2.2 + Math.random() * 2.6, true, (Math.random() - 0.5) * 0.28);
        p.aiDecisionTimer = 0.55;
        return;
      }

      // Byline cutback / square pass into box when reaching the endline wide
      const nearBylineWide = (attackX - p.pos.x) * dirSign < 10.5 && Math.abs(p.pos.y - PITCH_HEIGHT * 0.5) > 9.0;
      if (nearBylineWide) {
        const cutbackRunner = state.players.find(
          (m) =>
            !m.sentOff &&
            m.team === p.team &&
            m.id !== p.id &&
            !m.isGK &&
            (attackX - m.pos.x) * dirSign >= 5.5 &&
            (attackX - m.pos.x) * dirSign <= 21.5 &&
            Math.abs(m.pos.y - PITCH_HEIGHT * 0.5) < 12.5 &&
            isLaneClear(p.pos, m.pos, state.players, p.team, 1.55)
        );
        if (cutbackRunner) {
          p.stats.passesAttempted += 1;
          const cutSpot = {
            x: clamp(cutbackRunner.pos.x + dirSign * 1.2, 4, PITCH_WIDTH - 4),
            y: clamp(lerp(cutbackRunner.pos.y, PITCH_HEIGHT * 0.5, 0.25), 14, PITCH_HEIGHT - 14),
          };
          const dCut = dist(p.pos, cutSpot);
          kickBall(state, p, cutSpot, clamp(12.8 + dCut * 0.32, 13.5, 18.2), 0.22, false, 0);
          state.ball.assistCandidateId = p.id;
          p.aiDecisionTimer = 0.55;
          return;
        }
      }

      // Wing crosses & cutbacks from the 4 wide flank red rectangles into penalty area (>=88% priority!)
      if (inFlankRedBox) {
        const boxTarget = state.players
          .filter(
            (m) =>
              !m.sentOff &&
              m.team === p.team &&
              m.id !== p.id &&
              !m.isGK &&
              (attackX - m.pos.x) * dirSign < 26 &&
              Math.abs(m.pos.y - PITCH_HEIGHT / 2) < 17.5
          )
          .sort((a, b) => Math.abs(a.pos.y - PITCH_HEIGHT * 0.5) - Math.abs(b.pos.y - PITCH_HEIGHT * 0.5))[0];
        if (boxTarget && Math.random() < 0.88) {
          p.stats.passesAttempted += 1;
          const leadSpot = {
            x: clamp(boxTarget.pos.x + dirSign * 1.5, 5, PITCH_WIDTH - 5),
            y: clamp(lerp(boxTarget.pos.y, PITCH_HEIGHT / 2, 0.35) + (Math.random() - 0.5) * 2.0, 16, PITCH_HEIGHT - 16),
          };
          const crossDist = dist(p.pos, leadSpot);
          const swerveDir = (p.pos.y < PITCH_HEIGHT / 2 ? 1 : -1) * (attackX > PITCH_WIDTH * 0.5 ? -0.21 : 0.21);
          kickBall(state, p, leadSpot, clamp(14.8 + crossDist * 0.22, 15.2, 21.0), 8.4 + Math.random() * 2.4, false, swerveDir);
          state.ball.assistCandidateId = p.id;
          p.aiDecisionTimer = 0.55;
          return;
        }
      }

      // Fast counter-attacks & splitting through-balls into running forwards / overlapping wingers!
      const visionSkill = clamp(p.skills.vision / 100, 0.58, 0.99);
      const isCounterContext =
        (p.pos.x - PITCH_WIDTH * 0.5) * dirSign < 14 &&
        state.players.some(
          (m) =>
            !m.sentOff &&
            m.team === p.team &&
            m.id !== p.id &&
            !m.isGK &&
            (m.pos.x - p.pos.x) * dirSign > 8.0
        );
      const runnerTarget = state.players
        .filter(
          (m) =>
            !m.sentOff &&
            m.team === p.team &&
            m.id !== p.id &&
            !m.isGK &&
            (m.pos.x - p.pos.x) * dirSign > 4.2 &&
            (m.pos.x - p.pos.x) * dirSign < 42 &&
            (m.vel.x * dirSign > 1.0 || m.aiRoleState === 'RUN_IN_BEHIND' || Math.abs(m.pos.y - PITCH_HEIGHT * 0.5) > 12.0) &&
            (m.pos.x - offsideLine) * dirSign < 0.95
        )
        .sort((a, b) => (b.pos.x - a.pos.x) * dirSign)[0];
      const throughChance = (isCounterContext ? 0.72 : 0.52) * visionSkill;
      if (runnerTarget && Math.random() < throughChance) {
        const runnerForwardVel = clamp(runnerTarget.vel.x * dirSign, 0, 7.5);
        const leadMeters = 4.6 + runnerForwardVel * 0.62 + (isCounterContext ? 3.2 : 0);
        const throughSpot = {
          x: clamp(runnerTarget.pos.x + dirSign * leadMeters, 4, PITCH_WIDTH - 4),
          y: clamp(runnerTarget.pos.y + runnerTarget.vel.y * 0.35, 3.5, PITCH_HEIGHT - 3.5),
        };
        const groundClear = isLaneClear(p.pos, throughSpot, state.players, p.team, 1.55);
        if (groundClear || dist(p.pos, throughSpot) > 13.5) {
          p.stats.passesAttempted += 1;
          const dThr = dist(p.pos, throughSpot);
          const loftThr = groundClear ? 0.25 : clamp(5.2 + dThr * 0.08, 5.5, 8.4);
          kickBall(state, p, throughSpot, clamp(13.8 + dThr * 0.28, 14.5, 22.8), loftThr, false, 0);
          state.ball.assistCandidateId = p.id;
          p.aiDecisionTimer = 0.52;
          return;
        }
      }

      const userCalling = state.players.find((u) => u.isUser && !u.sentOff && u.team === p.team && u.callPassTimer > 0);
      const shouldLookPass =
        oppDist < 4.2 ||
        Boolean(userCalling) ||
        isCounterContext ||
        p.roleLabel === 'DC' ||
        (hasOpenFront ? Math.random() < 0.34 : Math.random() < 0.58);

      if (shouldLookPass) {
        const wantsLoftedCall = Boolean(userCalling && userCalling.callPassKind === 'LOFTED');
        const tryLongSwitch =
          wantsLoftedCall ||
          ((p.roleLabel === 'DC' || p.roleLabel === 'DM' || p.roleLabel === 'CM') && Math.random() < 0.28);
        const target = findBestPassTarget(p, state.players, null, state.homeAttacksRight, false, offsideLine, tryLongSwitch);
        if (target) {
          const d = dist(p.pos, target.pos);
          const clear = isLaneClear(p.pos, target.pos, state.players, p.team, 2.0);
          const isBackward = (target.pos.x - p.pos.x) * dirSign < -2.0;
          const honoringUserCall = Boolean(target.isUser && userCalling);
          if ((hasOpenFront || goalDist < 28) && isBackward && oppDist > 3.0 && !honoringUserCall) {
            p.aiDecisionTimer = 0.35;
            return;
          }
          if (clear || oppDist < 3.4 || d > 21 || honoringUserCall) {
            p.stats.passesAttempted += 1;
            const errScale = (oppDist < 3.6 ? 0.95 : 0.38) * (1.15 - p.passing / 100);
            const targetRunningForward = (target.vel.x * dirSign) > 1.4;
            const leadX = honoringUserCall && target.callPassKind === 'LOFTED'
              ? target.pos.x + target.vel.x * 0.44 + dirSign * 2.2
              : targetRunningForward
                ? target.pos.x + target.vel.x * 0.42 + dirSign * 2.4
                : target.pos.x + target.vel.x * 0.22;
            const leadPos = {
              x: clamp(leadX + (Math.random() - 0.5) * errScale, 3.5, PITCH_WIDTH - 3.5),
              y: clamp(target.pos.y + target.vel.y * 0.3 + (Math.random() - 0.5) * errScale, 3.5, PITCH_HEIGHT - 3.5),
            };
            const loft = honoringUserCall
              ? target.callPassKind === 'LOFTED'
                ? clamp(7.4 + d * 0.08, 7.6, 10.8)
                : 0.2
              : d > 22
                ? 7.6 + Math.random() * 2.4
                : !clear && d > 16
                  ? 6.4
                  : 0.28;
            const passSpeed =
              honoringUserCall && target.callPassKind === 'LOFTED'
                ? clamp(12.0 + d * 0.28, 13.0, 22.0)
                : clamp(9.5 + d * 0.34, 10.8, 21.5);
            kickBall(state, p, leadPos, passSpeed, loft, false, 0);
            if (honoringUserCall) {
              target.callPassTimer = 0;
            }
            state.ball.assistCandidateId = p.id;
            p.aiDecisionTimer = 0.58;
            return;
          }
        }
      }

      p.aiDecisionTimer = 0.42 + Math.random() * 0.32;
    }

    // AI 1v1 skill move burst scaled by individual dribbling skill
    const dribbleSkillRate = 0.8 + (p.skills.dribbling / 100) * 1.1;
    if (
      !p.isGK &&
      p.roleLabel !== 'DC' &&
      nearestOpp &&
      oppDist > 1.85 &&
      oppDist < 4.8 &&
      p.actionCooldown <= 0 &&
      p.skillTimer <= 0 &&
      Math.random() < dt * dribbleSkillRate
    ) {
      p.skillTimer = 0.38;
      p.actionCooldown = 1.2;
      p.stats.dribblesCompleted += 1;
    }

    // Confident dribble into open half-space while shielding/evading closest defender
    let dir = normalize(attackX - p.pos.x, PITCH_HEIGHT / 2 - p.pos.y);
    if (nearestOpp && oppDist < 9.5) {
      const away = normalize(p.pos.x - nearestOpp.pos.x, p.pos.y - nearestOpp.pos.y);
      const evadeWeight = clamp((9.5 - oppDist) / 6.5, 0.22, 0.8);
      dir = normalize(
        dir.x * (1 - evadeWeight * 0.45) + away.x * evadeWeight,
        dir.y * (1 - evadeWeight * 0.45) + away.y * evadeWeight
      );
    }
    const inPhysicalDuel = oppDist < 2.05;
    const dribbleSpeed = (4.85 + (p.pace - 70) * 0.042) * (inPhysicalDuel ? 0.86 : 0.96) * (p.skillTimer > 0 ? 1.22 : 1.0) * p.tempo;
    p.vel.x = lerp(p.vel.x, dir.x * dribbleSpeed, p.accel * dt * 0.68);
    p.vel.y = lerp(p.vel.y, dir.y * dribbleSpeed, p.accel * dt * 0.68);
    p.facing = lerpAngle(p.facing, smoothHeading(p.vel.x, p.vel.y, p.facing), 9.5 * dt);
    p.pos.x += p.vel.x * dt;
    p.pos.y += p.vel.y * dt;
    return;
  }

  // Goalkeeper positioning, 1v1 rush-out & proactive airborne dive system
  if (p.isGK) {
    const isDefendingPenalty =
      (state.playState === 'SET_PIECE' && state.setPiece?.kind === 'PENALTY' && state.setPiece.team !== p.team) ||
      Boolean(state.penaltyWatch && state.penaltyWatch.team !== p.team);
    const isGkEncroach =
      (state.setPiece?.kind === 'PENALTY' && state.setPiece.waitingKick && state.setPiece.penaltyInfraction === 'GK_ENCROACH') ||
      state.penaltyWatch?.infraction === 'GK_ENCROACH';

    // Advance airborne dive vertical physics & decay cleanly
    if (p.diveTimer > 0) {
      p.diveVz -= 11.8 * dt;
      p.diveZ = Math.max(0, p.diveZ + p.diveVz * dt);
      p.pos.x += p.diveVx * dt;
      p.pos.y = clamp(p.pos.y + p.diveVy * dt, PITCH_HEIGHT * 0.5 - 4.7, PITCH_HEIGHT * 0.5 + 4.7);
      p.vel.x = p.diveVx;
      p.vel.y = p.diveVy;
      p.diveVx *= Math.max(0, 1 - 1.8 * dt);
      p.diveVy *= Math.max(0, 1 - 1.2 * dt);
      p.facing = lerpAngle(p.facing, defendX === 0 ? 0 : Math.PI, 8 * dt);
      return;
    } else {
      p.diveZ = Math.max(0, p.diveZ - 7.5 * dt);
      p.diveVz = 0;
      p.diveVx = 0;
      p.diveVy = 0;
    }

    const ballTowardsOwnGoal =
      (defendX === 0 && state.ball.vel.x < -8.5) || (defendX === PITCH_WIDTH && state.ball.vel.x > 8.5);

    // Proactive airborne dive ONLY on real incoming shots (never on normal passes!)
    if (
      state.ball.isShot &&
      !ballOwner &&
      state.ball.lastTouchTeam !== p.team &&
      ballTowardsOwnGoal &&
      Math.abs(state.ball.pos.x - defendX) < 46
    ) {
      const shotSpd = Math.hypot(state.ball.vel.x, state.ball.vel.y);
      // Penalty Panenka gamble: 76% of the time the GK commits early to a sideways dive, 24% waits/hops center!
      if (state.ball.topspinDip > 2.5 && shotSpd < 14.8 && Math.abs(state.ball.pos.x - defendX) < 13.5) {
        if (Math.random() < 0.76) {
          const gambleDir = Math.random() < 0.5 ? 1 : -1;
          p.diveDirY = gambleDir;
          p.diveVy = gambleDir * 5.8;
          p.diveVx = 0;
          p.diveTimer = 0.65;
          p.diveVz = 1.65;
        } else {
          p.diveDirY = 0;
          p.diveVy = 0;
          p.diveVx = 0;
          p.diveTimer = 0.44;
          p.diveVz = 1.85;
        }
        return;
      }

      const tHit = (p.pos.x - state.ball.pos.x) / (state.ball.vel.x || 0.001);
      if (tHit > 0.04 && tHit < 0.75) {
        const swerveInt = Math.max(0, tHit - 1 + Math.exp(-tHit));
        const predY = state.ball.pos.y + state.ball.vel.y * tHit + state.ball.vel.x * state.ball.swerve * swerveInt;
        const gEff = 11.2 + state.ball.topspinDip;
        const predZ = clamp(state.ball.z + state.ball.vz * tHit - 0.5 * gEff * tHit * tHit, 0.05, 3.0);
        if (Math.abs(predY - PITCH_HEIGHT * 0.5) < GOAL_WIDTH * 0.5 + 1.45) {
          const dy = predY - p.pos.y;
          if (Math.abs(dy) > 1.05 || predZ > 1.25) {
            const diffFactor = state.difficulty === 'WORLD_CLASS' ? 1.06 : state.difficulty === 'PRO' ? 0.92 : 0.76;
            const shotOriginD = state.ball.shotOriginDist ?? 18;
            const longShotReachBoost = clamp((shotOriginD - 25) * 0.12, 0, 1.35);
            const maxDiveLat = (7.4 + (p.defending - 75) * 0.09 + longShotReachBoost) * diffFactor;
            const reqLat = dy / Math.max(0.18, tHit);
            p.diveVy = clamp(reqLat, -maxDiveLat, maxDiveLat);
            p.diveVx = 0;
            p.diveDirY = dy >= 0 ? 1 : -1;
            p.diveTimer = clamp(tHit + 0.22, 0.42, 0.72);
            p.diveVz = predZ > 0.75 ? clamp((predZ - 0.35) / Math.max(0.22, tHit * 0.75) + 1.4, 1.8, 5.4) : 1.45;
            p.pos.y = clamp(p.pos.y + p.diveVy * dt, PITCH_HEIGHT * 0.5 - (GOAL_WIDTH * 0.5 + 0.9), PITCH_HEIGHT * 0.5 + (GOAL_WIDTH * 0.5 + 0.9));
            return;
          }
        }
      }
    }

    // 1v1 Rush-Out ("kaleci açılırsa"): close down clear breakaway attackers cleanly to force angle/chip decisions
    let rushTarget: Vec2 | null = null;
    if (
      state.playState === 'OPEN_PLAY' &&
      !isDefendingPenalty &&
      ballOwner &&
      ballOwner.team !== p.team &&
      Math.abs(ballOwner.pos.x - defendX) < 28 &&
      Math.abs(ballOwner.pos.y - PITCH_HEIGHT * 0.5) < 17.5
    ) {
      const oppGoalXDist = Math.abs(ballOwner.pos.x - defendX);
      const defendersBetween = state.players.some(
        (m) =>
          !m.sentOff &&
          m.team === p.team &&
          !m.isGK &&
          Math.abs(m.pos.x - defendX) < oppGoalXDist + 0.8 &&
          Math.abs(m.pos.y - ballOwner.pos.y) < 7.2
      );
      if (!defendersBetween || oppGoalXDist < 17.5) {
        const rushFrac = defendersBetween ? 0.30 : 0.46;
        const maxRushDepth = defendersBetween ? 8.2 : 13.8;
        const rushXDist = clamp(oppGoalXDist * rushFrac, 3.2, maxRushDepth);
        rushTarget = {
          x: defendX === 0 ? rushXDist : PITCH_WIDTH - rushXDist,
          y: clamp(lerp(PITCH_HEIGHT * 0.5, ballOwner.pos.y, 0.58), PITCH_HEIGHT * 0.5 - 6.8, PITCH_HEIGHT * 0.5 + 6.8),
        };
      }
    }

    const isDefendingCloseFreeKick =
      state.playState === 'SET_PIECE' &&
      state.setPiece?.kind === 'FREE_KICK' &&
      state.setPiece.team !== p.team &&
      !state.soloPracticeMode;
    const fkDistToGoal = state.setPiece
      ? dist(state.setPiece.pos, { x: defendX, y: PITCH_HEIGHT * 0.5 })
      : 99;

    let gkX = isDefendingPenalty
      ? isGkEncroach
        ? defendX === 0
          ? 2.45
          : PITCH_WIDTH - 2.45
        : defendX === 0
          ? 0.35
          : PITCH_WIDTH - 0.35
      : isDefendingCloseFreeKick && fkDistToGoal < 30.5
        ? defendX === 0
          ? 1.15
          : PITCH_WIDTH - 1.15
        : defendX === 0
          ? 2.4
          : PITCH_WIDTH - 2.4;

    let targetY = clamp(lerp(PITCH_HEIGHT / 2, state.ball.pos.y, 0.30), PITCH_HEIGHT / 2 - GOAL_WIDTH * 0.40, PITCH_HEIGHT / 2 + GOAL_WIDTH * 0.40);
    if (isDefendingPenalty && state.playState === 'SET_PIECE') {
      targetY = PITCH_HEIGHT / 2;
    } else if (isDefendingCloseFreeKick && state.setPiece && fkDistToGoal < 30.5) {
      // Realistic free-kick GK stance: guard the open FAR post corner opposite the wall on close/medium range
      const nearPostSide = state.setPiece.pos.y <= PITCH_HEIGHT * 0.5 ? -1 : 1;
      const farPostSide = -nearPostSide;
      const farCornerOffset = lerp(GOAL_WIDTH * 0.28, GOAL_WIDTH * 0.14, clamp((fkDistToGoal - 18) / 12.5, 0, 1));
      targetY = clamp(
        PITCH_HEIGHT * 0.5 + farPostSide * farCornerOffset,
        PITCH_HEIGHT * 0.5 - (GOAL_WIDTH * 0.5 - 1.15),
        PITCH_HEIGHT * 0.5 + (GOAL_WIDTH * 0.5 - 1.15)
      );
    } else if (isDefendingCloseFreeKick) {
      // Long-range free kick (>= 30.5m): GK holds central line to cover both posts comfortably
      targetY = clamp(lerp(PITCH_HEIGHT * 0.5, state.ball.pos.y, 0.20), PITCH_HEIGHT * 0.5 - 1.6, PITCH_HEIGHT * 0.5 + 1.6);
    } else if (rushTarget) {
      gkX = rushTarget.x;
      targetY = rushTarget.y;
    } else if (ballTowardsOwnGoal && Math.abs(state.ball.pos.x - defendX) < 46) {
      const tHit = (gkX - state.ball.pos.x) / (state.ball.vel.x || 0.001);
      if (tHit > 0 && tHit < 1.85) {
        const swerveInt = Math.max(0, tHit - 1 + Math.exp(-tHit));
        const predBallY = state.ball.pos.y + state.ball.vel.y * tHit + state.ball.vel.x * state.ball.swerve * swerveInt;
        targetY = clamp(predBallY, PITCH_HEIGHT / 2 - GOAL_WIDTH * 0.5, PITCH_HEIGHT / 2 + GOAL_WIDTH * 0.5);
      }
    }

    const toTarget = normalize(gkX - p.pos.x, targetY - p.pos.y);
    const d = dist(p.pos, { x: gkX, y: targetY });
    const gkSpeed =
      (state.difficulty === 'WORLD_CLASS' ? 7.0 : state.difficulty === 'PRO' ? 6.2 : 5.3) *
      (rushTarget ? 1.18 : state.ball.isShot ? 1.32 : 1.0);
    if (d > 0.15) {
      p.vel.x = lerp(p.vel.x, toTarget.x * Math.min(gkSpeed, d * 5.0), 9 * dt);
      p.vel.y = lerp(p.vel.y, toTarget.y * Math.min(gkSpeed, d * 5.0), 9 * dt);
    } else {
      p.vel.x *= 0.78;
      p.vel.y *= 0.78;
    }
    p.pos.x += p.vel.x * dt;
    p.pos.y += p.vel.y * dt;
    if (isDefendingPenalty) {
      p.pos.x = gkX;
    }
    const gkLook = smoothHeading(state.ball.pos.x - p.pos.x, state.ball.pos.y - p.pos.y, p.facing);
    p.facing = lerpAngle(p.facing, gkLook, 10 * dt);
    return;
  }

  // Outfield off-ball AI
  let targetPos = getDynamicAnchor(
    state,
    p,
    state.ball.pos,
    possessionTeam,
    state.homeAttacksRight,
    state.players,
    state.matchSeconds
  );

  const ballDist = dist(p.pos, state.ball.pos);
  const diffMult = state.difficulty === 'WORLD_CLASS' ? 1.12 : state.difficulty === 'PRO' ? 1.04 : 0.95;
  const isRecentKicker = state.ball.kickerId === p.id && p.actionCooldown > 0.15;

  // Predicted landing / rolling position for loose balls (handles airborne crosses & ground passes)
  const looseTarget = (() => {
    if (state.ball.z > 0.55) {
      const tLand = clamp(
        (state.ball.vz + Math.sqrt(Math.max(0, state.ball.vz * state.ball.vz + 22.4 * state.ball.z))) / 11.2,
        0.1,
        1.85
      );
      return {
        x: clamp(state.ball.pos.x + state.ball.vel.x * tLand, 1, PITCH_WIDTH - 1),
        y: clamp(state.ball.pos.y + state.ball.vel.y * tLand, 1, PITCH_HEIGHT - 1),
      };
    }
    return {
      x: clamp(state.ball.pos.x + state.ball.vel.x * 0.36, 1, PITCH_WIDTH - 1),
      y: clamp(state.ball.pos.y + state.ball.vel.y * 0.36, 1, PITCH_HEIGHT - 1),
    };
  })();

  // Loose ball / incoming pass / aerial cross pursuit
  const isAerialBoxCross =
    !ballOwner &&
    state.ball.z > 0.7 &&
    state.ball.lastTouchTeam === p.team &&
    dist(looseTarget, { x: attackX, y: PITCH_HEIGHT / 2 }) < 21 &&
    dist(p.pos, looseTarget) < 13.5;

  const gkHoldingOppBall = Boolean(ballOwner && ballOwner.isGK && ballOwner.team !== p.team && state.ball.gkHoldTimer > 0);
  const gkHoldingOwnBall = Boolean(ballOwner && ballOwner.isGK && ballOwner.team === p.team && state.ball.gkHoldTimer > 0);

  if (state.playState !== 'SET_PIECE') {
    if (!ballOwner && (isPrimaryPress || isAerialBoxCross || ((isCover || ballDist < 9.0) && !isRecentKicker))) {
      if (isPrimaryPress || isAerialBoxCross || ballDist < 9.0) {
        targetPos = looseTarget;
      } else {
        const goalSideDir = normalize(defendX - looseTarget.x, PITCH_HEIGHT / 2 - looseTarget.y);
        targetPos = {
          x: clamp(looseTarget.x + goalSideDir.x * 4.5, 4, PITCH_WIDTH - 4),
          y: clamp(looseTarget.y + goalSideDir.y * 4.5, 4, PITCH_HEIGHT - 4),
        };
      }
    } else if (gkHoldingOppBall && ballOwner) {
      // When goalkeeper catches the ball, opposing attackers retreat cleanly clear of penalty area & keeper
      const { defendX: gkDefX } = getGoalX(ballOwner.team, state.homeAttacksRight);
      const outBoxX = gkDefX === 0 ? 25.0 : PITCH_WIDTH - 25.0;
      targetPos = {
        x: gkDefX === 0 ? Math.max(targetPos.x, outBoxX) : Math.min(targetPos.x, outBoxX),
        y: targetPos.y,
      };
      const dGk = dist(targetPos, ballOwner.pos);
      if (dGk < 16.0) {
        const awayGk = normalize(targetPos.x - ballOwner.pos.x, targetPos.y - ballOwner.pos.y);
        const ax = awayGk.x || (gkDefX === 0 ? 1 : -1);
        const ay = awayGk.y;
        targetPos = {
          x: clamp(ballOwner.pos.x + ax * 16.0, 5, PITCH_WIDTH - 5),
          y: clamp(ballOwner.pos.y + ay * 16.0, 5, PITCH_HEIGHT - 5),
        };
      }
    } else if (gkHoldingOwnBall && ballOwner) {
      // When own goalkeeper holds the ball, teammates fan out wide and upfield to clear congestion!
      const { defendX: ownDefX } = getGoalX(p.team, state.homeAttacksRight);
      const forwardSign = ownDefX === 0 ? 1 : -1;
      const sideSign = p.baseAnchor.y < PITCH_HEIGHT * 0.5 ? -1 : 1;
      if (p.roleLabel === 'DL' || p.roleLabel === 'DR') {
        targetPos = {
          x: clamp(ownDefX + forwardSign * 26.0, 8, PITCH_WIDTH - 8),
          y: clamp(PITCH_HEIGHT * 0.5 + sideSign * 26.0, 6, PITCH_HEIGHT - 6),
        };
      } else if (p.roleLabel === 'DC') {
        targetPos = {
          x: clamp(ownDefX + forwardSign * 17.5, 8, PITCH_WIDTH - 8),
          y: clamp(PITCH_HEIGHT * 0.5 + sideSign * 15.0, 8, PITCH_HEIGHT - 8),
        };
      } else if (p.roleLabel === 'DM' || p.roleLabel === 'CM' || p.roleLabel === 'CAM') {
        targetPos = {
          x: clamp(ownDefX + forwardSign * (p.roleLabel === 'DM' ? 34.0 : 46.0), 12, PITCH_WIDTH - 12),
          y: clamp(lerp(PITCH_HEIGHT * 0.5, targetPos.y, 0.7), 10, PITCH_HEIGHT - 10),
        };
      } else {
        targetPos = {
          x: clamp(ownDefX + forwardSign * 64.0, 14, PITCH_WIDTH - 14),
          y: targetPos.y,
        };
      }
    } else if (isPrimaryPress && ballOwner && ballOwner.team !== p.team) {
      // Jockey onto ball-side shoulder to initiate a genuine 1v1 physical duel
      const goalSide = normalize(defendX - state.ball.pos.x, PITCH_HEIGHT / 2 - state.ball.pos.y);
      const carrierSpd = Math.hypot(ballOwner.vel.x, ballOwner.vel.y);
      const leadWeight = carrierSpd < 1.3 ? 0.0 : 0.14;
      targetPos = {
        x: clamp(ballOwner.pos.x + ballOwner.vel.x * leadWeight + goalSide.x * 1.15, 1, PITCH_WIDTH - 1),
        y: clamp(ballOwner.pos.y + ballOwner.vel.y * leadWeight + goalSide.y * 1.15, 1, PITCH_HEIGHT - 1),
      };
    } else if (isCover && ballOwner && ballOwner.team !== p.team) {
      const goalSideDir = normalize(defendX - state.ball.pos.x, PITCH_HEIGHT / 2 - state.ball.pos.y);
      targetPos = {
        x: clamp(state.ball.pos.x + goalSideDir.x * 5.0, 5, PITCH_WIDTH - 5),
        y: clamp(state.ball.pos.y + goalSideDir.y * 5.0, 5, PITCH_HEIGHT - 5),
      };
    } else if (ballOwner && ballOwner.team === p.team && ballDist < 22) {
      if (!isLaneClear(ballOwner.pos, p.pos, state.players, p.team, 2.2)) {
        const sideSign = p.pos.y < ballOwner.pos.y ? -1 : 1;
        targetPos.y = clamp(targetPos.y + sideSign * 6.0, 5, PITCH_HEIGHT - 5);
      }
    } else if (possessionTeam !== p.team) {
      if (p.roleLabel === 'DL' || p.roleLabel === 'DR') {
        const myBaseY = attacksRight ? p.baseAnchor.y : PITCH_HEIGHT - p.baseAnchor.y;
        const isTopFB = myBaseY < PITCH_HEIGHT * 0.5;
        const ballOnMyFlank = (isTopFB && state.ball.pos.y < PITCH_HEIGHT * 0.5) || (!isTopFB && state.ball.pos.y >= PITCH_HEIGHT * 0.5);
        let wingOpp: PlayerEntity | null = null;
        let bestWingScore = Infinity;
        for (const o of state.players) {
          if (o.sentOff || o.team === p.team || o.isGK) continue;
          const onMyFlank = isTopFB ? o.pos.y < PITCH_HEIGHT * 0.55 : o.pos.y > PITCH_HEIGHT * 0.45;
          if (!onMyFlank) continue;
          const depthFromDef = (o.pos.x - defendX) * dirSign;
          if (depthFromDef > PITCH_WIDTH * 0.68) continue;
          const isWinger = o.roleLabel === 'LW' || o.roleLabel === 'RW';
          const isWide = isTopFB ? o.pos.y < 19.5 : o.pos.y > PITCH_HEIGHT - 19.5;
          if (!isWinger && !isWide) continue;
          const d = dist(o.pos, targetPos);
          if (d > 18.5 && !isWinger) continue;
          const sc = d - (isWinger ? 12 : 0);
          if (sc < bestWingScore) {
            bestWingScore = sc;
            wingOpp = o;
          }
        }
        if (wingOpp) {
          const goalSideDir = normalize(defendX - wingOpp.pos.x, PITCH_HEIGHT * 0.5 - wingOpp.pos.y);
          const blend = ballOnMyFlank ? 0.78 : 0.54;
          targetPos = {
            x: clamp(lerp(targetPos.x, wingOpp.pos.x + goalSideDir.x * 1.65, blend), 5.5, PITCH_WIDTH - 5.5),
            y: clamp(lerp(targetPos.y, wingOpp.pos.y + (isTopFB ? 1.25 : -1.25), blend), 4.5, PITCH_HEIGHT - 4.5),
          };
        }
      } else {
        // Disciplined compact defensive zone marking: only shade nearby attackers on goal side without abandoning back-4 shape
        const maxMarkRadius = p.roleLabel === 'DC' ? 7.5 : 9.5;
        let dangerOpp: PlayerEntity | null = null;
        let dangerD = maxMarkRadius;
        const goalSideSign = defendX > PITCH_WIDTH * 0.5 ? 1 : -1;
        for (const o of state.players) {
          if (o.sentOff || o.team === p.team || o.isGK) continue;
          const inOwnHalf = (o.pos.x - PITCH_WIDTH * 0.5) * goalSideSign > -10;
          if (!inOwnHalf) continue;
          const od = dist(o.pos, targetPos);
          if (od < dangerD) {
            dangerD = od;
            dangerOpp = o;
          }
        }
        if (dangerOpp) {
          const goalSideDir = normalize(defendX - dangerOpp.pos.x, PITCH_HEIGHT * 0.5 - dangerOpp.pos.y);
          const blend = p.roleLabel === 'DC' ? 0.42 : 0.52;
          targetPos = {
            x: lerp(targetPos.x, dangerOpp.pos.x + goalSideDir.x * 1.45, blend),
            y: lerp(targetPos.y, dangerOpp.pos.y + goalSideDir.y * 1.45, blend),
          };
        }
      }
    }
  }

  let isWallPlayer = false;
  if (state.playState === 'SET_PIECE' && state.setPiece) {
    if (state.setPiece.kind === 'FREE_KICK') {
      isWallPlayer = getFreeKickWallIds(state, state.setPiece).includes(p.id);
    }
    targetPos = enforceSetPieceDistance(state, p, getSetPieceTargetPos(state, p, state.setPiece, targetPos));
  }

  const d = dist(p.pos, targetPos);
  const defendingBoost = possessionTeam !== p.team;
  const calmAfterThrowIn = state.ball.kickerId === p.id && p.actionCooldown > 0.55;
  const sprintingOffBall =
    !calmAfterThrowIn &&
    (isPrimaryPress ||
      (!ballOwner && ballDist < 10) ||
      (defendingBoost && (p.roleLabel === 'DC' || p.roleLabel === 'DL' || p.roleLabel === 'DR' || p.roleLabel === 'DM') && d > 4.5) ||
      (possessionTeam === p.team && d > 8 && (p.roleLabel === 'ST' || p.roleLabel === 'LW' || p.roleLabel === 'RW')));
  const rawMaxSpeed = (5.05 + (p.pace - 70) * 0.042) * diffMult * p.tempo * (sprintingOffBall ? 1.14 : 0.96);
  const maxSpeed = calmAfterThrowIn ? Math.min(rawMaxSpeed, 2.4) : rawMaxSpeed;
  const accelFactor = defendingBoost ? p.accel * dt * 0.8 : p.accel * dt * 0.62;

  if (p.slideTackleTimer > 0) {
    const dirX = Math.cos(p.facing);
    const dirY = Math.sin(p.facing);
    p.vel.x = dirX * 9.4;
    p.vel.y = dirY * 9.4;
  } else if (isWallPlayer && d <= 0.35) {
    // Free-kick wall stands strictly stationary & unified facing the ball until struck
    p.vel.x = 0;
    p.vel.y = 0;
    p.pos.x = targetPos.x;
    p.pos.y = targetPos.y;
    const lookBall = smoothHeading(state.setPiece!.pos.x - p.pos.x, state.setPiece!.pos.y - p.pos.y, p.facing);
    p.facing = lerpAngle(p.facing, lookBall, 12 * dt);
  } else if (d > (isWallPlayer ? 0.35 : 0.55)) {
    const dir = normalize(targetPos.x - p.pos.x, targetPos.y - p.pos.y);
    const desiredSpeed = d < 2.6 ? maxSpeed * clamp(d / 2.6, 0.35, 1) : maxSpeed;
    p.vel.x = lerp(p.vel.x, dir.x * desiredSpeed, accelFactor);
    p.vel.y = lerp(p.vel.y, dir.y * desiredSpeed, accelFactor);
    if (Math.hypot(p.vel.x, p.vel.y) > 0.6) {
      p.facing = lerpAngle(p.facing, smoothHeading(p.vel.x, p.vel.y, p.facing), 10 * dt);
    }
  } else if (state.playState === 'OPEN_PLAY' && !calmAfterThrowIn) {
    // Active football jockeying stance instead of freezing at zero velocity
    const lookBall = smoothHeading(state.ball.pos.x - p.pos.x, state.ball.pos.y - p.pos.y, p.facing);
    p.facing = lerpAngle(p.facing, lookBall, 9 * dt);
    const jockeyPerp = lookBall + Math.PI * 0.5;
    const jockeySpeed = Math.sin(state.matchSeconds * 0.55 + p.number) * 0.72;
    p.vel.x = lerp(p.vel.x, Math.cos(jockeyPerp) * jockeySpeed, 6 * dt);
    p.vel.y = lerp(p.vel.y, Math.sin(jockeyPerp) * jockeySpeed, 6 * dt);
  } else {
    p.vel.x = lerp(p.vel.x, 0, 10.0 * dt);
    p.vel.y = lerp(p.vel.y, 0, 10.0 * dt);
    const lookBall = smoothHeading(state.ball.pos.x - p.pos.x, state.ball.pos.y - p.pos.y, p.facing);
    p.facing = lerpAngle(p.facing, lookBall, 8 * dt);
  }

  p.pos.x += p.vel.x * dt;
  p.pos.y += p.vel.y * dt;

  if (state.playState === 'SET_PIECE' && state.setPiece && p.team !== state.setPiece.team) {
    p.pos = enforceSetPieceDistance(state, p, p.pos);
  }

  // Slide contact check during AI slide tackles (strict physical distance <= 1.65m)
  if (
    state.playState === 'OPEN_PLAY' &&
    p.slideTackleTimer > 0 &&
    ballOwner &&
    ballOwner.team !== p.team &&
    !ballOwner.isGK &&
    state.ball.gkHoldTimer <= 0 &&
    dist(p.pos, ballOwner.pos) < 1.65
  ) {
    p.slideTackleTimer = 0;
    p.actionCooldown = 1.15;
    evaluateTackle(state, p, ballOwner, true, false);
    return;
  }

  // Directional 1v1 duel & timed AI challenges (fouls ONLY happen on real slide/lunge tackle attempts!)
  if (
    state.playState === 'OPEN_PLAY' &&
    ballOwner &&
    ballOwner.team !== p.team &&
    !ballOwner.isGK &&
    state.ball.gkHoldTimer <= 0 &&
    p.actionCooldown <= 0
  ) {
    const carrierSpeed = Math.hypot(ballOwner.vel.x, ballOwner.vel.y);
    const ownerDist = dist(p.pos, ballOwner.pos);
    const toDef = normalize(p.pos.x - ballOwner.pos.x, p.pos.y - ballOwner.pos.y);
    const carrierDir =
      carrierSpeed > 0.45
        ? normalize(ballOwner.vel.x, ballOwner.vel.y)
        : { x: Math.cos(ballOwner.facing), y: Math.sin(ballOwner.facing) };
    const posDot = toDef.x * carrierDir.x + toDef.y * carrierDir.y;
    const isBehind = posDot < -0.35;
    const isBeside = posDot >= -0.35 && posDot <= 0.42;
    const isInFront = posDot > 0.42;

    const isDefenderRole = p.roleLabel === 'DC' || p.roleLabel === 'DL' || p.roleLabel === 'DR' || p.roleLabel === 'DM';
    if (isBehind) {
      // Defensive slide chase when attacker breaks past (risks SPA/DOGSO foul!)
      const outsideBox = !isInPenaltyBox(state, p.team, p.pos);
      const slideRate = isDefenderRole ? dt * 0.24 : dt * 0.14;
      if (outsideBox && (isPrimaryPress || isCover) && ownerDist > 1.3 && ownerDist < 2.45 && Math.random() < slideRate) {
        p.facing = smoothHeading(ballOwner.pos.x - p.pos.x, ballOwner.pos.y - p.pos.y, p.facing);
        p.slideTackleTimer = 0.36;
        p.actionCooldown = 1.45;
        matchAudio.playTackle();
      }
    } else if (isBeside && (isPrimaryPress || isCover) && (ballDist < 1.85 || ownerDist < 1.65)) {
      const outsideBox = !isInPenaltyBox(state, p.team, p.pos);
      if (outsideBox && isDefenderRole && ownerDist > 1.3 && ownerDist < 1.65 && Math.random() < dt * 0.42) {
        p.facing = smoothHeading(ballOwner.pos.x - p.pos.x, ballOwner.pos.y - p.pos.y, p.facing);
        p.slideTackleTimer = 0.36;
        p.actionCooldown = 1.35;
        matchAudio.playTackle();
      } else if (ballOwner.duelTimer > 0.62 && ownerDist < 1.65) {
        // Shoulder-to-shoulder 1v1 duel! Wait for duel buildup, then resolve cleanly without phantom fouls
        const carrierScore = ballOwner.pace + ballOwner.stamina * 0.35 + (ballOwner.skillTimer > 0 ? 22 : 0) + Math.random() * 24;
        const defenderScore = p.defending + p.stamina * 0.35 + Math.random() * 24;
        p.tackleTimer = 0.28;
        p.actionCooldown = 1.15;
        if (defenderScore > carrierScore) {
          evaluateTackle(state, p, ballOwner, false, false, true);
        } else {
          ballOwner.duelTimer = 0;
          matchAudio.playTackle();
        }
      }
    } else if (
      isInFront &&
      (isPrimaryPress || isCover) &&
      ownerDist < 1.50
    ) {
      // Defender is in front: active standing or sliding tackle attempt within true contact distance
      const challengeRate = carrierSpeed < 0.85 ? dt * 2.1 : dt * 1.85;
      if (Math.random() < challengeRate) {
        const outsideBox = !isInPenaltyBox(state, p.team, p.pos);
        const slideProb = isDefenderRole ? 0.34 : 0.22;
        if (outsideBox && ownerDist > 1.2 && Math.random() < slideProb) {
          p.facing = smoothHeading(ballOwner.pos.x - p.pos.x, ballOwner.pos.y - p.pos.y, p.facing);
          p.slideTackleTimer = 0.36;
          p.actionCooldown = 1.35;
          matchAudio.playTackle();
        } else {
          p.tackleTimer = 0.28;
          p.kickAnimTimer = 0.25;
          p.actionCooldown = 1.25;
          evaluateTackle(state, p, ballOwner, false, false);
        }
      }
    }
  }
}

function findNearestOpponent(p: PlayerEntity, players: PlayerEntity[]): PlayerEntity | null {
  let best: PlayerEntity | null = null;
  let bestD = Infinity;
  for (const opp of players) {
    if (opp.sentOff || opp.team === p.team || opp.isGK) continue;
    const d = dist(p.pos, opp.pos);
    if (d < bestD) {
      bestD = d;
      best = opp;
    }
  }
  return best;
}

function stepBallPhysics(state: MatchState, dt: number, input?: InputState) {
  const ball = state.ball;
  ball.pickupLockTimer = Math.max(0, ball.pickupLockTimer - dt);
  ball.gkHoldTimer = Math.max(0, ball.gkHoldTimer - dt);
  ball.freeKickShieldTimer = Math.max(0, ball.freeKickShieldTimer - dt);
  if (ball.refHit) {
    ball.refHit.timer -= dt;
    ball.refHit.cooldown = Math.max(0, ball.refHit.cooldown - dt);
    if (ball.refHit.timer <= 0) {
      ball.refHit = null;
    }
  }

  const speed = Math.hypot(ball.vel.x, ball.vel.y);
  if (!ball.ownerId && state.playState !== 'GOAL_CELEBRATION' && (speed > 6.5 || ball.z > 0.25)) {
    ball.trail.push({ x: ball.pos.x, y: ball.pos.y, z: ball.z, alpha: ball.isShot ? 0.92 : 0.68 });
    if (ball.trail.length > 21) ball.trail.shift();
  }
  const trailFade = ball.ownerId || state.playState === 'GOAL_CELEBRATION' ? dt * 10.0 : dt * 2.35;
  for (const t of ball.trail) {
    t.alpha -= trailFade;
  }
  ball.trail = ball.trail.filter((t) => t.alpha > 0.02);

  const owner = getPlayerById(state.players, ball.ownerId);

  if (owner && !owner.sentOff && state.playState !== 'GOAL_CELEBRATION') {
    const isGroundSetPieceHold =
      state.playState === 'SET_PIECE' &&
      state.setPiece?.waitingKick &&
      state.setPiece.takerId === owner.id &&
      state.setPiece.kind !== 'THROW_IN' &&
      state.setPiece.kind !== 'DROP_BALL';
    if (isGroundSetPieceHold && state.setPiece) {
      ball.pos = { ...state.setPiece.pos };
      ball.vel.x = 0;
      ball.vel.y = 0;
      ball.z = 0;
      ball.vz = 0;
      ball.swerve = 0;
      ball.topspinDip = 0;
      return;
    }

    const isThrowInHold =
      state.playState === 'SET_PIECE' &&
      state.setPiece?.kind === 'THROW_IN' &&
      state.setPiece.waitingKick &&
      state.setPiece.takerId === owner.id;
    const gkHoldingInHands =
      owner.isGK && ball.gkHoldTimer > 0 && isInPenaltyBox(state, owner.team, owner.pos);
    const facingX = Math.cos(owner.facing);
    const facingY = Math.sin(owner.facing);
    const ownerSpeed = Math.hypot(owner.vel.x, owner.vel.y);
    const tiredSlop = owner.isUser && owner.stamina < 15 ? (1 - owner.stamina / 15) * 0.55 : 0;
    const dribbleTap =
      isThrowInHold || gkHoldingInHands
        ? 0
        : Math.abs(Math.sin(owner.stridePhase * 1.4)) * clamp(ownerSpeed / 8, 0, 1) * (0.14 + tiredSlop);
    const offset = isThrowInHold
      ? 0.42
      : gkHoldingInHands
        ? 0.95
        : 1.18 + tiredSlop * 0.45 + dribbleTap;

    const targetX = clamp(owner.pos.x + facingX * offset, 0.35, PITCH_WIDTH - 0.35);
    const targetY = isThrowInHold
      ? clamp(owner.pos.y + facingY * offset, -1.75, PITCH_HEIGHT + 1.75)
      : clamp(owner.pos.y + facingY * offset, 0.35, PITCH_HEIGHT - 0.35);

    const followLerp = isThrowInHold ? 1 : Math.min(1, 20 * dt);
    ball.pos.x = lerp(ball.pos.x, targetX, followLerp);
    ball.pos.y = lerp(ball.pos.y, targetY, followLerp);
    ball.vel.x = owner.vel.x;
    ball.vel.y = owner.vel.y;
    const targetZ = isThrowInHold ? 1.45 : gkHoldingInHands ? 0.95 : 0;
    ball.z = lerp(ball.z, targetZ, Math.min(1, (isThrowInHold ? 14 : 8) * dt));
    ball.vz = 0;
    ball.swerve = 0;
    ball.topspinDip = 0;
    ball.spin += ownerSpeed * dt * 0.45;
    return;
  }

  // Free ball physics with loft, topspin dip, bounce damping & curve/swerve (TopFizigi)
  const prevX = ball.pos.x;

  if (ball.z > 0 || ball.vz !== 0) {
    ball.vz -= (11.2 + ball.topspinDip) * dt;
    ball.z += ball.vz * dt;
    if (ball.z <= 0) {
      ball.z = 0;
      ball.topspinDip = 0;
      if (ball.vz < -1.8) {
        ball.vz = -ball.vz * 0.56;
        ball.vel.x *= 0.86;
        ball.vel.y *= 0.86;
      } else {
        ball.vz = 0;
      }
    }
    ball.vel.x *= Math.max(0, 1 - 0.12 * dt);
    ball.vel.y *= Math.max(0, 1 - 0.12 * dt);
  } else {
    const drag = (1.35 + speed * 0.26) * dt;
    const newSpeed = Math.max(0, speed - drag);
    if (speed > 0.001) {
      ball.vel.x = (ball.vel.x / speed) * newSpeed;
      ball.vel.y = (ball.vel.y / speed) * newSpeed;
    }
  }

  if (Math.abs(ball.swerve) > 0.001) {
    ball.vel.x += -ball.vel.y * ball.swerve * dt;
    ball.vel.y += ball.vel.x * ball.swerve * dt;
    ball.swerve *= Math.max(0, 1 - dt);
  }

  ball.pos.x += ball.vel.x * dt;
  ball.pos.y += ball.vel.y * dt;
  ball.spin += speed * dt * 0.6;

  if (state.playState === 'GOAL_CELEBRATION') {
    if (ball.pos.x < 0) ball.pos.x = clamp(ball.pos.x, -2.0, -0.1);
    if (ball.pos.x > PITCH_WIDTH) ball.pos.x = clamp(ball.pos.x, PITCH_WIDTH + 0.1, PITCH_WIDTH + 2.0);
    ball.pos.y = clamp(ball.pos.y, PITCH_HEIGHT / 2 - GOAL_WIDTH / 2 + 0.3, PITCH_HEIGHT / 2 + GOAL_WIDTH / 2 - 0.3);
    return;
  }

  // Solid collision with Center Referee + FIFA Law 9 tracking (ball never passes through referee!)
  const centerRef = state.referees.find((r) => r.kind === 'CENTER');
  if (
    state.playState === 'OPEN_PLAY' &&
    centerRef &&
    ball.z <= 1.88 &&
    (!ball.refHit || ball.refHit.cooldown <= 0) &&
    dist(ball.pos, centerRef.pos) < 1.05
  ) {
    const normal = normalize(ball.pos.x - centerRef.pos.x, ball.pos.y - centerRef.pos.y);
    const nx = normal.x || 1;
    const ny = normal.y || 0;
    ball.pos.x = clamp(centerRef.pos.x + nx * 1.1, 0.5, PITCH_WIDTH - 0.5);
    ball.pos.y = clamp(centerRef.pos.y + ny * 1.1, 0.5, PITCH_HEIGHT - 0.5);

    const dot = ball.vel.x * nx + ball.vel.y * ny;
    if (dot < 0) {
      ball.vel.x = (ball.vel.x - 2 * dot * nx) * 0.58;
      ball.vel.y = (ball.vel.y - 2 * dot * ny) * 0.58;
    } else {
      const deflectSpd = Math.max(4.5, speed * 0.55);
      ball.vel.x = nx * deflectSpd;
      ball.vel.y = ny * deflectSpd;
    }
    ball.vz = clamp(Math.abs(ball.vz) * 0.45 + 1.1, 0.7, 3.0);
    ball.swerve *= 0.2;
    ball.pickupLockTimer = Math.max(ball.pickupLockTimer, 0.14);
    ball.refHit = {
      pos: { x: centerRef.pos.x, y: centerRef.pos.y },
      prevTeam: ball.lastTouchTeam,
      timer: 3.0,
      cooldown: 0.35,
    };
    matchAudio.playKick(0.38);
  }

  // FIFA Law 9: immediate loose-ball advantage / possession change check after hitting referee
  if (state.playState === 'OPEN_PLAY' && ball.refHit && ball.refHit.cooldown <= 0.12 && ball.refHit.prevTeam) {
    const prevTeam = ball.refHit.prevTeam;
    let minSame = Infinity;
    let minOpp = Infinity;
    for (const pl of state.players) {
      if (pl.sentOff || pl.isGK) continue;
      const dPl = dist(pl.pos, ball.pos);
      if (pl.team === prevTeam) {
        if (dPl < minSame) minSame = dPl;
      } else if (dPl < minOpp) {
        minOpp = dPl;
      }
    }
    if (minOpp + 2.2 < minSame && minOpp < 9.0) {
      triggerDroppedBall(state, ball.refHit.pos, prevTeam, 'POSSESSION');
      return;
    }
  }

  // Goalkeeper saves, aerial headers/clearances, hard-shot ricochets & loose-ball pickups
  if (ball.pickupLockTimer <= 0) {
    for (const p of state.players) {
      if (p.sentOff || p.actionCooldown > 0) continue;
      const { defendX: pDefX } = getGoalX(p.team, state.homeAttacksRight);
      const inBoxGK = p.isGK && (isInPenaltyBox(state, p.team, p.pos) || Math.abs(p.pos.x - pDefX) < 17.5);
      const isFreeKickWall = ball.freeKickShieldTimer > 0 && !inBoxGK;
      const gkRushingFar = inBoxGK && Math.abs(p.pos.x - pDefX) > 4.8 && p.diveTimer <= 0;
      const maxH = inBoxGK
        ? p.diveTimer > 0
          ? p.diveZ + 1.78
          : gkRushingFar
            ? 2.02
            : 2.42
        : isFreeKickWall
          ? 1.88 + p.wallJumpZ * 0.72
          : 2.35;
      const reach = inBoxGK ? (p.diveTimer > 0 ? 1.92 : 1.72) : isFreeKickWall ? 0.85 : p.isUser ? 1.45 : 1.25;
      if (ball.z > maxH || dist(p.pos, ball.pos) > reach) continue;

      if (inBoxGK && ball.isShot && ball.lastTouchTeam !== p.team) {
        if (p.diveTimer <= 0) {
          p.diveTimer = 0.48;
          p.diveDirY = ball.pos.y >= p.pos.y ? 1 : -1;
          p.diveVz = ball.z > 0.9 ? 2.2 : 1.2;
        }
        if (p.team === 'AWAY') state.stats.homeShotsOnTarget += 1;
        else state.stats.awayShotsOnTarget += 1;
        const shooter = getPlayerById(state.players, ball.lastTouchId);
        if (shooter) shooter.stats.shotsOnTarget += 1;

        // Save vs goal depends on shot quality (speed, corner placement, height, shot distance) + GK rating/difficulty
        const latOffset = Math.abs(ball.pos.y - p.pos.y);
        const diffSaveBonus = state.difficulty === 'WORLD_CLASS' ? 0.14 : state.difficulty === 'PRO' ? 0.04 : -0.10;
        const gkSkillBonus = ((p.defending - 82) / 100) + diffSaveBonus;
        const shotDist = ball.shotOriginDist && ball.shotOriginDist > 0 ? ball.shotOriginDist : 18;
        const longDistSaveBonus = clamp((shotDist - 24) * 0.036, 0, 0.38);
        const maxBeat = shotDist >= 29 ? 0.24 : shotDist >= 24 ? 0.48 : 0.74;
        const minBeat = shotDist >= 29 ? 0.03 : 0.08;
        const beatChance = clamp(
          (speed - 20.5) * 0.045 +
            Math.max(0, latOffset - 0.75) * 0.24 +
            (ball.z > 1.45 ? 0.16 : 0) -
            gkSkillBonus -
            longDistSaveBonus,
          minBeat,
          maxBeat
        );
        if (speed > 17.5 && Math.random() < beatChance) {
          p.actionCooldown = 0.45;
          continue;
        }
      }

      // Aerial header / volley inside penalty box on high crosses & corners!
      if (!inBoxGK && ball.z > 0.65 && ball.z <= 2.65) {
        if (ball.refHit && ball.refHit.timer > 0) {
          const hitInfo = ball.refHit;
          if (hitInfo.prevTeam && p.team !== hitInfo.prevTeam) {
            triggerDroppedBall(state, hitInfo.pos, hitInfo.prevTeam, 'POSSESSION');
            return;
          }
          ball.refHit = null;
        }
        const { attackX } = getGoalX(p.team, state.homeAttacksRight);
        const oppGoal = { x: attackX, y: PITCH_HEIGHT * 0.5 };
        if (dist(p.pos, oppGoal) < 18.5 && ball.lastTouchTeam === p.team) {
          const headerTarget = {
            x: attackX,
            y: PITCH_HEIGHT * 0.5 + (Math.random() - 0.5) * 5.0,
          };
          kickBall(state, p, headerTarget, 18.5 + Math.random() * 5.5, 0.8 + Math.random() * 1.2, true, 0);
          p.actionCooldown = 0.55;
          break;
        } else if (isInPenaltyBox(state, p.team, p.pos) && ball.lastTouchTeam !== p.team) {
          const clearDir = p.pos.x < PITCH_WIDTH * 0.5 ? 1 : -1;
          const clearTarget = {
            x: clamp(p.pos.x + clearDir * 32, 4, PITCH_WIDTH - 4),
            y: clamp(p.pos.y + (Math.random() - 0.5) * 24, 4, PITCH_HEIGHT - 4),
          };
          kickBall(state, p, clearTarget, 18.5 + Math.random() * 4.5, 4.6 + Math.random() * 1.5, false, 0);
          p.actionCooldown = 0.55;
          break;
        }
        if (ball.z > 1.8) continue;
      }

      // Very hard shots bounce off body/keeper hands back into play (with realistic outward parry angle)
      if (speed > (inBoxGK ? 19.5 : 20)) {
        const normal = normalize(ball.pos.x - p.pos.x, ball.pos.y - p.pos.y);
        const dot = ball.vel.x * normal.x + ball.vel.y * normal.y;
        const sideParryY = inBoxGK ? (ball.pos.y >= PITCH_HEIGHT * 0.5 ? 3.2 : -3.2) : 0;
        ball.vel.x = (ball.vel.x - 2 * dot * normal.x) * 0.38;
        ball.vel.y = (ball.vel.y - 2 * dot * normal.y) * 0.38 + sideParryY;
        ball.vz = 2.6;
        p.actionCooldown = 0.4;
        ball.isShot = false;
        ball.lastTouchId = p.id;
        ball.lastTouchTeam = p.team;
        ball.indirectOnly = false;
        matchAudio.playKick(0.55);
        if (inBoxGK) {
          p.savePopTimer = 0.55;
          pushEvent(state, {
            type: 'SAVE',
            team: p.team,
            textTr: `${p.name} sert şutu harika çeldi!`,
            textEn: `Superb parry by ${p.name}!`,
          });
        }
        break;
      }

      // First-time one-touch volley / pass / chip when buffered just before ball contact
      if (
        p.isUser &&
        !inBoxGK &&
        state.playState === 'OPEN_PLAY' &&
        input &&
        input.firstTouchAction !== 'NONE' &&
        input.firstTouchTimer > 0
      ) {
        if (ball.lastTouchTeam === p.team && ball.lastTouchId !== p.id) {
          if (p.team === 'HOME') state.stats.homePasses += 1;
          else state.stats.awayPasses += 1;
          const passer = getPlayerById(state.players, ball.lastTouchId);
          if (passer && !ball.isShot && passer.stats.passesCompleted < passer.stats.passesAttempted) {
            passer.stats.passesCompleted += 1;
          }
        }
        const ftAction = input.firstTouchAction;
        const pwr = clamp(input.firstTouchPower || 0.55, 0.15, 1.0);
        const mxFt = (input.right ? 1 : 0) - (input.left ? 1 : 0);
        const myFt = (input.down ? 1 : 0) - (input.up ? 1 : 0);
        const aimDir = Math.hypot(mxFt, myFt) > 0.05 ? normalize(mxFt, myFt) : { x: Math.cos(p.facing), y: Math.sin(p.facing) };
        const lowStam = p.stamina < 15 ? clamp((15 - p.stamina) / 15, 0, 1) : 0;
        const { attackX } = getGoalX(p.team, state.homeAttacksRight);

        if (ftAction === 'CHIP') {
          executeChipShot(state, p, { x: attackX, y: PITCH_HEIGHT * 0.5 + aimDir.y * (GOAL_WIDTH * 0.42) }, pwr, lowStam);
        } else if (ftAction === 'SHOOT') {
          const shotRating = p.shooting * 0.55 + p.skills.finishing * 0.45;
          const shotPowerScale = 0.88 + clamp((shotRating - 55) / 42, 0, 1) * 0.24;
          const volleySpeed = clamp((20.0 + pwr * 11.0) * shotPowerScale, 19.5, 32.5) * (1 - lowStam * 0.20);
          const volleyLoft = ball.z > 0.5 ? clamp(1.0 + pwr * 1.4, 0.8, 2.6) : 1.15 + pwr * 2.4;
          const goalY = PITCH_HEIGHT * 0.5 + aimDir.y * (GOAL_WIDTH * 0.44) + (Math.random() - 0.5) * (1.1 + lowStam * 4.2);
          kickBall(state, p, { x: attackX, y: goalY }, volleySpeed, volleyLoft, true, (Math.random() - 0.5) * 0.2);
        } else {
          const isThru = ftAction === 'THROUGH';
          const target = findBestPassTarget(p, state.players, aimDir, state.homeAttacksRight, true, undefined, isThru);
          p.stats.passesAttempted += 1;
          if (target) {
            const dFt = dist(p.pos, target.pos);
            const leadPos = {
              x: clamp(target.pos.x + target.vel.x * 0.24, 3, PITCH_WIDTH - 3),
              y: clamp(target.pos.y + target.vel.y * 0.24, 3, PITCH_HEIGHT - 3),
            };
            kickBall(
              state,
              p,
              leadPos,
              clamp(10.5 + dFt * 0.34 + pwr * 4.2, 11.5, 21.5) * (1 - lowStam * 0.2),
              isThru ? 5.6 + pwr * 3.2 : 0.24,
              false,
              0
            );
            state.ball.assistCandidateId = p.id;
            state.lastUserPassTarget = { id: target.id, timer: 3.6 };
          } else {
            kickBall(
              state,
              p,
              {
                x: clamp(p.pos.x + aimDir.x * (14 + pwr * 16), 2, PITCH_WIDTH - 2),
                y: clamp(p.pos.y + aimDir.y * (14 + pwr * 16), 2, PITCH_HEIGHT - 2),
              },
              (12.0 + pwr * 9.0) * (1 - lowStam * 0.2),
              isThru ? 5.6 + pwr * 3.2 : 0.24,
              false,
              0
            );
          }
        }
        p.callPassTimer = 0;
        input.firstTouchAction = 'NONE';
        input.firstTouchPower = 0;
        input.firstTouchTimer = 0;
        break;
      }

      // Heavy first-touch bobble ONLY on very fast passes under close opponent pressure (unpressed long passes control cleanly)
      if (!inBoxGK && !ball.isShot && speed > 15.5 && ball.lastTouchId !== p.id) {
        const underPress = state.players.some(
          (o) => !o.sentOff && o.team !== p.team && !o.isGK && dist(o.pos, p.pos) < 3.4
        );
        if (underPress && Math.random() < 0.14) {
          const touchDir = normalize(
            Math.cos(p.facing) + (Math.random() - 0.5) * 0.65,
            Math.sin(p.facing) + (Math.random() - 0.5) * 0.65
          );
          const bounceSpd = clamp(speed * 0.42, 5.0, 8.2);
          ball.vel.x = touchDir.x * bounceSpd;
          ball.vel.y = touchDir.y * bounceSpd;
          ball.vz = 0.7 + Math.random() * 0.55;
          ball.pickupLockTimer = 0.24;
          p.actionCooldown = 0.34;
          p.touchFlashTimer = 0.24;
          ball.lastTouchId = p.id;
          ball.lastTouchTeam = p.team;
          ball.indirectOnly = false;
          matchAudio.playKick(0.28);
          break;
        }
      }

      claimBall(state, p);
      break;
    }
  }

  // Goalpost & Goal Line checks
  const goalHalf = GOAL_WIDTH / 2;
  const topPostY = PITCH_HEIGHT / 2 - goalHalf;
  const botPostY = PITCH_HEIGHT / 2 + goalHalf;

  const posts: Vec2[] = [
    { x: 0, y: topPostY },
    { x: 0, y: botPostY },
    { x: PITCH_WIDTH, y: topPostY },
    { x: PITCH_WIDTH, y: botPostY },
  ];
  const kickerPlayer = getPlayerById(state.players, ball.kickerId);
  for (const post of posts) {
    if (
      !ball.isShot &&
      kickerPlayer?.isGK &&
      dist(post, kickerPlayer.pos) < 3.8 &&
      Math.abs(ball.pos.x - post.x) < 1.8
    ) {
      continue;
    }
    if (dist(ball.pos, post) < 0.35 && ball.z < GOAL_HEIGHT) {
      const bounce = normalize(ball.pos.x - post.x, ball.pos.y - post.y);
      ball.vel.x = bounce.x * speed * 0.72;
      ball.vel.y = bounce.y * speed * 0.72;
      ball.isShot = false;
      matchAudio.playPostClang();
      pushEvent(state, {
        type: 'POST',
        textTr: 'Direkten döndü! İnanılmaz bir an!',
        textEn: 'Off the woodwork! Inches away!',
      });
      return;
    }
  }

  const inGoalMouthY = ball.pos.y > topPostY + 0.15 && ball.pos.y < botPostY - 0.15 && ball.z <= GOAL_HEIGHT + 0.15;

  // Crossbar check
  if (((prevX < PITCH_WIDTH && ball.pos.x >= PITCH_WIDTH) || (prevX > 0 && ball.pos.x <= 0)) && inGoalMouthY) {
    if (Math.abs(ball.z - GOAL_HEIGHT) < 0.22) {
      ball.pos.x = prevX;
      ball.vel.x *= -0.6;
      ball.isShot = false;
      matchAudio.playPostClang();
      pushEvent(state, {
        type: 'POST',
        textTr: 'Üst direkten döndü!',
        textEn: 'Off the crossbar!',
      });
      return;
    }
  }

  if (ball.pos.x < 0) {
    if (inGoalMouthY) {
      if (ball.refHit && ball.refHit.timer > 0) {
        triggerDroppedBall(state, ball.refHit.pos, ball.refHit.prevTeam, 'GOAL');
        return;
      }
      if (ball.indirectOnly) {
        const gkSideTeam: TeamSide = state.homeAttacksRight ? 'HOME' : 'AWAY';
        awardSetPiece(state, 'GOAL_KICK', gkSideTeam, { x: 5.5, y: PITCH_HEIGHT / 2 });
        return;
      }
      const scoringTeam: TeamSide = state.homeAttacksRight ? 'AWAY' : 'HOME';
      if (state.penaltyWatch && state.penaltyWatch.infraction === 'ATK_ENCROACH') {
        const pw = state.penaltyWatch;
        state.penaltyWatch = null;
        state.ball.vel = { x: 0, y: 0 };
        state.playState = 'VAR_REVIEW';
        state.varReview = {
          reason: 'PENALTY_BOX_ENCROACH',
          stage: 'CHECKING',
          timer: 2.2,
          checkingTitleTr: 'VAR KONTROLÜ: Penaltı İhlali İnceleniyor',
          checkingTitleEn: 'VAR CHECK: Penalty Area Encroachment',
          decisionTr: 'VAR KARARI: Hücum oyuncusu erken girdi — PENALTI TEKRARI!',
          decisionEn: 'VAR DECISION: Attacker encroached — PENALTY RETAKE!',
          outcome: 'RETAKE',
          team: pw.team,
          spot: { ...pw.spot },
        };
        matchAudio.playWhistle('SHORT');
        return;
      }
      state.netRippleLeft = { intensity: 1.0, impactY: ball.pos.y, impactZ: clamp(ball.z, 0.3, GOAL_HEIGHT) };
      const tightOffside = ball.tightOffsideGoalCheck;
      ball.tightOffsideGoalCheck = null;
      handleGoalScored(state, scoringTeam);
      if (tightOffside && tightOffside.attackingTeam === scoringTeam) {
        state.playState = 'VAR_REVIEW';
        state.offsideLine = { x: tightOffside.lineX, timer: 4.5 };
        state.varReview = {
          reason: 'OFFSIDE_GOAL',
          stage: 'CHECKING',
          timer: 2.35,
          checkingTitleTr: 'VAR KONTROLÜ: Gol Ofsayt Şüphesiyle İnceleniyor',
          checkingTitleEn: 'VAR CHECK: Possible Offside in Build-Up',
          decisionTr: tightOffside.isOffside
            ? 'VAR KARARI: OFSAYT — GOL İPTAL EDİLDİ!'
            : 'VAR KARARI: Ofsayt Yok — GOL GEÇERLİ!',
          decisionEn: tightOffside.isOffside
            ? 'VAR DECISION: OFFSIDE — GOAL DISALLOWED!'
            : 'VAR DECISION: Onside — GOAL STANDS!',
          outcome: tightOffside.isOffside ? 'OVERTURNED' : 'CONFIRMED',
          team: scoringTeam,
          spot: { x: clamp(tightOffside.lineX, 3, PITCH_WIDTH - 3), y: PITCH_HEIGHT * 0.5 },
          offsideLineX: tightOffside.lineX,
          scorerId: state.goalBanner?.scorerId,
          assisterId: state.ball.assistCandidateId ?? undefined,
          isOwnGoal: state.goalBanner?.scorerName.includes('(KK)'),
        };
        matchAudio.playWhistle('SHORT');
      }
      return;
    }
    triggerEndlineSetPiece(state, 'LEFT');
    return;
  }

  if (ball.pos.x > PITCH_WIDTH) {
    if (inGoalMouthY) {
      if (ball.refHit && ball.refHit.timer > 0) {
        triggerDroppedBall(state, ball.refHit.pos, ball.refHit.prevTeam, 'GOAL');
        return;
      }
      if (ball.indirectOnly) {
        const gkSideTeam: TeamSide = state.homeAttacksRight ? 'AWAY' : 'HOME';
        awardSetPiece(state, 'GOAL_KICK', gkSideTeam, { x: PITCH_WIDTH - 5.5, y: PITCH_HEIGHT / 2 });
        return;
      }
      const scoringTeam: TeamSide = state.homeAttacksRight ? 'HOME' : 'AWAY';
      if (state.penaltyWatch && state.penaltyWatch.infraction === 'ATK_ENCROACH') {
        const pw = state.penaltyWatch;
        state.penaltyWatch = null;
        state.ball.vel = { x: 0, y: 0 };
        state.playState = 'VAR_REVIEW';
        state.varReview = {
          reason: 'PENALTY_BOX_ENCROACH',
          stage: 'CHECKING',
          timer: 2.2,
          checkingTitleTr: 'VAR KONTROLÜ: Penaltı İhlali İnceleniyor',
          checkingTitleEn: 'VAR CHECK: Penalty Area Encroachment',
          decisionTr: 'VAR KARARI: Hücum oyuncusu erken girdi — PENALTI TEKRARI!',
          decisionEn: 'VAR DECISION: Attacker encroached — PENALTY RETAKE!',
          outcome: 'RETAKE',
          team: pw.team,
          spot: { ...pw.spot },
        };
        matchAudio.playWhistle('SHORT');
        return;
      }
      state.netRippleRight = { intensity: 1.0, impactY: ball.pos.y, impactZ: clamp(ball.z, 0.3, GOAL_HEIGHT) };
      const tightOffside = ball.tightOffsideGoalCheck;
      ball.tightOffsideGoalCheck = null;
      handleGoalScored(state, scoringTeam);
      if (tightOffside && tightOffside.attackingTeam === scoringTeam) {
        state.playState = 'VAR_REVIEW';
        state.offsideLine = { x: tightOffside.lineX, timer: 4.5 };
        state.varReview = {
          reason: 'OFFSIDE_GOAL',
          stage: 'CHECKING',
          timer: 2.35,
          checkingTitleTr: 'VAR KONTROLÜ: Gol Ofsayt Şüphesiyle İnceleniyor',
          checkingTitleEn: 'VAR CHECK: Possible Offside in Build-Up',
          decisionTr: tightOffside.isOffside
            ? 'VAR KARARI: OFSAYT — GOL İPTAL EDİLDİ!'
            : 'VAR KARARI: Ofsayt Yok — GOL GEÇERLİ!',
          decisionEn: tightOffside.isOffside
            ? 'VAR DECISION: OFFSIDE — GOAL DISALLOWED!'
            : 'VAR DECISION: Onside — GOAL STANDS!',
          outcome: tightOffside.isOffside ? 'OVERTURNED' : 'CONFIRMED',
          team: scoringTeam,
          spot: { x: clamp(tightOffside.lineX, 3, PITCH_WIDTH - 3), y: PITCH_HEIGHT * 0.5 },
          offsideLineX: tightOffside.lineX,
          scorerId: state.goalBanner?.scorerId,
          assisterId: state.ball.assistCandidateId ?? undefined,
          isOwnGoal: state.goalBanner?.scorerName.includes('(KK)'),
        };
        matchAudio.playWhistle('SHORT');
      }
      return;
    }
    triggerEndlineSetPiece(state, 'RIGHT');
    return;
  }

  // Sideline Throw-in (only when moving outward or settled outside touchline, so inward throws enter smoothly)
  if (
    state.playState !== 'SET_PIECE' &&
    ((ball.pos.y < -0.04 && ball.vel.y <= 0.15) || (ball.pos.y > PITCH_HEIGHT + 0.04 && ball.vel.y >= -0.15))
  ) {
    if (state.soloPracticeMode) {
      const u = state.players.find((p) => p.isUser && !p.sentOff);
      const attackX = state.homeAttacksRight ? PITCH_WIDTH : 0;
      const dirSign = state.homeAttacksRight ? 1 : -1;
      const shootSpot = { x: clamp(attackX - dirSign * 20.5, 16, PITCH_WIDTH - 16), y: PITCH_HEIGHT * 0.5 };
      ball.vel = { x: 0, y: 0 };
      ball.z = 0;
      ball.vz = 0;
      ball.swerve = 0;
      ball.trail = [];
      if (u) {
        u.pos = { ...shootSpot };
        u.vel = { x: 0, y: 0 };
        u.facing = smoothHeading(attackX - shootSpot.x, PITCH_HEIGHT * 0.5 - shootSpot.y, 0);
        ball.pos = { x: shootSpot.x + Math.cos(u.facing) * 0.72, y: shootSpot.y + Math.sin(u.facing) * 0.72 };
        ball.ownerId = u.id;
        ball.lastTouchId = u.id;
        ball.lastTouchTeam = 'HOME';
      }
      return;
    }
    const spotY = ball.pos.y < 0 ? -1.35 : PITCH_HEIGHT + 1.35;
    const clampedX = clamp(ball.pos.x, 1.5, PITCH_WIDTH - 1.5);
    const awardingTeam: TeamSide = ball.lastTouchTeam === 'HOME' ? 'AWAY' : 'HOME';
    const flagIdx = ball.pos.y > PITCH_HEIGHT * 0.5 ? 2 : 1;
    if (state.referees[flagIdx]) state.referees[flagIdx].flagRaiseTimer = 0.95;
    awardSetPiece(state, 'THROW_IN', awardingTeam, { x: clampedX, y: spotY });
  }
}

const CELEBRATION_STYLES: CelebrationStyle[] = ['CORNER_MOB', 'KNEE_SLIDE', 'AIRPLANE', 'SPIN_JUMP'];
let nextTestCelebrationIdx = 0;

function handleGoalScored(state: MatchState, scoringTeam: TeamSide, forcedStyle?: CelebrationStyle) {
  state.playState = 'GOAL_CELEBRATION';
  state.celebrationTimer = state.soloPracticeMode ? 2.4 : 5.6;
  state.celebrationPhase = 'CELEBRATE';
  state.crowdExcitement = 1.0;

  if (scoringTeam === 'HOME') {
    state.stats.homeGoals += 1;
    state.stats.homeShotsOnTarget += 1;
  } else {
    state.stats.awayGoals += 1;
    state.stats.awayShotsOnTarget += 1;
  }

  const scorer =
    getPlayerById(state.players, state.ball.lastTouchId) ??
    state.players.find((p) => !p.sentOff && p.team === scoringTeam && p.roleLabel === 'ST')!;

  const isOwnGoal = scorer && scorer.team !== scoringTeam;
  if (scorer && !isOwnGoal) {
    scorer.stats.goals += 1;
    scorer.stats.shotsOnTarget += 1;
  }

  const assister = getPlayerById(state.players, state.ball.assistCandidateId);
  if (assister && assister.team === scoringTeam && assister.id !== scorer?.id) {
    assister.stats.assists += 1;
  }

  const style = forcedStyle ?? CELEBRATION_STYLES[Math.floor(Math.random() * CELEBRATION_STYLES.length)];
  const minute = Math.min(99, Math.max(1, Math.floor(state.matchSeconds / 60) + 1));
  state.goalBanner = {
    scorerName: isOwnGoal ? `${scorer.name} (KK)` : (scorer?.name ?? 'Goal'),
    scorerNumber: scorer?.number ?? 9,
    scorerId: scorer?.id,
    team: scoringTeam,
    minute,
    celebrationStyle: style,
  };

  matchAudio.playNetHit();
  matchAudio.playWhistle('SHORT');
  matchAudio.playGoalRoar();

  pushEvent(state, {
    type: 'GOAL',
    team: scoringTeam,
    textTr: isOwnGoal
      ? `KENDİ KALESİNE GOL! (${minute}')`
      : scorer?.isUser
        ? `GOOOL! Sen attın! ${scorer.name} (${minute}')!`
        : `GOOOL! ${scorer?.name} (${minute}') ağları sarstı!`,
    textEn: isOwnGoal
      ? `Own goal! (${minute}')`
      : `GOAL! ${scorer?.name} (${minute}') finds the back of the net!`,
  });
}

function triggerEndlineSetPiece(state: MatchState, side: 'LEFT' | 'RIGHT') {
  const ball = state.ball;
  if (state.soloPracticeMode) {
    const u = state.players.find((p) => p.isUser && !p.sentOff);
    const attackX = state.homeAttacksRight ? PITCH_WIDTH : 0;
    const dirSign = state.homeAttacksRight ? 1 : -1;
    const shootSpot = { x: clamp(attackX - dirSign * 20.5, 16, PITCH_WIDTH - 16), y: PITCH_HEIGHT * 0.5 };
    ball.vel = { x: 0, y: 0 };
    ball.z = 0;
    ball.vz = 0;
    ball.swerve = 0;
    ball.trail = [];
    if (u) {
      u.pos = { ...shootSpot };
      u.vel = { x: 0, y: 0 };
      u.facing = smoothHeading(attackX - shootSpot.x, PITCH_HEIGHT * 0.5 - shootSpot.y, 0);
      ball.pos = { x: shootSpot.x + Math.cos(u.facing) * 0.72, y: shootSpot.y + Math.sin(u.facing) * 0.72 };
      ball.ownerId = u.id;
      ball.lastTouchId = u.id;
      ball.lastTouchTeam = 'HOME';
    }
    const oppGK = state.players.find((p) => !p.sentOff && p.team === 'AWAY' && p.isGK);
    if (oppGK) {
      oppGK.pos = { x: attackX - dirSign * 1.8, y: PITCH_HEIGHT * 0.5 };
      oppGK.vel = { x: 0, y: 0 };
    }
    return;
  }

  const defendingTeam: TeamSide =
    side === 'LEFT' ? (state.homeAttacksRight ? 'HOME' : 'AWAY') : state.homeAttacksRight ? 'AWAY' : 'HOME';
  const attackingTeam: TeamSide = defendingTeam === 'HOME' ? 'AWAY' : 'HOME';

  const flagIdx = side === 'LEFT' ? 1 : 2;
  if (state.referees[flagIdx]) state.referees[flagIdx].flagRaiseTimer = 0.95;

  if (ball.lastTouchTeam === defendingTeam) {
    const cornerX = side === 'LEFT' ? 0.5 : PITCH_WIDTH - 0.5;
    const cornerY = ball.pos.y < PITCH_HEIGHT / 2 ? 0.5 : PITCH_HEIGHT - 0.5;
    awardSetPiece(state, 'CORNER', attackingTeam, { x: cornerX, y: cornerY });
  } else {
    const kickX = side === 'LEFT' ? 5.5 : PITCH_WIDTH - 5.5;
    const kickY = PITCH_HEIGHT / 2 + (ball.pos.y < PITCH_HEIGHT / 2 ? -5 : 5);
    awardSetPiece(state, 'GOAL_KICK', defendingTeam, { x: kickX, y: kickY });
  }
}

function updateReferees(state: MatchState, dt: number) {
  const bx = state.ball.pos.x;
  const by = state.ball.pos.y;
  const homeOffsideX = getOffsideLineX(state, 'HOME');
  const awayOffsideX = getOffsideLineX(state, 'AWAY');

  for (const ref of state.referees) {
    ref.flagRaiseTimer = Math.max(0, ref.flagRaiseTimer - dt);

    if (ref.kind === 'CENTER') {
      if (state.playState === 'SET_PIECE' && state.setPiece?.stage === 'FOUL_CEREMONY' && state.setPiece.foulCeremony) {
        const offender = getPlayerById(state.players, state.setPiece.foulCeremony.offenderId);
        if (offender && !offender.sentOff) {
          const awayFromSpot = normalize(ref.pos.x - offender.pos.x, ref.pos.y - offender.pos.y);
          const standSpot = {
            x: clamp(offender.pos.x + (awayFromSpot.x || 1) * 2.6, 2, PITCH_WIDTH - 2),
            y: clamp(offender.pos.y + (awayFromSpot.y || 0) * 2.6, 2, PITCH_HEIGHT - 2),
          };
          const dCer = dist(ref.pos, standSpot);
          if (dCer > 0.35) {
            const dir = normalize(standSpot.x - ref.pos.x, standSpot.y - ref.pos.y);
            const spd = Math.min(8.6, dCer * 4.2);
            ref.vel.x = lerp(ref.vel.x, dir.x * spd, 10 * dt);
            ref.vel.y = lerp(ref.vel.y, dir.y * spd, 10 * dt);
          } else {
            ref.vel.x *= 0.72;
            ref.vel.y *= 0.72;
          }
          ref.pos.x += ref.vel.x * dt;
          ref.pos.y += ref.vel.y * dt;
          ref.facing = lerpAngle(
            ref.facing,
            smoothHeading(offender.pos.x - ref.pos.x, offender.pos.y - ref.pos.y, ref.facing),
            12 * dt
          );
        }
      } else if (state.playState === 'SET_PIECE' && state.setPiece?.kind === 'DROP_BALL') {
        const spDrop = state.setPiece;
        const retreatMode = spDrop.stage === 'REF_RETREAT';
        const retreatDir = normalize(
          (spDrop.pos.x < PITCH_WIDTH * 0.5 ? 1 : -1) * 0.72,
          spDrop.pos.y < PITCH_HEIGHT * 0.5 ? 0.7 : -0.7
        );
        const dropStand = retreatMode
          ? {
              x: clamp(spDrop.pos.x + retreatDir.x * 9.2, 4, PITCH_WIDTH - 4),
              y: clamp(spDrop.pos.y + retreatDir.y * 9.2, 4, PITCH_HEIGHT - 4),
            }
          : {
              x: clamp(spDrop.pos.x + (spDrop.pos.x < PITCH_WIDTH * 0.5 ? 1.2 : -1.2), 1.5, PITCH_WIDTH - 1.5),
              y: spDrop.pos.y,
            };
        const dDrop = dist(ref.pos, dropStand);
        if (dDrop > 0.3) {
          const dir = normalize(dropStand.x - ref.pos.x, dropStand.y - ref.pos.y);
          const spd = retreatMode ? Math.min(8.4, dDrop * 3.8) : Math.min(7.5, dDrop * 3.5);
          ref.vel.x = lerp(ref.vel.x, dir.x * spd, 10 * dt);
          ref.vel.y = lerp(ref.vel.y, dir.y * spd, 10 * dt);
        } else {
          ref.vel.x *= 0.75;
          ref.vel.y *= 0.75;
        }
        ref.pos.x += ref.vel.x * dt;
        ref.pos.y += ref.vel.y * dt;
        ref.facing = lerpAngle(ref.facing, smoothHeading(spDrop.pos.x - ref.pos.x, spDrop.pos.y - ref.pos.y, ref.facing), 11 * dt);
      } else {
        // Authentic referee positioning: ~9.6m off play with strict >=4.2m ball clearance
        const t = clamp((bx - 14) / (PITCH_WIDTH - 28), 0, 1);
        const diagX = lerp(24, PITCH_WIDTH - 24, t);
        const diagY = lerp(22, PITCH_HEIGHT - 22, t);
        const offsetDir = normalize(diagX - bx + (bx > PITCH_WIDTH * 0.5 ? -4 : 4), diagY - by + (by > PITCH_HEIGHT * 0.5 ? -5 : 5));
        const desiredDist = 9.6;
        let tx = clamp(bx + offsetDir.x * desiredDist, 6, PITCH_WIDTH - 6);
        let ty = clamp(by + offsetDir.y * desiredDist, 4, PITCH_HEIGHT - 4);

        const ballSpd = Math.hypot(state.ball.vel.x, state.ball.vel.y);
        if (!state.ball.ownerId && ballSpd > 6.0 && dist(ref.pos, state.ball.pos) < 10.0) {
          const bDir = normalize(state.ball.vel.x, state.ball.vel.y);
          const toRef = { x: ref.pos.x - bx, y: ref.pos.y - by };
          const proj = toRef.x * bDir.x + toRef.y * bDir.y;
          if (proj > 0 && proj < 11) {
            const side = toRef.x * -bDir.y + toRef.y * bDir.x >= 0 ? 1 : -1;
            tx = clamp(ref.pos.x + -bDir.y * side * 4.5, 5, PITCH_WIDTH - 5);
            ty = clamp(ref.pos.y + bDir.x * side * 4.5, 4, PITCH_HEIGHT - 4);
          }
        }

        // Guarantee target & actual referee position never drift inside 4.2m of ball
        const dBallTarget = Math.hypot(tx - bx, ty - by);
        if (dBallTarget < 4.6) {
          const pushDir = dBallTarget > 0.05 ? { x: (tx - bx) / dBallTarget, y: (ty - by) / dBallTarget } : offsetDir;
          tx = clamp(bx + pushDir.x * 4.8, 4, PITCH_WIDTH - 4);
          ty = clamp(by + pushDir.y * 4.8, 4, PITCH_HEIGHT - 4);
        }

        const d = dist(ref.pos, { x: tx, y: ty });
        if (d > 0.45) {
          const dir = normalize(tx - ref.pos.x, ty - ref.pos.y);
          const spd = Math.min(8.2, d * 2.4);
          ref.vel.x = lerp(ref.vel.x, dir.x * spd, 9 * dt);
          ref.vel.y = lerp(ref.vel.y, dir.y * spd, 9 * dt);
        } else {
          ref.vel.x *= 0.82;
          ref.vel.y *= 0.82;
        }
        ref.pos.x += ref.vel.x * dt;
        ref.pos.y += ref.vel.y * dt;

        const dActual = Math.hypot(ref.pos.x - bx, ref.pos.y - by);
        if (dActual < 4.2) {
          const repel = dActual > 0.05 ? { x: (ref.pos.x - bx) / dActual, y: (ref.pos.y - by) / dActual } : offsetDir;
          ref.pos.x = clamp(bx + repel.x * 4.2, 2.5, PITCH_WIDTH - 2.5);
          ref.pos.y = clamp(by + repel.y * 4.2, 2.5, PITCH_HEIGHT - 2.5);
        }
        ref.facing = lerpAngle(ref.facing, smoothHeading(bx - ref.pos.x, by - ref.pos.y, ref.facing), 10 * dt);
      }
    } else if (ref.kind === 'FOURTH_OFFICIAL') {
      ref.pos.x = PITCH_WIDTH * 0.5;
      ref.pos.y = PITCH_HEIGHT + 1.35;
      ref.vel.x = 0;
      ref.vel.y = 0;
      ref.facing = -Math.PI / 2;
    } else if (ref.kind === 'LINESMAN_TOP') {
      const lockedOffside =
        state.offsideLine && state.offsideLine.timer > 0 && state.offsideLine.x >= PITCH_WIDTH * 0.5;
      const tx = lockedOffside
        ? state.offsideLine!.x
        : state.homeAttacksRight
          ? clamp(homeOffsideX, PITCH_WIDTH * 0.5, PITCH_WIDTH - 1)
          : clamp(awayOffsideX, PITCH_WIDTH * 0.5, PITCH_WIDTH - 1);
      const dx = tx - ref.pos.x;
      const maxSpd = lockedOffside ? 28.0 : 24.0;
      ref.vel.x = lerp(ref.vel.x, clamp(dx * 8.5, -maxSpd, maxSpd), 16 * dt);
      ref.vel.y = 0;
      ref.pos.x += ref.vel.x * dt;
      if (Math.abs(tx - ref.pos.x) < 0.08) ref.pos.x = tx;
      ref.pos.y = -1.15;
      ref.facing = Math.PI / 2;
    } else {
      const lockedOffside =
        state.offsideLine && state.offsideLine.timer > 0 && state.offsideLine.x < PITCH_WIDTH * 0.5;
      const tx = lockedOffside
        ? state.offsideLine!.x
        : state.homeAttacksRight
          ? clamp(awayOffsideX, 1, PITCH_WIDTH * 0.5)
          : clamp(homeOffsideX, 1, PITCH_WIDTH * 0.5);
      const dx = tx - ref.pos.x;
      const maxSpd = lockedOffside ? 28.0 : 24.0;
      ref.vel.x = lerp(ref.vel.x, clamp(dx * 8.5, -maxSpd, maxSpd), 16 * dt);
      ref.vel.y = 0;
      ref.pos.x += ref.vel.x * dt;
      if (Math.abs(tx - ref.pos.x) < 0.08) ref.pos.x = tx;
      ref.pos.y = PITCH_HEIGHT + 1.15;
      ref.facing = -Math.PI / 2;
    }

    const spd = Math.hypot(ref.vel.x, ref.vel.y);
    if (spd > 0.2) {
      ref.stridePhase += spd * dt * 2.3;
    }
  }
}

function updateCamera(state: MatchState, dt: number) {
  const target = {
    x: lerp(PITCH_WIDTH / 2, state.ball.pos.x, state.cameraZoom * 0.45),
    y: lerp(PITCH_HEIGHT / 2, state.ball.pos.y, state.cameraZoom * 0.35),
  };

  state.cameraPos.x = lerp(state.cameraPos.x, target.x, 5.5 * dt);
  state.cameraPos.y = lerp(state.cameraPos.y, target.y, 5.5 * dt);
}

export function triggerTestScenario(
  state: MatchState,
  kind: TestScenarioKind,
  takerSide: 'USER' | 'AI' = 'USER'
) {
  if (state.phase === 'PRE_MATCH' || state.phase === 'HALFTIME' || state.phase === 'FULL_TIME') {
    state.phase = 'FIRST_HALF';
  }
  state.paused = false;
  state.goalBanner = null;
  state.offsideLine = null;
  state.activeNotification = null;
  state.refCallout = null;
  state.activeSubstitution = null;
  state.subSequence = null;
  state.setPiece = null;
  state.pendingSetPieceChoice = null;
  state.kickoffBuildUpTimer = 0;
  state.lastUserPassTarget = null;
  state.varReview = null;
  state.penaltyWatch = null;
  state.ball.trail = [];
  state.ball.swerve = 0;
  state.ball.ownerId = null;
  state.ball.pickupLockTimer = 0;
  state.ball.refHit = null;
  state.ball.tightOffsideGoalCheck = null;
  state.soloPracticeMode = false;

  const user = state.players.find((p) => p.isUser)!;
  const userAttacksRight = state.homeAttacksRight;
  const dirSign = userAttacksRight ? 1 : -1;
  const attackX = userAttacksRight ? PITCH_WIDTH : 0;
  const defendX = userAttacksRight ? 0 : PITCH_WIDTH;
  const team: TeamSide = takerSide === 'USER' ? 'HOME' : 'AWAY';
  const takerVictim = takerSide === 'USER' ? user : undefined;

  if (
    kind === 'SOLO_SHOT_BOX' ||
    kind === 'SOLO_SHOT_1V1' ||
    kind === 'SOLO_SHOT_LONG' ||
    kind === 'SOLO_SHOT_WING' ||
    kind === 'SOLO_FREE_KICK_OPEN'
  ) {
    state.soloPracticeMode = true;
    const oppGK = state.players.find((p) => !p.sentOff && p.team === 'AWAY' && p.isGK);
    if (oppGK) {
      oppGK.pos = {
        x: attackX - dirSign * (kind === 'SOLO_SHOT_1V1' ? 6.2 : 1.8),
        y: PITCH_HEIGHT * 0.5,
      };
      oppGK.vel = { x: 0, y: 0 };
      oppGK.facing = dirSign > 0 ? Math.PI : 0;
      oppGK.actionCooldown = 0;
      oppGK.aiDecisionTimer = 0.25;
    }

    // Clear all outfield teammates & opponents far behind halfway so zero defenders obstruct the user
    for (const p of state.players) {
      if (p.sentOff || p.isGK || p.id === user.id) continue;
      const slot = p.number % 5;
      p.pos = {
        x: clamp(defendX + dirSign * (p.team === 'AWAY' ? 12 + (p.number % 4) * 5.5 : 24 + (p.number % 4) * 5.5), 6, PITCH_WIDTH - 6),
        y: clamp(8 + slot * 13.5, 5, PITCH_HEIGHT - 5),
      };
      p.vel = { x: 0, y: 0 };
      p.facing = dirSign > 0 ? 0 : Math.PI;
      p.actionCooldown = 0.4;
    }

    let shootSpot = { x: clamp(attackX - dirSign * 20.5, 16, PITCH_WIDTH - 16), y: PITCH_HEIGHT * 0.5 };
    if (kind === 'SOLO_SHOT_1V1') {
      shootSpot = { x: clamp(attackX - dirSign * 17.5, 14, PITCH_WIDTH - 14), y: PITCH_HEIGHT * 0.5 + 1.2 };
    } else if (kind === 'SOLO_SHOT_LONG') {
      shootSpot = { x: clamp(attackX - dirSign * 28.5, 20, PITCH_WIDTH - 20), y: PITCH_HEIGHT * 0.5 };
    } else if (kind === 'SOLO_SHOT_WING') {
      shootSpot = { x: clamp(attackX - dirSign * 19.5, 15, PITCH_WIDTH - 15), y: PITCH_HEIGHT * 0.5 - 11.5 };
    } else if (kind === 'SOLO_FREE_KICK_OPEN') {
      shootSpot = { x: clamp(attackX - dirSign * 22.5, 16, PITCH_WIDTH - 16), y: PITCH_HEIGHT * 0.5 + 1.5 };
    }

    if (kind === 'SOLO_FREE_KICK_OPEN') {
      state.ball.pos = { ...shootSpot };
      awardSetPiece(state, 'FREE_KICK', 'HOME', shootSpot, user, undefined, true);
      const sp = ((s: MatchState) => s.setPiece)(state);
      if (sp?.takerId) {
        const st = getSetPieceTakerStandPos(state, sp);
        user.pos = { x: st.x, y: st.y };
        user.facing = st.facing;
      }
      return;
    }

    state.playState = 'OPEN_PLAY';
    user.pos = { ...shootSpot };
    user.vel = { x: 0, y: 0 };
    user.facing = smoothHeading(attackX - shootSpot.x, PITCH_HEIGHT * 0.5 - shootSpot.y, 0);
    user.actionCooldown = 0;
    state.ball.pos = {
      x: shootSpot.x + Math.cos(user.facing) * 0.72,
      y: shootSpot.y + Math.sin(user.facing) * 0.72,
    };
    state.ball.vel = { x: 0, y: 0 };
    state.ball.z = 0;
    state.ball.vz = 0;
    state.ball.ownerId = user.id;
    state.ball.lastTouchId = user.id;
    state.ball.lastTouchTeam = 'HOME';
    state.ball.kickerId = user.id;
    state.ball.gkHoldTimer = 0;
    return;
  }

  if (kind === 'KICKOFF') {
    state.playState = 'KICKOFF';
    state.kickoffTeam = team;
    state.kickoffTimer = 0.85;
    state.ball.pos = { x: PITCH_WIDTH * 0.5, y: PITCH_HEIGHT * 0.5 };
    state.ball.vel = { x: 0, y: 0 };
    state.ball.z = 0;
    state.ball.vz = 0;
    resetPlayersForKickoff(state.players, state.homeAttacksRight, team);
    matchAudio.playWhistle('SHORT');
    return;
  }

  if (kind === 'FREE_KICK_SHOT') {
    const spot =
      takerSide === 'USER'
        ? { x: clamp(attackX - dirSign * 22.5, 16, PITCH_WIDTH - 16), y: PITCH_HEIGHT * 0.5 + 2.5 }
        : { x: clamp(defendX + dirSign * 22.5, 16, PITCH_WIDTH - 16), y: PITCH_HEIGHT * 0.5 - 2.5 };
    state.ball.pos = { ...spot };
    awardSetPiece(state, 'FREE_KICK', team, spot, takerVictim, undefined, true);
    {
      const sp = (state as MatchState).setPiece;
      if (sp?.takerId) {
        const tk = getPlayerById(state.players, sp.takerId);
        if (tk) {
          const st = getSetPieceTakerStandPos(state, sp);
          tk.pos = { x: st.x, y: st.y };
          tk.facing = st.facing;
        }
      }
    }
    snapLinesmenToState(state);
    return;
  }

  if (kind === 'FREE_KICK_CROSS') {
    const spot =
      takerSide === 'USER'
        ? { x: clamp(attackX - dirSign * 34.5, 18, PITCH_WIDTH - 18), y: 12.5 }
        : { x: clamp(defendX + dirSign * 34.5, 18, PITCH_WIDTH - 18), y: PITCH_HEIGHT - 12.5 };
    state.ball.pos = { ...spot };
    awardSetPiece(state, 'FREE_KICK', team, spot, takerVictim, undefined, true);
    {
      const sp = (state as MatchState).setPiece;
      if (sp?.takerId) {
        const tk = getPlayerById(state.players, sp.takerId);
        if (tk) {
          const st = getSetPieceTakerStandPos(state, sp);
          tk.pos = { x: st.x, y: st.y };
          tk.facing = st.facing;
        }
      }
    }
    snapLinesmenToState(state);
    return;
  }

  if (kind === 'CORNER') {
    const spot =
      takerSide === 'USER'
        ? { x: userAttacksRight ? PITCH_WIDTH - 0.5 : 0.5, y: 0.5 }
        : { x: userAttacksRight ? 0.5 : PITCH_WIDTH - 0.5, y: PITCH_HEIGHT - 0.5 };
    state.ball.pos = { ...spot };
    state.ball.vel = { x: 0, y: 0 };
    state.ball.z = 0;
    state.ball.vz = 0;
    awardSetPiece(state, 'CORNER', team, spot, takerVictim, undefined, true);
    snapLinesmenToState(state);
    return;
  }

  if (kind === 'THROW_IN') {
    const spot = { x: PITCH_WIDTH * (takerSide === 'USER' ? 0.55 : 0.45), y: takerSide === 'USER' ? -1.35 : PITCH_HEIGHT + 1.35 };
    state.ball.pos = { x: spot.x, y: spot.y < 0 ? -1.2 : PITCH_HEIGHT + 1.2 };
    state.ball.vel = { x: 0, y: spot.y < 0 ? -2.2 : 2.2 };
    state.ball.z = 0.1;
    awardSetPiece(state, 'THROW_IN', team, spot, takerVictim, undefined, true);
    snapLinesmenToState(state);
    return;
  }

  if (kind === 'GOAL_KICK') {
    const gkSpot =
      takerSide === 'USER'
        ? { x: userAttacksRight ? 5.5 : PITCH_WIDTH - 5.5, y: PITCH_HEIGHT * 0.5 - 4.5 }
        : { x: userAttacksRight ? PITCH_WIDTH - 5.5 : 5.5, y: PITCH_HEIGHT * 0.5 + 4.5 };
    state.ball.pos = { x: gkSpot.x < PITCH_WIDTH * 0.5 ? -3.0 : PITCH_WIDTH + 3.0, y: PITCH_HEIGHT * 0.5 - 7 };
    state.ball.vel = { x: gkSpot.x < PITCH_WIDTH * 0.5 ? -4.5 : 4.5, y: 0 };
    state.ball.z = 0.35;
    awardSetPiece(state, 'GOAL_KICK', team, gkSpot, undefined, undefined, true);
    snapLinesmenToState(state);
    return;
  }

  if (kind === 'GK_PUNT') {
    const gk = state.players.find((p) => !p.sentOff && p.team === team && p.isGK);
    if (gk) {
      const boxX = getGoalX(team, state.homeAttacksRight).defendX === 0 ? 11.5 : PITCH_WIDTH - 11.5;
      gk.pos = { x: boxX, y: PITCH_HEIGHT * 0.5 };
      gk.vel = { x: 0, y: 0 };
      gk.facing = boxX < PITCH_WIDTH * 0.5 ? 0 : Math.PI;
      gk.actionCooldown = 0;
      gk.aiDecisionTimer = 0.45;
      state.playState = 'OPEN_PLAY';
      state.ball.pos = { x: boxX + (boxX < PITCH_WIDTH * 0.5 ? 0.9 : -0.9), y: PITCH_HEIGHT * 0.5 };
      state.ball.z = 0.95;
      state.ball.ownerId = gk.id;
      state.ball.lastTouchId = gk.id;
      state.ball.lastTouchTeam = team;
      state.ball.gkHoldTimer = 1.4;
      const target = findBestPassTarget(gk, state.players, null, state.homeAttacksRight, false, undefined, true);
      const d = target ? dist(gk.pos, target.pos) : 55;
      const puntSpot = target
        ? target.pos
        : { x: PITCH_WIDTH * 0.5 + (boxX < PITCH_WIDTH * 0.5 ? 16 : -16), y: PITCH_HEIGHT * 0.5 };
      kickBall(state, gk, puntSpot, clamp(17.5 + d * 0.14, 18.0, 22.8), 11.4, false, 0);
    }
    snapLinesmenToState(state);
    return;
  }

  if (kind === 'PENALTY' || kind === 'VAR_PENALTY_RETAKE') {
    const spot =
      takerSide === 'USER'
        ? { x: userAttacksRight ? PITCH_WIDTH - 11 : 11, y: PITCH_HEIGHT * 0.5 }
        : { x: userAttacksRight ? 11 : PITCH_WIDTH - 11, y: PITCH_HEIGHT * 0.5 };
    state.ball.pos = { ...spot };
    const forcedInf: PenaltyInfractionKind =
      kind === 'VAR_PENALTY_RETAKE' ? (Math.random() < 0.6 ? 'GK_ENCROACH' : 'DEF_ENCROACH') : 'NONE';
    awardSetPiece(state, 'PENALTY', team, spot, takerVictim, forcedInf, true);
    {
      const sp = (state as MatchState).setPiece;
      if (sp?.takerId) {
        const tk = getPlayerById(state.players, sp.takerId);
        if (tk) {
          const st = getSetPieceTakerStandPos(state, sp);
          tk.pos = { x: st.x, y: st.y };
          tk.facing = st.facing;
        }
      }
    }
    snapLinesmenToState(state);
    return;
  }

  if (kind === 'OFFSIDE') {
    const offendingTeam: TeamSide = team === 'HOME' ? 'AWAY' : 'HOME';
    const attDirSign = (offendingTeam === 'HOME' ? userAttacksRight : !userAttacksRight) ? 1 : -1;
    const defGoalX = attDirSign > 0 ? PITCH_WIDTH : 0;
    const offX = defGoalX - attDirSign * 22.0;

    // Position the defending team's GK & 2nd-last defender directly on the true IFAB offside line
    const defGK = state.players.find((p) => !p.sentOff && p.team === team && p.isGK);
    if (defGK) {
      defGK.pos = { x: defGoalX - attDirSign * 2.4, y: PITCH_HEIGHT * 0.5 };
      defGK.vel = { x: 0, y: 0 };
    }
    const defLinePlayers = state.players
      .filter((p) => !p.sentOff && p.team === team && !p.isGK)
      .sort((a, b) => (a.roleLabel === 'DC' ? -1 : 1) - (b.roleLabel === 'DC' ? -1 : 1));
    defLinePlayers.forEach((d, idx) => {
      const spreadY = [0.48, 0.34, 0.64, 0.22, 0.78, 0.52, 0.40, 0.60, 0.30, 0.70][idx % 10] * PITCH_HEIGHT;
      const xPos = idx === 0 ? offX : offX - attDirSign * (0.4 + (idx % 3) * 1.4);
      d.pos = { x: clamp(xPos, 4, PITCH_WIDTH - 4), y: clamp(spreadY, 5, PITCH_HEIGHT - 5) };
      d.vel = { x: 0, y: 0 };
    });

    const offsideAttacker =
      (offendingTeam === 'HOME' && takerSide === 'USER'
        ? user
        : state.players.find((p) => !p.sentOff && p.team === offendingTeam && p.roleLabel === 'ST')) ??
      state.players.find((p) => !p.sentOff && p.team === offendingTeam && !p.isGK);
    const spot = { x: clamp(offX + attDirSign * 1.45, 4, PITCH_WIDTH - 4), y: PITCH_HEIGHT * 0.42 };
    if (offsideAttacker) {
      offsideAttacker.pos = { ...spot };
      offsideAttacker.vel = { x: 0, y: 0 };
    }

    const flagIndex = offX >= PITCH_WIDTH * 0.5 ? 1 : 2;
    const ref = state.referees[flagIndex];
    if (ref) {
      ref.flagRaiseTimer = 4.0;
      ref.pos.x = offX;
      ref.vel.x = 0;
    }
    state.offsideLine = { x: offX, timer: 4.0 };
    state.ball.pos = { ...spot };
    awardSetPiece(state, 'OFFSIDE', team, spot, takerVictim, undefined, true);
    snapLinesmenToState(state);
    pushEvent(state, {
      type: 'OFFSIDE',
      team: offendingTeam,
      textTr: 'OFSAYT! (Test Modu)',
      textEn: 'OFFSIDE! (Test Mode)',
    });
    setRefCallout(state, 'OFFSIDE', 'OFSAYT!', 'OFFSIDE!', 3.2);
    return;
  }

  if (kind === 'VAR_OFFSIDE_GOAL') {
    const scoringTeam = team;
    const defTeam: TeamSide = scoringTeam === 'HOME' ? 'AWAY' : 'HOME';
    const attDirSign = (scoringTeam === 'HOME' ? userAttacksRight : !userAttacksRight) ? 1 : -1;
    const targetGoalX = attDirSign > 0 ? PITCH_WIDTH : 0;
    const offX = targetGoalX - attDirSign * 13.5;
    const oppGK = state.players.find((p) => !p.sentOff && p.team === defTeam && p.isGK);
    const lastDef = state.players.find((p) => !p.sentOff && p.team === defTeam && !p.isGK);
    const shooter =
      (takerSide === 'USER' ? user : state.players.find((p) => !p.sentOff && p.team === scoringTeam && p.roleLabel === 'ST')) ??
      state.players.find((p) => !p.sentOff && p.team === scoringTeam && !p.isGK)!;

    if (oppGK) {
      oppGK.pos = { x: targetGoalX - attDirSign * 2.2, y: PITCH_HEIGHT * 0.5 - 4.4 };
      oppGK.actionCooldown = 1.2;
    }
    if (lastDef) {
      lastDef.pos = { x: offX, y: PITCH_HEIGHT * 0.5 + 4.8 };
    }
    shooter.pos = { x: offX + attDirSign * 1.15, y: PITCH_HEIGHT * 0.5 + 0.8 };
    state.playState = 'OPEN_PLAY';
    state.ball.pos = { x: shooter.pos.x + attDirSign * 0.6, y: shooter.pos.y };
    state.ball.z = 0.25;
    kickBall(state, shooter, { x: targetGoalX, y: PITCH_HEIGHT * 0.5 + 0.8 }, 24.5, 1.3, true, 0);
    state.ball.tightOffsideGoalCheck = {
      isOffside: true,
      lineX: offX,
      attackingTeam: scoringTeam,
    };
    return;
  }

  if (kind === 'DROP_BALL') {
    const centerRef = state.referees.find((r) => r.kind === 'CENTER');
    const spot = centerRef ? { ...centerRef.pos } : { x: PITCH_WIDTH * 0.52, y: PITCH_HEIGHT * 0.48 };
    state.ball.pos = { ...spot };
    triggerDroppedBall(state, spot, team, 'POSSESSION');
    return;
  }

  if (kind === 'GOAL_CELEBRATION') {
    const scorer = takerSide === 'USER'
      ? user
      : state.players.find((p) => p.team === 'AWAY' && p.roleLabel === 'ST')!;
    const scoringTeam = scorer.team;
    const targetGoalX = scoringTeam === 'HOME' ? (userAttacksRight ? PITCH_WIDTH + 1.1 : -1.1) : (userAttacksRight ? -1.1 : PITCH_WIDTH + 1.1);
    state.ball.lastTouchId = scorer.id;
    state.ball.lastTouchTeam = scoringTeam;
    state.ball.pos = { x: targetGoalX, y: PITCH_HEIGHT * 0.5 };
    state.ball.vel = { x: targetGoalX > PITCH_WIDTH * 0.5 ? 6 : -6, y: 0 };
    state.ball.z = 1.1;
    if (targetGoalX > PITCH_WIDTH * 0.5) {
      state.netRippleRight = { intensity: 1.0, impactY: PITCH_HEIGHT * 0.5, impactZ: 1.1 };
    } else {
      state.netRippleLeft = { intensity: 1.0, impactY: PITCH_HEIGHT * 0.5, impactZ: 1.1 };
    }
    const style = CELEBRATION_STYLES[nextTestCelebrationIdx % CELEBRATION_STYLES.length];
    nextTestCelebrationIdx += 1;
    handleGoalScored(state, scoringTeam, style);
    return;
  }

  if (kind === 'SUBSTITUTION') {
    state.playState = 'OPEN_PLAY';
    const outPool = state.players.filter((p) => !p.sentOff && p.team === team && !p.isGK && !p.isUser);
    const benchList = (team === 'HOME' ? state.homeBench : state.awayBench).filter((b) => !b.used && b.roleLabel !== 'GK');
    let chosenOut: PlayerEntity | undefined;
    let chosenBench: BenchPlayer | undefined;
    for (const cand of outPool) {
      const exact = benchList.find((b) => b.roleLabel === cand.roleLabel);
      if (exact) {
        chosenOut = cand;
        chosenBench = exact;
        break;
      }
    }
    chosenOut = chosenOut ?? outPool[Math.floor(Math.random() * Math.max(1, outPool.length))];
    if (!chosenBench && chosenOut) {
      chosenBench = [...benchList].sort(
        (a, b) => getSubRoleCompatibility(chosenOut!.roleLabel, a.roleLabel) - getSubRoleCompatibility(chosenOut!.roleLabel, b.roleLabel)
      )[0];
    }
    if (chosenOut && chosenBench && startSubSequence(state, team, chosenOut, chosenBench)) {
      return;
    }
    const fallbackOut = chosenOut ?? user;
    const outSurname = (fallbackOut.name.split(' ').pop() || fallbackOut.name).toUpperCase();
    const minute = Math.min(99, Math.max(1, Math.floor(state.matchSeconds / 60) + 1));
    state.activeSubstitution = {
      minute,
      team,
      outNumber: fallbackOut.number,
      outName: outSurname,
      inNumber: team === 'HOME' ? 9 : 19,
      inName: team === 'HOME' ? 'İCARDİ' : 'EN-NESYRİ',
      timer: 6.5,
    };
  }
}
