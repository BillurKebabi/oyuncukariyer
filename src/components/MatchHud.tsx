import React from 'react';
import {
  ArrowLeftRight,
  FlaskConical,
  Focus,
  Pause,
  Play,
  RotateCcw,
  Tv,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { TEAM_BRANDING } from '../engine/formations';
import {
  CameraTiltLevel,
  Difficulty,
  Language,
  MatchState,
  TestScenarioKind,
  UserRole,
} from '../engine/types';

const PRELOAD_UI_URLS = [
  '/assets/aistudio/image_439a28ab.png',
  '/assets/aistudio/image_30003798.png',
];
const PRELOADED_IMAGE_CACHE: HTMLImageElement[] = [];

function preloadAndDecodeUiAssets(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  return Promise.all(
    PRELOAD_UI_URLS.map(
      (url, idx) =>
        new Promise<void>((resolve) => {
          const existing = PRELOADED_IMAGE_CACHE[idx];
          if (existing && existing.complete) {
            resolve();
            return;
          }
          const img = new Image();
          img.decoding = 'sync';
          img.src = url;
          PRELOADED_IMAGE_CACHE[idx] = img;
          const finish = () => {
            if (typeof img.decode === 'function') {
              img.decode().then(() => resolve(), () => resolve());
            } else {
              resolve();
            }
          };
          if (img.complete) finish();
          else {
            img.onload = finish;
            img.onerror = () => resolve();
          }
        })
    )
  ).then(() => undefined);
}

// Kick off image fetch & decode immediately on module import
void preloadAndDecodeUiAssets();

function getContrastInkColor(hex: string): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#111827' : '#ffffff';
}

interface MatchHudProps {
  state: MatchState;
  lang: Language;
  muted: boolean;
  sfxVolume: number;
  crowdVolume: number;
  hasBall: boolean;
  onToggleLang: () => void;
  onToggleMute: () => void;
  onChangeSfxVolume: (val: number) => void;
  onChangeCrowdVolume: (val: number) => void;
  onTogglePause: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onSelectTilt: (level: CameraTiltLevel) => void;
  onToggleCameraTarget: () => void;
  onToggleGuide: () => void;
  onSelectRole: (role: UserRole) => void;
  onSelectDifficulty: (diff: Difficulty) => void;
  onStartSecondHalf: () => void;
  onRestartMatch: () => void;
  onTriggerTestScenario: (kind: TestScenarioKind, takerSide: 'USER' | 'AI') => void;
  onMakeSubstitution: (outPlayerId: string, inBenchId: string) => void;
  onResolveSetPieceChoice: (userTakesIt: boolean) => void;
  onMobileActionStart: (action: 'PASS' | 'THROUGH' | 'SHOOT' | 'CHIP' | 'SKILL' | 'SLIDE') => void;
  onMobileActionEnd: (action: 'PASS' | 'THROUGH' | 'SHOOT' | 'CHIP' | 'SKILL' | 'SLIDE') => void;
}

const COPY = {
  tr: {
    homeName: 'ASLAN SK',
    awayName: 'KANARYA SK',
    homeCode: 'ASL',
    awayCode: 'KNY',
    statsHeader: 'Maç İstatistikleri',
    startSecondHalfBtn: 'Maçı Başlat',
    finishMatchBtn: 'Maçı Bitir',
    replayBtn: 'Yeni Maç',
    resumeBtn: 'Devam Et',
    pausedTitle: 'MAÇ DURAKLATILDI',
    roleLabel: 'POZİSYON SEÇİMİ',
    diffLabel: 'ZORLUK SEVİYESİ',
    rating: 'Maç Puanı',
    passes: 'Pas',
    passCount: 'Pas Sayısı',
    shots: 'Şut',
    shotCount: 'Şutlar',
    goals: 'Gol',
    assists: 'Asist',
    tackles: 'Top Kapma',
    possession: 'Topla Oynama',
    xg: 'Gol Beklentisi (xG)',
    onTarget: 'İsabetli Şut',
    zoomIn: 'Yakınlaştır',
    zoomOut: 'Uzaklaştır',
    tiltMore: 'Kamerayı Yataylaştır',
    tiltLess: 'Kamerayı Yükselt',
    goalWord: 'GOOOOL!',
    audioLabel: 'SES AYARLARI',
    sfxLabel: 'Efekt Sesler',
    crowdLabel: 'Seyirci Sesi',
    controls: [
      ['WASD / Oklar', 'Hareket / Nişan'],
      ['Sol Alt', 'Kamera (Top / Oyuncu)'],
      ['Shift / Z', 'Depar'],
      ['Boşluk (Basılı)', 'Şut Gücü / Top Kap'],
      ['X / T (Basılı)', 'Aşırtma Şut'],
      ['E (Basılı)', 'Pas Gücü / Pas İste'],
      ['F / Q (Basılı)', 'Orta / Uzun Pas Gücü'],
      ['C', 'Kayarak / Çalım'],
    ],
    roles: [
      { id: 'ST' as UserRole, code: 'ST', label: 'Santrfor' },
      { id: 'CAM' as UserRole, code: 'CAM', label: 'On Numara' },
      { id: 'LW' as UserRole, code: 'LW', label: 'Sol Kanat' },
      { id: 'CM' as UserRole, code: 'CM', label: 'Merkez OS' },
    ],
    diffs: [
      { id: 'SEMI_PRO' as Difficulty, label: 'Yarı Pro' },
      { id: 'PRO' as Difficulty, label: 'Pro' },
      { id: 'WORLD_CLASS' as Difficulty, label: 'Dünya Klası' },
    ],
  },
  en: {
    homeName: 'ASLAN SK',
    awayName: 'KANARYA SK',
    homeCode: 'ASL',
    awayCode: 'KNY',
    statsHeader: 'Match Stats',
    startSecondHalfBtn: 'Start 2nd Half',
    finishMatchBtn: 'Finish Match',
    replayBtn: 'New Match',
    resumeBtn: 'Resume Match',
    pausedTitle: 'MATCH PAUSED',
    roleLabel: 'SELECT POSITION',
    diffLabel: 'AI DIFFICULTY',
    rating: 'Match Rating',
    passes: 'Passes',
    passCount: 'Passes',
    shots: 'Shots',
    shotCount: 'Shots',
    goals: 'Goals',
    assists: 'Assists',
    tackles: 'Tackles',
    possession: 'Possession',
    xg: 'Expected Goals (xG)',
    onTarget: 'On Target',
    zoomIn: 'Zoom In',
    zoomOut: 'Zoom Out',
    tiltMore: 'Lower Angle (Horizontal)',
    tiltLess: 'Raise Angle (Overhead)',
    goalWord: 'GOAL!',
    audioLabel: 'AUDIO SETTINGS',
    sfxLabel: 'Match Effects',
    crowdLabel: 'Crowd Volume',
    controls: [
      ['WASD / Arrows', 'Move / Aim'],
      ['Left Alt', 'Camera (Ball / Player)'],
      ['Shift / Z', 'Sprint'],
      ['Space (Hold)', 'Shoot Power / Tackle'],
      ['X / T (Hold)', 'Chip Shot'],
      ['E (Hold)', 'Pass Power / Call'],
      ['F / Q (Hold)', 'Cross / Lofted Pass'],
      ['C', 'Slide / Skill'],
    ],
    roles: [
      { id: 'ST' as UserRole, code: 'ST', label: 'Striker' },
      { id: 'CAM' as UserRole, code: 'CAM', label: 'Playmaker' },
      { id: 'LW' as UserRole, code: 'LW', label: 'Left Wing' },
      { id: 'CM' as UserRole, code: 'CM', label: 'Central Mid' },
    ],
    diffs: [
      { id: 'SEMI_PRO' as Difficulty, label: 'Semi-Pro' },
      { id: 'PRO' as Difficulty, label: 'Pro' },
      { id: 'WORLD_CLASS' as Difficulty, label: 'World Class' },
    ],
  },
};

