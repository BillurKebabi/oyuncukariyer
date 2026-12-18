import {
  BenchPlayer,
  PITCH_HEIGHT,
  PITCH_WIDTH,
  PlayerEntity,
  PlayerSkills,
  RefereeEntity,
  TeamSide,
  UserRole,
} from './types';

export interface RosterTemplate {
  number: number;
  name: string;
  roleLabel: string;
  isGK: boolean;
  normX: number; // 0..1 when attacking Left -> Right
  normY: number; // 0..1
  pace: number;
  passing: number;
  shooting: number;
  defending: number;
  skills: PlayerSkills;
}

export interface TeamBranding {
  code: string;
  name: string;
  primaryColor: string;
  secondaryColor: string;
  gkPrimaryColor: string;
  gkSecondaryColor: string;
}

export const TEAM_BRANDING: Record<TeamSide, TeamBranding> = {
  HOME: {
    code: 'ASL',
    name: 'ASLAN SK',
    primaryColor: '#C0002B',
    secondaryColor: '#FFB800',
    gkPrimaryColor: '#0284c7',
    gkSecondaryColor: '#f8fafc',
  },
  AWAY: {
    code: 'KNY',
    name: 'KANARYA SK',
    primaryColor: '#0B3B78',
    secondaryColor: '#F7E800',
    gkPrimaryColor: '#10b981',
    gkSecondaryColor: '#0f172a',
  },
};

// Active 2025/26 Super Lig modeled rosters (copyright-safe unlicensed club & player names)
// HOME: Aslan SK (4-2-3-1)
const HOME_ROSTER: RosterTemplate[] = [
  { number: 1, name: 'U. Çakıroğlu', roleLabel: 'GK', isGK: true, normX: 0.04, normY: 0.5, pace: 68, passing: 77, shooting: 50, defending: 86, skills: { freeKick: 54, crossing: 60, finishing: 48, vision: 74, dribbling: 60 } },
  { number: 6, name: 'D. Sancak', roleLabel: 'DC', isGK: false, normX: 0.22, normY: 0.36, pace: 84, passing: 78, shooting: 59, defending: 87, skills: { freeKick: 60, crossing: 63, finishing: 58, vision: 75, dribbling: 76 } },
  { number: 42, name: 'A. Bardak', roleLabel: 'DC', isGK: false, normX: 0.22, normY: 0.64, pace: 77, passing: 79, shooting: 64, defending: 85, skills: { freeKick: 68, crossing: 68, finishing: 64, vision: 76, dribbling: 71 } },
  { number: 4, name: 'I. Jakobsen', roleLabel: 'DL', isGK: false, normX: 0.27, normY: 0.14, pace: 86, passing: 78, shooting: 65, defending: 80, skills: { freeKick: 67, crossing: 81, finishing: 63, vision: 75, dribbling: 81 } },
  { number: 90, name: 'W. Singov', roleLabel: 'DR', isGK: false, normX: 0.27, normY: 0.86, pace: 87, passing: 79, shooting: 66, defending: 83, skills: { freeKick: 68, crossing: 80, finishing: 64, vision: 77, dribbling: 80 } },
  { number: 34, name: 'L. Torrero', roleLabel: 'DM', isGK: false, normX: 0.42, normY: 0.42, pace: 82, passing: 84, shooting: 74, defending: 86, skills: { freeKick: 77, crossing: 78, finishing: 72, vision: 84, dribbling: 83 } },
  { number: 8, name: 'G. Sarı', roleLabel: 'CM', isGK: false, normX: 0.54, normY: 0.64, pace: 80, passing: 88, shooting: 81, defending: 72, skills: { freeKick: 90, crossing: 89, finishing: 80, vision: 89, dribbling: 85 } },
  { number: 20, name: 'İ. Gündoğdu', roleLabel: 'CAM', isGK: false, normX: 0.62, normY: 0.48, pace: 77, passing: 89, shooting: 82, defending: 71, skills: { freeKick: 85, crossing: 84, finishing: 83, vision: 91, dribbling: 87 } },
  { number: 53, name: 'B. Alper', roleLabel: 'LW', isGK: false, normX: 0.72, normY: 0.18, pace: 91, passing: 78, shooting: 81, defending: 64, skills: { freeKick: 74, crossing: 81, finishing: 82, vision: 77, dribbling: 87 } },
  { number: 10, name: 'L. Sanero', roleLabel: 'RW', isGK: false, normX: 0.72, normY: 0.82, pace: 91, passing: 85, shooting: 83, defending: 56, skills: { freeKick: 86, crossing: 86, finishing: 84, vision: 85, dribbling: 91 } },
  { number: 45, name: 'V. Osimen', roleLabel: 'ST', isGK: false, normX: 0.82, normY: 0.5, pace: 91, passing: 77, shooting: 89, defending: 58, skills: { freeKick: 72, crossing: 72, finishing: 91, vision: 78, dribbling: 85 } },
];

