/**
 * @fileoverview Full-Stage Boss Monster Cut-In Engine (Master Duel x Legends of Runeterra Hybrid)
 *
 * Renders a non-blocking, high-craft full-stage cut-in burst whenever a Boss Monster
 * or active Deck Ace hits the field:
 * - Dimmed radial Sanctuary spotlight + diagonal frame-colored energy slash ribbon
 * - Oversized 512px transparent cutout monster bursting past the ribbon border
 * - Rotating ancient Sanctuary geometric seal + canvas speedlines & embers
 * - Forged-gold Sanctuary nameplate with live ATK/DEF or LINK badge
 * - Synchronized 3D camera zoom-punch & stereo Boss audio stinger
 * - Persisted player preference: 'once' (first summon per duel), 'always', or 'off'
 */

import { isBossMonster } from '../../src/constants/vfxClassifier.js';
import { getCardArtUrl } from './cardArt.js';
import { getCachedBossCutoutUrl, getBossCutoutArtDataUrl } from './cardCutout.js';
import { vfx3d } from './vfx3dCanvas.js';
import { sfx } from './audioEngine.js';
import { triggerBossCameraPunch } from './boardCamera.js';

export const BOSS_CUTIN_MODE_KEY = 'ygo_md_boss_cutin_mode';
export const BOSS_CUTIN_MODES = Object.freeze(['once', 'always', 'off']);
export const BOSS_CUTIN_DURATION_MS = 1680;

const FRAME_THEMES = Object.freeze({
  FUSION: Object.freeze({
    frame: 'FUSION',
    accent: '#e879f9',
    secondary: '#c026d3',
    deepBg: '#270b2f',
    ribbonTint: 'rgba(134, 25, 143, 0.42)',
    defaultLabel: 'FUSION SUMMON'
  }),
  SYNCHRO: Object.freeze({
    frame: 'SYNCHRO',
    accent: '#4ade80',
    secondary: '#16a34a',
    deepBg: '#082418',
    ribbonTint: 'rgba(22, 101, 52, 0.44)',
    defaultLabel: 'SYNCHRO SUMMON'
  }),
  XYZ: Object.freeze({
    frame: 'XYZ',
    accent: '#fbbf24',
    secondary: '#d97706',
    deepBg: '#211507',
    ribbonTint: 'rgba(146, 64, 14, 0.46)',
    defaultLabel: 'XYZ SUMMON'
  }),
  LINK: Object.freeze({
    frame: 'LINK',
    accent: '#38bdf8',
    secondary: '#0284c7',
    deepBg: '#071b30',
    ribbonTint: 'rgba(7, 89, 133, 0.46)',
    defaultLabel: 'LINK SUMMON'
  }),
  RITUAL: Object.freeze({
    frame: 'RITUAL',
    accent: '#60a5fa',
    secondary: '#2563eb',
    deepBg: '#0a1936',
    ribbonTint: 'rgba(30, 64, 175, 0.46)',
    defaultLabel: 'RITUAL SUMMON'
  }),
  TRIBUTE: Object.freeze({
    frame: 'TRIBUTE',
    accent: '#f59e0b',
    secondary: '#b45309',
    deepBg: '#241406',
    ribbonTint: 'rgba(120, 53, 15, 0.48)',
    defaultLabel: 'TRIBUTE SUMMON'
  }),
  MAIN: Object.freeze({
    frame: 'MAIN',
    accent: '#e6b95c',
    secondary: '#b8832c',
    deepBg: '#1d1409',
    ribbonTint: 'rgba(120, 82, 24, 0.46)',
    defaultLabel: 'ACE SUMMON'
  })
});

let cachedMode = null;
let lastBossCutInAt = 0;
let activeStageEl = null;
const duelSeenBossKeys = new Set();
const duelAceKeys = new Set();

function prefersReducedMotion() {
  return Boolean(
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function normalizeBossCutInMode(raw) {
  const value = String(raw || '').trim().toLowerCase();
  return BOSS_CUTIN_MODES.includes(value) ? value : 'once';
}

export function getBossCutInMode() {
  if (cachedMode) return cachedMode;
  try {
    if (typeof localStorage !== 'undefined') {
      cachedMode = normalizeBossCutInMode(localStorage.getItem(BOSS_CUTIN_MODE_KEY));
      return cachedMode;
    }
  } catch {
    // Ignore storage restrictions
  }
  cachedMode = 'once';
  return cachedMode;
}

export function setBossCutInMode(mode) {
  const next = normalizeBossCutInMode(mode);
  cachedMode = next;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(BOSS_CUTIN_MODE_KEY, next);
    }
  } catch {
    // Ignore storage restrictions
  }
  return next;
}

