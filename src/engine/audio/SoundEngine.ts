import type { RadioChannel, VehicleCategory } from '../../shared/types';

interface WindowWithWebkitAudio {
  webkitAudioContext?: typeof AudioContext;
}

interface RadioPattern {
  readonly bpm: number;
  readonly bassNotes: readonly number[];
  readonly leadNotes: readonly (number | null)[];
  readonly bassWave: OscillatorType;
  readonly leadWave: OscillatorType;
}

const RADIO_PATTERNS: Record<Exclude<RadioChannel, 'off'>, RadioPattern> = {
  afrobeats: {
    bpm: 112,
    // Groove solaire Afrobeats Lomé (gamme pentatonique majeure lumineuse)
    bassNotes: [110, 110, 146.83, 130.81, 110, 110, 164.81, 146.83],
    leadNotes: [440, null, 523.25, 587.33, null, 659.25, 587.33, 523.25],
    bassWave: 'triangle',
    leadWave: 'sine',
  },
  lome_night: {
    bpm: 96,
    // Synthwave nocturne chaude Boulevard de la République
    bassNotes: [98, 98, 116.54, 130.81, 87.31, 87.31, 110, 116.54],
    leadNotes: [392, 466.16, null, 523.25, 349.23, null, 440, 466.16],
    bassWave: 'sawtooth',
    leadWave: 'triangle',
  },
  coast_chill: {
    bpm: 84,
    // Chill acoustique doux Plage du Mono
    bassNotes: [130.81, 130.81, 164.81, 164.81, 146.83, 146.83, 196, 196],
    leadNotes: [523.25, null, 659.25, null, 587.33, 659.25, 783.99, null],
    bassWave: 'sine',
    leadWave: 'sine',
  },
};