const HOME_BENCH_TEMPLATES: Omit<RosterTemplate, 'normX' | 'normY'>[] = [
  { number: 19, name: 'G. Güven', roleLabel: 'GK', isGK: true, pace: 64, passing: 74, shooting: 48, defending: 80, skills: { freeKick: 52, crossing: 56, finishing: 46, vision: 70, dribbling: 56 } },
  { number: 3, name: 'E. Bitşab', roleLabel: 'DC', isGK: false, pace: 80, passing: 74, shooting: 55, defending: 81, skills: { freeKick: 56, crossing: 58, finishing: 54, vision: 71, dribbling: 69 } },
  { number: 23, name: 'K. Ayhanlı', roleLabel: 'DR', isGK: false, pace: 78, passing: 81, shooting: 68, defending: 82, skills: { freeKick: 76, crossing: 80, finishing: 66, vision: 79, dribbling: 76 } },
  { number: 17, name: 'E. Elmalıoğlu', roleLabel: 'DL', isGK: false, pace: 82, passing: 76, shooting: 62, defending: 78, skills: { freeKick: 66, crossing: 79, finishing: 61, vision: 74, dribbling: 77 } },
  { number: 99, name: 'M. Lemin', roleLabel: 'DM', isGK: false, pace: 81, passing: 81, shooting: 73, defending: 83, skills: { freeKick: 72, crossing: 74, finishing: 72, vision: 81, dribbling: 82 } },
  { number: 18, name: 'L. Ugoço', roleLabel: 'CM', isGK: false, pace: 79, passing: 79, shooting: 70, defending: 80, skills: { freeKick: 68, crossing: 72, finishing: 68, vision: 78, dribbling: 77 } },
  { number: 11, name: 'Y. Akgül', roleLabel: 'CAM', isGK: false, pace: 86, passing: 84, shooting: 81, defending: 58, skills: { freeKick: 83, crossing: 82, finishing: 82, vision: 86, dribbling: 89 } },
  { number: 77, name: 'N. Lango', roleLabel: 'LW', isGK: false, pace: 87, passing: 80, shooting: 78, defending: 54, skills: { freeKick: 79, crossing: 82, finishing: 79, vision: 80, dribbling: 87 } },
  { number: 7, name: 'R. Şallai', roleLabel: 'RW', isGK: false, pace: 85, passing: 78, shooting: 79, defending: 66, skills: { freeKick: 78, crossing: 81, finishing: 80, vision: 77, dribbling: 84 } },
  { number: 9, name: 'M. İkardi', roleLabel: 'ST', isGK: false, pace: 79, passing: 80, shooting: 89, defending: 52, skills: { freeKick: 78, crossing: 73, finishing: 92, vision: 82, dribbling: 83 } },
  { number: 62, name: 'A. Yüzgeç', roleLabel: 'ST', isGK: false, pace: 81, passing: 71, shooting: 77, defending: 48, skills: { freeKick: 68, crossing: 66, finishing: 79, vision: 71, dribbling: 77 } },
];

