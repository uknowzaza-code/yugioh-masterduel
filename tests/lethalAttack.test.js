import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  computeBattleDamagePreview,
  evaluateAttackLethality,
  analyzeBoardLethalAttacks,
  isBattleEventLethal
} from '../public/js/lethalAttack.js';
import { vfx3d } from '../public/js/vfx3dCanvas.js';
import { sfx } from '../public/js/audioEngine.js';
import { I18N_STRINGS } from '../public/js/i18n.js';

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

test('computeBattleDamagePreview handles direct, ATK, DEF, piercing, and hidden face-down monsters accurately', () => {
  const blueEyes = { instanceId: 'a1', currentAtk: 3000, position: 'ATK' };
  const piercer = { instanceId: 'a2', currentAtk: 2500, position: 'ATK', piercing: true };

  assert.deepEqual(computeBattleDamagePreview(blueEyes, null, true), {
    expectedDamage: 3000,
    selfDamage: 0,
    outcome: 'DIRECT',
    isKnown: true
  });

  assert.deepEqual(
    computeBattleDamagePreview(blueEyes, { instanceId: 't1', currentAtk: 1800, position: 'ATK' }),
    { expectedDamage: 1200, selfDamage: 0, outcome: 'DESTROY_ATK', isKnown: true }
  );

  assert.deepEqual(
    computeBattleDamagePreview(blueEyes, { instanceId: 't2', currentAtk: 3000, position: 'ATK' }),
    { expectedDamage: 0, selfDamage: 0, outcome: 'CRASH', isKnown: true }
  );

  assert.deepEqual(
    computeBattleDamagePreview(blueEyes, { instanceId: 't3', currentAtk: 3500, position: 'ATK' }),
    { expectedDamage: 0, selfDamage: 500, outcome: 'SELF_DAMAGE', isKnown: true }
  );

  assert.deepEqual(
    computeBattleDamagePreview(blueEyes, { instanceId: 't4', currentDef: 1200, position: 'DEF' }),
    { expectedDamage: 0, selfDamage: 0, outcome: 'DESTROY_DEF', isKnown: true }
  );

  assert.deepEqual(
    computeBattleDamagePreview(piercer, { instanceId: 't5', currentDef: 1200, position: 'DEF' }),
    { expectedDamage: 1300, selfDamage: 0, outcome: 'PIERCE_DEF', isKnown: true }
  );

  assert.deepEqual(
    computeBattleDamagePreview(blueEyes, { instanceId: 't6', currentDef: 500, position: 'SET_DEF', isFaceDown: true }),
    { expectedDamage: 0, selfDamage: 0, outcome: 'UNKNOWN_SET', isKnown: false }
  );
});

test('evaluateAttackLethality handles exact lethal, overkill, 1 LP short, 0 LP, and self-lethal', () => {
  const atk = { instanceId: 'a1', currentAtk: 2500, position: 'ATK' };
  const target = { instanceId: 't1', currentAtk: 1500, position: 'ATK' };

  const exact = evaluateAttackLethality(atk, target, 1000);
  assert.equal(exact.isLethal, true);
  assert.equal(exact.overkill, 0);
  assert.equal(exact.remainingLp, 0);

  const overkill = evaluateAttackLethality(atk, null, 2000, { isDirect: true });
  assert.equal(overkill.isLethal, true);
  assert.equal(overkill.overkill, 500);

  const short = evaluateAttackLethality(atk, target, 1001);
  assert.equal(short.isLethal, false);
  assert.equal(short.remainingLp, 1);

  const zeroLp = evaluateAttackLethality(atk, null, 0, { isDirect: true });
  assert.equal(zeroLp.isLethal, false);

  const bigTarget = { instanceId: 't2', currentAtk: 4000, position: 'ATK' };
  const selfLethal = evaluateAttackLethality(atk, bigTarget, 8000, { attackerLp: 1500 });
  assert.equal(selfLethal.isLethal, false);
  assert.equal(selfLethal.isSelfLethal, true);
  assert.equal(selfLethal.selfDamage, 1500);
});

