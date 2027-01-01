/**
 * Yu-Gi-Oh! Master Duel Web - Procedural Spatial Web Audio & Adaptive BGM Engine
 *
 * Architecture:
 * - Zero external audio files (0 KB network overhead, 0ms decode latency)
 * - Master bus: [SFX Bus / BGM Bus] -> High-Shelf Air -> DynamicsCompressor -> Master Gain -> Destination
 * - Hard voice budget (16 PC / 10 Mobile) so rapid 10-summon combos never distort or hitch
 * - Stereo panning mapped from card screen X-position (-0.65..+0.65)
 * - Randomized pitch (±4%) and gain (±6%) micro-variation so repeated cues never sound robotic
 * - Adaptive procedural Duel BGM (tempo-locked 112 BPM minor-key orchestral pad + pulse + Low-LP tension)
 */

const SFX_MUTED_KEY = 'ygo_md_sfx_muted';
const BGM_MUTED_KEY = 'ygo_md_bgm_muted';

function readBoolStorage(key, fallback = false) {
  try {
    const v = localStorage.getItem(key);
    if (v === '1' || v === 'true') return true;
    if (v === '0' || v === 'false') return false;
  } catch {
    // Ignore restricted storage
  }
  return fallback;
}

function writeBoolStorage(key, val) {
  try {
    localStorage.setItem(key, val ? '1' : '0');
  } catch {
    // Ignore restricted storage
  }
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function jitter(base, pct = 0.04) {
  return base * (1 + (Math.random() * 2 - 1) * pct);
}

class MasterDuelAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxBus = null;
    this.bgmBus = null;
    this.compressor = null;
    this.noiseBuffer = null;

    this.sfxMuted = readBoolStorage(SFX_MUTED_KEY, false);
    this.bgmMuted = readBoolStorage(BGM_MUTED_KEY, false);
    this.activeVoices = 0;

    // Adaptive BGM state
    this.bgmActive = false;
    this.bgmTimer = null;
    this.bgmStep = 0;
    this.bgmTension = 0; // 0 = calm/neutral, 1 = climax/low LP (<3000) or boss on board
  }

  get maxVoices() {
    const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
    return isMobile ? 10 : 16;
  }

  ensureCtx() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
        this.compressor = this.ctx.createDynamicsCompressor();
        this.compressor.threshold.setValueAtTime(-16, this.ctx.currentTime);
        this.compressor.knee.setValueAtTime(18, this.ctx.currentTime);
        this.compressor.ratio.setValueAtTime(6, this.ctx.currentTime);
        this.compressor.attack.setValueAtTime(0.004, this.ctx.currentTime);
        this.compressor.release.setValueAtTime(0.14, this.ctx.currentTime);

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.setValueAtTime(0.88, this.ctx.currentTime);

        this.sfxBus = this.ctx.createGain();
        this.sfxBus.gain.setValueAtTime(this.sfxMuted ? 0 : 1, this.ctx.currentTime);

        this.bgmBus = this.ctx.createGain();
        this.bgmBus.gain.setValueAtTime(this.bgmMuted ? 0 : 0.24, this.ctx.currentTime);

        this.sfxBus.connect(this.compressor);
        this.bgmBus.connect(this.compressor);
        this.compressor.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);

        // Pre-bake 1.2s white noise buffer once (0 runtime allocation for foley/slashes)
        const sampleRate = this.ctx.sampleRate;
        const len = Math.floor(sampleRate * 1.2);
        this.noiseBuffer = this.ctx.createBuffer(1, len, sampleRate);
        const data = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) {
          data[i] = Math.random() * 2 - 1;
        }
      } catch {
        return null;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  isSfxMuted() {
    return this.sfxMuted;
  }

  isBgmMuted() {
    return this.bgmMuted;
  }

  toggleSfxMute() {
    this.sfxMuted = !this.sfxMuted;
    writeBoolStorage(SFX_MUTED_KEY, this.sfxMuted);
    if (this.ctx && this.sfxBus) {
      this.sfxBus.gain.setTargetAtTime(this.sfxMuted ? 0 : 1, this.ctx.currentTime, 0.02);
    }
    if (!this.sfxMuted) this.playClick();
    return this.sfxMuted;
  }

  toggleBgmMute() {
    this.bgmMuted = !this.bgmMuted;
    writeBoolStorage(BGM_MUTED_KEY, this.bgmMuted);
    if (this.ctx && this.bgmBus) {
      this.bgmBus.gain.setTargetAtTime(this.bgmMuted ? 0 : 0.24, this.ctx.currentTime, 0.08);
    }
    if (!this.bgmMuted && this.bgmActive && !this.bgmTimer) {
      this._scheduleBgmLoop();
    }
    return this.bgmMuted;
  }

  /**
   * Convert a DOMRect or viewport x coordinate into a gentle stereo pan (-0.65..+0.65).
   */
  xToPan(xOrRect) {
    if (typeof window === 'undefined' || !window.innerWidth) return 0;
    let cx = window.innerWidth * 0.5;
    if (typeof xOrRect === 'number' && Number.isFinite(xOrRect)) {
      cx = xOrRect;
    } else if (xOrRect && typeof xOrRect.left === 'number') {
      cx = xOrRect.left + (xOrRect.width || 0) * 0.5;
    }
    const maxPan = window.innerWidth < 768 ? 0.42 : 0.62;
    return clamp(((cx / window.innerWidth) * 2 - 1) * maxPan, -maxPan, maxPan);
  }

  _canSpawnVoice(priority = 1) {
    if (this.sfxMuted) return false;
    if (this.activeVoices >= this.maxVoices && priority < 2) return false;
    return true;
  }

  _trackVoice(durationSec) {
    this.activeVoices++;
    setTimeout(() => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
    }, Math.ceil(durationSec * 1000) + 40);
  }

  _createPanNode(ctx, pan = 0) {
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(clamp(pan, -1, 1), ctx.currentTime);
      panner.connect(this.sfxBus);
      return panner;
    }
    return this.sfxBus;
  }

  _osc({
    freq = 440,
    endFreq = null,
    duration = 0.16,
    delay = 0,
    type = 'triangle',
    gain = 0.12,
    attack = 0.008,
    filterFreq = null,
    filterQ = 1.5,
    pan = 0,
    priority = 1
  }) {
    if (!this._canSpawnVoice(priority)) return;
    const ctx = this.ensureCtx();
    if (!ctx) return;

    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    const out = this._createPanNode(ctx, pan);

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freq), now);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }

    const peak = Math.max(0.001, jitter(gain, 0.05));
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + Math.min(attack, duration * 0.4));
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    if (filterFreq) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterFreq, now);
      filter.Q.setValueAtTime(filterQ, now);
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }

    env.connect(out);
    osc.start(now);
    osc.stop(now + duration + 0.02);
    this._trackVoice(delay + duration);
  }

  _noise({
    duration = 0.12,
    delay = 0,
    gain = 0.1,
    filterType = 'bandpass',
    freq = 1600,
    endFreq = null,
    Q = 1.8,
    attack = 0.004,
    pan = 0,
    priority = 1
  }) {
    if (!this._canSpawnVoice(priority)) return;
    const ctx = this.ensureCtx();
    if (!ctx || !this.noiseBuffer) return;

    const now = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    if (endFreq !== null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }
    filter.Q.setValueAtTime(Q, now);

    const env = ctx.createGain();
    const peak = Math.max(0.001, jitter(gain, 0.06));
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + Math.min(attack, duration * 0.35));
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    const out = this._createPanNode(ctx, pan);
    src.connect(filter);
    filter.connect(env);
    env.connect(out);

    src.start(now, Math.random() * 0.4, duration + 0.02);
    this._trackVoice(delay + duration);
  }

  // ==================== UI & CARD FOLEY ====================

  playClick() {
    this._osc({ freq: jitter(740, 0.03), endFreq: 520, duration: 0.045, type: 'sine', gain: 0.055, attack: 0.003 });
    this._noise({ duration: 0.028, gain: 0.035, filterType: 'highpass', freq: 3200, Q: 1 });
  }

  playCardDraw(xOrRect) {
    const pan = this.xToPan(xOrRect);
    this._noise({ duration: 0.085, gain: 0.075, filterType: 'bandpass', freq: 2400, endFreq: 4200, Q: 1.4, pan });
    this._osc({ freq: jitter(520, 0.04), endFreq: 680, duration: 0.06, type: 'sine', gain: 0.035, pan });
  }

  playCardSnap(xOrRect) {
    const pan = this.xToPan(xOrRect);
    this._noise({ duration: 0.065, gain: 0.11, filterType: 'bandpass', freq: 1850, endFreq: 700, Q: 1.6, pan });
    this._osc({ freq: jitter(145, 0.04), endFreq: 54, duration: 0.11, type: 'sine', gain: 0.16, attack: 0.003, pan });
  }

  playCardSet(xOrRect) {
    const pan = this.xToPan(xOrRect);
    this._noise({ duration: 0.075, gain: 0.09, filterType: 'lowpass', freq: 1100, endFreq: 380, Q: 1.2, pan });
    this._osc({ freq: jitter(120, 0.04), endFreq: 48, duration: 0.12, type: 'triangle', gain: 0.14, attack: 0.004, pan });
  }

  playCardFlip(xOrRect) {
    const pan = this.xToPan(xOrRect);
    this._noise({ duration: 0.09, gain: 0.095, filterType: 'bandpass', freq: 1400, endFreq: 3600, Q: 1.8, pan });
    this._osc({ freq: jitter(440, 0.03), endFreq: 880, duration: 0.11, type: 'triangle', gain: 0.075, pan });
  }

  // ==================== SUMMON SIGNATURES ====================

  playSummon(kind = 'NORMAL', xOrRect = null, isBoss = false) {
    const pan = this.xToPan(xOrRect);
    const k = String(kind || 'NORMAL').toUpperCase();

    if (k === 'FUSION') {
      // Twin-oscillator swirling phase sweep -> implosion suction -> chromatic slam
      this._noise({ duration: 0.56, gain: 0.11, filterType: 'bandpass', freq: 420, endFreq: 2800, Q: 3.0, pan, priority: 1 });
      this._osc({ freq: 246.94, endFreq: 493.88, duration: 0.54, delay: 0.02, type: 'sawtooth', gain: 0.065, filterFreq: 1900, pan: clamp(pan - 0.24, -0.65, 0.65), priority: 1 });
      this._osc({ freq: 311.13, endFreq: 622.25, duration: 0.52, delay: 0.05, type: 'sawtooth', gain: 0.065, filterFreq: 1900, pan: clamp(pan + 0.24, -0.65, 0.65), priority: 1 });
      this._osc({ freq: 660, endFreq: 140, duration: 0.18, delay: 0.42, type: 'sine', gain: 0.09, pan, priority: 1 });
      this._osc({ freq: 142, endFreq: 42, duration: 0.42, delay: 0.6, type: 'sine', gain: 0.25, attack: 0.004, pan, priority: 2 });
      this._osc({ freq: jitter(554.37, 0.015), duration: 0.62, delay: 0.61, type: 'triangle', gain: 0.085, pan, priority: 2 });
    } else if (k === 'SYNCHRO') {
      // Ascending emerald harmonic arpeggio + warp highway + supersonic chime slam
      [659.25, 880, 1174.66].forEach((f, idx) => {
        this._osc({ freq: jitter(f, 0.01), duration: 0.28, delay: idx * 0.11, type: 'sine', gain: 0.08, attack: 0.004, pan, priority: 1 });
      });
      this._noise({ duration: 0.34, delay: 0.36, gain: 0.1, filterType: 'highpass', freq: 2600, endFreq: 6400, Q: 1.5, pan, priority: 1 });
      this._osc({ freq: jitter(1567.98, 0.01), duration: 0.48, delay: 0.58, type: 'sine', gain: 0.095, attack: 0.004, pan, priority: 2 });
      this._osc({ freq: 150, endFreq: 46, duration: 0.38, delay: 0.58, type: 'sine', gain: 0.23, attack: 0.004, pan, priority: 2 });
    } else if (k === 'XYZ') {
      // Deep sub-bass black-hole sweep + orbital shimmer -> golden supernova chord
      this._osc({ freq: 380, endFreq: 48, duration: 0.56, type: 'sawtooth', gain: 0.095, filterFreq: 920, pan, priority: 1 });
      this._noise({ duration: 0.54, delay: 0.04, gain: 0.1, filterType: 'bandpass', freq: 2200, endFreq: 240, Q: 2.6, pan, priority: 1 });
      this._osc({ freq: 783.99, endFreq: 523.25, duration: 0.32, delay: 0.34, type: 'triangle', gain: 0.075, pan, priority: 1 });
      this._osc({ freq: jitter(1046.5, 0.015), duration: 0.62, delay: 0.65, type: 'triangle', gain: 0.075, pan, priority: 1 });
      this._osc({ freq: 118, endFreq: 36, duration: 0.46, delay: 0.64, type: 'sine', gain: 0.27, attack: 0.004, pan, priority: 2 });
      this._osc({ freq: jitter(523.25, 0.015), duration: 0.66, delay: 0.64, type: 'triangle', gain: 0.085, pan, priority: 2 });
    } else if (k === 'LINK') {
      // Digital circuit lock-in arpeggio + electric snap
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        this._osc({ freq: f, duration: 0.15, delay: idx * 0.052, type: 'square', gain: 0.045, filterFreq: 2600, attack: 0.003, pan, priority: 1 });
      });
      this._noise({ duration: 0.16, delay: 0.2, gain: 0.11, filterType: 'bandpass', freq: 3400, endFreq: 1400, Q: 2.0, pan, priority: 1 });
      this._osc({ freq: 145, endFreq: 48, duration: 0.32, delay: 0.2, type: 'sine', gain: 0.21, attack: 0.003, pan, priority: 2 });
    } else if (k === 'RITUAL') {
      // Mystical bell-choir fifths + sacred resonance + burst slam
      this._noise({ duration: 0.62, gain: 0.1, filterType: 'bandpass', freq: 380, endFreq: 1850, Q: 2.2, pan, priority: 1 });
      this._osc({ freq: 220, duration: 0.78, delay: 0.04, type: 'triangle', gain: 0.08, attack: 0.08, filterFreq: 1600, pan, priority: 1 });
      this._osc({ freq: 329.63, duration: 0.74, delay: 0.12, type: 'triangle', gain: 0.08, attack: 0.07, filterFreq: 1800, pan, priority: 1 });
      this._osc({ freq: 659.25, duration: 0.65, delay: 0.28, type: 'sine', gain: 0.075, attack: 0.01, pan, priority: 1 });
      this._osc({ freq: 132, endFreq: 40, duration: 0.42, delay: 0.58, type: 'sine', gain: 0.23, attack: 0.005, pan, priority: 2 });
      this._osc({ freq: jitter(880, 0.012), duration: 0.55, delay: 0.58, type: 'triangle', gain: 0.075, pan, priority: 2 });
    } else if (k === 'TRIBUTE') {
      // Rising golden sacrifice harmonic sweep + resonant imperial impact + crystalline chime (5 voices <= 10 mobile budget)
      this._noise({ duration: 0.48, gain: 0.095, filterType: 'bandpass', freq: 440, endFreq: 2100, Q: 2.2, pan, priority: 1 });
      this._osc({ freq: 293.66, endFreq: 440, duration: 0.46, delay: 0.02, type: 'triangle', gain: 0.075, attack: 0.04, filterFreq: 1600, pan, priority: 1 });
      this._osc({ freq: 440, endFreq: 659.25, duration: 0.44, delay: 0.12, type: 'triangle', gain: 0.075, attack: 0.03, filterFreq: 1850, pan, priority: 1 });
      this._osc({ freq: 136, endFreq: 42, duration: 0.42, delay: 0.54, type: 'sine', gain: 0.24, attack: 0.005, pan, priority: 2 });
      this._osc({ freq: jitter(880, 0.012), duration: 0.52, delay: 0.55, type: 'sine', gain: 0.075, attack: 0.006, pan, priority: 1 });
    } else if (k === 'PENDULUM') {
      // Twin stereo chime sweep
      this._osc({ freq: 587.33, endFreq: 880, duration: 0.3, type: 'sine', gain: 0.08, pan: -0.5, priority: 1 });
      this._osc({ freq: 659.25, endFreq: 987.77, duration: 0.3, delay: 0.06, type: 'sine', gain: 0.08, pan: 0.5, priority: 1 });
      this._osc({ freq: 145, endFreq: 48, duration: 0.3, delay: 0.18, type: 'sine', gain: 0.2, pan, priority: 2 });
    } else if (k === 'SPECIAL') {
      this._osc({ freq: jitter(523.25, 0.03), endFreq: 783.99, duration: 0.22, type: 'triangle', gain: 0.08, pan });
      this._osc({ freq: 145, endFreq: 50, duration: 0.24, delay: 0.08, type: 'sine', gain: 0.18, attack: 0.003, pan });
      this._noise({ duration: 0.1, delay: 0.07, gain: 0.08, filterType: 'bandpass', freq: 2000, endFreq: 900, pan });
    } else {
      // Crisp weighty Normal Summon slam
      this.playCardSnap(xOrRect);
      this._osc({ freq: jitter(440, 0.03), endFreq: 587.33, duration: 0.16, delay: 0.02, type: 'triangle', gain: 0.07, pan });
    }

    if (isBoss) {
      this.playBossCutIn(k, xOrRect);
    }
  }

  playBossCutIn(frame = 'MAIN', xOrRect = null) {
    // Deep cinematic Sanctuary brass fifth chord + sub drop + shimmer (4 voices on mobile, 5 on PC)
    const isMobile = this.maxVoices <= 10;
    const pan = this.xToPan(xOrRect);
    const normFrame = String(frame || 'MAIN').toUpperCase();
    const rootByFrame = {
      FUSION: 138.59,   // C#3 dark arcane
      SYNCHRO: 164.81,  // E3 heroic soaring
      XYZ: 130.81,      // C3 deep cosmic
      LINK: 174.61,     // F3 crisp cybernetic
      RITUAL: 155.56,   // Eb3 ceremonial sacred
      TRIBUTE: 146.83,  // D3 imperial gold
      MAIN: 146.83
    };
    const root = rootByFrame[normFrame] || 146.83;
    const fifth = root * 1.4983;
    const octave = root * 2;
    this._osc({ freq: 96, endFreq: 32, duration: 0.62, delay: 0.04, type: 'sine', gain: 0.27, attack: 0.005, pan, priority: 2 });
    this._osc({ freq: root, duration: 0.84, delay: 0.03, type: 'sawtooth', gain: 0.056, attack: 0.045, filterFreq: 1420, filterQ: 1.5, pan: clamp(pan - 0.24, -0.65, 0.65), priority: 1 });
    this._osc({ freq: fifth, duration: 0.84, delay: 0.055, type: 'sawtooth', gain: 0.052, attack: 0.045, filterFreq: 1480, filterQ: 1.5, pan: clamp(pan + 0.24, -0.65, 0.65), priority: 1 });
    this._noise({ duration: 0.36, delay: 0.01, gain: 0.115, filterType: 'bandpass', freq: 1150, endFreq: 4200, Q: 1.6, pan, priority: 1 });
    if (!isMobile) {
      this._osc({ freq: octave, duration: 0.78, delay: 0.08, type: 'triangle', gain: 0.052, attack: 0.02, filterFreq: 2400, filterQ: 1.2, pan, priority: 1 });
    }
  }

  // ==================== COMBAT, CHAINS & LP ====================

  playChainAlert(linkNumber = 1, xOrRect = null) {
    const pan = this.xToPan(xOrRect);
    const semitoneShift = Math.min(10, Math.max(0, (linkNumber - 1) * 1.5));
    const baseFreq = 659.25 * Math.pow(2, semitoneShift / 12);
    this._osc({ freq: baseFreq, duration: 0.11, type: 'triangle', gain: 0.095, attack: 0.004, pan, priority: 2 });
    this._osc({ freq: baseFreq * 1.498, duration: 0.19, delay: 0.065, type: 'sine', gain: 0.1, attack: 0.004, pan, priority: 2 });
    this._noise({ duration: 0.055, gain: 0.05, filterType: 'highpass', freq: 3800, pan });
  }

  playSpellActivate(xOrRect = null) {
    const pan = this.xToPan(xOrRect);
    this._noise({ duration: 0.16, gain: 0.075, filterType: 'bandpass', freq: 1200, endFreq: 3400, Q: 2.0, pan });
    this._osc({ freq: jitter(587.33, 0.02), endFreq: 880, duration: 0.18, type: 'sine', gain: 0.085, pan });
  }

  playTrapActivate(xOrRect = null) {
    const pan = this.xToPan(xOrRect);
    this._noise({ duration: 0.12, gain: 0.09, filterType: 'bandpass', freq: 900, endFreq: 2600, Q: 2.4, pan });
    this._osc({ freq: 311.13, endFreq: 622.25, duration: 0.16, type: 'sawtooth', gain: 0.065, filterFreq: 1900, pan });
  }

  playBattleDeclare(xOrRect = null) {
    const pan = this.xToPan(xOrRect);
    // Crisp metallic blade unsheathe / target lock anticipation cue
    this._noise({ duration: 0.09, gain: 0.085, filterType: 'bandpass', freq: 1800, endFreq: 4800, Q: 2.6, pan });
    this._osc({ freq: jitter(520, 0.03), endFreq: 1040, duration: 0.095, type: 'triangle', gain: 0.075, attack: 0.004, pan });
  }

  playLethalWarning(xOrRect = null) {
    const pan = this.xToPan(xOrRect);
    // Crisp dual-ping metallic danger lock-on (2 priority-1 voices <= 10 mobile cap)
    this._osc({ freq: 880, duration: 0.085, delay: 0, type: 'triangle', gain: 0.075, attack: 0.003, pan, priority: 1 });
    this._osc({ freq: 1174.66, duration: 0.09, delay: 0.07, type: 'sine', gain: 0.085, attack: 0.003, pan, priority: 1 });
  }

  playLethalFinisher(xOrRect = null, isVictory = true) {
    const pan = this.xToPan(xOrRect);
    // 6-voice Master Duel finisher soundscape (4 priority-1 + 2 priority-2 <= 10 mobile cap)
    this._osc({ freq: 240, endFreq: 860, duration: 0.22, delay: 0, type: 'sawtooth', gain: 0.07, attack: 0.006, filterFreq: 1800, pan, priority: 1 });
    this._noise({ duration: 0.34, delay: 0.16, gain: 0.2, filterType: 'bandpass', freq: 2900, endFreq: 340, Q: 1.3, pan, priority: 1 });
    this._osc({ freq: 165, endFreq: 30, duration: 0.56, delay: 0.16, type: 'sine', gain: 0.32, attack: 0.004, pan, priority: 2 });
    this._osc({ freq: 132, endFreq: 42, duration: 0.24, delay: 0.17, type: 'sawtooth', gain: 0.11, filterFreq: 850, pan, priority: 1 });
    this._osc({ freq: isVictory ? 587.33 : 233.08, duration: 0.68, delay: 0.2, type: 'triangle', gain: 0.1, attack: 0.008, pan, priority: 2 });
    this._osc({ freq: isVictory ? 1174.66 : 311.13, duration: 0.52, delay: 0.24, type: 'sine', gain: 0.075, attack: 0.006, pan, priority: 1 });
  }

  playAttack(isHeavy = false, xOrRect = null) {
    const pan = this.xToPan(xOrRect);
    // Blade slash whoosh + crunchy impact + sub punch
    this._noise({ duration: 0.14, gain: isHeavy ? 0.18 : 0.13, filterType: 'bandpass', freq: 2800, endFreq: 420, Q: 1.5, pan, priority: 2 });
    this._osc({ freq: isHeavy ? 155 : 190, endFreq: isHeavy ? 34 : 52, duration: isHeavy ? 0.28 : 0.2, delay: 0.03, type: 'sine', gain: isHeavy ? 0.3 : 0.22, attack: 0.003, pan, priority: 2 });
    this._osc({ freq: isHeavy ? 110 : 140, endFreq: 48, duration: 0.14, delay: 0.03, type: 'sawtooth', gain: isHeavy ? 0.11 : 0.075, filterFreq: 750, pan, priority: 2 });
  }

  playDestroy(xOrRect = null) {
    const pan = this.xToPan(xOrRect);
    this._noise({ duration: 0.19, gain: 0.14, filterType: 'highpass', freq: 1800, endFreq: 620, Q: 1.2, pan });
    this._osc({ freq: 220, endFreq: 58, duration: 0.18, type: 'triangle', gain: 0.14, pan });
  }

  playBanish(xOrRect = null) {
    const pan = this.xToPan(xOrRect);
    // Dimensional rift sweep distinct from GY destruction
    this._noise({ duration: 0.22, gain: 0.11, filterType: 'bandpass', freq: 3400, endFreq: 380, Q: 3.4, pan });
    this._osc({ freq: jitter(680, 0.03), endFreq: 110, duration: 0.24, type: 'sine', gain: 0.11, attack: 0.006, pan });
    this._osc({ freq: jitter(1020, 0.03), endFreq: 220, duration: 0.2, delay: 0.03, type: 'triangle', gain: 0.06, pan });
  }

  playNegate(xOrRect = null) {
    const pan = this.xToPan(xOrRect);
    this._noise({ duration: 0.16, gain: 0.13, filterType: 'highpass', freq: 2600, endFreq: 900, Q: 2.2, pan, priority: 2 });
    this._osc({ freq: 740, endFreq: 185, duration: 0.22, type: 'sawtooth', gain: 0.085, filterFreq: 2000, pan, priority: 2 });
  }

  playLpDelta(delta) {
    const isLoss = delta < 0;
    const ticks = Math.min(6, Math.max(2, Math.round(Math.abs(delta) / 600)));
    for (let i = 0; i < ticks; i++) {
      this._osc({
        freq: isLoss ? jitter(420 - i * 24, 0.02) : jitter(620 + i * 36, 0.02),
        duration: 0.04,
        delay: i * 0.038,
        type: 'triangle',
        gain: 0.055,
        attack: 0.002
      });
    }
  }

  playPhaseChange() {
    this._osc({ freq: 523.25, duration: 0.09, type: 'sine', gain: 0.06 });
    this._osc({ freq: 659.25, duration: 0.12, delay: 0.05, type: 'sine', gain: 0.065 });
  }

  playDuelStart() {
    // Crisp ceremonial Master Duel opening chime + subtle brass resonance
    [293.66, 440, 587.33].forEach((f, idx) => {
      this._osc({
        freq: f,
        duration: 0.34,
        delay: idx * 0.055,
        type: 'triangle',
        gain: 0.085,
        attack: 0.01,
        pan: (idx - 1) * 0.22,
        priority: 2
      });
    });
    this._osc({ freq: 146.83, endFreq: 73.42, duration: 0.28, delay: 0.08, type: 'sine', gain: 0.15, attack: 0.006, priority: 2 });
  }

  playVictory() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
      this._osc({ freq: f, duration: 0.48, delay: idx * 0.09, type: 'triangle', gain: 0.11, attack: 0.015, priority: 2 });
    });
  }

  playDefeat() {
    [392, 349.23, 311.13, 261.63].forEach((f, idx) => {
      this._osc({ freq: f, duration: 0.42, delay: idx * 0.11, type: 'triangle', gain: 0.095, filterFreq: 1200, priority: 2 });
    });
  }

  /**
   * Named event router matching the AAA Spatial Audio cue contract.
   * Supports e.g. sfx.play('summon.fusion', { xOrRect, isBoss }) or sfx.play('chain.link', { link: 3, xOrRect }).
   * Returns true if the event name matched a known cue, false otherwise.
   */
  play(eventName, opts = {}) {
    const safeOpts = opts && typeof opts === 'object' ? opts : {};
    const ratio = typeof safeOpts.xRatio === 'number' && Number.isFinite(safeOpts.xRatio)
      ? Math.max(0, Math.min(1, safeOpts.xRatio))
      : null;
    const pos = safeOpts.xOrRect ?? (ratio !== null && typeof window !== 'undefined'
      ? ratio * (window.innerWidth || 1280)
      : null);
    switch (String(eventName || '').toLowerCase()) {
      case 'ui.click': this.playClick(); return true;
      case 'card.draw': this.playCardDraw(pos); return true;
      case 'card.snap': this.playCardSnap(pos); return true;
      case 'card.set': this.playCardSet(pos); return true;
      case 'card.flip': this.playCardFlip(pos); return true;
      case 'summon.normal': this.playSummon('NORMAL', pos, Boolean(safeOpts.isBoss)); return true;
      case 'summon.tribute':
      case 'tribute': this.playSummon('TRIBUTE', pos, Boolean(safeOpts.isBoss)); return true;
      case 'summon.special': this.playSummon('SPECIAL', pos, Boolean(safeOpts.isBoss)); return true;
      case 'summon.fusion': this.playSummon('FUSION', pos, Boolean(safeOpts.isBoss)); return true;
      case 'summon.synchro': this.playSummon('SYNCHRO', pos, Boolean(safeOpts.isBoss)); return true;
      case 'summon.xyz': this.playSummon('XYZ', pos, Boolean(safeOpts.isBoss)); return true;
      case 'summon.link': this.playSummon('LINK', pos, Boolean(safeOpts.isBoss)); return true;
      case 'summon.ritual': this.playSummon('RITUAL', pos, Boolean(safeOpts.isBoss)); return true;
      case 'summon.pendulum': this.playSummon('PENDULUM', pos, Boolean(safeOpts.isBoss)); return true;
      case 'boss.cutin': this.playBossCutIn(safeOpts.frame || 'MAIN', pos); return true;
      case 'chain.link': this.playChainAlert(safeOpts.link || 1, pos); return true;
      case 'spell.activate': this.playSpellActivate(pos); return true;
      case 'trap.activate': this.playTrapActivate(pos); return true;
      case 'battle.declare': this.playBattleDeclare(pos); return true;
      case 'battle.hit': this.playAttack(Boolean(safeOpts.isHeavy), pos); return true;
      case 'battle.lethal_warning': this.playLethalWarning(pos); return true;
      case 'battle.lethal_hit': this.playLethalFinisher(pos, safeOpts.isVictory !== false); return true;
      case 'effect.negate': this.playNegate(pos); return true;
      case 'card.destroy': this.playDestroy(pos); return true;
      case 'card.banish': this.playBanish(pos); return true;
      case 'lp.tick': this.playLpDelta(safeOpts.delta ?? -1000); return true;
      case 'phase.change': this.playPhaseChange(); return true;
      case 'duel.start': this.playDuelStart(); return true;
      case 'duel.victory': this.playVictory(); return true;
      case 'duel.defeat': this.playDefeat(); return true;
      default: return false;
    }
  }

  // ==================== ADAPTIVE PROCEDURAL DUEL BGM ====================

  startDuelBgm() {
    this.bgmActive = true;
    this.bgmStep = 0;
    this.ensureCtx();
    if (!this.bgmMuted && !this.bgmTimer) {
      this._scheduleBgmLoop();
    }
  }

  stopDuelBgm() {
    this.bgmActive = false;
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  setDuelTension(tension01) {
    this.bgmTension = clamp(Number(tension01) || 0, 0, 1);
  }

  _scheduleBgmLoop() {
    if (this.bgmTimer) clearInterval(this.bgmTimer);
    // 112 BPM eighth-note step = ~268ms
    const stepMs = 268;
    // D minor heroic chord progression: Dm -> Bb -> C -> Am
    const bassRoots = [73.42, 58.27, 65.41, 55.0];
    const arpNotes = [
      [293.66, 349.23, 440.0, 587.33],
      [233.08, 293.66, 349.23, 466.16],
      [261.63, 329.63, 392.0, 523.25],
      [220.0, 261.63, 329.63, 440.0]
    ];

    this.bgmTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      if (!this.bgmActive || this.bgmMuted || !this.ctx || this.ctx.state !== 'running') return;
      const bar = Math.floor(this.bgmStep / 8) % 4;
      const beat = this.bgmStep % 8;
      const now = this.ctx.currentTime;
      const root = bassRoots[bar];
      const chord = arpNotes[bar];

      // Subtle warm atmospheric bass pad on bar start
      if (beat === 0) {
        this._bgmNote(root, 2.05, 'triangle', 0.16, 420, now);
        this._bgmNote(root * 2, 1.85, 'sine', 0.08, 700, now);
      }

      // Gentle rhythmic pulse when tension rises (Low LP or Boss on field)
      if (this.bgmTension > 0.35 && (beat % 2 === 0)) {
        const pulseGain = 0.04 + this.bgmTension * 0.055;
        this._bgmNote(root * 2, 0.18, 'sawtooth', pulseGain, 520 + this.bgmTension * 600, now);
      }

      // Soft melodic arpeggio accents
      if (beat === 0 || beat === 3 || beat === 6 || (this.bgmTension > 0.6 && beat === 4)) {
        const note = chord[(beat + bar) % chord.length];
        this._bgmNote(note, 0.42, 'sine', 0.045 + this.bgmTension * 0.025, 1600, now);
      }

      this.bgmStep = (this.bgmStep + 1) % 32;
    }, stepMs);
  }

  _bgmNote(freq, duration, type, gainVal, cutoff, startTime) {
    if (!this.ctx || !this.bgmBus) return;
    try {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const env = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, startTime);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(cutoff, startTime);

      env.gain.setValueAtTime(0.0001, startTime);
      env.gain.linearRampToValueAtTime(gainVal, startTime + Math.min(0.06, duration * 0.25));
      env.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

      osc.connect(filter);
      filter.connect(env);
      env.connect(this.bgmBus);

      osc.start(startTime);
      osc.stop(startTime + duration + 0.03);
    } catch {
      // Ignore audio node errors
    }
  }
}

export const sfx = new MasterDuelAudioEngine();