// AWAY: Kanarya SK (4-2-3-1)
const AWAY_ROSTER: RosterTemplate[] = [
  { number: 31, name: 'Ederso', roleLabel: 'GK', isGK: true, normX: 0.04, normY: 0.5, pace: 67, passing: 84, shooting: 52, defending: 86, skills: { freeKick: 58, crossing: 66, finishing: 50, vision: 80, dribbling: 64 } },
  { number: 37, name: 'M. Skrinar', roleLabel: 'DC', isGK: false, normX: 0.21, normY: 0.37, pace: 76, passing: 78, shooting: 60, defending: 87, skills: { freeKick: 62, crossing: 63, finishing: 60, vision: 74, dribbling: 70 } },
  { number: 24, name: 'J. Ooster', roleLabel: 'DC', isGK: false, normX: 0.21, normY: 0.63, pace: 88, passing: 76, shooting: 65, defending: 83, skills: { freeKick: 68, crossing: 76, finishing: 64, vision: 74, dribbling: 78 } },
  { number: 3, name: 'A. Brownie', roleLabel: 'DL', isGK: false, normX: 0.26, normY: 0.15, pace: 88, passing: 77, shooting: 64, defending: 79, skills: { freeKick: 66, crossing: 81, finishing: 63, vision: 75, dribbling: 82 } },
  { number: 27, name: 'N. Semedov', roleLabel: 'DR', isGK: false, normX: 0.26, normY: 0.85, pace: 86, passing: 79, shooting: 66, defending: 79, skills: { freeKick: 67, crossing: 80, finishing: 64, vision: 76, dribbling: 83 } },
  { number: 5, name: 'İ. Yükseker', roleLabel: 'DM', isGK: false, normX: 0.40, normY: 0.42, pace: 81, passing: 80, shooting: 71, defending: 84, skills: { freeKick: 71, crossing: 74, finishing: 69, vision: 79, dribbling: 78 } },
  { number: 6, name: 'M. Guendouz', roleLabel: 'CM', isGK: false, normX: 0.52, normY: 0.64, pace: 82, passing: 85, shooting: 76, defending: 81, skills: { freeKick: 78, crossing: 79, finishing: 75, vision: 85, dribbling: 83 } },
  { number: 10, name: 'M. Asensioz', roleLabel: 'CAM', isGK: false, normX: 0.62, normY: 0.48, pace: 81, passing: 86, shooting: 84, defending: 56, skills: { freeKick: 89, crossing: 85, finishing: 85, vision: 87, dribbling: 86 } },
  { number: 9, name: 'K. Aktürk', roleLabel: 'LW', isGK: false, normX: 0.70, normY: 0.18, pace: 87, passing: 80, shooting: 82, defending: 57, skills: { freeKick: 82, crossing: 81, finishing: 83, vision: 80, dribbling: 86 } },
  { number: 45, name: 'D. Nenez', roleLabel: 'RW', isGK: false, normX: 0.70, normY: 0.82, pace: 89, passing: 77, shooting: 79, defending: 54, skills: { freeKick: 76, crossing: 80, finishing: 80, vision: 78, dribbling: 87 } },
  { number: 94, name: 'Talisker', roleLabel: 'ST', isGK: false, normX: 0.81, normY: 0.5, pace: 81, passing: 82, shooting: 88, defending: 52, skills: { freeKick: 91, crossing: 80, finishing: 89, vision: 83, dribbling: 85 } },
];