test('analyzeBoardLethalAttacks works for YGOProEngine array targets, DuelEngine object targets, and opp BP self-danger', () => {
  const state = {
    winner: null,
    phase: 'BP',
    turnPlayer: 0,
    players: [
      {
        lp: 4000,
        mmz: [{ instanceId: 'p0_m0', currentAtk: 3000, position: 'ATK' }, null, null, null, null],
        emz: null,
        emzSlots: []
      },
      {
        lp: 1200,
        mmz: [{ instanceId: 'p1_m0', currentAtk: 1800, position: 'ATK' }, null, null, null, null],
        emz: null,
        emzSlots: []
      }
    ]
  };

  // YGOProEngine array format
  const ygoLegal = {
    attackTargets: {
      p0_m0: [{ instanceId: 'p1_m0', ocgIndex: 0, label: 'Target' }]
    }
  };
  const ygoRes = analyzeBoardLethalAttacks(state, ygoLegal, 0);
  assert.equal(ygoRes.lethalAttackers.has('p0_m0'), true);
  assert.equal(ygoRes.anyLethalTargetIds.has('p1_m0'), true);
  assert.equal(ygoRes.hasAnySingleHitLethal, true);
  assert.equal(ygoRes.selfLethalDanger, false);

  // DuelEngine object format with direct attack
  state.players[1].mmz[0] = null;
  state.players[1].lp = 2800;
  const duelLegal = {
    attackTargets: {
      p0_m0: { canDirectAttack: true, targets: [] }
    }
  };
  const duelRes = analyzeBoardLethalAttacks(state, duelLegal, 0);
  assert.equal(duelRes.hasDirectLethal, true);
  assert.equal(duelRes.lethalTargetsByAttacker.get('p0_m0')?.directLethal, true);

  // Opponent Battle Phase lethal danger
  const oppTurnState = {
    winner: null,
    phase: 'BP',
    turnPlayer: 1,
    players: [
      { lp: 2000, mmz: [], emz: null, emzSlots: [] },
      { lp: 8000, mmz: [{ instanceId: 'p1_m0', currentAtk: 2500, position: 'ATK' }], emz: null, emzSlots: [] }
    ]
  };
  const dangerRes = analyzeBoardLethalAttacks(oppTurnState, { attackTargets: {} }, 0);
  assert.equal(dangerRes.selfLethalDanger, true);
});

test('isBattleEventLethal detects fresh lethal, post-chain lethal, non-lethal, and ignores surrender', () => {
  const prev = { lastBattleSeq: 2, lastBattleDamage: 0, selfLp: 8000, oppLp: 2500, winner: null };
  const newState = { players: [{ lp: 8000 }, { lp: 0 }], winner: 0, winReason: 'LP 0' };

  const fresh = isBattleEventLethal(
    { seq: 3, attackerPlayerIndex: 0, directAttack: true, damage: 3000 },
    prev,
    newState,
    0
  );
  assert.equal(fresh.isLethal, true);
  assert.equal(fresh.isFreshBattle, true);
  assert.equal(fresh.isVictoryForMe, true);
  assert.equal(fresh.damage, 3000);

  // Post-chain lethal: seq already incremented during attack declaration, damage arrives in next snapshot
  const postChain = isBattleEventLethal(
    { seq: 2, attackerPlayerIndex: 0, directAttack: true, damage: 2500 },
    prev,
    newState,
    0
  );
  assert.equal(postChain.isLethal, true);
  assert.equal(postChain.isPostChainLethal, true);

  // Surrender must not trigger lethal attack animation
  const surrender = isBattleEventLethal(
    { seq: 3, attackerPlayerIndex: 0, directAttack: true, damage: 3000 },
    prev,
    { ...newState, winReason: 'surrender' },
    0
  );
  assert.equal(surrender.isLethal, false);

  // Non-lethal hit
  const nonLethal = isBattleEventLethal(
    { seq: 3, attackerPlayerIndex: 0, directAttack: true, damage: 1500 },
    prev,
    { players: [{ lp: 8000 }, { lp: 1000 }], winner: null },
    0
  );
  assert.equal(nonLethal.isLethal, false);
});