function formatClock(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = Math.floor(totalSeconds % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const CrownShieldIcon: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M12 2.4L20.4 4.2V11.3C20.4 16.4 16.7 19.9 12 21.8C7.3 19.9 3.6 16.4 3.6 11.3V4.2L12 2.4Z"
      fill="#991b1b"
      stroke="#facc15"
      strokeWidth="1.65"
      strokeLinejoin="round"
    />
    <path d="M12 3.4V20.7" stroke="#facc15" strokeWidth="1.1" opacity="0.65" />
    <path
      d="M7.1 14.3L6.2 9.1L9.5 11.3L12 7.8L14.5 11.3L17.8 9.1L16.9 14.3H7.1Z"
      fill="#facc15"
    />
    <path d="M7.3 15.8H16.7" stroke="#f8fafc" strokeWidth="1.45" strokeLinecap="round" />
  </svg>
);

const AwayCrestIcon: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
    <path
      d="M4.2 4.2H19.8V11.4C19.8 16.6 16.3 20 12 21.8C7.7 20 4.2 16.6 4.2 11.4V4.2Z"
      fill="#0f2966"
      stroke="#facc15"
      strokeWidth="1.5"
      strokeLinejoin="round"
    />
    <path d="M7.8 5V18.8M12 5V20.6M16.2 5V18.8" stroke="#facc15" strokeWidth="2.1" />
    <rect x="4.8" y="9.2" width="14.4" height="3.2" fill="#f8fafc" opacity="0.92" />
    <circle cx="12" cy="10.8" r="1.4" fill="#0f2966" />
  </svg>
);