const AWAY_BENCH_TEMPLATES: Omit<RosterTemplate, 'normX' | 'normY'>[] = [
  { number: 1, name: 'İ. Eğriba', roleLabel: 'GK', isGK: true, pace: 65, passing: 75, shooting: 48, defending: 82, skills: { freeKick: 54, crossing: 58, finishing: 48, vision: 71, dribbling: 58 } },
  { number: 4, name: 'Ç. Söyüncüer', roleLabel: 'DC', isGK: false, pace: 78, passing: 75, shooting: 58, defending: 84, skills: { freeKick: 59, crossing: 60, finishing: 58, vision: 71, dribbling: 69 } },
  { number: 18, name: 'M. Müldürer', roleLabel: 'DR', isGK: false, pace: 82, passing: 76, shooting: 64, defending: 78, skills: { freeKick: 66, crossing: 77, finishing: 63, vision: 74, dribbling: 77 } },
  { number: 22, name: 'L. Mercan', roleLabel: 'DL', isGK: false, pace: 82, passing: 76, shooting: 62, defending: 76, skills: { freeKick: 68, crossing: 78, finishing: 61, vision: 74, dribbling: 77 } },
  { number: 91, name: 'N. Kantez', roleLabel: 'DM', isGK: false, pace: 82, passing: 83, shooting: 71, defending: 87, skills: { freeKick: 68, crossing: 73, finishing: 70, vision: 82, dribbling: 81 } },
  { number: 8, name: 'F. Santos', roleLabel: 'CM', isGK: false, pace: 83, passing: 85, shooting: 77, defending: 78, skills: { freeKick: 80, crossing: 81, finishing: 76, vision: 85, dribbling: 86 } },
  { number: 53, name: 'S. Szyman', roleLabel: 'CAM', isGK: false, pace: 84, passing: 82, shooting: 80, defending: 64, skills: { freeKick: 84, crossing: 82, finishing: 80, vision: 84, dribbling: 83 } },
  { number: 70, name: 'O. Aydınlı', roleLabel: 'LW', isGK: false, pace: 86, passing: 77, shooting: 78, defending: 56, skills: { freeKick: 76, crossing: 79, finishing: 78, vision: 77, dribbling: 83 } },
  { number: 20, name: 'A. Musaba', roleLabel: 'RW', isGK: false, pace: 88, passing: 75, shooting: 77, defending: 52, skills: { freeKick: 74, crossing: 79, finishing: 78, vision: 75, dribbling: 85 } },
  { number: 19, name: 'Y. Nesyri', roleLabel: 'ST', isGK: false, pace: 85, passing: 74, shooting: 86, defending: 55, skills: { freeKick: 69, crossing: 69, finishing: 87, vision: 74, dribbling: 79 } },
  { number: 26, name: 'S. Şerif', roleLabel: 'ST', isGK: false, pace: 84, passing: 73, shooting: 81, defending: 52, skills: { freeKick: 68, crossing: 68, finishing: 82, vision: 73, dribbling: 79 } },
];

export function createEmptyStats() {
  return {
    passesAttempted: 0,
    passesCompleted: 0,
    keyPasses: 0,
    shots: 0,
    shotsOnTarget: 0,
    goals: 0,
    assists: 0,
    tacklesWon: 0,
    interceptions: 0,
    dribblesCompleted: 0,
    dispossessions: 0,
    rating: 6.4,
  };
}

export function createMatchReferees(): RefereeEntity[] {
  return [
    {
      id: 'REF_CENTER',
      kind: 'CENTER',
      pos: { x: PITCH_WIDTH * 0.46, y: PITCH_HEIGHT * 0.38 },
      vel: { x: 0, y: 0 },
      facing: 0,
      stridePhase: 0,
      flagRaiseTimer: 0,
    },
    {
      id: 'REF_LINE_TOP',
      kind: 'LINESMAN_TOP',
      pos: { x: PITCH_WIDTH * 0.65, y: -1.15 },
      vel: { x: 0, y: 0 },
      facing: Math.PI / 2,
      stridePhase: 0,
      flagRaiseTimer: 0,
    },
    {
      id: 'REF_LINE_BOT',
      kind: 'LINESMAN_BOTTOM',
      pos: { x: PITCH_WIDTH * 0.35, y: PITCH_HEIGHT + 1.15 },
      vel: { x: 0, y: 0 },
      facing: -Math.PI / 2,
      stridePhase: 0,
      flagRaiseTimer: 0,
    },
    {
      id: 'REF_FOURTH',
      kind: 'FOURTH_OFFICIAL',
      pos: { x: PITCH_WIDTH * 0.5, y: PITCH_HEIGHT + 1.35 },
      vel: { x: 0, y: 0 },
      facing: -Math.PI / 2,
      stridePhase: 0,
      flagRaiseTimer: 0,
    },
  ];
}