export function cycleBossCutInMode() {
  const current = getBossCutInMode();
  const idx = BOSS_CUTIN_MODES.indexOf(current);
  const next = BOSS_CUTIN_MODES[(idx + 1) % BOSS_CUTIN_MODES.length];
  return setBossCutInMode(next);
}

export function normalizeCardIdentityKey(cardOrKey) {
  if (cardOrKey === null || cardOrKey === undefined) return '';
  if (typeof cardOrKey === 'number') {
    return Number.isFinite(cardOrKey) && cardOrKey > 0 ? String(Math.trunc(cardOrKey)) : '';
  }
  if (typeof cardOrKey === 'string') {
    const trimmed = cardOrKey.trim();
    if (!trimmed) return '';
    const digitsMatch = trimmed.match(/(\d{4,10})$/);
    if (digitsMatch) return digitsMatch[1];
    return trimmed.toLowerCase();
  }
  if (typeof cardOrKey === 'object') {
    const pc = Number(cardOrKey.passcode || cardOrKey.code || 0);
    if (Number.isInteger(pc) && pc > 0) return String(pc);
    if (cardOrKey.id) return normalizeCardIdentityKey(String(cardOrKey.id));
    if (cardOrKey.name || cardOrKey.nameEn) {
      return String(cardOrKey.name || cardOrKey.nameEn).trim().toLowerCase();
    }
  }
  return '';
}

export function resetBossCutInDuelState(deckAceInputs = []) {
  duelSeenBossKeys.clear();
  duelAceKeys.clear();
  lastBossCutInAt = 0;
  addDeckAceKeys(deckAceInputs);
}

export function addDeckAceKeys(deckAceInputs = []) {
  if (!Array.isArray(deckAceInputs)) return;
  for (const item of deckAceInputs) {
    const key = normalizeCardIdentityKey(item);
    if (key) duelAceKeys.add(key);
  }
}

export function isDeckAceCard(cardMeta, aceSet = duelAceKeys) {
  if (!cardMeta || typeof cardMeta !== 'object') return false;
  if (cardMeta.kind && String(cardMeta.kind).toUpperCase() !== 'MONSTER') return false;
  const frame = String(cardMeta.frame || '').toUpperCase();
  if (frame === 'TOKEN') return false;
  const key = normalizeCardIdentityKey(cardMeta);
  if (!key) return false;
  if (aceSet instanceof Set) return aceSet.has(key);
  if (Array.isArray(aceSet)) {
    return aceSet.some((entry) => normalizeCardIdentityKey(entry) === key);
  }
  return false;
}

export function isBossCutInEligible(cardMeta, aceSet = duelAceKeys) {
  if (!cardMeta || typeof cardMeta !== 'object') return false;
  if (cardMeta.kind && String(cardMeta.kind).toUpperCase() !== 'MONSTER') return false;
  const frame = String(cardMeta.frame || '').toUpperCase();
  if (frame === 'TOKEN') return false;
  return isBossMonster(cardMeta) || isDeckAceCard(cardMeta, aceSet);
}

export function shouldTriggerBossCutIn(cardMeta, opts = {}) {
  if (!cardMeta || typeof cardMeta !== 'object') return false;
  if (cardMeta.kind && String(cardMeta.kind).toUpperCase() !== 'MONSTER') return false;
  const frame = String(cardMeta.frame || '').toUpperCase();
  if (frame === 'TOKEN') return false;

  if (opts.forcePreview) return true;

  const mode = normalizeBossCutInMode(opts.mode ?? getBossCutInMode());
  if (mode === 'off') return false;

  const aceSet = opts.deckAceKeys ?? duelAceKeys;
  if (!isBossCutInEligible(cardMeta, aceSet)) return false;

  if (mode === 'once') {
    const seen = opts.seenKeys ?? duelSeenBossKeys;
    const key = normalizeCardIdentityKey(cardMeta);
    if (key && seen.has(key)) return false;
  }
  return true;
}