export const MatchHud: React.FC<MatchHudProps> = ({
  state,
  lang,
  muted,
  sfxVolume,
  crowdVolume,
  hasBall,
  onToggleLang,
  onToggleMute,
  onChangeSfxVolume,
  onChangeCrowdVolume,
  onTogglePause,
  onZoomIn,
  onZoomOut,
  onSelectTilt,
  onToggleCameraTarget,
  onSelectRole,
  onSelectDifficulty,
  onStartSecondHalf,
  onRestartMatch,
  onTriggerTestScenario,
  onMakeSubstitution,
  onResolveSetPieceChoice,
  onMobileActionStart,
  onMobileActionEnd,
}) => {
  const [testPanelOpen, setTestPanelOpen] = React.useState(false);
  const [testTab, setTestTab] = React.useState<'SCENARIOS' | 'SOLO_SHOOT'>('SCENARIOS');
  const [subPanelOpen, setSubPanelOpen] = React.useState(false);
  const [selectedOutId, setSelectedOutId] = React.useState<string | null>(null);
  const [subFeedback, setSubFeedback] = React.useState<string | null>(null);
  const [uiAssetsReady, setUiAssetsReady] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    preloadAndDecodeUiAssets().then(() => {
      if (alive) setUiAssetsReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  const t = COPY[lang];
  const user = state.players.find((p) => p.isUser)!;
  const homePlayers = state.players.filter((p) => p.team === 'HOME' && !p.sentOff);
  const queuedHomeSubs = state.pendingSubs.filter((s) => s.team === 'HOME');
  const subsRemaining = Math.max(0, state.maxSubs - state.homeSubsUsed - queuedHomeSubs.length);
  const userSetPieceTimer =
    state.playState === 'SET_PIECE' &&
    state.setPiece?.waitingKick &&
    state.setPiece.takerId === user.id &&
    state.setPiece.kind !== 'DROP_BALL'
      ? Math.max(0, Math.ceil(state.setPiece.timer))
      : null;
  const totalPoss = state.stats.homePossessionTicks + state.stats.awayPossessionTicks;
  const homePossPct = totalPoss > 0 ? Math.round((state.stats.homePossessionTicks / totalPoss) * 100) : 50;
  const awayPossPct = 100 - homePossPct;

  const showGoalNotif = Boolean(state.goalBanner && !state.varReview);

  const ratingColor =
    user.stats.rating >= 7.8
      ? 'text-emerald-400'
      : user.stats.rating >= 6.8
        ? 'text-sky-400'
        : user.stats.rating >= 6.0
          ? 'text-amber-300'
          : 'text-rose-400';

  const statRows = [
    {
      label: t.possession,
      leftVal: `${homePossPct}%`,
      rightVal: `${awayPossPct}%`,
      leftPct: homePossPct,
      rightPct: awayPossPct,
    },
    {
      label: t.shotCount,
      leftVal: `${state.stats.homeShots}`,
      rightVal: `${state.stats.awayShots}`,
      leftPct:
        state.stats.homeShots + state.stats.awayShots > 0
          ? (state.stats.homeShots / (state.stats.homeShots + state.stats.awayShots)) * 100
          : 50,
      rightPct:
        state.stats.homeShots + state.stats.awayShots > 0
          ? (state.stats.awayShots / (state.stats.homeShots + state.stats.awayShots)) * 100
          : 50,
    },
    {
      label: t.onTarget,
      leftVal: `${state.stats.homeShotsOnTarget}`,
      rightVal: `${state.stats.awayShotsOnTarget}`,
      leftPct:
        state.stats.homeShotsOnTarget + state.stats.awayShotsOnTarget > 0
          ? (state.stats.homeShotsOnTarget / (state.stats.homeShotsOnTarget + state.stats.awayShotsOnTarget)) * 100
          : 50,
      rightPct:
        state.stats.homeShotsOnTarget + state.stats.awayShotsOnTarget > 0
          ? (state.stats.awayShotsOnTarget / (state.stats.homeShotsOnTarget + state.stats.awayShotsOnTarget)) * 100
          : 50,
    },
    {
      label: t.xg,
      leftVal: state.stats.homeXG.toFixed(2),
      rightVal: state.stats.awayXG.toFixed(2),
      leftPct:
        state.stats.homeXG + state.stats.awayXG > 0.01
          ? (state.stats.homeXG / (state.stats.homeXG + state.stats.awayXG)) * 100
          : 50,
      rightPct:
        state.stats.homeXG + state.stats.awayXG > 0.01
          ? (state.stats.awayXG / (state.stats.homeXG + state.stats.awayXG)) * 100
          : 50,
    },
    {
      label: t.passCount,
      leftVal: `${state.stats.homePasses}`,
      rightVal: `${state.stats.awayPasses}`,
      leftPct:
        state.stats.homePasses + state.stats.awayPasses > 0
          ? (state.stats.homePasses / (state.stats.homePasses + state.stats.awayPasses)) * 100
          : 50,
      rightPct:
        state.stats.homePasses + state.stats.awayPasses > 0
          ? (state.stats.awayPasses / (state.stats.homePasses + state.stats.awayPasses)) * 100
          : 50,
    },
  ];

  const homeBrand = TEAM_BRANDING.HOME;
  const awayBrand = TEAM_BRANDING.AWAY;
  const homeCodeInk = getContrastInkColor(homeBrand.primaryColor);
  const awayCodeInk = getContrastInkColor(awayBrand.primaryColor);

  return (
    <div className="pointer-events-none fixed inset-0 flex flex-col justify-between p-3 sm:p-4 z-10">
      {/* Keep pre-decoded HUD textures resident in GPU memory so tables & banners never flash text before artwork */}
      <div className="fixed -left-[9999px] -top-[9999px] w-1 h-1 opacity-0 pointer-events-none overflow-hidden" aria-hidden="true">
        {PRELOAD_UI_URLS.map((src) => (
          <img key={src} src={src} alt="" decoding="sync" loading="eager" />
        ))}
      </div>

      {/* TOP BAR */}
      <div className="relative flex items-start justify-between gap-3">
        {/* Top-Left: Stacked Broadcast Scoreboard (image_514eaa5e.png) + Goal Celebration Bar + Substitution Banner */}
        <div className="pointer-events-auto flex flex-col items-start">
          {/* Scoreboard matching image_514eaa5e.png with dynamic team primary & secondary colors */}
          <div className="flex items-stretch gap-[3px] sm:gap-1 select-none drop-shadow-[0_10px_24px_rgba(0,0,0,0.72)]">
            {/* Left Column: Dark Minute Box on top + White League Logo Box below */}
            <div className="flex flex-col w-[76px] sm:w-[92px] gap-[3px]">
              <div className="h-[28px] sm:h-[34px] bg-[#1B191A] rounded-[2px] flex items-center justify-center gap-1 px-1.5">
                <span className="font-mono-tabular text-[13px] sm:text-[16px] font-extrabold text-white leading-none tracking-tight">
                  {formatClock(state.matchSeconds)}
                </span>
                {state.addedMinutes > 0 &&
                  ((state.half === 1 && state.matchSeconds >= 2700) ||
                    (state.half === 2 && state.matchSeconds >= 5400)) && (
                    <span className="font-mono-tabular text-[10px] sm:text-[12px] font-extrabold text-amber-300 leading-none">
                      +{state.addedMinutes}&apos;
                    </span>
                  )}
              </div>
              <div className="h-[52px] sm:h-[62px] bg-white rounded-[2px] flex items-center justify-center p-1 overflow-hidden">
                <img
                  src="/assets/aistudio/image_439a28ab.png"
                  alt="League Logo"
                  decoding="sync"
                  loading="eager"
                  className="h-[92%] w-[92%] object-contain pointer-events-none select-none"
                />
              </div>
            </div>

            {/* Middle Column: Home Team Color Code Band + Accent Stripe + Dark Score Box */}
            <div className="flex flex-col w-[76px] sm:w-[92px] rounded-[2px] overflow-hidden">
              <div
                className="h-[28px] sm:h-[34px] flex items-center justify-center px-1"
                style={{ backgroundColor: homeBrand.primaryColor, color: homeCodeInk }}
              >
                <span className="font-display text-[17px] sm:text-[21px] font-extrabold tracking-wider leading-none whitespace-nowrap">
                  {homeBrand.code}
                </span>
              </div>
              <div
                aria-hidden="true"
                className="h-[5px] sm:h-[6px] w-full shrink-0"
                style={{ backgroundColor: homeBrand.secondaryColor }}
              />
              <div className="flex-1 min-h-[50px] sm:min-h-[59px] bg-[#1B191A] flex items-center justify-center">
                <span className="font-display font-mono-tabular text-[28px] sm:text-[36px] font-extrabold text-white leading-none">
                  {state.stats.homeGoals}
                </span>
              </div>
            </div>

            {/* Right Column: Away Team Color Code Band + Accent Stripe + Dark Score Box */}
            <div className="flex flex-col w-[76px] sm:w-[92px] rounded-[2px] overflow-hidden">
              <div
                className="h-[28px] sm:h-[34px] flex items-center justify-center px-1"
                style={{ backgroundColor: awayBrand.primaryColor, color: awayCodeInk }}
              >
                <span className="font-display text-[17px] sm:text-[21px] font-extrabold tracking-wider leading-none whitespace-nowrap">
                  {awayBrand.code}
                </span>
              </div>
              <div
                aria-hidden="true"
                className="h-[5px] sm:h-[6px] w-full shrink-0"
                style={{ backgroundColor: awayBrand.secondaryColor }}
              />
              <div className="flex-1 min-h-[50px] sm:min-h-[59px] bg-[#1B191A] flex items-center justify-center">
                <span className="font-display font-mono-tabular text-[28px] sm:text-[36px] font-extrabold text-white leading-none">
                  {state.stats.awayGoals}
                </span>
              </div>
            </div>
          </div>

          {/* Full-Frame Animated Goal Celebration Banner directly under scoreboard */}
          {showGoalNotif && state.goalBanner && (
            <div
              className={`relative w-[320px] sm:w-[440px] md:w-[480px] min-h-[68px] sm:min-h-[84px] mt-1.5 overflow-hidden rounded-[4px] border-2 shadow-[0_14px_32px_rgba(0,0,0,0.78)] animate-goal-pop flex items-stretch ${
                state.goalBanner.team === 'HOME'
                  ? 'border-amber-300 bg-[linear-gradient(110deg,#7f1d1d_0%,#dc2626_52%,#991b1b_100%)]'
                  : 'border-amber-300 bg-[linear-gradient(110deg,#081538_0%,#12378c_52%,#0a1e52_100%)]'
              }`}
            >
              {/* Diagonal stadium floodlight sweep */}
              <div className="pointer-events-none absolute inset-y-0 w-24 bg-gradient-to-r from-transparent via-amber-200/45 to-transparent animate-goal-sweep" />

              {/* Left Team Accent Bar + Full-Height GOOOOL! */}
              <div className="relative z-10 flex items-center bg-[#facc15] text-slate-950 px-3 sm:px-5 shrink-0 shadow-[4px_0_16px_rgba(0,0,0,0.35)]">
                <span className="font-display text-[28px] sm:text-[42px] font-extrabold italic tracking-wider leading-none animate-goal-word">
                  {t.goalWord}
                </span>
              </div>

              {/* Center Hero Scorer Identity */}
              <div className="relative z-10 flex-1 min-w-0 px-3 sm:px-4 py-2 flex flex-col justify-center">
                <div className="flex items-center gap-2 text-[10px] sm:text-xs font-extrabold uppercase tracking-[0.2em] text-amber-200 leading-none mb-1">
                  <span>{state.goalBanner.team === 'HOME' ? homeBrand.code : awayBrand.code}</span>
                  <span className="text-white/50">•</span>
                  <span className="font-mono-tabular">#{state.goalBanner.scorerNumber}</span>
                </div>
                <div className="font-display text-[22px] sm:text-[32px] font-extrabold tracking-wide text-white uppercase leading-none truncate drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)]">
                  {state.goalBanner.scorerName}
                </div>
              </div>

              {/* Right Edge-to-Edge Minute Block */}
              <div className="relative z-10 flex items-center justify-center bg-black/45 border-l border-white/20 px-3 sm:px-5 shrink-0">
                <span className="font-mono-tabular text-lg sm:text-[26px] font-extrabold text-amber-300 leading-none">
                  {state.goalBanner.minute}&apos;
                </span>
              </div>
            </div>
          )}

          {/* Modern Stacked Substitution Broadcast Banner (image_21cf5b17.png) */}
          {state.activeSubstitution && !state.varReview && (() => {
            const sub = state.activeSubstitution;
            const subBrand = sub.team === 'HOME' ? homeBrand : awayBrand;
            const subInk = getContrastInkColor(subBrand.primaryColor);
            return (
              <div className="mt-2 w-[268px] sm:w-[330px] flex items-stretch gap-[3px] rounded-[4px] overflow-hidden bg-[#0a0d13] p-[3px] shadow-[0_12px_28px_rgba(0,0,0,0.78)] select-none">
                {/* Left Compact Column: Team Code + Minute */}
                <div className="w-[54px] sm:w-[64px] shrink-0 flex flex-col rounded-[2px] overflow-hidden bg-[#151a24]">
                  <div
                    className="h-[24px] sm:h-[28px] flex items-center justify-center px-1"
                    style={{ backgroundColor: subBrand.primaryColor, color: subInk }}
                  >
                    <span className="font-display text-[12px] sm:text-[14px] font-extrabold tracking-wider leading-none whitespace-nowrap">
                      {subBrand.code}
                    </span>
                  </div>
                  <div
                    aria-hidden="true"
                    className="h-[3px] w-full shrink-0"
                    style={{ backgroundColor: subBrand.secondaryColor }}
                  />
                  <div className="flex-1 flex items-center justify-center px-1">
                    <span className="font-mono-tabular text-[13px] sm:text-[16px] font-extrabold text-white/95 leading-none">
                      {sub.minute}&apos;
                    </span>
                  </div>
                </div>

                {/* Right Stacked Rows: Green Incoming (Top) + Red Outgoing (Bottom) */}
                <div className="flex-1 min-w-0 flex flex-col gap-[3px]">
                  {/* Incoming Player (Green + Upward White Chevron) */}
                  <div className="h-[30px] sm:h-[36px] bg-[#009944] rounded-[2px] px-2.5 sm:px-3 flex items-center gap-2.5 min-w-0">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white shrink-0"
                      aria-hidden="true"
                    >
                      <polyline points="5 15 12 8 19 15" />
                    </svg>
                    <span className="font-mono-tabular text-[11px] sm:text-[13px] font-extrabold text-white/85 leading-none shrink-0">
                      #{sub.inNumber}
                    </span>
                    <span className="font-display text-[15px] sm:text-[19px] font-bold tracking-wide text-white leading-none truncate whitespace-nowrap uppercase">
                      {sub.inName}
                    </span>
                  </div>

                  {/* Outgoing Player (Red + Downward White Chevron) */}
                  <div className="h-[30px] sm:h-[36px] bg-[#c8102e] rounded-[2px] px-2.5 sm:px-3 flex items-center gap-2.5 min-w-0">
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="3.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="w-4 h-4 sm:w-[18px] sm:h-[18px] text-white shrink-0"
                      aria-hidden="true"
                    >
                      <polyline points="5 9 12 16 19 9" />
                    </svg>
                    <span className="font-mono-tabular text-[11px] sm:text-[13px] font-extrabold text-white/85 leading-none shrink-0">
                      #{sub.outNumber}
                    </span>
                    <span className="font-display text-[15px] sm:text-[19px] font-bold tracking-wide text-white leading-none truncate whitespace-nowrap uppercase">
                      {sub.outName}
                    </span>
                  </div>
                </div>
              </div>
            );
          })()}

          {userSetPieceTimer !== null && (
            <div className="mt-1 px-3 py-1 rounded bg-[#0b0f17]/92 border border-amber-400/50 text-xs font-semibold text-amber-300 shadow-lg flex items-center gap-2">
              <span>{lang === 'tr' ? 'Duran Top Süresi:' : 'Set Piece Timer:'}</span>
              <span className={`font-mono-tabular font-extrabold ${userSetPieceTimer <= 4 ? 'text-rose-400' : 'text-white'}`}>
                {userSetPieceTimer}s
              </span>
            </div>
          )}
        </div>

        {/* Right: Engine Controls */}
        <div className="pointer-events-auto flex items-center gap-1.5 bg-[#0b0f17]/94 border border-white/10 rounded-lg p-1 shadow-xl">
          <button
            onClick={onTogglePause}
            disabled={state.phase === 'PRE_MATCH' || state.phase === 'HALFTIME' || state.phase === 'FULL_TIME'}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40 transition-colors whitespace-nowrap"
            title="Play / Pause"
          >
            {state.paused ? <Play className="w-3.5 h-3.5 text-emerald-400" /> : <Pause className="w-3.5 h-3.5" />}
          </button>

          <div className="flex items-center bg-white/5 rounded border border-white/8">
            <button
              onClick={onZoomOut}
              disabled={state.cameraZoom <= 0.71}
              className="flex items-center justify-center px-2 py-1.5 rounded-l text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-35 transition-colors"
              title={t.zoomOut}
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="hidden sm:inline px-1.5 text-[11px] font-mono-tabular font-semibold text-slate-300 select-none">
              {Math.round(state.cameraZoom * 100)}%
            </span>
            <button
              onClick={onZoomIn}
              disabled={state.cameraZoom >= 1.39}
              className="flex items-center justify-center px-2 py-1.5 rounded-r text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-35 transition-colors"
              title={t.zoomIn}
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 3-Level Camera Angle Presets: 1 (47°), 2 (41°), 3 (36°) */}
          <div
            className="flex items-center bg-white/5 rounded border border-white/8 p-0.5 gap-0.5"
            title={lang === 'tr' ? 'Kamera Açısı (1: 47° · 2: 41° · 3: 36°)' : 'Camera Angle (1: 47° · 2: 41° · 3: 36°)'}
          >
            {([
              { level: 1 as CameraTiltLevel, deg: 47 },
              { level: 2 as CameraTiltLevel, deg: 41 },
              { level: 3 as CameraTiltLevel, deg: 36 },
            ] as const).map((item) => {
              const active = state.cameraTilt === item.level;
              return (
                <button
                  key={item.level}
                  onClick={() => onSelectTilt(item.level)}
                  className={`px-2 py-1 rounded text-[11px] font-mono-tabular font-bold transition-colors ${
                    active
                      ? 'bg-amber-400 text-slate-950 shadow-sm'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                  title={`${item.level} (${item.deg}°)`}
                >
                  {item.level}
                </button>
              );
            })}
          </div>

          <button
            onClick={onToggleCameraTarget}
            className={`flex items-center gap-1 px-2 py-1.5 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
              state.cameraTarget === 'PLAYER'
                ? 'bg-amber-400/20 text-amber-300'
                : 'text-slate-300 hover:bg-white/10'
            }`}
            title={lang === 'tr' ? 'Kamera Odağı (Sol Alt)' : 'Camera Focus (Left Alt)'}
          >
            <Focus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {state.cameraTarget === 'PLAYER'
                ? lang === 'tr'
                  ? 'Oyuncu'
                  : 'Player'
                : lang === 'tr'
                  ? 'Top'
                  : 'Ball'}
            </span>
          </button>

          <button
            onClick={onToggleMute}
            className="flex items-center justify-center p-1.5 rounded text-slate-300 hover:bg-white/10 transition-colors"
            title="Audio"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={onToggleLang}
            className="px-2 py-1.5 rounded text-[11px] font-mono-tabular font-bold text-slate-300 hover:bg-white/10 transition-colors uppercase"
          >
            {lang}
          </button>

          <button
            onClick={() => {
              setSubPanelOpen((v) => !v);
              setTestPanelOpen(false);
              setSubFeedback(null);
            }}
            disabled={state.phase === 'PRE_MATCH' || state.phase === 'FULL_TIME'}
            className={`flex items-center gap-1 px-2 py-1.5 rounded text-[11px] font-semibold transition-colors whitespace-nowrap disabled:opacity-40 ${
              subPanelOpen
                ? 'bg-amber-500/25 text-amber-300'
                : 'text-slate-200 hover:bg-white/10'
            }`}
            title={lang === 'tr' ? 'Oyuncu Değişikliği (5 Hak)' : 'Substitutions (5 Max)'}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span className="hidden sm:inline font-mono-tabular">
              {state.homeSubsUsed}/{state.maxSubs}
            </span>
          </button>

          <button
            onClick={() => {
              setTestPanelOpen((v) => !v);
              setSubPanelOpen(false);
            }}
            className={`flex items-center gap-1 px-2 py-1.5 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
              testPanelOpen
                ? 'bg-emerald-500/25 text-emerald-300'
                : 'text-slate-200 hover:bg-white/10'
            }`}
            title={lang === 'tr' ? 'Duran Top & Animasyon Testi' : 'Set Piece & Animation Test'}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Test</span>
          </button>

          <button
            onClick={onRestartMatch}
            className="flex items-center justify-center p-1.5 rounded text-slate-300 hover:bg-white/10 transition-colors"
            title={t.replayBtn}
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* CENTER OVERLAYS: VAR Review, Goal Banner, Test Panel, Pause Menu, Halftime & Full-Time Stats Modal */}
      <div className="flex-1 flex items-center justify-center">
        {state.varReview && (
          <div className="bg-[#090d16]/96 border-2 border-indigo-400/75 rounded-xl px-6 py-4 shadow-[0_14px_40px_rgba(0,0,0,0.85)] text-center max-w-md">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded bg-indigo-600/30 border border-indigo-400/50 text-indigo-200 text-xs font-extrabold tracking-widest uppercase">
              <Tv className={`w-4 h-4 ${state.varReview.stage === 'CHECKING' ? 'animate-pulse text-amber-300' : 'text-indigo-300'}`} />
              <span>{lang === 'tr' ? 'VAR İNCELEMESİ' : 'VAR REVIEW'}</span>
            </div>
            <div
              className={`mt-2.5 font-display text-xl sm:text-2xl font-extrabold tracking-wide ${
                state.varReview.stage === 'CHECKING'
                  ? 'text-amber-300'
                  : state.varReview.outcome === 'CONFIRMED'
                    ? 'text-emerald-400'
                    : 'text-rose-400'
              }`}
            >
              {state.varReview.stage === 'CHECKING'
                ? lang === 'tr'
                  ? state.varReview.checkingTitleTr
                  : state.varReview.checkingTitleEn
                : lang === 'tr'
                  ? state.varReview.decisionTr
                  : state.varReview.decisionEn}
            </div>
          </div>
        )}

        {state.pendingSetPieceChoice && !state.varReview && !testPanelOpen && !subPanelOpen && (
          <div className="pointer-events-auto bg-[#090d16]/96 border border-amber-400/55 rounded-xl p-5 w-full max-w-md shadow-[0_18px_45px_rgba(0,0,0,0.88)]">
            <div className="text-[11px] font-extrabold tracking-[0.18em] text-amber-300 uppercase text-center">
              {(() => {
                const k = state.pendingSetPieceChoice.kind;
                if (lang === 'tr') {
                  return k === 'PENALTY'
                    ? 'PENALTI KULLANIMI'
                    : k === 'CORNER'
                      ? 'KORNER ATIŞI'
                      : k === 'THROW_IN'
                        ? 'TAÇ ATIŞI'
                        : 'SERBEST VURUŞ';
                }
                return k === 'PENALTY'
                  ? 'PENALTY TAKER'
                  : k === 'CORNER'
                    ? 'CORNER TAKER'
                    : k === 'THROW_IN'
                      ? 'THROW-IN TAKER'
                      : 'FREE KICK TAKER';
              })()}
            </div>
            <h3 className="mt-1 font-display text-xl font-bold text-white text-center tracking-wide">
              {lang === 'tr' ? 'Duran topu kim kullansın?' : 'Who should take this set piece?'}
            </h3>

            <div className="mt-3.5 grid grid-cols-2 gap-2.5">
              <button
                onClick={() => onResolveSetPieceChoice(true)}
                className="flex flex-col items-start gap-1 p-3 rounded-lg bg-red-600/25 hover:bg-red-600/40 border border-red-400/70 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="font-mono-tabular text-xs font-extrabold text-amber-300">#{user.number}</span>
                  <span className="px-1.5 py-0.5 rounded bg-white/15 font-mono-tabular text-[10px] font-extrabold text-white">
                    [E]
                  </span>
                </div>
                <div className="text-sm font-bold text-white truncate w-full">{user.name}</div>
                <div className="text-[11px] text-slate-300">
                  {lang === 'tr' ? 'Beceri' : 'Skill'}:{' '}
                  <span className="font-mono-tabular font-bold text-emerald-300">
                    {state.pendingSetPieceChoice.userSkill}
                  </span>
                </div>
                <div className="mt-1 text-xs font-extrabold text-amber-300 uppercase tracking-wide">
                  {lang === 'tr' ? 'Ben Kullan' : 'Take It'}
                </div>
              </button>

              <button
                onClick={() => onResolveSetPieceChoice(false)}
                className="flex flex-col items-start gap-1 p-3 rounded-lg bg-white/6 hover:bg-white/14 border border-white/20 text-left transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="font-mono-tabular text-xs font-extrabold text-sky-300">
                    #{state.pendingSetPieceChoice.teammateNumber}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-white/15 font-mono-tabular text-[10px] font-extrabold text-white">
                    [Q]
                  </span>
                </div>
                <div className="text-sm font-bold text-white truncate w-full">
                  {state.pendingSetPieceChoice.teammateName}
                </div>
                <div className="text-[11px] text-slate-300">
                  {lang === 'tr' ? 'Beceri' : 'Skill'}:{' '}
                  <span className="font-mono-tabular font-bold text-sky-300">
                    {state.pendingSetPieceChoice.teammateSkill}
                  </span>
                </div>
                <div className="mt-1 text-xs font-extrabold text-sky-300 uppercase tracking-wide">
                  {lang === 'tr' ? 'Takım Arkadaşı' : 'Teammate'}
                </div>
              </button>
            </div>
          </div>
        )}

        {testPanelOpen && (
          <div className="pointer-events-auto bg-[#0b0f17]/96 border border-white/15 rounded-xl p-4 sm:p-5 w-full max-w-lg max-h-[82vh] flex flex-col shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5 shrink-0">
              <div className="flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-emerald-400" />
                <h2 className="font-display text-lg font-bold text-white tracking-wide">
                  {lang === 'tr' ? 'TEST VE ANİMASYON SAHNESİ' : 'TEST & SCENARIO LAUNCHER'}
                </h2>
              </div>
              <button
                onClick={() => setTestPanelOpen(false)}
                className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white transition-colors"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-2.5 flex items-center gap-1.5 bg-white/5 p-1 rounded-lg border border-white/10 shrink-0">
              <button
                type="button"
                onClick={() => setTestTab('SCENARIOS')}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-bold tracking-wide whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  testTab === 'SCENARIOS'
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                {lang === 'tr' ? 'Maç Sahneleri' : 'Match Scenes'}
              </button>
              <button
                type="button"
                onClick={() => setTestTab('SOLO_SHOOT')}
                className={`flex-1 py-1.5 px-2.5 rounded-md text-xs font-bold tracking-wide whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  testTab === 'SOLO_SHOOT'
                    ? 'bg-amber-400 text-slate-950 shadow'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
                }`}
              >
                {lang === 'tr' ? 'Şut Antrenmanı (Rakipsiz)' : 'Solo Shooting'}
              </button>
            </div>

            {testTab === 'SCENARIOS' ? (
              <div className="mt-3 space-y-1.5 overflow-y-auto pr-1">
                {(
                  [
                    { id: 'KICKOFF' as TestScenarioKind, tr: 'Santra', en: 'Kickoff' },
                    { id: 'FREE_KICK_SHOT' as TestScenarioKind, tr: 'Frikik (Yakın Şut)', en: 'Free Kick (Shot)' },
                    { id: 'FREE_KICK_CROSS' as TestScenarioKind, tr: 'Frikik (Orta / Duvar)', en: 'Free Kick (Cross)' },
                    { id: 'CORNER' as TestScenarioKind, tr: 'Korner', en: 'Corner Kick' },
                    { id: 'THROW_IN' as TestScenarioKind, tr: 'Taç Atışı', en: 'Throw-In' },
                    { id: 'GOAL_KICK' as TestScenarioKind, tr: 'Kale Vuruşu (Aut)', en: 'Goal Kick' },
                    { id: 'GK_PUNT' as TestScenarioKind, tr: 'Kaleci Degajı (Havadan)', en: 'GK Long Punt' },
                    { id: 'PENALTY' as TestScenarioKind, tr: 'Penaltı', en: 'Penalty Kick' },
                    { id: 'VAR_PENALTY_RETAKE' as TestScenarioKind, tr: 'VAR: Penaltı Tekrarı', en: 'VAR: Penalty Retake' },
                    { id: 'OFFSIDE' as TestScenarioKind, tr: 'Ofsayt + Yan Hakem', en: 'Offside + Flag' },
                    { id: 'VAR_OFFSIDE_GOAL' as TestScenarioKind, tr: 'VAR: Ofsayt Gol İptali', en: 'VAR: Offside Goal' },
                    { id: 'DROP_BALL' as TestScenarioKind, tr: 'Hakem Atışı', en: 'Dropped Ball' },
                    { id: 'GOAL_CELEBRATION' as TestScenarioKind, tr: 'Gol & Kutlama', en: 'Goal & Celebration' },
                    { id: 'SUBSTITUTION' as TestScenarioKind, tr: 'Oyuncu Değişikliği', en: 'Substitution Banner' },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10"
                  >
                    <span className="text-xs font-semibold text-slate-100 truncate">
                      {lang === 'tr' ? item.tr : item.en}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => {
                          onTriggerTestScenario(item.id, 'USER');
                          setTestPanelOpen(false);
                        }}
                        className="px-2.5 py-1 rounded bg-red-600/30 hover:bg-red-600/50 border border-red-500/60 text-[11px] font-bold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {lang === 'tr' ? 'Ben' : 'Me'}
                      </button>
                      <button
                        onClick={() => {
                          onTriggerTestScenario(item.id, 'AI');
                          setTestPanelOpen(false);
                        }}
                        className="px-2.5 py-1 rounded bg-sky-500/25 hover:bg-sky-500/45 border border-sky-400/60 text-[11px] font-bold text-sky-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {lang === 'tr' ? 'Rakip' : 'AI'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="mt-3 space-y-2 overflow-y-auto pr-1">
                <p className="text-[11px] text-slate-300 leading-snug px-1">
                  {lang === 'tr'
                    ? 'Savunma oyuncuları uzaklaştırılır; sadece kaleciye karşı rahatça şut ve kavis deneyebilirsiniz.'
                    : 'Outfield defenders are cleared away so you can practice shots 1v1 against the goalkeeper.'}
                </p>
                {(
                  [
                    { id: 'SOLO_SHOT_BOX' as TestScenarioKind, tr: 'Ceza Yayı Önü Şut', en: 'Edge of Box Shot' },
                    { id: 'SOLO_SHOT_1V1' as TestScenarioKind, tr: 'Kaleciyle Karşı Karşıya (1v1)', en: '1v1 vs Goalkeeper' },
                    { id: 'SOLO_SHOT_LONG' as TestScenarioKind, tr: 'Uzaktan Şut (28m)', en: 'Long Range Shot (28m)' },
                    { id: 'SOLO_SHOT_WING' as TestScenarioKind, tr: 'Çapraz Kanattan Şut', en: 'Angled Wing Shot' },
                    { id: 'SOLO_FREE_KICK_OPEN' as TestScenarioKind, tr: 'Barajsız Frikik Denemesi', en: 'Open Free Kick (No Wall)' },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-white/5 border border-white/10"
                  >
                    <span className="text-xs font-semibold text-slate-100 truncate">
                      {lang === 'tr' ? item.tr : item.en}
                    </span>
                    <button
                      onClick={() => {
                        onTriggerTestScenario(item.id, 'USER');
                        setTestPanelOpen(false);
                      }}
                      className="px-3 py-1 rounded bg-amber-400/25 hover:bg-amber-400/45 border border-amber-400/60 text-[11px] font-extrabold text-amber-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {lang === 'tr' ? 'Başlat' : 'Start'}
                    </button>
                  </div>
                ))}

                <div className="pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      onTriggerTestScenario('KICKOFF', 'USER');
                      setTestPanelOpen(false);
                    }}
                    className="w-full py-2 px-3 rounded-lg bg-white/8 hover:bg-white/15 border border-white/15 text-xs font-bold text-slate-200 transition-colors cursor-pointer"
                  >
                    {lang === 'tr' ? 'Normal Maça Dön (Santra)' : 'Return to Match (Kickoff)'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {subPanelOpen && !testPanelOpen && (
          <div className="pointer-events-auto bg-[#0b0f17]/97 border border-white/15 rounded-xl p-4 sm:p-5 w-full max-w-2xl max-h-[82vh] flex flex-col shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5 shrink-0">
              <div className="flex items-center gap-2.5">
                <ArrowLeftRight className="w-4 h-4 text-amber-400" />
                <h2 className="font-display text-lg font-bold text-white tracking-wide">
                  {lang === 'tr' ? 'ASLAN SK — OYUNCU DEĞİŞİKLİĞİ' : 'ASLAN SK — SUBSTITUTIONS'}
                </h2>
                <span className="px-2 py-0.5 rounded bg-amber-400/20 border border-amber-400/40 font-mono-tabular text-xs font-extrabold text-amber-300">
                  {state.homeSubsUsed}/{state.maxSubs} {lang === 'tr' ? 'KULLANILDI' : 'USED'}
                </span>
              </div>
              <button
                onClick={() => {
                  setSubPanelOpen(false);
                  setSelectedOutId(null);
                  setSubFeedback(null);
                }}
                className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white transition-colors"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {subFeedback && (
              <div className="mt-2 px-3 py-1.5 rounded bg-emerald-500/20 border border-emerald-400/40 text-xs font-semibold text-emerald-200">
                {subFeedback}
              </div>
            )}

            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 overflow-y-auto pr-1">
              {/* On-Pitch HOME XI */}
              <div className="space-y-1">
                <div className="text-[11px] font-bold tracking-wider text-slate-400 uppercase mb-1">
                  {lang === 'tr' ? '1. ÇIKACAK OYUNCU SEÇ' : '1. SELECT PLAYER OFF'}
                </div>
                {homePlayers.map((p) => {
                  const locked = p.isGK || p.isUser;
                  const alreadyQueued = queuedHomeSubs.some((q) => q.outPlayerId === p.id);
                  const isSelected = selectedOutId === p.id;
                  return (
                    <button
                      key={p.id}
                      disabled={locked || subsRemaining <= 0}
                      onClick={() => {
                        setSelectedOutId(isSelected ? null : p.id);
                        setSubFeedback(null);
                      }}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors ${
                        isSelected
                          ? 'bg-rose-600/30 border-rose-400 text-white'
                          : locked
                            ? 'bg-white/3 border-white/5 text-slate-500 cursor-not-allowed'
                            : 'bg-white/5 border-white/10 text-slate-200 hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono-tabular text-xs font-extrabold text-amber-300 w-6 shrink-0">
                          #{p.number}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-bold text-slate-300 shrink-0">
                          {p.roleLabel}
                        </span>
                        <span className="text-xs font-semibold truncate">{p.name}</span>
                        {p.yellowCards > 0 && (
                          <span className="w-2 h-3 rounded-[1px] bg-amber-400 shrink-0" title="Sarı Kart" />
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {alreadyQueued && (
                          <span className="text-[10px] font-bold text-amber-300">
                            {lang === 'tr' ? 'Sırada' : 'Queued'}
                          </span>
                        )}
                        <span
                          className={`font-mono-tabular text-[11px] font-bold ${
                            p.stamina > 60 ? 'text-emerald-400' : p.stamina > 35 ? 'text-amber-300' : 'text-rose-400'
                          }`}
                        >
                          {Math.round(p.stamina)}%
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* HOME Bench */}
              <div className="space-y-1">
                <div className="text-[11px] font-bold tracking-wider text-slate-400 uppercase mb-1">
                  {lang === 'tr' ? '2. GİRECEK YEDEK SEÇ' : '2. SELECT BENCH PLAYER'}
                </div>
                {(() => {
                  const selectedOut = selectedOutId ? homePlayers.find((hp) => hp.id === selectedOutId) : null;
                  const roleCompat = (r1: string, r2: string) => {
                    if (r1 === r2) return 0;
                    const isDef = (r: string) => r === 'DC' || r === 'DL' || r === 'DR';
                    const isMid = (r: string) => r === 'DM' || r === 'CM' || r === 'CAM';
                    const isFwd = (r: string) => r === 'LW' || r === 'RW' || r === 'ST';
                    if ((isDef(r1) && isDef(r2)) || (isMid(r1) && isMid(r2)) || (isFwd(r1) && isFwd(r2))) return 1;
                    return 2;
                  };
                  const sortedBench = [...state.homeBench].sort((a, b) => {
                    if (a.used !== b.used) return a.used ? 1 : -1;
                    if (selectedOut) {
                      const ca = roleCompat(selectedOut.roleLabel, a.roleLabel);
                      const cb = roleCompat(selectedOut.roleLabel, b.roleLabel);
                      if (ca !== cb) return ca - cb;
                    }
                    return (b.pace + b.passing + b.shooting + b.defending) - (a.pace + a.passing + a.shooting + a.defending);
                  });
                  return sortedBench.map((b) => {
                    const locked = b.used || b.roleLabel === 'GK' || !selectedOutId || subsRemaining <= 0;
                    const ovr = Math.round((b.pace + b.passing + b.shooting + b.defending) / 4);
                    const compat = selectedOut && !b.used ? roleCompat(selectedOut.roleLabel, b.roleLabel) : 2;
                    return (
                      <button
                        key={b.id}
                        disabled={locked}
                        onClick={() => {
                          if (!selectedOutId) return;
                          onMakeSubstitution(selectedOutId, b.id);
                          setSelectedOutId(null);
                          const immediate =
                            state.phase === 'HALFTIME' ||
                            state.playState === 'SET_PIECE' ||
                            state.playState === 'KICKOFF';
                          setSubFeedback(
                            immediate
                              ? lang === 'tr'
                                ? `Değişiklik başlatıldı: #${b.number} ${b.name} kenara geldi.`
                                : `Sub started: #${b.number} ${b.name} at touchline.`
                              : lang === 'tr'
                                ? `Sıradaki oyun duruşunda #${b.number} ${b.name} oyuna girecek.`
                                : `#${b.number} ${b.name} queued for next stoppage.`
                          );
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors ${
                          b.used
                            ? 'bg-white/3 border-white/5 text-slate-500 opacity-50 cursor-not-allowed'
                            : selectedOutId && b.roleLabel !== 'GK' && subsRemaining > 0
                              ? compat === 0
                                ? 'bg-emerald-500/24 border-emerald-400 text-white hover:bg-emerald-500/35'
                                : compat === 1
                                  ? 'bg-sky-500/14 border-sky-400/50 text-white hover:bg-sky-500/25'
                                  : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10 opacity-80'
                              : 'bg-white/5 border-white/10 text-slate-300 opacity-75'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono-tabular text-xs font-extrabold text-emerald-300 w-6 shrink-0">
                            #{b.number}
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${
                              compat === 0
                                ? 'bg-emerald-400/25 text-emerald-200'
                                : 'bg-white/10 text-slate-300'
                            }`}
                          >
                            {b.roleLabel}
                          </span>
                          <span className="text-xs font-semibold truncate">{b.name}</span>
                          {selectedOut && !b.used && compat === 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/25 text-[9px] font-extrabold text-emerald-200 shrink-0 uppercase">
                              {lang === 'tr' ? 'Aynı Mevki' : 'Exact'}
                            </span>
                          )}
                        </div>
                        <span className="font-mono-tabular text-[11px] font-bold text-sky-300 shrink-0">
                          {b.used ? (lang === 'tr' ? 'Girdi' : 'On') : `${ovr}`}
                        </span>
                      </button>
                    );
                  });
                })()}
              </div>
            </div>
          </div>
        )}

        {state.paused && !testPanelOpen && !subPanelOpen && state.phase !== 'HALFTIME' && state.phase !== 'FULL_TIME' && (
          <div className="pointer-events-auto bg-[#0b0f17]/96 border border-white/12 rounded-xl p-6 w-full max-w-md text-center shadow-2xl">
            <h2 className="font-display text-2xl font-bold text-white tracking-wide">{t.pausedTitle}</h2>

            {/* Position Selector */}
            <div className="mt-4 text-left">
              <div className="text-[11px] font-semibold text-slate-400 mb-1.5">{t.roleLabel}</div>
              <div className="grid grid-cols-4 gap-1.5">
                {t.roles.map((r) => {
                  const active = state.userRole === r.id;
                  return (
                    <button
                      key={r.id}
                      onClick={() => onSelectRole(r.id)}
                      className={`px-2 py-1.5 rounded-lg border text-left transition-colors ${
                        active
                          ? 'bg-red-600/20 border-red-500 text-white'
                          : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <div className="font-display text-sm font-bold leading-none">{r.code}</div>
                      <div className="mt-0.5 text-[10px] text-slate-400 truncate">{r.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Difficulty Selector */}
            <div className="mt-3 text-left">
              <div className="text-[11px] font-semibold text-slate-400 mb-1.5">{t.diffLabel}</div>
              <div className="grid grid-cols-3 gap-1.5">
                {t.diffs.map((d) => {
                  const active = state.difficulty === d.id;
                  return (
                    <button
                      key={d.id}
                      onClick={() => onSelectDifficulty(d.id)}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                          : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Audio Volume Controls */}
            <div className="mt-3 text-left">
              <div className="text-[11px] font-semibold text-slate-400 mb-1.5">{t.audioLabel}</div>
              <div className="grid grid-cols-2 gap-3 bg-white/5 border border-white/10 rounded-lg px-3 py-2">
                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-200 mb-1">
                    <span>{t.sfxLabel}</span>
                    <span className="font-mono-tabular text-amber-300 font-semibold">{Math.round(sfxVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(sfxVolume * 100)}
                    onChange={(e) => onChangeSfxVolume(Number(e.target.value) / 100)}
                    className="w-full h-1.5 accent-amber-400 cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between text-[11px] text-slate-200 mb-1">
                    <span>{t.crowdLabel}</span>
                    <span className="font-mono-tabular text-sky-300 font-semibold">{Math.round(crowdVolume * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(crowdVolume * 100)}
                    onChange={(e) => onChangeCrowdVolume(Number(e.target.value) / 100)}
                    className="w-full h-1.5 accent-sky-400 cursor-pointer"
                  />
                </div>
              </div>
            </div>

            <div className="mt-3 space-y-1.5 text-xs text-slate-300">
              {t.controls.map(([k, desc]) => (
                <div key={k} className="flex items-center justify-between border-b border-white/5 pb-1">
                  <span className="font-mono-tabular text-amber-300 font-semibold">{k}</span>
                  <span>{desc}</span>
                </div>
              ))}
            </div>
            <div className="mt-5 flex gap-2">
              <button
                onClick={onTogglePause}
                className="flex-1 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold transition-colors"
              >
                {t.resumeBtn}
              </button>
              <button
                onClick={() => {
                  setSubPanelOpen(true);
                  setSubFeedback(null);
                }}
                className="px-3.5 py-2.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 text-sm font-semibold transition-colors flex items-center gap-1.5"
              >
                <ArrowLeftRight className="w-4 h-4" />
                <span>{state.homeSubsUsed}/{state.maxSubs}</span>
              </button>
              <button
                onClick={onRestartMatch}
                className="px-4 py-2.5 rounded-lg bg-white/10 hover:bg-white/15 text-slate-200 text-sm font-semibold transition-colors"
              >
                {t.replayBtn}
              </button>
            </div>
          </div>
        )}

        {/* HALFTIME & FULL-TIME STATS MODAL USING CLEAN TEMPLATE ASSET (image_30003798.png) */}
        {!testPanelOpen && !subPanelOpen && uiAssetsReady && (state.phase === 'HALFTIME' || state.phase === 'FULL_TIME') && (
          <div className="pointer-events-auto relative w-[95vw] max-w-[660px] aspect-[800/713] antialiased">
            {/* Isolated frameless background layer so no rectangular border or offscreen filter blurs text */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none">
              <img
                src="/assets/aistudio/image_30003798.png"
                alt="Match Statistics"
                decoding="sync"
                loading="eager"
                className="absolute w-[144.00%] h-[121.178%] -left-[22.00%] -top-[12.903%] max-w-none select-none"
              />
            </div>

            {/* Top Tab (0%..10.24%): Maç İstatistikleri */}
            <div className="absolute top-0 left-[25%] w-[50%] h-[10.24%] flex items-center justify-center">
              <span className="font-sans text-sm sm:text-[17px] font-extrabold tracking-wider text-white uppercase [text-shadow:0_1px_2px_rgba(0,0,0,0.8)]">
                {t.statsHeader}
              </span>
            </div>

            {/* Score & Team Header Strip (13.60%..29.17%) */}
            <div className="absolute top-[13.6%] left-0 w-full h-[15.57%]">
              {/* Home Team Logo + Name */}
              <div className="absolute inset-y-0 left-[2.5%] w-[33.5%] flex items-center justify-center gap-2.5 sm:gap-3 px-1">
                <CrownShieldIcon className="w-7 h-7 sm:w-9 sm:h-9 shrink-0" />
                <span className="font-sans text-xs sm:text-[17px] font-extrabold tracking-tight text-white text-center leading-tight [text-shadow:0_1px_2px_rgba(0,0,0,0.75)]">
                  {homeBrand.name}
                </span>
              </div>

              {/* Center Trapezoid Score */}
              <div className="absolute inset-y-0 left-[37%] w-[26%] flex items-center justify-center gap-2.5 font-mono-tabular text-3xl sm:text-[40px] font-extrabold text-white [text-shadow:0_2px_4px_rgba(0,0,0,0.75)]">
                <span>{state.stats.homeGoals}</span>
                <span className="text-slate-300/80 text-xl sm:text-2xl">-</span>
                <span>{state.stats.awayGoals}</span>
              </div>

              {/* Away Team Name + Logo */}
              <div className="absolute inset-y-0 right-[2.5%] w-[33.5%] flex items-center justify-center gap-2.5 sm:gap-3 px-1">
                <span className="font-sans text-xs sm:text-[17px] font-extrabold tracking-tight text-slate-100 text-center leading-tight [text-shadow:0_1px_2px_rgba(0,0,0,0.75)]">
                  {awayBrand.name}
                </span>
                <AwayCrestIcon className="w-7 h-7 sm:w-9 sm:h-9 shrink-0" />
              </div>
            </div>

            {/* Middle 5 Team Stat Comparison Rows (clean space 31.2%..60.4%) */}
            <div className="absolute top-[31.2%] bottom-[39.6%] left-[7%] right-[7%] flex flex-col justify-between">
              {statRows.map((row) => (
                <div key={row.label} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between px-0.5 leading-none">
                    <span className="w-[22%] text-left font-mono-tabular text-xs sm:text-[15px] font-extrabold text-white [text-shadow:0_1px_2px_rgba(0,0,0,0.7)]">
                      {row.leftVal}
                    </span>
                    <span className="w-[56%] text-center font-sans text-xs sm:text-[14px] font-bold text-slate-200 tracking-tight [text-shadow:0_1px_2px_rgba(0,0,0,0.7)]">
                      {row.label}
                    </span>
                    <span className="w-[22%] text-right font-mono-tabular text-xs sm:text-[15px] font-extrabold text-slate-100 [text-shadow:0_1px_2px_rgba(0,0,0,0.7)]">
                      {row.rightVal}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="h-[6px] rounded-full bg-white/10 overflow-hidden flex justify-end">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(4, Math.min(100, row.leftPct))}%`,
                          backgroundColor: homeBrand.primaryColor,
                        }}
                      />
                    </div>
                    <div className="h-[6px] rounded-full bg-white/10 overflow-hidden flex justify-start">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.max(4, Math.min(100, row.rightPct))}%`,
                          backgroundColor: awayBrand.primaryColor,
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Career Player # + Name (aligned vertically with Maç Puanı rect: top 65.92%, height 8.70%) */}
            <div className="absolute top-[65.92%] left-[7.0%] w-[59%] h-[8.70%] flex items-center gap-2.5 min-w-0">
              <span className="font-mono-tabular text-base sm:text-[21px] font-extrabold text-amber-400 leading-none [text-shadow:0_1px_2px_rgba(0,0,0,0.75)]">
                #{user.number}
              </span>
              <span className="font-sans text-base sm:text-[20px] font-extrabold text-white tracking-tight truncate leading-none [text-shadow:0_1px_2px_rgba(0,0,0,0.75)]">
                {user.name}
              </span>
            </div>

            {/* "Maç Puanı" label inside left 61.5% of the inner rectangle (69.50%..84.10%, top 65.92%..74.62%) */}
            <div className="absolute top-[65.92%] left-[69.50%] w-[14.60%] h-[8.70%] flex items-center justify-center">
              <span className="font-sans text-[11px] sm:text-[13px] font-bold text-slate-200 whitespace-nowrap leading-none [text-shadow:0_1px_2px_rgba(0,0,0,0.7)]">
                {t.rating}
              </span>
            </div>

            {/* Match Rating number centered pixel-perfectly inside the inner oval (84.25%..91.63%, top 67.46%..73.07%) */}
            <div className="absolute top-[67.46%] left-[84.25%] w-[7.38%] h-[5.61%] flex items-center justify-center">
              <span className={`font-mono-tabular text-sm sm:text-[17px] font-extrabold leading-none ${ratingColor} [text-shadow:0_1px_2px_rgba(0,0,0,0.8)]`}>
                {user.stats.rating.toFixed(1)}
              </span>
            </div>

            {/* 5 Bottom Career Stat Boxes — exact pixel coordinates of image_30003798.png */}
            {[
              { left: '6.625%', width: '16.00%', val: user.stats.goals, label: t.goals },
              { left: '24.250%', width: '16.00%', val: user.stats.assists, label: t.assists },
              { left: '41.875%', width: '16.00%', val: `${user.stats.passesCompleted}/${user.stats.passesAttempted}`, label: t.passes },
              { left: '59.500%', width: '16.00%', val: user.stats.shots, label: t.shots },
              { left: '77.125%', width: '16.125%', val: user.stats.tacklesWon, label: t.tackles },
            ].map((box) => (
              <div
                key={box.label}
                style={{ left: box.left, width: box.width }}
                className="absolute top-[77.00%] h-[8.27%] flex flex-col items-center justify-center gap-1 leading-none"
              >
                <span className="font-mono-tabular text-sm sm:text-[18px] font-extrabold text-white leading-none [text-shadow:0_1px_2px_rgba(0,0,0,0.75)]">
                  {box.val}
                </span>
                <span className="font-sans text-[10px] sm:text-[12px] font-semibold text-slate-200 leading-none [text-shadow:0_1px_2px_rgba(0,0,0,0.7)]">
                  {box.label}
                </span>
              </div>
            ))}

            {/* Bottom Red Action Bar (top: 90.04%, height: 6.59%) */}
            <button
              onClick={state.phase === 'HALFTIME' ? onStartSecondHalf : onRestartMatch}
              className="absolute top-[90.04%] left-[4.75%] right-[4.87%] h-[6.59%] flex items-center justify-center rounded-md hover:bg-white/10 active:bg-white/15 transition-colors cursor-pointer"
            >
              <span className="font-sans text-sm sm:text-[17px] font-extrabold tracking-wider text-white uppercase leading-none [text-shadow:0_1px_2px_rgba(0,0,0,0.8)]">
                {state.phase === 'HALFTIME' ? t.startSecondHalfBtn : t.finishMatchBtn}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* BOTTOM DOCK: Player Career Strip & Hold-to-Charge Action Buttons */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-end justify-between gap-2.5">
        {/* Left: User Footballer Strip */}
        <div className="pointer-events-auto flex items-center gap-4 bg-[#0b0f17]/94 border border-white/10 rounded-lg px-3.5 py-2 shadow-xl">
          <div className="flex items-center gap-2.5">
            <div className="relative w-9 h-9 rounded-full bg-red-600 border-2 border-amber-400 flex items-center justify-center font-display text-lg font-extrabold text-white">
              {user.number}
              {user.yellowCards > 0 && !user.sentOff && (
                <span
                  className="absolute -top-1 -right-1 w-2.5 h-3.5 rounded-[2px] bg-amber-400 border border-slate-900"
                  title="Sarı Kart"
                />
              )}
              {user.sentOff && (
                <span
                  className="absolute -top-1 -right-1 w-2.5 h-3.5 rounded-[2px] bg-rose-600 border border-slate-900"
                  title="Kırmızı Kart"
                />
              )}
            </div>
            <div>
              <div className="text-xs font-semibold text-white whitespace-nowrap flex items-center gap-1.5">
                <span>{user.roleLabel} · {user.name}</span>
                {user.sentOff && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-rose-600/30 text-rose-300 font-bold">
                    {lang === 'tr' ? 'ATILDI' : 'SENT OFF'}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-2">
                <div className="w-20 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-150 ${
                      user.stamina > 50 ? 'bg-emerald-400' : user.stamina > 25 ? 'bg-amber-400' : 'bg-rose-500'
                    }`}
                    style={{ width: `${Math.round(user.stamina)}%` }}
                  />
                </div>
                <span className="font-mono-tabular text-[11px] text-slate-400">{Math.round(user.stamina)}%</span>
              </div>
            </div>
          </div>

          <div className="h-7 w-px bg-white/10" />

          <div className="flex items-center gap-3.5 text-xs">
            <div>
              <div className="text-[10px] text-slate-400">{t.rating}</div>
              <div className={`font-mono-tabular text-base font-bold ${ratingColor}`}>{user.stats.rating.toFixed(1)}</div>
            </div>
            <div className="hidden md:block">
              <div className="text-[10px] text-slate-400">{t.goals} / {t.assists}</div>
              <div className="font-mono-tabular text-sm font-semibold text-white">
                {user.stats.goals} / {user.stats.assists}
              </div>
            </div>
            <div className="hidden md:block">
              <div className="text-[10px] text-slate-400">{t.passes}</div>
              <div className="font-mono-tabular text-sm font-semibold text-white">
                {user.stats.passesCompleted}/{user.stats.passesAttempted}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Hold-to-Charge Quick Actions */}
        <div className="pointer-events-auto flex items-center gap-1.5 bg-[#0b0f17]/94 border border-white/10 rounded-lg p-1.5 shadow-xl select-none">
          <button
            onPointerDown={() => onMobileActionStart('PASS')}
            onPointerUp={() => onMobileActionEnd('PASS')}
            onPointerLeave={() => onMobileActionEnd('PASS')}
            onPointerCancel={() => onMobileActionEnd('PASS')}
            className="px-3 py-1.5 rounded bg-white/8 hover:bg-white/15 active:bg-white/25 text-xs font-semibold text-white transition-colors whitespace-nowrap"
          >
            {hasBall ? (lang === 'tr' ? 'Pas [E]' : 'Pass [E]') : lang === 'tr' ? 'Pas İste [E]' : 'Call [E]'}
          </button>
          <button
            onPointerDown={() => onMobileActionStart('THROUGH')}
            onPointerUp={() => onMobileActionEnd('THROUGH')}
            onPointerLeave={() => onMobileActionEnd('THROUGH')}
            onPointerCancel={() => onMobileActionEnd('THROUGH')}
            className="px-3 py-1.5 rounded bg-sky-500/20 hover:bg-sky-500/30 active:bg-sky-500/40 text-xs font-semibold text-sky-200 transition-colors whitespace-nowrap"
          >
            {hasBall ? (lang === 'tr' ? 'Uzun Pas [F]' : 'Lofted [F]') : lang === 'tr' ? 'Uzun İste [F]' : 'Call Long [F]'}
          </button>
          <button
            onPointerDown={() => onMobileActionStart('SHOOT')}
            onPointerUp={() => onMobileActionEnd('SHOOT')}
            onPointerLeave={() => onMobileActionEnd('SHOOT')}
            onPointerCancel={() => onMobileActionEnd('SHOOT')}
            className="px-3 py-1.5 rounded bg-red-600/80 hover:bg-red-500 active:bg-red-400 text-xs font-semibold text-white transition-colors whitespace-nowrap"
          >
            {hasBall ? (lang === 'tr' ? 'Şut [Boşluk]' : 'Shoot [Space]') : lang === 'tr' ? 'Top Kap [Boşluk]' : 'Tackle [Space]'}
          </button>
          {hasBall && (
            <button
              onPointerDown={() => onMobileActionStart('CHIP')}
              onPointerUp={() => onMobileActionEnd('CHIP')}
              onPointerLeave={() => onMobileActionEnd('CHIP')}
              onPointerCancel={() => onMobileActionEnd('CHIP')}
              className="px-2.5 py-1.5 rounded bg-purple-600/80 hover:bg-purple-500 active:bg-purple-400 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              {state.playState === 'SET_PIECE' && state.setPiece?.kind === 'PENALTY'
                ? 'Panenka [X]'
                : lang === 'tr'
                  ? 'Aşırtma [X]'
                  : 'Chip [X]'}
            </button>
          )}
          <button
            onPointerDown={() => onMobileActionStart(hasBall ? 'SKILL' : 'SLIDE')}
            className="hidden sm:block px-2.5 py-1.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-xs font-semibold text-amber-200 transition-colors whitespace-nowrap"
          >
            {hasBall ? (lang === 'tr' ? 'Çalım [C]' : 'Skill [C]') : lang === 'tr' ? 'Kayarak [C]' : 'Slide [C]'}
          </button>
        </div>
      </div>
    </div>
  );
};