export function createTeamBench(team: TeamSide): BenchPlayer[] {
  const src = team === 'HOME' ? HOME_BENCH_TEMPLATES : AWAY_BENCH_TEMPLATES;
  return src.map((tpl, idx) => ({
    id: `${team}_BENCH_${idx}_${tpl.number}`,
    number: tpl.number,
    name: tpl.name,
    team,
    roleLabel: tpl.roleLabel,
    isGK: tpl.isGK,
    pace: tpl.pace,
    passing: tpl.passing,
    shooting: tpl.shooting,
    defending: tpl.defending,
    skills: { ...tpl.skills },
    used: false,
  }));
}

export function createMatchPlayers(userRole: UserRole, homeAttacksRight: boolean): PlayerEntity[] {
  const buildTeam = (roster: RosterTemplate[], team: TeamSide): PlayerEntity[] => {
    const attacksRight = team === 'HOME' ? homeAttacksRight : !homeAttacksRight;
    return roster.map((tpl, idx) => {
      const isUser = team === 'HOME' && tpl.roleLabel === userRole;
      const anchorX = attacksRight ? tpl.normX * PITCH_WIDTH : (1 - tpl.normX) * PITCH_WIDTH;
      const anchorY = attacksRight ? tpl.normY * PITCH_HEIGHT : (1 - tpl.normY) * PITCH_HEIGHT;

      // Keep players on their own half for kickoff
      const ownHalfLimit = attacksRight ? PITCH_WIDTH * 0.48 : PITCH_WIDTH * 0.52;
      const kickoffX = attacksRight ? Math.min(anchorX, ownHalfLimit) : Math.max(anchorX, ownHalfLimit);

      return {
        id: `${team}_${idx}_${tpl.number}`,
        number: isUser ? 10 : tpl.number,
        name: isUser ? 'Sen (Kariyer)' : tpl.name,
        team,
        roleLabel: tpl.roleLabel,
        isGK: tpl.isGK,
        isUser,
        baseAnchor: { x: tpl.normX * PITCH_WIDTH, y: tpl.normY * PITCH_HEIGHT },
        pos: { x: kickoffX, y: anchorY },
        vel: { x: 0, y: 0 },
        facing: attacksRight ? 0 : Math.PI,
        stamina: 100,
        pace: isUser ? 88 : tpl.pace,
        passing: isUser ? 87 : tpl.passing,
        shooting: isUser ? 86 : tpl.shooting,
        defending: isUser ? 72 : tpl.defending,
        skills: isUser
          ? { freeKick: 89, crossing: 86, finishing: 86, vision: 89, dribbling: 88 }
          : { ...tpl.skills },
        tempo: 0.88 + Math.random() * 0.26,
        accel: 9 + Math.random() * 7,
        runOffset: { x: 0, y: 0 },
        runTimer: Math.random() * 1.4,
        offsideSlipTimer: Math.random() * 4.5,
        yellowCards: 0,
        foulsCommitted: 0,
        sentOff: false,
        slideTackleTimer: 0,
        duelTimer: 0,
        actionCooldown: 0,
        tackleTimer: 0,
        skillTimer: 0,
        callPassTimer: 0,
        diveTimer: 0,
        diveDirY: 0,
        diveVx: 0,
        diveVy: 0,
        diveZ: 0,
        diveVz: 0,
        wallJumpTimer: 0,
        wallJumpZ: 0,
        wallJumpVz: 0,
        savePopTimer: 0,
        kickAnimTimer: 0,
        stridePhase: Math.random() * Math.PI * 2,
        touchFlashTimer: 0,
        aiDecisionTimer: 0.25 + Math.random() * 0.25,
        aiRoleState: 'HOLD',
        stats: createEmptyStats(),
      };
    });
  };

  return [...buildTeam(HOME_ROSTER, 'HOME'), ...buildTeam(AWAY_ROSTER, 'AWAY')];
}

