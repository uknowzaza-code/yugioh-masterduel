import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  BOSS_CUTIN_MODES,
  normalizeBossCutInMode,
  getBossCutInMode,
  setBossCutInMode,
  cycleBossCutInMode,
  resetBossCutInDuelState,
  addDeckAceKeys,
  isDeckAceCard,
  isBossCutInEligible,
  shouldTriggerBossCutIn,
  markBossCutInSeen,
  getBossCutInTheme,
  normalizeCardIdentityKey
} from '../public/js/bossCutIn.js';
import { vfx3d } from '../public/js/vfx3dCanvas.js';
import { sfx } from '../public/js/audioEngine.js';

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

test('Boss Cut-In mode normalization, cycling, and frequency gating work as designed', () => {
  assert.deepEqual([...BOSS_CUTIN_MODES], ['once', 'always', 'off']);
  assert.equal(normalizeBossCutInMode('ONCE'), 'once');
  assert.equal(normalizeBossCutInMode('always'), 'always');
  assert.equal(normalizeBossCutInMode('off'), 'off');
  assert.equal(normalizeBossCutInMode('invalid'), 'once');

  setBossCutInMode('once');
  assert.equal(getBossCutInMode(), 'once');
  assert.equal(cycleBossCutInMode(), 'always');
  assert.equal(cycleBossCutInMode(), 'off');
  assert.equal(cycleBossCutInMode(), 'once');

  const baronne = {
    id: 'mdm_84815190',
    passcode: 84815190,
    kind: 'MONSTER',
    frame: 'SYNCHRO',
    level: 10,
    atk: 3000,
    def: 2400,
    name: 'Baronne de Fleur'
  };

  resetBossCutInDuelState([]);
  assert.equal(shouldTriggerBossCutIn(baronne, { mode: 'once' }), true);
  markBossCutInSeen(baronne);
  assert.equal(shouldTriggerBossCutIn(baronne, { mode: 'once' }), false, 'Same boss should not repeat in once mode');
  assert.equal(shouldTriggerBossCutIn(baronne, { mode: 'always' }), true, 'Same boss should repeat in always mode');
  assert.equal(shouldTriggerBossCutIn(baronne, { mode: 'off' }), false, 'No boss should trigger in off mode');
  assert.equal(shouldTriggerBossCutIn(baronne, { mode: 'off', forcePreview: true }), true, 'Preview bypasses off mode');

  // Resetting duel state allows boss to trigger again
  resetBossCutInDuelState([]);
  assert.equal(shouldTriggerBossCutIn(baronne, { mode: 'once' }), true);
});

test('Deck Ace monsters become eligible for Boss Cut-In while non-monsters & tokens stay excluded', () => {
  const darkMagician = {
    id: 'ocg_46986414',
    passcode: 46986414,
    kind: 'MONSTER',
    frame: 'NORMAL',
    level: 7,
    atk: 2500,
    def: 2100,
    name: 'Dark Magician'
  };
  const kagari = {
    id: 'mdm_63288573',
    passcode: 63288573,
    kind: 'MONSTER',
    frame: 'LINK',
    linkRating: 1,
    atk: 1500,
    name: 'Sky Striker Ace - Kagari'
  };
  const spellCard = {
    id: 'mdm_14558127_spell',
    passcode: 12345678,
    kind: 'SPELL',
    frame: 'SPELL',
    name: 'Sky Striker Mobilize - Engage!'
  };
  const tokenCard = {
    id: 'token_999',
    passcode: 99999999,
    kind: 'MONSTER',
    frame: 'TOKEN',
    level: 11,
    atk: 5000,
    name: 'Primal Being Token'
  };

  resetBossCutInDuelState([]);
  assert.equal(isBossCutInEligible(darkMagician), false, 'Non-boss without Ace designation is not eligible');
  assert.equal(isBossCutInEligible(kagari), false);

  addDeckAceKeys(['ocg_46986414', 63288573, 12345678, 99999999]);
  assert.equal(normalizeCardIdentityKey('ocg_46986414'), '46986414');
  assert.equal(isDeckAceCard(darkMagician), true);
  assert.equal(isBossCutInEligible(darkMagician), true, 'Designated Deck Ace monster triggers Boss Cut-In');
  assert.equal(isBossCutInEligible(kagari), true, 'Link-1 Deck Ace monster triggers Boss Cut-In');
  assert.equal(isBossCutInEligible(spellCard), false, 'Spells must never trigger Boss Cut-In even if deck cover');
  assert.equal(isBossCutInEligible(tokenCard), false, 'Tokens must never trigger Boss Cut-In');
});

