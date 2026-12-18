export const PITCH_WIDTH = 136;
export const PITCH_HEIGHT = 72;
export const GOAL_WIDTH = 9.8;
export const GOAL_HEIGHT = 3.15;
export const GOAL_DEPTH = 3.0;

export type TeamSide = 'HOME' | 'AWAY';
export type UserRole = 'ST' | 'CAM' | 'LW' | 'CM';
export type Difficulty = 'SEMI_PRO' | 'PRO' | 'WORLD_CLASS';
export type MatchPhase = 'PRE_MATCH' | 'FIRST_HALF' | 'HALFTIME' | 'SECOND_HALF' | 'FULL_TIME';
export type PlayState = 'KICKOFF' | 'OPEN_PLAY' | 'GOAL_CELEBRATION' | 'SET_PIECE' | 'VAR_REVIEW';
export type Language = 'tr' | 'en';
export type AIRoleState = 'HOLD' | 'SUPPORT' | 'RUN_IN_BEHIND' | 'PRESS' | 'COVER';

export interface Vec2 {
  x: number;
  y: number;
}

export interface PlayerMatchStats {
  passesAttempted: number;
  passesCompleted: number;
  keyPasses: number;
  shots: number;
  shotsOnTarget: number;
  goals: number;
  assists: number;
  tacklesWon: number;
  interceptions: number;
  dribblesCompleted: number;
  dispossessions: number;
  rating: number;
}

export type CelebrationStyle = 'CORNER_MOB' | 'KNEE_SLIDE' | 'AIRPLANE' | 'SPIN_JUMP';

export interface PlayerSkills {
  freeKick: number; // 50..99 — wall clearance, dip & curl on free kicks
  crossing: number; // 50..99
  finishing: number; // 50..99
  vision: number; // 50..99 — through-ball splitting & run detection
  dribbling: number; // 50..99 — 1v1 take-ons & ball carrying
}

export interface PlayerEntity {
  id: string;
  number: number;
  name: string;
  team: TeamSide;
  roleLabel: string;
  isGK: boolean;
  isUser: boolean;
  /** Base normalized tactical anchor in pitch coordinates when team attacks left->right */
  baseAnchor: Vec2;
  pos: Vec2;
  vel: Vec2;
  facing: number;
  stamina: number; // 0..100
  pace: number; // 60..99
  passing: number; // 60..99
  shooting: number; // 60..99
  defending: number; // 60..99
  skills: PlayerSkills;
  /** Per-player AI personality attributes from prototype */
  tempo: number;
  accel: number;
  runOffset: Vec2;
  runTimer: number;
  offsideSlipTimer: number;
  yellowCards: number;
  foulsCommitted: number;
  sentOff: boolean;
  slideTackleTimer: number;
  duelTimer: number;
  actionCooldown: number;
  tackleTimer: number;
  skillTimer: number;
  callPassTimer: number;
  callPassKind?: 'GROUND' | 'LOFTED';
  diveTimer: number;
  diveDirY: number;
  diveVx: number;
  diveVy: number;
  diveZ: number;
  diveVz: number;
  wallJumpTimer: number;
  wallJumpZ: number;
  wallJumpVz: number;
  savePopTimer: number;
  kickAnimTimer: number;
  stridePhase: number;
  touchFlashTimer: number;
  aiDecisionTimer: number;
  aiRoleState: AIRoleState;
  stats: PlayerMatchStats;
}

export interface BenchPlayer {
  id: string;
  number: number;
  name: string;
  team: TeamSide;
  roleLabel: string;
  isGK: boolean;
  pace: number;
  passing: number;
  shooting: number;
  defending: number;
  skills: PlayerSkills;
  used: boolean;
}

export interface SubstitutionQueueItem {
  team: TeamSide;
  outPlayerId: string;
  inBenchId: string;
}

export interface RefereeEntity {
  id: string;
  kind: 'CENTER' | 'LINESMAN_TOP' | 'LINESMAN_BOTTOM' | 'FOURTH_OFFICIAL';
  pos: Vec2;
  vel: Vec2;
  facing: number;
  stridePhase: number;
  flagRaiseTimer: number;
}

export interface NetRippleState {
  intensity: number;
  impactY: number;
  impactZ: number;
}