export function getKickoffTargetPos(
  p: PlayerEntity,
  players: PlayerEntity[],
  homeAttacksRight: boolean,
  kickoffTeam: TeamSide
): { x: number; y: number; facing: number } {
  const centerX = PITCH_WIDTH * 0.5;
  const centerY = PITCH_HEIGHT * 0.5;
  const circleSafeRadius = 10.6;
  const attacksRight = p.team === 'HOME' ? homeAttacksRight : !homeAttacksRight;
  const facing = attacksRight ? 0 : Math.PI;

  const taker =
    players.find((m) => !m.sentOff && m.team === kickoffTeam && m.roleLabel === 'ST') ??
    players.find((m) => !m.sentOff && m.team === kickoffTeam && !m.isGK);

  if (taker && p.id === taker.id) {
    return {
      x: centerX + (attacksRight ? -0.95 : 0.95),
      y: centerY,
      facing,
    };
  }

  if (taker && p.team === kickoffTeam) {
    const partner =
      players.find(
        (m) =>
          !m.sentOff &&
          m.team === kickoffTeam &&
          m.id !== taker.id &&
          (m.roleLabel === 'CM' || m.roleLabel === 'CAM' || m.roleLabel === 'DM')
      ) ?? players.find((m) => !m.sentOff && m.team === kickoffTeam && m.id !== taker.id && !m.isGK);
    if (partner && p.id === partner.id) {
      return {
        x: centerX + (attacksRight ? -11.6 : 11.6),
        y: centerY + 2.2,
        facing,
      };
    }
  }

  const targetX = attacksRight ? p.baseAnchor.x : PITCH_WIDTH - p.baseAnchor.x;
  const targetY = attacksRight ? p.baseAnchor.y : PITCH_HEIGHT - p.baseAnchor.y;
  const halfPad = 3.2;
  let px = attacksRight ? Math.min(targetX, centerX - halfPad) : Math.max(targetX, centerX + halfPad);
  let py = targetY;

  const dx = px - centerX;
  const dy = py - centerY;
  const d = Math.hypot(dx, dy);
  if (d < circleSafeRadius) {
    px = attacksRight ? centerX - circleSafeRadius : centerX + circleSafeRadius;
    if (Math.abs(dy) > 0.4) {
      py = centerY + Math.sign(dy) * Math.max(3.6, Math.abs(dy));
    }
  }

  return { x: px, y: py, facing };
}

export function resetPlayersForKickoff(
  players: PlayerEntity[],
  homeAttacksRight: boolean,
  kickoffTeam: TeamSide
) {
  for (const p of players) {
    if (p.sentOff) {
      p.pos.x = -80;
      p.pos.y = -80;
      p.vel.x = 0;
      p.vel.y = 0;
      p.slideTackleTimer = 0;
      continue;
    }

    const spot = getKickoffTargetPos(p, players, homeAttacksRight, kickoffTeam);
    p.pos.x = spot.x;
    p.pos.y = spot.y;
    p.vel.x = 0;
    p.vel.y = 0;
    p.facing = spot.facing;
    p.actionCooldown = 0.25;
    p.tackleTimer = 0;
    p.slideTackleTimer = 0;
    p.duelTimer = 0;
    p.skillTimer = 0;
    p.callPassTimer = 0;
    p.diveTimer = 0;
    p.diveDirY = 0;
    p.diveVx = 0;
    p.diveVy = 0;
    p.diveZ = 0;
    p.diveVz = 0;
    p.wallJumpTimer = 0;
    p.wallJumpZ = 0;
    p.wallJumpVz = 0;
    p.savePopTimer = 0;
    p.runTimer = 0;
  }
}