export function markBossCutInSeen(cardMeta, seenSet = duelSeenBossKeys) {
  const key = normalizeCardIdentityKey(cardMeta);
  if (key && seenSet instanceof Set) {
    seenSet.add(key);
  }
  return key;
}

export function getBossCutInTheme(cardMeta, summonLabel = '') {
  const frame = String(cardMeta?.frame || '').toUpperCase();
  const normLabel = String(summonLabel || '').trim().toUpperCase();
  if (FRAME_THEMES[frame]) {
    return {
      ...FRAME_THEMES[frame],
      label: normLabel || FRAME_THEMES[frame].defaultLabel
    };
  }
  if (normLabel.includes('TRIBUTE')) {
    return {
      ...FRAME_THEMES.TRIBUTE,
      label: normLabel
    };
  }
  return {
    ...FRAME_THEMES.MAIN,
    label: normLabel || FRAME_THEMES.MAIN.defaultLabel
  };
}

function buildStatBadgeText(cardMeta) {
  const atkVal = cardMeta?.atk !== undefined && cardMeta?.atk !== null && cardMeta.atk >= 0
    ? String(cardMeta.atk)
    : '?';
  const frame = String(cardMeta?.frame || '').toUpperCase();
  if (frame === 'LINK') {
    return {
      primary: `ATK ${atkVal}`,
      secondary: `LINK-${cardMeta.linkRating || '?'}`
    };
  }
  const defVal = cardMeta?.def !== undefined && cardMeta?.def !== null && cardMeta.def >= 0
    ? String(cardMeta.def)
    : '?';
  return {
    primary: `ATK ${atkVal}`,
    secondary: `DEF ${defVal}`
  };
}

function buildLevelRankText(cardMeta) {
  const frame = String(cardMeta?.frame || '').toUpperCase();
  if (frame === 'LINK') return `LINK-${cardMeta.linkRating || '?'}`;
  if (frame === 'XYZ') return `RANK ${cardMeta.rank || cardMeta.level || '?'}`;
  if (cardMeta?.level) return `LV ${cardMeta.level}`;
  return frame || 'MONSTER';
}

function getBossVfxHost(forcePreview = false) {
  if (forcePreview && typeof document !== 'undefined') {
    const openDialogs = document.querySelectorAll?.('dialog[open]');
    if (openDialogs && openDialogs.length > 0) {
      return openDialogs[openDialogs.length - 1];
    }
  }
  return getBossVfxLayer();
}

function getBossVfxLayer() {
  let layer = document.getElementById('duel-vfx-layer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'duel-vfx-layer';
    layer.className = 'duel-vfx-layer';
    layer.setAttribute('aria-hidden', 'true');
    document.body.appendChild(layer);
  }
  return layer;
}

export function clearActiveBossCutIn() {
  if (!activeStageEl) return;
  try {
    activeStageEl.getAnimations?.().forEach((a) => a.cancel());
  } catch {
    // ignore cancel errors
  }
  activeStageEl.remove();
  activeStageEl = null;
}

/**
 * Launch the Full-Stage Master Duel x Legends of Runeterra Boss Cut-In Burst.
 * Non-blocking (`pointer-events: none`), respects `prefers-reduced-motion` and mode toggle.
 * @param {object} cardMeta
 * @param {{
 *   summonLabel?: string,
 *   accentColor?: string,
 *   delay?: number,
 *   targetRect?: DOMRect|null,
 *   playAudio?: boolean,
 *   cameraPunch?: boolean,
 *   forcePreview?: boolean,
 *   isDeckAce?: boolean,
 *   scheduleTimer?: (fn: Function, ms: number) => any
 * }} [opts]
 * @returns {boolean}
 */