test('Boss Cut-In themes map all summon frames without prohibited colors and vfx3d/audio stay within caps', () => {
  const frames = ['FUSION', 'SYNCHRO', 'XYZ', 'LINK', 'RITUAL', 'TRIBUTE', 'EFFECT'];
  for (const frame of frames) {
    const theme = getBossCutInTheme({ kind: 'MONSTER', frame }, frame === 'TRIBUTE' ? 'TRIBUTE SUMMON' : '');
    assert.ok(theme.accent && theme.secondary && theme.label, `Theme for ${frame} must be populated`);
    assert.notEqual(theme.accent.toLowerCase(), '#8b5cf6');
    assert.notEqual(theme.secondary.toLowerCase(), '#8b5cf6');
  }

  withMockBrowser({ width: 1440, reducedMotion: false }, () => {
    vfx3d.clearVfx3d();
    vfx3d.playBossCutInStage3d('#38bdf8', '#0284c7', 720, 420);
    assert.ok(vfx3d.effects.some((e) => e.type === 'bossCutInStage'));
    assert.ok(vfx3d.particles.filter((p) => p.active).length <= 260);
    assert.doesNotThrow(() => vfx3d._tick(performance.now() + 16));
    assert.equal(sfx.play('boss.cutin', { frame: 'LINK', xRatio: 0.5 }), true);
  });

  withMockBrowser({ width: 390, reducedMotion: false }, () => {
    vfx3d.clearVfx3d();
    vfx3d.width = 390;
    vfx3d.height = 844;
    vfx3d.playBossCutInStage3d('#fbbf24', '#d97706', 195, 400);
    assert.ok(vfx3d.particles.filter((p) => p.active).length <= 120, 'Mobile boss burst stays within 120 particle cap');
    assert.doesNotThrow(() => vfx3d._tick(performance.now() + 16));
  });

  withMockBrowser({ width: 1440, reducedMotion: true }, () => {
    vfx3d.clearVfx3d();
    vfx3d.playBossCutInStage3d('#e879f9', '#c026d3', 720, 420);
    assert.equal(vfx3d.getActiveVfxCount(), 0, 'Reduced motion must spawn zero boss stage canvas effects');
  });
});

test('HTML, CSS, and JS integrate Full-Stage Boss Cut-In, Cut-In toggle, and Preview buttons cleanly', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  const css = fs.readFileSync('public/css/styles.css', 'utf8');
  const appJs = fs.readFileSync('public/js/app.js', 'utf8');
  const deckEditorJs = fs.readFileSync('public/js/deckEditor.js', 'utf8');

  assert.ok(html.includes('id="btn-toggle-cutin"') && html.includes('id="btn-menu-cutin"'));
  assert.ok(css.includes('.vfx-boss-stage-cutout') && css.includes('.vfx-boss-stage-plate'));
  assert.equal(/backdrop-filter\s*:/i.test(css), false, 'backdrop-filter must remain absent');
  assert.equal(/transition\s*:\s*all\b/i.test(css), false, 'transition: all must remain absent');
  assert.equal(/#8b5cf6/i.test(css), false, 'Prohibited #8b5cf6 must remain absent');
  assert.ok(appJs.includes('prepareDuelBossCutIns(') && appJs.includes('btn-preview-selected-cutin'));
  assert.ok(deckEditorJs.includes('de-insp-preview-cutin'));
});