export interface BallTrailPoint {
  x: number;
  y: number;
  z: number;
  alpha: number;
}

export interface BallEntity {
  pos: Vec2;
  vel: Vec2;
  z: number;
  vz: number;
  swerve: number;
  topspinDip: number;
  freeKickShieldTimer: number;
  ownerId: string | null;
  lastTouchId: string | null;
  lastTouchTeam: TeamSide | null;
  kickerId: string | null;
  assistCandidateId: string | null;
  pickupLockTimer: number;
  gkHoldTimer: number;
  isShot: boolean;
  shotOriginDist?: number;
  indirectOnly: boolean;
  offsideCandidateIds: string[];
  tightOffsideGoalCheck?: {
    isOffside: boolean;
    lineX: number;
    attackingTeam: TeamSide;
  } | null;
  lastKickOffsideLineX: number;
  spin: number;
  trail: BallTrailPoint[];
  refHit: {
    pos: Vec2;
    prevTeam: TeamSide | null;
    timer: number;
    cooldown: number;
  } | null;
}

export interface MatchStats {
  homeGoals: number;
  awayGoals: number;
  homePossessionTicks: number;
  awayPossessionTicks: number;
  homeShots: number;
  awayShots: number;
  homeShotsOnTarget: number;
  awayShotsOnTarget: number;
  homeXG: number;
  awayXG: number;
  homePasses: number;
  awayPasses: number;
}

export interface MatchEvent {
  id: string;
  minute: number;
  type: 'GOAL' | 'SAVE' | 'POST' | 'TACKLE' | 'CHANCE' | 'WHISTLE' | 'SET_PIECE' | 'FOUL' | 'OFFSIDE' | 'CARD' | 'VAR';
  team?: TeamSide;
  textTr: string;
  textEn: string;
}

export type SetPieceStage =
  | 'OUT_ROLL'
  | 'BALL_BOY_TOSS'
  | 'PLACE_BALL'
  | 'FOUL_CEREMONY'
  | 'APPROACH'
  | 'SETTLE'
  | 'REF_RETREAT'
  | 'READY';

export type TestScenarioKind =
  | 'KICKOFF'
  | 'FREE_KICK_SHOT'
  | 'FREE_KICK_CROSS'
  | 'CORNER'
  | 'THROW_IN'
  | 'GOAL_KICK'
  | 'GK_PUNT'
  | 'PENALTY'
  | 'VAR_PENALTY_RETAKE'
  | 'OFFSIDE'
  | 'VAR_OFFSIDE_GOAL'
  | 'DROP_BALL'
  | 'GOAL_CELEBRATION'
  | 'SUBSTITUTION'
  | 'SOLO_SHOT_BOX'
  | 'SOLO_SHOT_1V1'
  | 'SOLO_SHOT_LONG'
  | 'SOLO_SHOT_WING'
  | 'SOLO_FREE_KICK_OPEN';

export type CameraTiltLevel = 1 | 2 | 3;

export type RefCalloutKind =
  | 'FOUL'
  | 'YELLOW'
  | 'RED'
  | 'OFFSIDE'
  | 'PENALTY'
  | 'DROP_BALL'
  | 'ADDED_TIME'
  | 'VAR';

export interface RefCalloutInfo {
  kind: RefCalloutKind;
  textTr: string;
  textEn: string;
  timer: number;
}

export interface SubstitutionBannerInfo {
  minute: number;
  team: TeamSide;
  outNumber: number;
  outName: string;
  inNumber: number;
  inName: string;
  timer: number;
}

export interface SubSequenceItem {
  team: TeamSide;
  outPlayerId: string;
  outNumber: number;
  outName: string;
  outRoleLabel: string;
  inBenchId: string;
  inNumber: number;
  inName: string;
  inRoleLabel: string;
  outStartPos: Vec2;
  outReturnPos: Vec2;
  incomingPos: Vec2;
  exitingPos: Vec2;
  slotOffsetX: number;
  swapped: boolean;
}