export function launchBossCutInStage(cardMeta, opts = {}) {
  if (typeof document === 'undefined' || !cardMeta) return false;
  if (prefersReducedMotion()) return false;

  const forcePreview = Boolean(opts.forcePreview);
  if (!shouldTriggerBossCutIn(cardMeta, { forcePreview })) {
    return false;
  }

  const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (!forcePreview && now - lastBossCutInAt < 900) {
    return false;
  }
  lastBossCutInAt = now;

  if (!forcePreview) {
    markBossCutInSeen(cardMeta);
  }

  const theme = getBossCutInTheme(cardMeta, opts.summonLabel);
  const accent = opts.accentColor || theme.accent;
  const secondary = theme.secondary;
  const delay = Math.max(0, Number(opts.delay) || 0);
  const durationMs = BOSS_CUTIN_DURATION_MS;
  const targetRect = opts.targetRect || null;
  const playAudio = opts.playAudio !== false;
  const cameraPunch = opts.cameraPunch !== false && !forcePreview;
  const isAceHighlight = Boolean(opts.isDeckAce) || (!isBossMonster(cardMeta) && isDeckAceCard(cardMeta));
  const stats = buildStatBadgeText(cardMeta);
  const rankBadge = buildLevelRankText(cardMeta);
  const cardName = cardMeta.name || cardMeta.nameEn || 'Boss Monster';
  const fallbackArtUrl = getCardArtUrl(cardMeta);
  const cachedCutoutUrl = getCachedBossCutoutUrl(cardMeta);

  const runBurst = () => {
    clearActiveBossCutIn();

    const stage = document.createElement('div');
    stage.className = 'vfx-boss-stage';
    stage.dataset.bossFrame = theme.frame.toLowerCase();
    stage.style.setProperty('--cutin-accent', accent);
    stage.style.setProperty('--cutin-secondary', secondary);
    stage.style.setProperty('--cutin-deep', theme.deepBg);
    stage.style.setProperty('--cutin-ribbon-tint', theme.ribbonTint);

    const crestPill = isAceHighlight ? 'DECK ACE' : rankBadge;

    stage.innerHTML = `
      <div class="vfx-boss-stage-spotlight" aria-hidden="true"></div>
      <div class="vfx-boss-stage-ribbon" aria-hidden="true">
        <div class="vfx-boss-stage-rail vfx-boss-stage-rail-top"></div>
        <div class="vfx-boss-stage-energy"></div>
        <div class="vfx-boss-cutin-sheen vfx-boss-stage-sheen"></div>
        <div class="vfx-boss-stage-rail vfx-boss-stage-rail-bottom"></div>
      </div>
      <div class="vfx-boss-stage-center">
        <div class="vfx-boss-stage-figure-wrap">
          <div class="vfx-boss-stage-aura" aria-hidden="true"></div>
          <img class="vfx-boss-stage-cutout${cachedCutoutUrl ? ' is-cutout-ready' : ' is-art-fallback'}" alt="" decoding="async" />
        </div>
        <div class="vfx-boss-stage-plate">
          <div class="vfx-boss-stage-plate-top">
            <span class="vfx-boss-stage-tag"></span>
            <span class="vfx-boss-stage-rank"></span>
          </div>
          <strong class="vfx-boss-stage-name"></strong>
          <div class="vfx-boss-stage-stats">
            <span class="vfx-boss-stage-stat-pill"></span>
            <span class="vfx-boss-stage-stat-sep" aria-hidden="true">/</span>
            <span class="vfx-boss-stage-stat-pill"></span>
          </div>
        </div>
      </div>
    `;

    const tagEl = stage.querySelector('.vfx-boss-stage-tag');
    const rankEl = stage.querySelector('.vfx-boss-stage-rank');
    const nameEl = stage.querySelector('.vfx-boss-stage-name');
    const statPills = stage.querySelectorAll('.vfx-boss-stage-stat-pill');
    const imgEl = stage.querySelector('.vfx-boss-stage-cutout');

    if (tagEl) tagEl.textContent = theme.label;
    if (rankEl) rankEl.textContent = crestPill;
    if (nameEl) nameEl.textContent = cardName;
    if (statPills[0]) statPills[0].textContent = stats.primary;
    if (statPills[1]) statPills[1].textContent = stats.secondary;
    if (imgEl) {
      imgEl.src = cachedCutoutUrl || fallbackArtUrl;
      if (!cachedCutoutUrl) {
        getBossCutoutArtDataUrl(cardMeta, fallbackArtUrl).then((cutoutUrl) => {
          if (cutoutUrl && stage.isConnected && imgEl.isConnected && cutoutUrl.startsWith('data:image/png')) {
            imgEl.src = cutoutUrl;
            imgEl.classList.remove('is-art-fallback');
            imgEl.classList.add('is-cutout-ready');
          }
        }).catch(() => {});
      }
    }

    const host = getBossVfxHost(forcePreview);
    host.appendChild(stage);
    activeStageEl = stage;

    // Trigger synchronized 3D canvas stage speedlines + embers
    const vw = typeof window !== 'undefined' ? (window.innerWidth || 1280) : 1280;
    const vh = typeof window !== 'undefined' ? (window.innerHeight || 720) : 720;
    vfx3d.playBossCutInStage3d(accent, secondary, vw * 0.5, vh * 0.45);

    // Trigger synchronized 3D board camera zoom-punch toward summoned slot
    if (cameraPunch) {
      triggerBossCameraPunch(targetRect, { durationMs: 1180 });
    }

    // Trigger dedicated Boss Cut-In stinger audio if not already played by summon ritual
    if (playAudio) {
      sfx.playBossCutIn(theme.frame, targetRect);
    }

    // Animate stage master timeline (linear effect easing + per-keyframe easing so hold stays strictly opacity: 1)
    const stageAnim = typeof stage.animate === 'function'
      ? stage.animate(
          [
            { opacity: 0, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
            { opacity: 1, offset: 0.09, easing: 'linear' },
            { opacity: 1, offset: 0.84, easing: 'ease-in' },
            { opacity: 0 }
          ],
          { duration: durationMs, easing: 'linear', fill: 'both' }
        )
      : null;

    const figureWrap = stage.querySelector('.vfx-boss-stage-figure-wrap');
    if (figureWrap && typeof figureWrap.animate === 'function') {
      figureWrap.animate(
        [
          { transform: 'translate3d(-56px, 24px, 0) scale(0.76)', easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
          { transform: 'translate3d(4px, -6px, 0) scale(1.05)', offset: 0.14, easing: 'ease-out' },
          { transform: 'translate3d(0px, -10px, 0) scale(1.01)', offset: 0.84, easing: 'ease-in' },
          { transform: 'translate3d(40px, -18px, 0) scale(1.08)' }
        ],
        { duration: durationMs, easing: 'linear', fill: 'both' }
      );
    }

    const plateEl = stage.querySelector('.vfx-boss-stage-plate');
    if (plateEl && typeof plateEl.animate === 'function') {
      plateEl.animate(
        [
          { transform: 'translate3d(72px, 0px, 0) skewX(-6deg) scale(0.92)', easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
          { transform: 'translate3d(0px, 0px, 0) skewX(-6deg) scale(1)', offset: 0.15, easing: 'linear' },
          { transform: 'translate3d(-3px, 0px, 0) skewX(-6deg) scale(1)', offset: 0.84, easing: 'ease-in' },
          { transform: 'translate3d(-44px, 0px, 0) skewX(-6deg) scale(0.96)' }
        ],
        { duration: durationMs, easing: 'linear', fill: 'both' }
      );
    }

    const ribbonEl = stage.querySelector('.vfx-boss-stage-ribbon');
    if (ribbonEl && typeof ribbonEl.animate === 'function') {
      ribbonEl.animate(
        [
          { transform: 'translate3d(0, -50%, 0) rotate(-6.5deg) scaleY(0.14)', easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
          { transform: 'translate3d(0, -50%, 0) rotate(-6.5deg) scaleY(1.03)', offset: 0.12, easing: 'linear' },
          { transform: 'translate3d(0, -50%, 0) rotate(-6.5deg) scaleY(1)', offset: 0.84, easing: 'ease-in' },
          { transform: 'translate3d(0, -50%, 0) rotate(-6.5deg) scaleY(0.24)' }
        ],
        { duration: durationMs, easing: 'linear', fill: 'both' }
      );
    }

    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (activeStageEl === stage) activeStageEl = null;
      stage.remove();
    };
    setTimeout(cleanup, durationMs + 180);
    stageAnim?.finished?.catch(() => {}).finally(cleanup);
  };

  if (delay > 0) {
    if (typeof opts.scheduleTimer === 'function') {
      opts.scheduleTimer(runBurst, delay);
    } else {
      setTimeout(runBurst, delay);
    }
  } else {
    runBurst();
  }
  return true;
}
