import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sfx } from '../public/js/audioEngine.js';
import { vfx3d } from '../public/js/vfx3dCanvas.js';

function withMockBrowser({ width = 1440, reducedMotion = false } = {}, fn) {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancelRaf = globalThis.cancelAnimationFrame;

  const mockCtx = {
    setTransform() {},
    clearRect() {},
    save() {},
    restore() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    fill() {},
    stroke() {},
    closePath() {},
    translate() {},
    rotate() {},
    setLineDash() {},
    fillRect() {},
    quadraticCurveTo() {},
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} })
  };

  const mockCanvas = {
    id: 'duel-vfx-canvas',
    isConnected: true,
    width: 0,
    height: 0,
    style: {},
    setAttribute() {},
    getContext: () => mockCtx
  };

  globalThis.window = {
    innerWidth: width,
    innerHeight: 900,
    devicePixelRatio: 2,
    addEventListener() {},
    matchMedia: (q) => ({
      matches: reducedMotion && String(q).includes('prefers-reduced-motion')
    })
  };
  globalThis.document = {
    hidden: false,
    body: { appendChild() {} },
    getElementById: (id) => (id === 'duel-vfx-canvas' ? mockCanvas : null),
    createElement: () => mockCanvas
  };
  let nextRaf = 1;
  globalThis.requestAnimationFrame = () => nextRaf++;
  globalThis.cancelAnimationFrame = () => {};

  try {
    return fn();
  } finally {
    vfx3d.clearVfx3d();
    vfx3d.canvas = null;
    vfx3d.ctx = null;
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    if (prevRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = prevRaf;
    if (prevCancelRaf === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = prevCancelRaf;
  }
}

test('audioEngine stereo pan, voice budget, tension clamp, and named event router work across PC and Mobile', () => {
  withMockBrowser({ width: 1440 }, () => {
    assert.equal(sfx.maxVoices, 16, 'PC voice budget is 16');
    assert.equal(sfx.xToPan(0), -0.62);
    assert.equal(sfx.xToPan(1440), 0.62);
    assert.ok(Math.abs(sfx.xToPan(720)) < 0.001);
    assert.ok(sfx.xToPan({ left: 100, width: 80 }) < 0);
    assert.equal(sfx.xToPan(null), 0);
    assert.equal(sfx.xToPan(NaN), 0);

    // Tension clamping
    sfx.setDuelTension(1.8);
    assert.equal(sfx.bgmTension, 1);
    sfx.setDuelTension(-0.5);
    assert.equal(sfx.bgmTension, 0);
    sfx.setDuelTension('invalid');
    assert.equal(sfx.bgmTension, 0);

    // Voice cap: priority 1 blocked at maxVoices, priority 2 still allowed
    const prevMuted = sfx.sfxMuted;
    const prevActive = sfx.activeVoices;
    sfx.sfxMuted = false;
    sfx.activeVoices = 16;
    assert.equal(sfx._canSpawnVoice(1), false);
    assert.equal(sfx._canSpawnVoice(2), true);
    sfx.sfxMuted = true;
    assert.equal(sfx._canSpawnVoice(2), false);
    sfx.sfxMuted = prevMuted;
    sfx.activeVoices = prevActive;

    // Named event router handles all documented cues safely (no AudioContext in Node -> no throw)
    const cues = [
      'ui.click', 'card.draw', 'card.snap', 'card.set', 'card.flip',
      'summon.normal', 'summon.special', 'summon.fusion', 'summon.synchro',
      'summon.xyz', 'summon.link', 'summon.ritual', 'summon.pendulum',
      'boss.cutin', 'chain.link', 'spell.activate', 'trap.activate',
      'battle.declare', 'battle.hit', 'effect.negate', 'card.destroy',
      'card.banish', 'lp.tick', 'phase.change', 'duel.start',
      'duel.victory', 'duel.defeat'
    ];
    for (const cue of cues) {
      assert.equal(sfx.play(cue, { xRatio: 0.5, link: 3, isHeavy: true, isBoss: true, delta: -2000 }), true, `Valid cue ${cue} must return true`);
    }
    assert.equal(sfx.play('card.snap', null), true, 'Null opts must not throw');
    assert.equal(sfx.play('card.snap', { xRatio: 5 }), true, 'Out-of-range xRatio must clamp safely');
    assert.equal(sfx.play('nonexistent.cue'), false);
  });

  withMockBrowser({ width: 390 }, () => {
    assert.equal(sfx.maxVoices, 10, 'Mobile voice budget is 10');
    assert.equal(sfx.xToPan(0), -0.42);
    assert.equal(sfx.xToPan(390), 0.42);
  });
});

test('vfx3dCanvas new rituals, ring-buffer caps, reduced-motion guard, and idle clear work cleanly', () => {
  withMockBrowser({ width: 1440, reducedMotion: false }, () => {
    vfx3d.clearVfx3d();
    assert.equal(vfx3d.getActiveVfxCount(), 0);

    // Pendulum fallback when no scale rects supplied
    vfx3d.playPendulum3d([], 640, 420);
    assert.ok(vfx3d.effects.some((e) => e.type === 'pendulumArcs' && e.points.length === 2));

    // Tribute Summon dedicated 3D ritual (distinct from Pendulum)
    vfx3d.playTribute3d([{ x: 300, y: 500 }], 640, 420, '#facc15');
    assert.ok(vfx3d.effects.some((e) => e.type === 'slamRing' && e.color === '#facc15'));

    // NaN coordinate guard across all new rituals
    const beforeNan = vfx3d.effects.length;
    vfx3d.playPendulum3d([], NaN, 420);
    vfx3d.playTribute3d([], 640, NaN);
    vfx3d.playChainLink3d(NaN, NaN, 2);
    vfx3d.playBanish3d(Infinity, 200);
    assert.equal(vfx3d.effects.length, beforeNan, 'Non-finite coordinates must be ignored');

    // Chain Link 3D ripple
    vfx3d.playChainLink3d(500, 380, 4);
    assert.ok(vfx3d.effects.some((e) => e.type === 'chainRipple' && e.chainLink === 4));

    // Attack Beam valid + NaN guard
    const beforeBeam = vfx3d.effects.length;
    vfx3d.playAttackBeam3d(NaN, 100, 200, 300, false);
    assert.equal(vfx3d.effects.length, beforeBeam, 'NaN beam coords must be ignored');
    vfx3d.playAttackBeam3d(400, 600, 400, 200, true);
    assert.ok(vfx3d.effects.some((e) => e.type === 'attackBeam' && e.isDirect === true));

    // Banish dimensional vortex
    vfx3d.playBanish3d(320, 420);
    assert.ok(vfx3d.effects.some((e) => e.type === 'banishVortex'));

    // Ring buffer never exceeds poolSize (260 PC) even under heavy spam
    for (let i = 0; i < 20; i++) {
      vfx3d.playXyz3d(600, 400);
    }
    const activeParticles = vfx3d.particles.filter((p) => p.active).length;
    assert.ok(activeParticles <= 260, `PC active particles (${activeParticles}) must not exceed 260`);

    // Render tick does not throw for all new effect types
    assert.doesNotThrow(() => vfx3d._tick(performance.now() + 16));

    // Clear returns cleanly to 0
    vfx3d.clearVfx3d();
    assert.equal(vfx3d.getActiveVfxCount(), 0);
  });

  // Mobile ring buffer caps at 120 & narrow viewport Pendulum fallback stays within viewport bounds
  withMockBrowser({ width: 390, reducedMotion: false }, () => {
    vfx3d.clearVfx3d();
    vfx3d.width = 390;
    vfx3d.height = 844;
    vfx3d.playPendulum3d([], 32, 60);
    const pend = vfx3d.effects.find((e) => e.type === 'pendulumArcs');
    assert.ok(pend && pend.points.every((p) => p.x >= 16 && p.x <= 374), 'Pendulum fallback anchors must stay inside narrow mobile viewport');
    for (let i = 0; i < 15; i++) {
      vfx3d.playFusion3d(195, 400);
    }
    const mobileActive = vfx3d.particles.filter((p) => p.active).length;
    assert.ok(mobileActive <= 120, `Mobile active particles (${mobileActive}) must not exceed 120`);
  });

  // Reduced-motion mode spawns zero effects or particles
  withMockBrowser({ width: 1440, reducedMotion: true }, () => {
    vfx3d.clearVfx3d();
    vfx3d.playPendulum3d([], 500, 400);
    vfx3d.playChainLink3d(500, 400, 3);
    vfx3d.playAttackBeam3d(100, 100, 400, 400, true);
    vfx3d.playBanish3d(500, 400);
    assert.equal(vfx3d.getActiveVfxCount(), 0);
  });
});

test('CSS, HTML, cardAnimations.js, and app.js preserve UI/VFX/A11y contracts and remove legacy dead VFX CSS', () => {
  const css = fs.readFileSync('public/css/styles.css', 'utf8');
  const html = fs.readFileSync('public/index.html', 'utf8');
  const animJs = fs.readFileSync('public/js/cardAnimations.js', 'utf8');
  const appJs = fs.readFileSync('public/js/app.js', 'utf8');

  // Strict CSS invariants
  assert.equal(/backdrop-filter\s*:/i.test(css), false, 'backdrop-filter must remain absent');
  assert.equal(/transition\s*:\s*all\b/i.test(css), false, 'transition: all must remain absent');

  // Dead legacy flat-SVG & callout CSS removed per upgrade plan
  for (const deadSel of [
    '.vfx-fusion-vortex',
    '.vfx-synchro-pillar',
    '.vfx-xyz-vortex',
    '.vfx-link-circuit',
    '.vfx-ritual-altar',
    '.vfx-action-callout',
    '.vfx-battle-slash'
  ]) {
    assert.equal(css.includes(deadSel), false, `Legacy dead CSS selector ${deadSel} should be removed`);
  }

  // New UI Design System styles & A11y focus-visible
  assert.ok(css.includes('.lp-meter-track') && css.includes('.lp-meter-fill'));
  assert.ok(css.includes('.lp-overheal .lp-meter-fill'));
  assert.ok(css.includes('.stat-buffed') && css.includes('.stat-debuffed'));
  assert.ok(css.includes('.btn-rail-toggle:focus-visible'));
  assert.ok(css.includes('.vfx-boss-cutin-sheen'));
  const baseCutinArtMatch = css.match(/\.vfx-boss-cutin-art\s*\{\s*width:\s*68px;/);
  assert.ok(
    baseCutinArtMatch && baseCutinArtMatch.index < css.lastIndexOf('@media (max-width: 600px)'),
    'Mobile @media (max-width: 600px) override for .vfx-boss-cutin-art must come after base rule'
  );
  assert.match(css, /\.self-hud-summary\s+\.lp-meter-track\s*\{\s*width:\s*68px;/);

  // HTML LP progressbars & 3D rail icon
  assert.ok(html.includes('id="opp-lp-meter"') && html.includes('role="progressbar"'));
  assert.ok(html.includes('id="self-lp-meter"') && html.includes('id="self-lp-fill"'));
  assert.match(html, /id="btn-toggle-3d"[\s\S]*?<svg class="ui-icon"/);

  // cardAnimations.js heavy battle damage fix, Tribute vs Pendulum separation, and new 3D hooks
  assert.ok(animJs.includes('spawnBattleSlashVfx(targetRect, battle.directAttack, battle.damage)'));
  assert.ok(animJs.includes('vfx3d.playTribute3d('));
  assert.ok(animJs.includes('hasBothScales'));
  assert.ok(animJs.includes('vfx3d.playChainLink3d('));
  assert.ok(animJs.includes('vfx3d.playAttackBeam3d('));
  assert.ok(animJs.includes('vfx3d.playBanish3d('));

  // app.js foil selector bugfix & LP odometer anti-restart guard
  assert.equal(appJs.includes('.duel-card:not(.is-face-down)'), false, 'Broken .is-face-down foil selector must be fixed');
  assert.ok(appJs.includes('.duel-card:not(.face-down)'));
  assert.ok(appJs.includes('function syncLpDisplay('));
  assert.ok(appJs.includes('entry.rafId !== null && entry.target === clampedTarget'));
});

test('SUMMON_CINEMATIC_SPECS defines distinct multi-beat specs for RITUAL, FUSION, SYNCHRO, XYZ, and TRIBUTE', async () => {
  const { SUMMON_CINEMATIC_SPECS, playSummonCinematic } = await import('../public/js/summonCinematics.js');
  assert.equal(typeof playSummonCinematic, 'function');
  assert.ok(SUMMON_CINEMATIC_SPECS && typeof SUMMON_CINEMATIC_SPECS === 'object');

  const types = ['RITUAL', 'FUSION', 'SYNCHRO', 'XYZ', 'TRIBUTE'];
  const stageEffects = new Set();
  const accents = new Set();
  for (const kind of types) {
    const spec = SUMMON_CINEMATIC_SPECS[kind];
    assert.ok(spec, `Missing SUMMON_CINEMATIC_SPECS.${kind}`);
    assert.ok(Number.isFinite(spec.durationMs) && spec.durationMs > 0, `${kind}.durationMs must be positive`);
    assert.ok(Number.isFinite(spec.slamDelayMs) && spec.slamDelayMs > 0, `${kind}.slamDelayMs must be positive`);
    assert.ok(typeof spec.accent === 'string' && spec.accent.trim().length > 0, `${kind}.accent required`);
    assert.ok(typeof spec.secondary === 'string' && spec.secondary.trim().length > 0, `${kind}.secondary required`);
    assert.ok(typeof spec.stageEffect === 'string' && spec.stageEffect.trim().length > 0, `${kind}.stageEffect required`);
    stageEffects.add(spec.stageEffect);
    accents.add(spec.accent);
  }
  assert.equal(stageEffects.size, 5, 'Each summon type must have a distinct stageEffect');
  assert.equal(accents.size, 5, 'Each summon type must have a distinct accent');
});

test('playSummonCinematic spawns multi-beat VFX within PC/Mobile caps, handles reduced-motion, and ignores NaN coords', async () => {
  const { playSummonCinematic } = await import('../public/js/summonCinematics.js');
  const types = ['RITUAL', 'FUSION', 'SYNCHRO', 'XYZ', 'TRIBUTE'];

  // PC (1440): <= 260 active particles, effects > 0, _tick() safe
  withMockBrowser({ width: 1440, reducedMotion: false }, () => {
    for (const kind of types) {
      vfx3d.clearVfx3d();
      const handle = playSummonCinematic(kind, {
        cx: 640,
        cy: 420,
        materialPoints: [{ x: 320, y: 520 }, { x: 480, y: 520 }],
        isBoss: true,
        vfx3d
      });
      assert.ok(vfx3d.effects.length > 0, `PC ${kind} must spawn vfx3d effects`);
      const activePc = vfx3d.particles.filter((p) => p.active).length;
      assert.ok(activePc <= 260, `PC ${kind} active particles (${activePc}) must not exceed 260`);
      assert.doesNotThrow(() => vfx3d._tick(performance.now() + 16));
      if (typeof handle === 'function') handle();
      else if (handle && typeof handle.cancel === 'function') handle.cancel();
    }

    // NaN coordinates must be safely ignored
    vfx3d.clearVfx3d();
    playSummonCinematic('FUSION', { cx: NaN, cy: 420, materialPoints: [], vfx3d });
    playSummonCinematic('XYZ', { cx: 640, cy: Infinity, materialPoints: [], vfx3d });
    assert.equal(vfx3d.effects.length, 0, 'NaN/Infinity coordinates must not spawn cinematic effects');
  });

  // Mobile (390): <= 120 active particles, effects > 0, _tick() safe
  withMockBrowser({ width: 390, reducedMotion: false }, () => {
    vfx3d.width = 390;
    vfx3d.height = 844;
    for (const kind of types) {
      vfx3d.clearVfx3d();
      const handle = playSummonCinematic(kind, {
        cx: 195,
        cy: 420,
        materialPoints: [{ x: 90, y: 520 }, { x: 300, y: 520 }],
        isBoss: true,
        vfx3d
      });
      assert.ok(vfx3d.effects.length > 0, `Mobile ${kind} must spawn vfx3d effects`);
      const activeMobile = vfx3d.particles.filter((p) => p.active).length;
      assert.ok(activeMobile <= 120, `Mobile ${kind} active particles (${activeMobile}) must not exceed 120`);
      assert.doesNotThrow(() => vfx3d._tick(performance.now() + 16));
      if (typeof handle === 'function') handle();
      else if (handle && typeof handle.cancel === 'function') handle.cancel();
    }
  });

  // prefers-reduced-motion: reduce spawns 0 effects or particles
  withMockBrowser({ width: 1440, reducedMotion: true }, () => {
    for (const kind of types) {
      vfx3d.clearVfx3d();
      const handle = playSummonCinematic(kind, {
        cx: 640,
        cy: 420,
        materialPoints: [{ x: 320, y: 520 }],
        isBoss: true,
        vfx3d
      });
      assert.equal(vfx3d.getActiveVfxCount(), 0, `Reduced-motion ${kind} must spawn 0 effects/particles`);
      if (typeof handle === 'function') handle();
      else if (handle && typeof handle.cancel === 'function') handle.cancel();
    }
  });
});

test('cardAnimations.js integrates playSummonCinematic while preserving Test 19a and Test 20 invariants', () => {
  const animJs = fs.readFileSync('public/js/cardAnimations.js', 'utf8');
  assert.match(animJs, /import\s*\{[^}]*\bplaySummonCinematic\b[^}]*\}\s*from\s*['"]\.\/summonCinematics\.js['"]/);
  assert.ok(animJs.includes('const opp = newState.players[oppIdx];'), 'Test 19a invariant must be preserved');
  assert.ok(animJs.includes('const TURN_BANNER_DURATION_MS = 1500;'), 'Test 20 invariant must be preserved');
});

test('cardAnimations.js anchors field VFX to zone slot, pre-consumes arrival MOVEs, and dispatches Tribute Summon cinematic', () => {
  const animJs = fs.readFileSync('public/js/cardAnimations.js', 'utf8');
  const resolveStart = animJs.indexOf('function resolveLiveRect(');
  const resolveEnd = animJs.indexOf('function animateElementFlight(');
  assert.ok(resolveStart >= 0 && resolveEnd > resolveStart);
  const resolveBody = animJs.slice(resolveStart, resolveEnd);
  const slotIdx = resolveBody.indexOf('resolveZoneSlotEl(');
  const cardIdx = resolveBody.indexOf('resolveLiveCardEl(');
  assert.ok(slotIdx > 0 && cardIdx > slotIdx, 'resolveLiveRect must prefer resolveZoneSlotEl for field zones before resolveLiveCardEl');

  assert.ok(animJs.includes('summonOriginMap'), 'playEventDrivenAnimations must pre-consume arrival MOVEs into summonOriginMap');
  assert.ok(animJs.includes('spawnTributeSummonVfx'), 'cardAnimations.js must define and dispatch spawnTributeSummonVfx');
  assert.match(animJs, /mats\.length > 0 && ev\.summonKind === 'NORMAL'[\s\S]*?spawnTributeSummonVfx\(/);
});

test('audioEngine.playSummon handles RITUAL, FUSION, SYNCHRO, XYZ, TRIBUTE cleanly and respects mobile voice budget discipline', () => {
  const types = ['RITUAL', 'FUSION', 'SYNCHRO', 'XYZ', 'TRIBUTE'];

  withMockBrowser({ width: 390 }, () => {
    assert.equal(sfx.maxVoices, 10, 'Mobile voice budget must remain 10');

    // Safe no-throw when AudioContext is unavailable in Node
    for (const kind of types) {
      assert.doesNotThrow(() => sfx.playSummon(kind, 195, true));
    }

    // Voice budget discipline on mobile with mocked AudioContext
    const prevEnsureCtx = sfx.ensureCtx;
    const prevTrackVoice = sfx._trackVoice;
    const prevNoiseBuffer = sfx.noiseBuffer;
    const prevSfxBus = sfx.sfxBus;
    const prevMuted = sfx.sfxMuted;
    const prevActive = sfx.activeVoices;

    const makeParam = () => ({ setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} });
    const mockAudioCtx = {
      currentTime: 0,
      createOscillator: () => ({ type: 'sine', frequency: makeParam(), connect() {}, start() {}, stop() {} }),
      createGain: () => ({ gain: makeParam(), connect() {} }),
      createBiquadFilter: () => ({ type: 'lowpass', frequency: makeParam(), Q: makeParam(), connect() {} }),
      createBufferSource: () => ({ buffer: null, connect() {}, start() {} }),
      createStereoPanner: () => ({ pan: makeParam(), connect() {} })
    };

    try {
      sfx.sfxMuted = false;
      sfx.noiseBuffer = {};
      sfx.sfxBus = {};
      sfx.ensureCtx = () => mockAudioCtx;
      sfx._trackVoice = () => {
        sfx.activeVoices++;
      };

      for (const kind of types) {
        sfx.activeVoices = 0;
        sfx.playSummon(kind, 195, true);
        assert.ok(
          sfx.activeVoices <= sfx.maxVoices,
          `Mobile ${kind} boss playSummon spawned ${sfx.activeVoices} voices, exceeding mobile budget ${sfx.maxVoices}`
        );
      }
      sfx.activeVoices = 0;
      assert.equal(sfx.play('summon.tribute', { xOrRect: 195, isBoss: true }), true);
      assert.ok(sfx.activeVoices <= sfx.maxVoices, 'summon.tribute router must respect mobile voice budget');
    } finally {
      sfx.ensureCtx = prevEnsureCtx;
      sfx._trackVoice = prevTrackVoice;
      sfx.noiseBuffer = prevNoiseBuffer;
      sfx.sfxBus = prevSfxBus;
      sfx.sfxMuted = prevMuted;
      sfx.activeVoices = prevActive;
    }
  });
});