test('vfx3d.playLethalAttack3d respects PC/Mobile particle caps, reduced-motion, NaN guards, and ticks safely', () => {
  withMockBrowser({ width: 1440, reducedMotion: false }, () => {
    vfx3d.clearVfx3d();
    vfx3d.playLethalAttack3d(400, 600, 720, 180, { isDirect: true, isVictory: true });
    assert.ok(vfx3d.effects.some((e) => e.type === 'lethalFinisherStage'));
    const activePc = vfx3d.particles.filter((p) => p.active).length;
    assert.ok(activePc > 0 && activePc <= 260, `PC active particles ${activePc} must be <= 260`);
    assert.doesNotThrow(() => vfx3d._tick(performance.now() + 16));

    const beforeNan = vfx3d.effects.length;
    vfx3d.playLethalAttack3d(NaN, 600, 720, 180);
    vfx3d.playLethalAttack3d(400, 600, Infinity, 180);
    assert.equal(vfx3d.effects.length, beforeNan);
  });

  withMockBrowser({ width: 390, reducedMotion: false }, () => {
    vfx3d.clearVfx3d();
    vfx3d.width = 390;
    vfx3d.height = 844;
    vfx3d.playLethalAttack3d(195, 620, 195, 140, { isDirect: true, isVictory: true });
    const activeMobile = vfx3d.particles.filter((p) => p.active).length;
    assert.ok(activeMobile <= 120, `Mobile active particles ${activeMobile} must be <= 120`);
    assert.doesNotThrow(() => vfx3d._tick(performance.now() + 16));
  });

  withMockBrowser({ width: 1440, reducedMotion: true }, () => {
    vfx3d.clearVfx3d();
    vfx3d.playLethalAttack3d(400, 600, 720, 180, { isDirect: true, isVictory: true });
    assert.equal(vfx3d.getActiveVfxCount(), 0);
  });
});

test('sfx lethal warning & finisher respect mobile voice cap (<= 10) and named router cues', () => {
  withMockBrowser({ width: 390 }, () => {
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
      sfx._trackVoice = () => { sfx.activeVoices++; };

      sfx.activeVoices = 0;
      assert.equal(sfx.play('battle.lethal_warning', { xRatio: 0.5 }), true);
      assert.ok(sfx.activeVoices <= sfx.maxVoices);

      sfx.activeVoices = 0;
      assert.equal(sfx.play('battle.lethal_hit', { xRatio: 0.5, isVictory: true }), true);
      assert.ok(sfx.activeVoices <= sfx.maxVoices);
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

test('i18n, CSS, HTML, dragPlay.js, cardAnimations.js, and app.js preserve lethal & legacy contracts', () => {
  for (const key of [
    'lethalBadge',
    'lethalDangerBadge',
    'lethalDirectHint',
    'lethalAttackHint',
    'lethalWarningTitle',
    'lethalDangerTitle',
    'lethalFinisherBanner',
    'lethalStrikeBanner'
  ]) {
    assert.ok(I18N_STRINGS.th[key], `Missing th.${key}`);
    assert.ok(I18N_STRINGS.en[key], `Missing en.${key}`);
  }

  const css = fs.readFileSync('public/css/styles.css', 'utf8');
  const html = fs.readFileSync('public/index.html', 'utf8');
  const dragJs = fs.readFileSync('public/js/dragPlay.js', 'utf8');
  const animJs = fs.readFileSync('public/js/cardAnimations.js', 'utf8');
  const appJs = fs.readFileSync('public/js/app.js', 'utf8');

  assert.equal(/backdrop-filter\s*:/i.test(css), false);
  assert.equal(/transition\s*:\s*all\b/i.test(css), false);
  assert.ok(css.includes('.duel-card.lethal-attack-ready'));
  assert.ok(css.includes('.vfx-lethal-cutin'));
  assert.ok(html.includes('id="opp-lethal-indicator"'));
  assert.ok(html.includes('id="self-lethal-indicator"'));
  assert.ok(dragJs.includes('drop-target-lethal'));
  assert.ok(dragJs.includes('duel-lethal-warning-pill'));
  assert.ok(animJs.includes('spawnLethalAttackVfx'));
  assert.ok(animJs.includes('spawnBattleSlashVfx(targetRect, battle.directAttack, battle.damage)'));
  assert.ok(appJs.includes('analyzeBoardLethalAttacks'));
  assert.ok(appJs.includes('pendingResultDialogTimer'));
});