/**
 * Moteur audio 100 % Web Audio API sans fichier externe :
 * - Synthé moteur continu modulé par RPM & catégorie (moto nerveuse vs voiture grave)
 * - Drift pneus, souffle nitro turbo, klaxon double-ton Zem, pièces FCFA, Near-Miss, portails
 * - Générateur musical procédural doux pour les 3 radios locales + silencieux ('off')
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterSfxGain: GainNode | null = null;
  private masterMusicGain: GainNode | null = null;

  // Chaîne moteur continue
  private engineOscMain: OscillatorNode | null = null;
  private engineOscSub: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  // Chaîne drift / turbo (bruit filtré)
  private noiseSource: AudioBufferSourceNode | null = null;
  private driftFilter: BiquadFilterNode | null = null;
  private driftGain: GainNode | null = null;
  private boostFilter: BiquadFilterNode | null = null;
  private boostGain: GainNode | null = null;

  private unlocked = false;
  private muted = false;
  private sfxVolume = 0.75;
  private musicVolume = 0.55;
  private radioChannel: RadioChannel = 'afrobeats';
  private vehicleCategory: VehicleCategory = 'moto';

  private radioTimerId: number | null = null;
  private radioStep = 0;

  private hasUserGestureActivation(): boolean {
    const nav = navigator as Navigator & {
      userActivation?: { hasBeenActive: boolean; isActive: boolean };
    };
    if (!nav.userActivation) {
      return true;
    }
    return nav.userActivation.isActive || nav.userActivation.hasBeenActive;
  }

  /**
   * Débloque l'AudioContext uniquement après un vrai geste utilisateur (clic/touche),
   * évitant tout warning Chrome "AudioContext was not allowed to start".
   */
  public unlock(): void {
    if (!this.hasUserGestureActivation()) {
      return;
    }

    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }

    const AudioCtx =
      window.AudioContext ?? (window as unknown as WindowWithWebkitAudio).webkitAudioContext;
    if (!AudioCtx) {
      return;
    }

    try {
      this.ctx = new AudioCtx();
      this.unlocked = true;

      this.masterSfxGain = this.ctx.createGain();
      this.masterSfxGain.gain.value = this.muted ? 0 : this.sfxVolume;
      this.masterSfxGain.connect(this.ctx.destination);

      this.masterMusicGain = this.ctx.createGain();
      this.masterMusicGain.gain.value = this.muted ? 0 : this.musicVolume * 0.24;
      this.masterMusicGain.connect(this.ctx.destination);

      this.initContinuousNodes();
      this.restartRadioLoop();
    } catch {
      this.ctx = null;
      this.unlocked = false;
    }
  }

  private initContinuousNodes(): void {
    if (!this.ctx || !this.masterSfxGain) {
      return;
    }

    // 1. Moteur continu (2 oscillateurs + filtre passe-bas)
    this.engineFilter = this.ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 320;
    this.engineFilter.Q.value = 2.4;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.0;

    this.engineOscMain = this.ctx.createOscillator();
    this.engineOscMain.type = 'sawtooth';
    this.engineOscMain.frequency.value = 72;

    this.engineOscSub = this.ctx.createOscillator();
    this.engineOscSub.type = 'triangle';
    this.engineOscSub.frequency.value = 36;

    this.engineOscMain.connect(this.engineFilter);
    this.engineOscSub.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterSfxGain);

    this.engineOscMain.start();
    this.engineOscSub.start();

    // 2. Buffer de bruit blanc partagé pour drift & turbo
    const sampleRate = this.ctx.sampleRate;
    const bufferSize = sampleRate * 2;
    const noiseBuffer = this.ctx.createBuffer(1, bufferSize, sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }

    this.noiseSource = this.ctx.createBufferSource();
    this.noiseSource.buffer = noiseBuffer;
    this.noiseSource.loop = true;

    this.driftFilter = this.ctx.createBiquadFilter();
    this.driftFilter.type = 'bandpass';
    this.driftFilter.frequency.value = 1150;
    this.driftFilter.Q.value = 3.2;
    this.driftGain = this.ctx.createGain();
    this.driftGain.gain.value = 0;

    this.boostFilter = this.ctx.createBiquadFilter();
    this.boostFilter.type = 'bandpass';
    this.boostFilter.frequency.value = 460;
    this.boostFilter.Q.value = 1.4;
    this.boostGain = this.ctx.createGain();
    this.boostGain.gain.value = 0;

    this.noiseSource.connect(this.driftFilter);
    this.driftFilter.connect(this.driftGain);
    this.driftGain.connect(this.masterSfxGain);

    this.noiseSource.connect(this.boostFilter);
    this.boostFilter.connect(this.boostGain);
    this.boostGain.connect(this.masterSfxGain);

    this.noiseSource.start();
  }

  public setVolumes(sfxVolume: number, musicVolume: number): void {
    this.sfxVolume = Math.max(0, Math.min(1, sfxVolume));
    this.musicVolume = Math.max(0, Math.min(1, musicVolume));
    if (this.ctx && this.masterSfxGain && this.masterMusicGain) {
      const now = this.ctx.currentTime;
      this.masterSfxGain.gain.setTargetAtTime(this.muted ? 0 : this.sfxVolume, now, 0.04);
      this.masterMusicGain.gain.setTargetAtTime(
        this.muted ? 0 : this.musicVolume * 0.24,
        now,
        0.05
      );
    }
  }

  public setPaused(paused: boolean): void {
    this.muted = paused;
    this.setVolumes(this.sfxVolume, this.musicVolume);
  }

  public setVehicleCategory(category: VehicleCategory): void {
    this.vehicleCategory = category;
    if (this.engineOscMain) {
      this.engineOscMain.type = category === 'moto' ? 'sawtooth' : 'triangle';
    }
  }

  public updateEngine(rpmNormalized: number, active: boolean): void {
    if (!this.ctx || !this.engineOscMain || !this.engineOscSub || !this.engineFilter || !this.engineGain) {
      return;
    }
    const now = this.ctx.currentTime;
    if (!active || this.muted) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const rpm = Math.max(0, Math.min(1.2, rpmNormalized));
    const isMoto = this.vehicleCategory === 'moto';
    const baseFreq = isMoto ? 74 + rpm * 155 : 44 + rpm * 88;
    this.engineOscMain.frequency.setTargetAtTime(baseFreq, now, 0.05);
    this.engineOscSub.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.05);
    this.engineFilter.frequency.setTargetAtTime(isMoto ? 340 + rpm * 980 : 210 + rpm * 540, now, 0.05);
    this.engineGain.gain.setTargetAtTime(0.06 + rpm * 0.065, now, 0.06);
  }

  public setDrifting(active: boolean): void {
    if (!this.ctx || !this.driftGain) {
      return;
    }
    this.driftGain.gain.setTargetAtTime(active && !this.muted ? 0.095 : 0, this.ctx.currentTime, 0.05);
  }

  public setBoosting(active: boolean): void {
    if (!this.ctx || !this.boostGain || !this.boostFilter) {
      return;
    }
    const now = this.ctx.currentTime;
    this.boostGain.gain.setTargetAtTime(active && !this.muted ? 0.14 : 0, now, 0.06);
    this.boostFilter.frequency.setTargetAtTime(active ? 760 : 380, now, 0.1);
  }

  public playHorn(): void {
    if (!this.ctx || !this.masterSfxGain || this.muted) {
      return;
    }
    const now = this.ctx.currentTime;
    const isMoto = this.vehicleCategory === 'moto';
    const f1 = isMoto ? 620 : 415;
    const f2 = isMoto ? 780 : 520;

    // Double bip authentique de Zem / Taxi loméen !
    for (const offset of [0, 0.17]) {
      for (const freq of [f1, f2]) {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = isMoto ? 'square' : 'sawtooth';
        osc.frequency.setValueAtTime(freq, now + offset);
        gain.gain.setValueAtTime(0.001, now + offset);
        gain.gain.linearRampToValueAtTime(0.09, now + offset + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.13);
        osc.connect(gain);
        gain.connect(this.masterSfxGain);
        osc.start(now + offset);
        osc.stop(now + offset + 0.14);
      }
    }
  }

  public playCash(): void {
    this.playArpeggio([587.33, 783.99, 1046.5, 1318.5], 0.065, 'sine', 0.14);
  }

  public playPickup(): void {
    this.playArpeggio([440, 554.37, 659.25], 0.06, 'triangle', 0.13);
  }

  public playNearMiss(): void {
    this.playArpeggio([740, 987.77], 0.045, 'sine', 0.11);
  }

  public playPortal(): void {
    this.playArpeggio([329.63, 440, 554.37, 659.25], 0.075, 'triangle', 0.12);
  }

  public playBump(): void {
    if (!this.ctx || !this.masterSfxGain || this.muted) {
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(115, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.12);
    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(this.masterSfxGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  private playArpeggio(
    notes: readonly number[],
    stepSec: number,
    wave: OscillatorType,
    peakGain: number
  ): void {
    if (!this.ctx || !this.masterSfxGain || this.muted) {
      return;
    }
    const now = this.ctx.currentTime;
    for (let i = 0; i < notes.length; i += 1) {
      const freq = notes[i];
      if (!freq) {
        continue;
      }
      const start = now + i * stepSec;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(peakGain, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, start + stepSec * 2.4);
      osc.connect(gain);
      gain.connect(this.masterSfxGain);
      osc.start(start);
      osc.stop(start + stepSec * 2.5);
    }
  }

  public setRadioChannel(channel: RadioChannel): void {
    if (this.radioChannel === channel && this.radioTimerId !== null) {
      return;
    }
    this.radioChannel = channel;
    this.restartRadioLoop();
  }

  private stopRadioLoop(): void {
    if (this.radioTimerId !== null) {
      window.clearInterval(this.radioTimerId);
      this.radioTimerId = null;
    }
  }

  private restartRadioLoop(): void {
    this.stopRadioLoop();
    if (!this.unlocked || this.radioChannel === 'off') {
      return;
    }

    const pattern = RADIO_PATTERNS[this.radioChannel];
    const eighthMs = Math.round((60 / pattern.bpm / 2) * 1000);
    this.radioStep = 0;

    this.radioTimerId = window.setInterval(() => {
      if (!this.ctx || !this.masterMusicGain || this.muted || this.ctx.state !== 'running') {
        return;
      }
      const now = this.ctx.currentTime;
      const idx = this.radioStep % pattern.bassNotes.length;
      const bassFreq = pattern.bassNotes[idx];
      const leadFreq = pattern.leadNotes[idx];
      this.radioStep += 1;

      if (bassFreq) {
        const osc = this.ctx.createOscillator();
        const filt = this.ctx.createBiquadFilter();
        const g = this.ctx.createGain();
        osc.type = pattern.bassWave;
        osc.frequency.setValueAtTime(bassFreq, now);
        filt.type = 'lowpass';
        filt.frequency.value = 380;
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.24, now + 0.02);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.connect(filt);
        filt.connect(g);
        g.connect(this.masterMusicGain);
        osc.start(now);
        osc.stop(now + 0.3);
      }

      if (leadFreq) {
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = pattern.leadWave;
        osc.frequency.setValueAtTime(leadFreq, now);
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.14, now + 0.015);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        osc.connect(g);
        g.connect(this.masterMusicGain);
        osc.start(now);
        osc.stop(now + 0.28);
      }
    }, eighthMs);
  }

  public dispose(): void {
    this.stopRadioLoop();
    try {
      this.engineOscMain?.stop();
      this.engineOscSub?.stop();
      this.noiseSource?.stop();
      void this.ctx?.close();
    } catch {
      // Nettoyage silencieux
    }
    this.ctx = null;
    this.unlocked = false;
  }
}
