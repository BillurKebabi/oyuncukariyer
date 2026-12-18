const AUDIO_PATHS = {
  whistle: '/assets/aistudio/freesound_community-referee-whistle-blow-gymnasium-6320_acbfd7a8.mp3',
  netHit: '/assets/aistudio/forza1903-a-football-hits-the-net-goal-313216_f1343e65.mp3',
  kick: '/assets/aistudio/freesound_community-soccer-kick-6235_b3f32e2e.mp3',
  goalCheer: '/assets/aistudio/u_xg7ssi08yr-crowd-cheering-379666_8ca749d4.mp3',
  ambientCrowd: '/assets/aistudio/freesound_community-football-crowd-3-69245_1065bb19.mp3',
} as const;

type SoundKey = keyof typeof AUDIO_PATHS;

class MatchAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private crowdGain: GainNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientSource: AudioBufferSourceNode | null = null;
  private buffers = new Map<SoundKey, AudioBuffer>();
  private loading = new Set<SoundKey>();
  private muted = false;
  private effectsVolume = 0.85;
  private crowdVolume = 0.75;
  private preloadStarted = false;

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.04);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setEffectsVolume(vol: number) {
    this.effectsVolume = Math.max(0, Math.min(1, vol));
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.effectsVolume, this.ctx.currentTime, 0.03);
    }
  }

  public getEffectsVolume(): number {
    return this.effectsVolume;
  }

  public setCrowdVolume(vol: number) {
    this.crowdVolume = Math.max(0, Math.min(1, vol));
    if (this.crowdGain && this.ctx) {
      this.crowdGain.gain.setTargetAtTime(this.crowdVolume, this.ctx.currentTime, 0.04);
    }
  }

  public getCrowdVolume(): number {
    return this.crowdVolume;
  }

  private ensureContext(allowWhenMuted = false): AudioContext | null {
    if (this.muted && !allowWhenMuted) return null;
    if (typeof window === 'undefined') return null;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 1;
        this.masterGain.connect(this.ctx.destination);

        this.sfxGain = this.ctx.createGain();
        this.sfxGain.gain.value = this.effectsVolume;
        this.sfxGain.connect(this.masterGain);

        this.crowdGain = this.ctx.createGain();
        this.crowdGain.gain.value = this.crowdVolume;
        this.crowdGain.connect(this.masterGain);
      }
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (this.ctx && !this.preloadStarted) {
      this.preloadStarted = true;
      (Object.keys(AUDIO_PATHS) as SoundKey[]).forEach((k) => {
        void this.loadBuffer(k);
      });
    }

    return this.ctx;
  }

  private async loadBuffer(key: SoundKey): Promise<AudioBuffer | null> {
    const existing = this.buffers.get(key);
    if (existing) return existing;
    if (this.loading.has(key) || !this.ctx) return null;

    this.loading.add(key);
    try {
      const res = await fetch(AUDIO_PATHS[key]);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      if (!this.ctx) return null;
      const decoded = await this.ctx.decodeAudioData(arr);
      this.buffers.set(key, decoded);
      if (key === 'ambientCrowd') {
        this.ensureAmbientCrowd();
      }
      return decoded;
    } catch {
      return null;
    } finally {
      this.loading.delete(key);
    }
  }

  private ensureAmbientCrowd() {
    if (!this.ctx || !this.crowdGain || this.ambientSource) return;
    const buf = this.buffers.get('ambientCrowd');
    if (!buf) return;

    const gain = this.ctx.createGain();
    gain.gain.value = 0.2;
    gain.connect(this.crowdGain);

    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.connect(gain);
    src.start(0);

    this.ambientGain = gain;
    this.ambientSource = src;
  }

  private playSample(
    key: SoundKey,
    opts: {
      volume?: number;
      rate?: number;
      offset?: number;
      duration?: number;
      delay?: number;
      fadeIn?: number;
      fadeOut?: number;
      bus?: 'sfx' | 'crowd';
    } = {}
  ): boolean {
    const ctx = this.ensureContext();
    const targetBus = opts.bus === 'crowd' ? this.crowdGain : this.sfxGain;
    if (!ctx || !targetBus) return false;
    const buf = this.buffers.get(key);
    if (!buf) {
      void this.loadBuffer(key);
      return false;
    }

    const startTime = ctx.currentTime + (opts.delay ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = opts.rate ?? 1;

    const gain = ctx.createGain();
    const vol = opts.volume ?? 0.6;
    const playDur = Math.max(0.08, opts.duration ?? Math.max(0.08, buf.duration - (opts.offset ?? 0)));
    const fadeIn = Math.min(opts.fadeIn ?? 0, playDur * 0.45);
    const fadeOut = Math.min(opts.fadeOut ?? (opts.duration && opts.duration < buf.duration ? 0.08 : 0.04), playDur - fadeIn - 0.01);

    if (fadeIn > 0.01) {
      gain.gain.setValueAtTime(0.001, startTime);
      gain.gain.linearRampToValueAtTime(vol, startTime + fadeIn);
    } else {
      gain.gain.setValueAtTime(vol, startTime);
    }

    if (fadeOut > 0.01) {
      const fadeStart = startTime + Math.max(fadeIn + 0.01, playDur - fadeOut);
      gain.gain.setValueAtTime(vol, fadeStart);
      gain.gain.exponentialRampToValueAtTime(0.001, startTime + playDur);
    }

    src.connect(gain);
    gain.connect(targetBus);
    src.start(startTime, opts.offset ?? 0, opts.duration);
    return true;
  }

  public unlock() {
    const ctx = this.ensureContext(true);
    if (ctx) {
      this.ensureAmbientCrowd();
    }
  }

  public updateAmbient(excitement: number, isLivePlay: boolean) {
    if (!this.ctx || !this.ambientGain) return;
    if (!this.ambientSource) {
      this.ensureAmbientCrowd();
      return;
    }
    const targetVol = isLivePlay ? 0.18 + Math.min(1, Math.max(0, excitement)) * 0.16 : 0.07;
    this.ambientGain.gain.setTargetAtTime(targetVol, this.ctx.currentTime, 0.25);
  }

  public playKick(power = 0.5) {
    const p = Math.min(1, Math.max(0, power));
    this.playSample('kick', {
      volume: 0.34 + p * 0.48,
      rate: 0.94 + p * 0.14 + (Math.random() - 0.5) * 0.05,
    });
  }

  public playNetHit() {
    this.playSample('netHit', {
      volume: 0.85,
      rate: 0.98 + Math.random() * 0.05,
    });
  }

  public playTackle() {
    // Removed synthesized tackle SFX; only user-supplied audio assets + post clang are active
  }

  public playPostClang() {
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc2.type = 'triangle';
    osc.frequency.setValueAtTime(640, now);
    osc2.frequency.setValueAtTime(985, now);

    gain.gain.setValueAtTime(0.2, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

    osc.connect(gain);
    osc2.connect(gain);
    gain.connect(this.sfxGain);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.36);
    osc2.stop(now + 0.36);
  }

  public playWhistle(kind: 'SHORT' | 'DOUBLE' | 'FULLTIME' = 'SHORT') {
    const buf = this.buffers.get('whistle');
    if (!buf) {
      void this.loadBuffer('whistle');
      return;
    }
    if (kind === 'SHORT') {
      this.playSample('whistle', { volume: 0.42, duration: Math.min(0.6, buf.duration) });
    } else if (kind === 'DOUBLE') {
      this.playSample('whistle', { volume: 0.42, duration: 0.32, delay: 0 });
      this.playSample('whistle', { volume: 0.46, duration: Math.min(0.7, buf.duration), delay: 0.38 });
    } else {
      this.playSample('whistle', { volume: 0.42, duration: 0.28, delay: 0 });
      this.playSample('whistle', { volume: 0.42, duration: 0.28, delay: 0.36 });
      this.playSample('whistle', { volume: 0.5, duration: Math.min(0.95, buf.duration), delay: 0.72 });
    }
  }

  public playCallPass() {
    // Removed synthesized pass-call chime; only user-supplied audio assets + post clang are active
  }

  public playGoalRoar() {
    this.playSample('goalCheer', {
      volume: 0.42,
      duration: 5.5,
      fadeIn: 0.6,
      fadeOut: 2.3,
      bus: 'crowd',
    });
  }
}

export const matchAudio = new MatchAudioEngine();