export interface SubSequenceState {
  team: TeamSide;
  outPlayerId: string;
  outNumber: number;
  outName: string;
  outRoleLabel: string;
  inBenchId: string;
  inNumber: number;
  inName: string;
  inRoleLabel: string;
  stage: 'BOARD_UP' | 'SWAP_RUN';
  timer: number;
  touchlineX: number;
  touchlineY: number;
  outStartPos: Vec2;
  outReturnPos: Vec2;
  incomingPos: Vec2;
  exitingPos: Vec2;
  swapped: boolean;
  resumePlayState: PlayState;
  items: SubSequenceItem[];
}

export type PenaltyInfractionKind = 'NONE' | 'GK_ENCROACH' | 'DEF_ENCROACH' | 'ATK_ENCROACH';

export interface SetPieceFoulCeremony {
  offenderId: string;
  card: 'NONE' | 'YELLOW' | 'RED';
  reasonTr: string;
  reasonEn: string;
  phase: 'REF_JOG' | 'SHOW_CARD' | 'RED_EXIT' | 'DONE';
  phaseTimer: number;
  cardShown: boolean;
  exitTarget?: Vec2;
}

export interface PendingSetPieceChoice {
  kind: 'FREE_KICK' | 'CORNER' | 'PENALTY' | 'THROW_IN';
  team: TeamSide;
  pos: Vec2;
  teammateId: string;
  teammateName: string;
  teammateNumber: number;
  userSkill: number;
  teammateSkill: number;
  foulCeremony?: SetPieceFoulCeremony;
}

export interface SetPieceInfo {
  kind: 'THROW_IN' | 'CORNER' | 'GOAL_KICK' | 'FREE_KICK' | 'PENALTY' | 'OFFSIDE' | 'DROP_BALL';
  team: TeamSide;
  pos: Vec2;
  takerId: string | null;
  timer: number;
  waitingKick: boolean;
  stage: SetPieceStage;
  stageTimer: number;
  stageDuration: number;
  tossStart?: Vec2;
  tossEnd?: Vec2;
  penaltyInfraction?: PenaltyInfractionKind;
  encroachPlayerId?: string | null;
  aimAngle?: number;
  foulCeremony?: SetPieceFoulCeremony;
  whistleBlown?: boolean;
  settleTimer?: number;
}

export type VarReason = 'OFFSIDE_GOAL' | 'PENALTY_GK_ENCROACH' | 'PENALTY_BOX_ENCROACH' | 'BOX_FOUL_CHECK';

export interface VarReviewInfo {
  reason: VarReason;
  stage: 'CHECKING' | 'DECISION';
  timer: number;
  checkingTitleTr: string;
  checkingTitleEn: string;
  decisionTr: string;
  decisionEn: string;
  outcome: 'OVERTURNED' | 'CONFIRMED' | 'RETAKE' | 'PENALTY_AWARDED';
  team: TeamSide;
  spot: Vec2;
  offsideLineX?: number;
  scorerId?: string;
  assisterId?: string;
  isOwnGoal?: boolean;
}

export interface PenaltyWatchInfo {
  team: TeamSide;
  spot: Vec2;
  infraction: PenaltyInfractionKind;
  timer: number;
  takerId: string | null;
}

export type ChargeAction = 'NONE' | 'PASS' | 'THROUGH' | 'SHOOT' | 'CHIP';

export interface TrajectoryPoint {
  x: number;
  y: number;
  z: number;
}

export interface SetPieceKickPlan {
  startPos: TrajectoryPoint;
  vx: number;
  vy: number;
  vz: number;
  swerve: number;
  topspinDip: number;
  isShot: boolean;
  isGoalTargeted: boolean;
  attackX: number;
  isOverpower: boolean;
}

export interface InputState {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  sprint: boolean;
  passQueued: boolean;
  throughQueued: boolean;
  skillQueued: boolean;
  slideQueued: boolean;
  chargeAction: ChargeAction;
  chargePower: number; // 0..1
  passReleaseQueued: boolean;
  passReleasePower: number;
  throughReleaseQueued: boolean;
  throughReleasePower: number;
  shootHeld: boolean;
  shootPower: number; // 0..1
  shootReleaseQueued: boolean;
  shootReleasePower: number;
  chipReleaseQueued: boolean;
  chipReleasePower: number;
  mousePitchPos: Vec2 | null;
  clickTargetPos: Vec2 | null;
  firstTouchAction: ChargeAction;
  firstTouchPower: number;
  firstTouchTimer: number;
}

export type PitchTurfStyle =
  | 'CLASSIC_STRIPES'
  | 'CHECKERED_PRO'
  | 'DIAMOND_ARENA'
  | 'RADIAL_CROWN'
  | 'WIDE_BANDS'
  | 'SLANT_HYBRID';

export const PITCH_TURF_OPTIONS: ReadonlyArray<{
  id: PitchTurfStyle;
  labelTr: string;
  labelEn: string;
  swatchA: string;
  swatchB: string;
}> = [
  { id: 'CLASSIC_STRIPES', labelTr: 'Klasik Şeritli', labelEn: 'Classic Stripes', swatchA: '#26501d', swatchB: '#356a28' },
  { id: 'CHECKERED_PRO', labelTr: 'İngiliz Kareli', labelEn: 'English Checkered', swatchA: '#22521b', swatchB: '#3c7a2d' },
  { id: 'DIAMOND_ARENA', labelTr: 'Elmas Kesim', labelEn: 'Diamond Cut', swatchA: '#255823', swatchB: '#3e8034' },
  { id: 'RADIAL_CROWN', labelTr: 'Stadyum Hale', labelEn: 'Radial Rings', swatchA: '#1f4f24', swatchB: '#31753b' },
  { id: 'WIDE_BANDS', labelTr: 'Kadife Geniş', labelEn: 'Wide Velvet', swatchA: '#2b5e1f', swatchB: '#4b8a2e' },
  { id: 'SLANT_HYBRID', labelTr: 'Çapraz Hibrit', labelEn: 'Diagonal Hybrid', swatchA: '#1b4422', swatchB: '#2d6b38' },
];

export interface MatchState {
  phase: MatchPhase;
  playState: PlayState;
  half: 1 | 2;
  matchSeconds: number; // 0 .. 5400+ (90 mins + added stoppage)
  addedMinutes: number; // -1 until rolled at 45'/90'
  halfDurationRealSeconds: number; // 210s real time per half
  speedMultiplier: 1 | 2 | 4;
  paused: boolean;
  difficulty: Difficulty;
  userRole: UserRole;
  cameraZoom: number; // 0.7..1.4
  cameraTilt: CameraTiltLevel; // 1 (47°), 2 (41°), 3 (36°)
  cameraTarget: 'BALL' | 'PLAYER';
  pitchTurf: PitchTurfStyle;
  showTacticalGuide: boolean;
  homeAttacksRight: boolean;
  players: PlayerEntity[];
  homeBench: BenchPlayer[];
  awayBench: BenchPlayer[];
  homeSubsUsed: number;
  awaySubsUsed: number;
  maxSubs: number;
  pendingSubs: SubstitutionQueueItem[];
  referees: RefereeEntity[];
  ball: BallEntity;
  netRippleLeft: NetRippleState;
  netRippleRight: NetRippleState;
  stats: MatchStats;
  events: MatchEvent[];
  activeNotification: {
    event: MatchEvent;
    timer: number;
  } | null;
  refCallout: RefCalloutInfo | null;
  activeSubstitution: SubstitutionBannerInfo | null;
  subSequence: SubSequenceState | null;
  offsideLine: {
    x: number;
    timer: number;
  } | null;
  setPiece: SetPieceInfo | null;
  pendingSetPieceChoice: PendingSetPieceChoice | null;
  varReview: VarReviewInfo | null;
  penaltyWatch: PenaltyWatchInfo | null;
  kickoffTeam: TeamSide;
  kickoffTimer: number;
  kickoffBuildUpTimer: number;
  lastUserPassTarget: { id: string; timer: number } | null;
  celebrationTimer: number;
  celebrationPhase?: 'CELEBRATE' | 'RESETTING';
  goalBanner: {
    scorerId?: string;
    scorerName: string;
    scorerNumber: number;
    team: TeamSide;
    minute: number;
    celebrationStyle?: CelebrationStyle;
  } | null;
  crowdExcitement: number; // 0..1
  passTargetId: string | null;
  tacticalGhostPos: Vec2 | null;
  cameraPos: Vec2;
  soloPracticeMode?: boolean;
}
