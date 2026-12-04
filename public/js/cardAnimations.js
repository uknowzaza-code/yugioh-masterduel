/**
 * @fileoverview Master Duel Card Animations & Battlefield VFX Orchestrator
 * Uses GPU-composited individual transforms (translate/scale/rotate), 3D flip stages,
 * and inline SVG summon/spell/trap rituals via WAAPI while respecting prefers-reduced-motion
 * and avoiding blur/strobe hazards.
 */

import { MONSTER_FRAMES, POSITIONS } from '/src/constants/gameConstants.js';
import { isBossMonster, resolveCardAnimationProfile } from '/src/constants/vfxClassifier.js';
import { getCardArtUrl, getCardFrameClass } from '/js/cardArt.js';
import { vfx3d } from '/js/vfx3dCanvas.js';
import { sfx } from '/js/audioEngine.js';
import { SUMMON_CINEMATIC_SPECS, playSummonCinematic } from './summonCinematics.js';
import { isBattleEventLethal } from './lethalAttack.js';
import { t } from './i18n.js';

export { isBossMonster, resolveCardAnimationProfile };

const MAX_ACTIVE_VFX_NODES = 28;
let vfxEpoch = 0;
const activeVfxTimers = new Set();

function prefersReducedMotion() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

function getVfxLayer() {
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

function scheduleVfxTimer(fn, delayMs) {
  const expectedEpoch = vfxEpoch;
  const id = setTimeout(() => {
    activeVfxTimers.delete(id);
    if (vfxEpoch !== expectedEpoch) return;
    fn();
  }, Math.max(0, delayMs));
  activeVfxTimers.add(id);
  return id;
}

function attachVfxElement(el, anim, lifeMs = 900) {
  if (!el) return;
  const layer = getVfxLayer();
  while (layer.children.length >= MAX_ACTIVE_VFX_NODES) {
    const oldest = layer.firstElementChild;
    if (!oldest) break;
    try {
      oldest.getAnimations?.().forEach((a) => a.cancel());
    } catch {
      // ignore cancel errors
    }
    oldest.remove();
  }
  if (!el.parentNode) {
    layer.appendChild(el);
  }

  let cleaned = false;
  let safetyTimer = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      activeVfxTimers.delete(safetyTimer);
      safetyTimer = null;
    }
    el.remove();
  };

  safetyTimer = scheduleVfxTimer(cleanup, Math.max(200, lifeMs + 260));
  if (anim && anim.finished) {
    anim.finished.catch(() => {}).finally(cleanup);
  }
}

export function clearDuelVfxLayer() {
  vfxEpoch++;
  for (const id of activeVfxTimers) {
    clearTimeout(id);
  }
  activeVfxTimers.clear();
  vfx3d.clearVfx3d();
  if (typeof document === 'undefined') return;
  const layer = document.getElementById('duel-vfx-layer');
  if (!layer) return;
  for (const child of Array.from(layer.children)) {
    try {
      child.getAnimations?.().forEach((a) => a.cancel());
    } catch {
      // ignore cancel errors
    }
  }
  layer.innerHTML = '';
}

function isValidRect(r) {
  if (!r || !(r.width > 0) || !(r.height > 0)) return false;
  if (!Number.isFinite(r.left) || !Number.isFinite(r.top)) return false;
  const vw = typeof window !== 'undefined' ? (window.innerWidth || 1920) : 1920;
  const vh = typeof window !== 'undefined' ? (window.innerHeight || 1080) : 1080;
  if (r.right < -60 || r.left > vw + 60 || r.bottom < -60 || r.top > vh + 60) return false;
  return true;
}

function isDefCardEl(el) {
  return Boolean(el?.classList?.contains('def-position'));
}

function getRectIfVisible(selector) {
  const el = typeof selector === 'string' ? document.querySelector(selector) : selector;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return isValidRect(r) ? r : null;
}

function getFrameSummonTheme(card) {
  if (!card) return { label: 'SUMMON', color: '#facc15', glow: 'rgba(250, 204, 21, 0.58)' };
  if (card.position === POSITIONS.SET || card.position === POSITIONS.SET_DEF) {
    return { label: 'SET CARD', color: '#94a3b8', glow: 'rgba(148, 163, 184, 0.45)' };
  }
  if (card.kind === 'SPELL') {
    if (card.subtype === 'QUICK_PLAY' || card.subType === 'QUICK_PLAY') {
      return { label: 'QUICK-PLAY ⚡', color: '#34d399', glow: 'rgba(52, 211, 153, 0.7)' };
    }
    if (card.subtype === 'FIELD' || card.subType === 'FIELD') {
      return { label: 'FIELD SPELL ❖', color: '#2dd4bf', glow: 'rgba(45, 212, 191, 0.72)' };
    }
    return { label: 'SPELL ACTIVATE', color: '#10b981', glow: 'rgba(16, 185, 129, 0.65)' };
  }
  if (card.kind === 'TRAP') {
    if (card.subtype === 'COUNTER' || card.subType === 'COUNTER') {
      return { label: 'COUNTER TRAP ⮌', color: '#fb7185', glow: 'rgba(251, 113, 133, 0.78)' };
    }
    return { label: 'TRAP FLIP!', color: '#ec4899', glow: 'rgba(236, 72, 153, 0.7)' };
  }
  switch (card.frame) {
    case MONSTER_FRAMES.FUSION:
      return { label: 'FUSION SUMMON', color: '#c084fc', glow: 'rgba(192, 132, 252, 0.72)' };
    case MONSTER_FRAMES.SYNCHRO:
      return { label: 'SYNCHRO SUMMON', color: '#e2e8f0', glow: 'rgba(134, 239, 172, 0.78)' };
    case MONSTER_FRAMES.XYZ:
      return { label: 'XYZ SUMMON', color: '#fbbf24', glow: 'rgba(251, 191, 36, 0.75)' };
    case MONSTER_FRAMES.LINK:
      return { label: 'LINK SUMMON', color: '#38bdf8', glow: 'rgba(56, 189, 248, 0.78)' };
    case 'RITUAL':
      return { label: 'RITUAL SUMMON', color: '#60a5fa', glow: 'rgba(96, 165, 250, 0.75)' };
    default:
      return { label: 'SUMMON', color: '#facc15', glow: 'rgba(250, 204, 21, 0.62)' };
  }
}

function captureSlotRects() {
  const slotRects = new Map();
  const saveGrid = (gridId, controllerPrefix, zone) => {
    document.querySelectorAll(`#${gridId} .zone-slot[data-zone-index]`).forEach((slot) => {
      const idx = slot.getAttribute('data-zone-index');
      const r = slot.getBoundingClientRect();
      if (r.width > 0) {
        slotRects.set(`${controllerPrefix}:${zone}:${idx}`, r);
      }
    });
  };
  saveGrid('self-mmz-grid', 'self', 'MMZ');
  saveGrid('self-stz-grid', 'self', 'STZ');
  saveGrid('opp-mmz-grid', 'opp', 'MMZ');
  saveGrid('opp-stz-grid', 'opp', 'STZ');

  const selfField = getRectIfVisible('#self-field-spell-slot');
  const oppField = getRectIfVisible('#opp-field-spell-slot');
  const leftEmz = getRectIfVisible('#self-emz-slot');
  const rightEmz = getRectIfVisible('#opp-emz-slot');
  if (selfField) slotRects.set('self:FIELD:5', selfField);
  if (oppField) slotRects.set('opp:FIELD:5', oppField);
  if (leftEmz) slotRects.set('emz:LEFT', leftEmz);
  if (rightEmz) slotRects.set('emz:RIGHT', rightEmz);
  return slotRects;
}

/**
 * Snapshot rendered cards, zones, piles, and LP before renderDuelScreen() rebuilds DOM.
 */
export function captureBoardSnapshot(state, myIdx) {
  if (!state) return null;
  const oppIdx = 1 - myIdx;
  const me = state.players[myIdx];
  const opp = state.players[oppIdx];

  const cards = new Map();
  const zones = new Map();
  const handOrder = [];

  document.querySelectorAll('.duel-card[data-instance-id]').forEach((el) => {
    const id = el.getAttribute('data-instance-id');
    const rect = el.getBoundingClientRect();
    if (!id || rect.width === 0) return;
    const zone = el.getAttribute('data-card-zone') || '';
    const idxStr = el.getAttribute('data-card-index') || '';
    const ctrlStr = el.getAttribute('data-controller') || '';
    const passcode = el.getAttribute('data-passcode') || '';
    const img = el.querySelector('img.card-mini-art');
    const entry = {
      instanceId: id,
      rect,
      zone,
      index: idxStr !== '' ? Number(idxStr) : null,
      controller: ctrlStr !== '' ? Number(ctrlStr) : null,
      position: el.getAttribute('data-card-position') || '',
      passcode,
      className: el.className,
      artSrc: img?.getAttribute('src') || ''
    };
    cards.set(id, entry);
    if (entry.controller !== null && zone && entry.index !== null) {
      zones.set(`${entry.controller}:${zone}:${entry.index}`, entry);
    }
    if (zone === 'HAND' && entry.controller === myIdx) {
      handOrder.push(entry);
    }
  });

  const negatedIds = new Set();
  for (const p of [me, opp]) {
    const fieldArr = [...(p?.mmz || []), ...(p?.stz || []), ...(p?.emzSlots || []), p?.emz, p?.fieldSpell];
    for (const fc of fieldArr) {
      if (fc?.effectsNegated && fc.instanceId) negatedIds.add(fc.instanceId);
    }
  }

  handOrder.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));

  const oppHandRects = [];
  document.querySelectorAll('#opp-hand-bar .opp-hand-card-back').forEach((el) => {
    const r = el.getBoundingClientRect();
    if (r.width > 0) oppHandRects.push(r);
  });

  return {
    duelId: state.duelId,
    turnCount: state.turnCount,
    lastBattleSeq: state.battleSeq || 0,
    lastBattleDamage: Number(state.lastBattleEvent?.damage || 0),
    winner: state.winner ?? null,
    lastEventSeq: state.eventSeq || 0,
    selfLp: me.lp,
    oppLp: opp.lp,
    oppHandCount: opp.hand.length,
    oppHandRects,
    handOrder,
    cards,
    zones,
    negatedIds,
    slotRects: captureSlotRects(),
    piles: {
      selfDeck: getRectIfVisible('.self-deck-pile'),
      selfExtra: getRectIfVisible('#btn-self-extra'),
      selfGy: getRectIfVisible('#btn-self-gy'),
      selfBanished: getRectIfVisible('#btn-self-banished'),
      selfHandBar: getRectIfVisible('#self-hand-container'),
      oppDeck: getRectIfVisible('.opp-deck-pile'),
      oppExtra: getRectIfVisible('.opp-extra-pile'),
      oppGy: getRectIfVisible('#btn-opp-gy-mat') || getRectIfVisible('#btn-opp-gy'),
      oppBanished: getRectIfVisible('#btn-opp-banished-mat') || getRectIfVisible('#btn-opp-banished'),
      oppHandBar: getRectIfVisible('#opp-hand-bar'),
      oppHud: getRectIfVisible('.opponent-hud'),
      oppLp: getRectIfVisible('#opp-lp-value'),
      selfLp: getRectIfVisible('#self-lp-value'),
      playmat: getRectIfVisible('#playmat-container')
    }
  };
}

function getEmzSlotId(controller, sequence, myIdx) {
  const isSelf = controller === myIdx;
  const idx = Number(sequence ?? 5);
  // Sequence 5 (or 0) on self side is Left EMZ (#self-emz-slot); opp side sequence 5 (or 0) is Right EMZ (#opp-emz-slot).
  if (isSelf) {
    return (idx === 5 || idx === 0) ? 'self-emz-slot' : 'opp-emz-slot';
  }
  return (idx === 5 || idx === 0) ? 'opp-emz-slot' : 'self-emz-slot';
}

function resolveZoneSlotEl(controller, zone, index, myIdx) {
  const isSelf = controller === myIdx;
  if (zone === 'MMZ') {
    const gridId = isSelf ? 'self-mmz-grid' : 'opp-mmz-grid';
    return document.querySelector(`#${gridId} .zone-slot[data-zone-index="${index}"]`);
  }
  if (zone === 'STZ') {
    const gridId = isSelf ? 'self-stz-grid' : 'opp-stz-grid';
    return document.querySelector(`#${gridId} .zone-slot[data-zone-index="${index}"]`);
  }
  if (zone === 'FIELD') {
    return document.getElementById(isSelf ? 'self-field-spell-slot' : 'opp-field-spell-slot');
  }
  if (zone === 'EMZ') {
    return document.getElementById(getEmzSlotId(controller, index, myIdx));
  }
  if (zone === 'DECK') return document.querySelector(isSelf ? '.self-deck-pile' : '.opp-deck-pile');
  if (zone === 'EXTRA') return document.querySelector(isSelf ? '#btn-self-extra' : '.opp-extra-pile');
  if (zone === 'GY') return document.querySelector(isSelf ? '#btn-self-gy' : '#btn-opp-gy-mat') || document.getElementById('btn-opp-gy');
  if (zone === 'BANISHED') return document.querySelector(isSelf ? '#btn-self-banished' : '#btn-opp-banished-mat') || document.getElementById('btn-opp-banished');
  if (zone === 'HAND') {
    if (isSelf) {
      return document.querySelector(`#self-hand-container .duel-card[data-card-index="${index}"]`) || document.getElementById('self-hand-container');
    }
    const oppCards = document.querySelectorAll('#opp-hand-bar .opp-hand-card-back');
    return oppCards[index] || oppCards[oppCards.length - 1] || document.getElementById('opp-hand-bar');
  }
  return null;
}

function resolveLiveCardEl(controller, zone, index, myIdx) {
  if (zone === 'HAND' && controller === myIdx) {
    return document.querySelector(`#self-hand-container .duel-card[data-card-index="${index}"]`);
  }
  if (zone === 'MMZ' || zone === 'STZ' || zone === 'FIELD' || zone === 'EMZ') {
    const slotEl = resolveZoneSlotEl(controller, zone, index, myIdx);
    const card = slotEl?.querySelector('.duel-card');
    if (card) return card;
  }
  return null;
}

function resolvePrevRect(loc, prev, myIdx) {
  if (!loc) return null;
  if (loc.zone === 'OVERLAY' && loc.hostZone) {
    return resolvePrevRect({ controller: loc.controller, zone: loc.hostZone, index: loc.hostIndex ?? loc.index }, prev, myIdx);
  }
  const direct = prev?.zones?.get(`${loc.controller}:${loc.zone}:${loc.index}`);
  if (direct?.rect) return direct.rect;

  const isSelf = loc.controller === myIdx;
  if (loc.zone === 'HAND') {
    if (isSelf) {
      const r = prev?.handOrder?.[loc.index]?.rect || prev?.piles?.selfHandBar || null;
      return isValidRect(r) ? r : getRectIfVisible('#self-hand-container');
    }
    const r = prev?.oppHandRects?.[loc.index]
      || prev?.oppHandRects?.[prev.oppHandRects.length - 1]
      || prev?.piles?.oppHandBar
      || prev?.piles?.oppHud
      || null;
    return isValidRect(r) ? r : (getRectIfVisible('#opp-hand-bar') || getRectIfVisible('.opponent-hud'));
  }
  if (loc.zone === 'MMZ' || loc.zone === 'STZ') {
    const key = `${isSelf ? 'self' : 'opp'}:${loc.zone}:${loc.index}`;
    const cached = prev?.slotRects?.get(key);
    return isValidRect(cached) ? cached : getRectIfVisible(resolveZoneSlotEl(loc.controller, loc.zone, loc.index, myIdx));
  }
  if (loc.zone === 'FIELD') {
    const cached = isSelf ? prev?.slotRects?.get('self:FIELD:5') : prev?.slotRects?.get('opp:FIELD:5');
    return isValidRect(cached) ? cached : getRectIfVisible(resolveZoneSlotEl(loc.controller, 'FIELD', loc.index, myIdx));
  }
  if (loc.zone === 'EMZ') {
    const slotId = getEmzSlotId(loc.controller, loc.index, myIdx);
    const cached = slotId === 'self-emz-slot' ? prev?.slotRects?.get('emz:LEFT') : prev?.slotRects?.get('emz:RIGHT');
    return isValidRect(cached) ? cached : getRectIfVisible(`#${slotId}`);
  }
  if (loc.zone === 'DECK') {
    const r = isSelf ? prev?.piles?.selfDeck : (prev?.piles?.oppDeck || prev?.piles?.oppHud);
    return isValidRect(r) ? r : getRectIfVisible(resolveZoneSlotEl(loc.controller, 'DECK', 0, myIdx));
  }
  if (loc.zone === 'EXTRA') {
    const r = isSelf ? prev?.piles?.selfExtra : (prev?.piles?.oppExtra || prev?.piles?.oppHud);
    return isValidRect(r) ? r : getRectIfVisible(resolveZoneSlotEl(loc.controller, 'EXTRA', 0, myIdx));
  }
  if (loc.zone === 'GY') {
    const r = isSelf ? prev?.piles?.selfGy : (prev?.piles?.oppGy || prev?.piles?.oppHud);
    return isValidRect(r) ? r : getRectIfVisible(resolveZoneSlotEl(loc.controller, 'GY', 0, myIdx));
  }
  if (loc.zone === 'BANISHED') {
    const r = isSelf ? prev?.piles?.selfBanished : (prev?.piles?.oppBanished || prev?.piles?.oppHud);
    return isValidRect(r) ? r : getRectIfVisible(resolveZoneSlotEl(loc.controller, 'BANISHED', 0, myIdx));
  }
  return getRectIfVisible(resolveZoneSlotEl(loc.controller, loc.zone, loc.index, myIdx));
}

function resolveLiveRect(loc, prev, myIdx) {
  if (!loc) return null;
  if (loc.zone === 'OVERLAY' && loc.hostZone) {
    return resolveLiveRect({ controller: loc.controller, zone: loc.hostZone, index: loc.hostIndex ?? loc.index }, prev, myIdx);
  }
  const isFieldZone = loc.zone === 'MMZ' || loc.zone === 'EMZ' || loc.zone === 'STZ' || loc.zone === 'FIELD';
  if (isFieldZone) {
    const slotEl = resolveZoneSlotEl(loc.controller, loc.zone, loc.index, myIdx);
    const slotRect = getRectIfVisible(slotEl);
    if (slotRect) return slotRect;
  }
  const el = resolveLiveCardEl(loc.controller, loc.zone, loc.index, myIdx) || resolveZoneSlotEl(loc.controller, loc.zone, loc.index, myIdx);
  return getRectIfVisible(el) || resolvePrevRect(loc, prev, myIdx);
}

function animateElementFlight(el, fromRect, toRect, options = {}) {
  if (!el || !isValidRect(fromRect) || !isValidRect(toRect)) return null;
  const {
    duration = 300,
    delay = 0,
    startScale = 1.06,
    midScale = 1.1,
    startRotateDeg = 0,
    flipYDeg = 0
  } = options;

  if (prefersReducedMotion()) {
    return el.animate([{ opacity: 0.45 }, { opacity: 1 }], { duration: 150, delay, easing: 'ease-out', fill: 'backwards' });
  }

  const fromCx = fromRect.left + fromRect.width / 2;
  const fromCy = fromRect.top + fromRect.height / 2;
  const toCx = toRect.left + toRect.width / 2;
  const toCy = toRect.top + toRect.height / 2;
  const dx = fromCx - toCx;
  const dy = fromCy - toCy;
  const dist = Math.hypot(dx, dy);
  const vw = typeof window !== 'undefined' ? (window.innerWidth || 1920) : 1920;
  const vh = typeof window !== 'undefined' ? (window.innerHeight || 1080) : 1080;
  if (dist > Math.max(vw, vh) * 1.45) return null;
  if (dist < 4 && !flipYDeg) return null;

  const isDef = isDefCardEl(el);
  const fromRefSize = Math.min(fromRect.width, fromRect.height);
  const toRefSize = Math.min(toRect.width, toRect.height);
  const ratio = Math.max(0.55, Math.min(1.3, (fromRefSize / Math.max(1, toRefSize)) * startScale));

  let keyframes;
  if (flipYDeg) {
    // Preserve `.def-position` base transform (`rotate(-90deg) scale(0.76)`) so SET_DEF cards never snap upright!
    const baseRot = isDef ? -90 : 0;
    const baseScale = isDef ? 0.76 : 1;
    keyframes = [
      { transform: `perspective(680px) translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) rotate(${baseRot}deg) scale(${(ratio * baseScale).toFixed(3)}) rotateY(${flipYDeg}deg)`, opacity: 0.85 },
      { transform: `perspective(680px) translate3d(${(dx * 0.12).toFixed(1)}px, ${(dy * 0.12).toFixed(1)}px, 24px) rotate(${baseRot}deg) scale(${(midScale * baseScale).toFixed(3)}) rotateY(${Math.round(flipYDeg * 0.18)}deg)`, opacity: 1, offset: 0.7 },
      { transform: `perspective(680px) translate3d(0, 0, 0) rotate(${baseRot}deg) scale(${baseScale.toFixed(3)}) rotateY(0deg)`, opacity: 1 }
    ];
  } else {
    const safeStartRot = isDef ? 0 : startRotateDeg;
    keyframes = [
      { translate: `${dx.toFixed(1)}px ${dy.toFixed(1)}px`, scale: `${ratio.toFixed(3)}`, rotate: `${safeStartRot}deg`, opacity: 0.86 },
      { translate: `${(dx * 0.1).toFixed(1)}px ${(dy * 0.1).toFixed(1)}px`, scale: `${midScale}`, rotate: `${Math.round(safeStartRot * 0.15)}deg`, opacity: 1, offset: 0.72 },
      { translate: '0px 0px', scale: '1', rotate: '0deg', opacity: 1 }
    ];
  }

  return el.animate(keyframes, {
    duration,
    delay,
    easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    fill: 'backwards'
  });
}

function rectCenter(r) {
  if (!isValidRect(r)) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function rectsToPoints(rects) {
  if (!Array.isArray(rects)) return [];
  return rects.map(rectCenter).filter(Boolean);
}

function triggerPlaymatMicroShake(isHeavy = false) {
  if (prefersReducedMotion() || typeof document === 'undefined') return;
  const playmat = document.querySelector('.playmat-container');
  if (!playmat) return;
  const amp = isHeavy ? 4 : 2.2;
  playmat.animate(
    [
      { translate: '0px 0px' },
      { translate: `${-amp}px ${amp * 0.6}px`, offset: 0.2 },
      { translate: `${amp}px ${-amp * 0.5}px`, offset: 0.45 },
      { translate: `${-amp * 0.5}px ${amp * 0.3}px`, offset: 0.72 },
      { translate: '0px 0px' }
    ],
    { duration: isHeavy ? 200 : 140, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
  );
}

function animateCardSlam(cardEl, delay = 0, frameBudget = null, isHeavy = false) {
  if (!cardEl || prefersReducedMotion()) return;
  if (frameBudget?.animatedEls?.has(cardEl)) return;
  frameBudget?.animatedEls?.add(cardEl);
  cardEl.animate(
    [
      { translate: `0px ${isHeavy ? -28 : -18}px`, scale: isHeavy ? '1.26' : '1.16', opacity: 0.25 },
      { translate: '0px 3px', scale: '0.96', opacity: 1, offset: 0.72 },
      { translate: '0px 0px', scale: '1', opacity: 1 }
    ],
    { duration: isHeavy ? 440 : 360, delay, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' }
  );
}

let lastBossCutInAt = 0;

function spawnBossCutIn(cardMeta, summonLabel, accentColor, delay = 0) {
  if (!cardMeta || !isBossMonster(cardMeta) || prefersReducedMotion() || typeof document === 'undefined') return;
  const now = performance.now();
  if (now - lastBossCutInAt < 900) return;
  lastBossCutInAt = now;

  const atkVal = cardMeta.atk !== undefined && cardMeta.atk !== null ? cardMeta.atk : '?';
  const defPart = cardMeta.frame === 'LINK'
    ? ` / LINK-${cardMeta.linkRating || '?'}`
    : (cardMeta.def !== undefined && cardMeta.def !== null ? ` / DEF ${cardMeta.def}` : '');
  const artUrl = getCardArtUrl(cardMeta);
  const name = cardMeta.name || cardMeta.nameEn || 'Boss Monster';
  const el = document.createElement('div');
  el.className = 'vfx-boss-cutin';
  el.style.setProperty('--cutin-accent', accentColor || '#f5c542');
  el.innerHTML = `
    <div class="vfx-boss-cutin-band">
      <div class="vfx-boss-cutin-sheen" aria-hidden="true"></div>
      <div class="vfx-boss-cutin-art"${artUrl ? ` style="background-image:url('${artUrl}')"` : ''}></div>
      <div class="vfx-boss-cutin-meta">
        <span class="vfx-boss-cutin-tag">${summonLabel}</span>
        <strong class="vfx-boss-cutin-name"></strong>
        <span class="vfx-boss-cutin-stats">ATK ${atkVal}${defPart}</span>
      </div>
    </div>
  `;
  const nameEl = el.querySelector('.vfx-boss-cutin-name');
  if (nameEl) nameEl.textContent = name;
  getVfxLayer().appendChild(el);

  const anim = el.animate(
    [
      { transform: 'translate3d(-14%, -50%, 0) skewX(-8deg) scale(0.94)', opacity: 0 },
      { transform: 'translate3d(0%, -50%, 0) skewX(-8deg) scale(1)', opacity: 1, offset: 0.14 },
      { transform: 'translate3d(0%, -50%, 0) skewX(-8deg) scale(1)', opacity: 1, offset: 0.8 },
      { transform: 'translate3d(12%, -50%, 0) skewX(-8deg) scale(1.03)', opacity: 0 }
    ],
    { duration: 1150, delay, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'both' }
  );
  attachVfxElement(el, anim, 1150 + delay);
}

function spawnCallout() {
  // Intentionally disabled: noisy generic floating text callouts replaced by crisp 3D summon VFX & Boss Cut-Ins.
}

function spawnPlacementRipple(rect, isSet = false, delay = 0) {
  const c = rectCenter(rect);
  if (!c) return;
  scheduleVfxTimer(() => {
    vfx3d.playSummonSlam3d(c.x, c.y, isSet ? '#94a3b8' : '#38bdf8');
    if (isSet) sfx.playCardSet(rect);
  }, delay);
}

function spawnMaterialOrbs(originRects, targetRect, color, _glow, delay = 0) {
  const c = rectCenter(targetRect);
  if (!c || !originRects?.length) return;
  const pts = rectsToPoints(originRects);
  scheduleVfxTimer(() => {
    vfx3d.playTribute3d(pts, c.x, c.y, color || '#facc15');
  }, delay);
}

function spawnCinematicSummonVfx(frame, rect, cardEl, materialRects, delay = 0, frameBudget = null, cardMeta = null) {
  const c = rectCenter(rect);
  if (!c) return;
  const spec = SUMMON_CINEMATIC_SPECS[frame];
  const isBoss = isBossMonster(cardMeta);
  const pts = rectsToPoints(materialRects);
  const levelOrRank = Number(cardMeta?.rank || cardMeta?.level || 0) || 0;
  const cardName = cardMeta?.name || cardMeta?.nameEn || '';
  const slamDelay = delay + (spec?.slamDelayMs ?? 620);
  const cutInDelay = delay + Math.max(140, Math.round((spec?.burstMs ?? 600) * 0.62));

  scheduleVfxTimer(() => {
    playSummonCinematic(frame, {
      cx: c.x,
      cy: c.y,
      rect,
      materialPoints: pts,
      cardName,
      levelOrRank,
      isBoss,
      vfx3d,
      sfx
    });
  }, delay);

  if (isBoss) {
    scheduleVfxTimer(() => triggerPlaymatMicroShake(true), slamDelay);
    spawnBossCutIn(cardMeta, spec?.label || `${frame} SUMMON`, spec?.accent || '#f5c542', cutInDelay);
  }
  animateCardSlam(cardEl, slamDelay, frameBudget, isBoss);
}

function spawnFusionSummonVfx(rect, cardEl, materialRects, delay = 0, frameBudget = null, cardMeta = null) {
  spawnCinematicSummonVfx('FUSION', rect, cardEl, materialRects, delay, frameBudget, cardMeta);
}

function spawnSynchroSummonVfx(rect, cardEl, materialRects, delay = 0, frameBudget = null, cardMeta = null) {
  spawnCinematicSummonVfx('SYNCHRO', rect, cardEl, materialRects, delay, frameBudget, cardMeta);
}

function spawnXyzSummonVfx(rect, cardEl, materialRects, delay = 0, frameBudget = null, cardMeta = null) {
  spawnCinematicSummonVfx('XYZ', rect, cardEl, materialRects, delay, frameBudget, cardMeta);
}

function spawnLinkSummonVfx(rect, cardEl, materialRects, delay = 0, frameBudget = null, cardMeta = null) {
  const c = rectCenter(rect);
  if (!c) return;
  const isBoss = isBossMonster(cardMeta);
  const pts = rectsToPoints(materialRects);
  scheduleVfxTimer(() => {
    vfx3d.playLink3d(c.x, c.y, pts);
    sfx.playSummon('LINK', rect, isBoss);
    if (isBoss) triggerPlaymatMicroShake(false);
  }, delay);
  animateCardSlam(cardEl, delay + 200, frameBudget, isBoss);
  if (isBoss) spawnBossCutIn(cardMeta, 'LINK SUMMON', '#38bdf8', delay + 80);
}

function spawnRitualSummonVfx(rect, cardEl, materialRects, delay = 0, frameBudget = null, cardMeta = null) {
  spawnCinematicSummonVfx('RITUAL', rect, cardEl, materialRects, delay, frameBudget, cardMeta);
}

function spawnTributeSummonVfx(rect, cardEl, materialRects, delay = 0, frameBudget = null, cardMeta = null) {
  spawnCinematicSummonVfx('TRIBUTE', rect, cardEl, materialRects, delay, frameBudget, cardMeta);
}

function spawnPendulumBeamVfx(targetRect, controller, myIdx, delay = 0) {
  const c = rectCenter(targetRect);
  if (!c) return;
  const leftScaleEl = resolveZoneSlotEl(controller, 'STZ', 0, myIdx);
  const rightScaleEl = resolveZoneSlotEl(controller, 'STZ', 4, myIdx);
  const pts = [getRectIfVisible(leftScaleEl), getRectIfVisible(rightScaleEl)].map(rectCenter).filter(Boolean);
  scheduleVfxTimer(() => {
    vfx3d.playPendulum3d(pts, c.x, c.y);
    sfx.playSummon('PENDULUM', targetRect, false);
  }, delay);
}

function spawnSpellActivationVfx(rect, cardMeta, cardEl, destPileRect, delay = 0, frameBudget = null) {
  if (!isValidRect(rect)) return;
  const isField = cardMeta?.subtype === 'FIELD' || cardMeta?.subType === 'FIELD';
  if (prefersReducedMotion()) return;

  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const color = isField ? '#2dd4bf' : '#10b981';

  scheduleVfxTimer(() => {
    vfx3d.playActivation3d(cx, cy, color, 'SPELL');
  }, delay);

  if (cardEl && (!frameBudget || !frameBudget.animatedEls.has(cardEl))) {
    frameBudget?.animatedEls.add(cardEl);
    cardEl.animate(
      [
        { translate: '0px 0px', scale: '0.94', opacity: 0.7 },
        { translate: '0px -6px', scale: '1.14', opacity: 1, offset: 0.38 },
        { translate: '0px 0px', scale: '1', opacity: 1 }
      ],
      { duration: 380, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' }
    );
  } else if (!cardEl && cardMeta) {
    // Card already moved off-field (resolved to GY) in same tick -> brief on-slot preview ghost!
    const ghost = document.createElement('div');
    ghost.className = `vfx-card-ghost frame-spell`;
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    const img = document.createElement('img');
    img.src = getCardArtUrl(cardMeta);
    img.alt = '';
    img.decoding = 'async';
    img.className = 'vfx-ghost-img';
    ghost.appendChild(img);
    getVfxLayer().appendChild(ghost);

    const validDest = isValidRect(destPileRect) ? destPileRect : null;
    const endDx = validDest ? ((validDest.left + validDest.width / 2) - cx) : 0;
    const endDy = validDest ? ((validDest.top + validDest.height / 2) - cy) : -24;

    const gAnim = ghost.animate(
      [
        { transform: 'scale(0.86)', opacity: 0.2 },
        { transform: 'translateY(-6px) scale(1.16)', opacity: 1, offset: 0.35 },
        { transform: 'translateY(-6px) scale(1.14)', opacity: 1, offset: 0.65 },
        { transform: `translate3d(${endDx}px, ${endDy}px, 0) scale(0.32) rotate(12deg)`, opacity: 0 }
      ],
      { duration: 500, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }
    );
    attachVfxElement(ghost, gAnim, 500 + delay);
  }

  if (isField) {
    const playmatRect = getRectIfVisible('#playmat-container');
    if (playmatRect) {
      const pulse = document.createElement('div');
      pulse.className = 'vfx-field-spell-pulse';
      pulse.style.left = `${playmatRect.left}px`;
      pulse.style.top = `${playmatRect.top}px`;
      pulse.style.width = `${playmatRect.width}px`;
      pulse.style.height = `${playmatRect.height}px`;
      getVfxLayer().appendChild(pulse);
      const pAnim = pulse.animate(
        [
          { transform: 'scale(0.985)', opacity: 0 },
          { transform: 'scale(1)', opacity: 0.85, offset: 0.38 },
          { transform: 'scale(1.015)', opacity: 0 }
        ],
        { duration: 580, delay, easing: 'ease-out', fill: 'both' }
      );
      attachVfxElement(pulse, pAnim, 580 + delay);
    }
  }
}

function spawn3dFlipStage(rect, cardMeta, destPileRect, themeColor, delay = 0) {
  if (!isValidRect(rect) || prefersReducedMotion()) return;
  const stage = document.createElement('div');
  stage.className = 'vfx-3d-flip-stage';
  stage.style.left = `${rect.left}px`;
  stage.style.top = `${rect.top}px`;
  stage.style.width = `${rect.width}px`;
  stage.style.height = `${rect.height}px`;

  const cardInner = document.createElement('div');
  cardInner.className = 'vfx-3d-flip-card';

  const front = document.createElement('div');
  front.className = `vfx-3d-face ${getCardFrameClass(cardMeta)}`;
  const img = document.createElement('img');
  img.src = getCardArtUrl(cardMeta);
  img.alt = '';
  img.decoding = 'async';
  img.className = 'vfx-ghost-img';
  front.appendChild(img);

  const back = document.createElement('div');
  back.className = 'vfx-3d-back';

  cardInner.appendChild(front);
  cardInner.appendChild(back);
  stage.appendChild(cardInner);
  getVfxLayer().appendChild(stage);

  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const validDest = isValidRect(destPileRect) ? destPileRect : null;
  const endDx = validDest ? ((validDest.left + validDest.width / 2) - cx) : 0;
  const endDy = validDest ? ((validDest.top + validDest.height / 2) - cy) : 0;
  const dur = validDest ? 560 : 400;

  const flipAnim = cardInner.animate(
    validDest
      ? [
          { transform: 'rotateY(180deg) scale(0.92)', opacity: 0.9 },
          { transform: 'rotateY(0deg) scale(1.22)', opacity: 1, offset: 0.42 },
          { transform: 'rotateY(0deg) scale(1.16)', opacity: 1, offset: 0.68 },
          { transform: `translate3d(${endDx}px, ${endDy}px, 0) scale(0.32) rotate(10deg)`, opacity: 0 }
        ]
      : [
          { transform: 'rotateY(180deg) scale(0.92)', opacity: 0.9 },
          { transform: 'rotateY(0deg) scale(1.22)', opacity: 1, offset: 0.55 },
          { transform: 'rotateY(0deg) scale(1)', opacity: 0 }
        ],
    { duration: dur, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }
  );
  attachVfxElement(stage, flipAnim, dur + delay);
}

function spawnTrapFlipVfx(rect, cardMeta, cardEl, destPileRect, delay = 0, frameBudget = null) {
  if (!isValidRect(rect)) return;
  const isCounter = cardMeta?.subtype === 'COUNTER' || cardMeta?.subType === 'COUNTER';
  const color = isCounter ? '#fb7185' : '#ec4899';
  if (prefersReducedMotion()) return;

  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;

  scheduleVfxTimer(() => {
    vfx3d.playActivation3d(cx, cy, color, 'TRAP');
  }, delay);

  if (cardEl && (!frameBudget || !frameBudget.animatedEls.has(cardEl))) {
    frameBudget?.animatedEls.add(cardEl);
    cardEl.animate(
      [
        { transform: 'perspective(680px) rotateY(180deg) scale(0.92)', opacity: 0.8 },
        { transform: 'perspective(680px) rotateY(-8deg) scale(1.2)', opacity: 1, offset: 0.55 },
        { transform: 'perspective(680px) rotateY(0deg) scale(1)', opacity: 1 }
      ],
      { duration: 400, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' }
    );
  } else if (!cardEl && cardMeta) {
    spawn3dFlipStage(rect, cardMeta, destPileRect, color, delay);
  }
}

function spawnMonsterFlipVfx(rect, cardEl, _label = 'FLIP!', delay = 0, frameBudget = null) {
  if (!isValidRect(rect)) return;
  if (prefersReducedMotion()) return;

  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;

  scheduleVfxTimer(() => {
    vfx3d.playSummonSlam3d(cx, cy, '#fbbf24');
  }, delay);

  if (cardEl && (!frameBudget || !frameBudget.animatedEls.has(cardEl))) {
    frameBudget?.animatedEls.add(cardEl);
    // True 3D Y-axis card flip while preserving `.def-position` base transform (`rotate(-90deg) scale(0.76)`)
    const isDef = isDefCardEl(cardEl);
    const baseRot = isDef ? -90 : 0;
    const baseScale = isDef ? 0.76 : 1;
    cardEl.animate(
      [
        { transform: `perspective(680px) rotate(${baseRot}deg) scale(${(0.9 * baseScale).toFixed(3)}) rotateY(180deg)`, opacity: 0.75 },
        { transform: `perspective(680px) rotate(${baseRot}deg) scale(${(1.16 * baseScale).toFixed(3)}) rotateY(-10deg)`, opacity: 1, offset: 0.58 },
        { transform: `perspective(680px) rotate(${baseRot}deg) scale(${baseScale.toFixed(3)}) rotateY(0deg)`, opacity: 1 }
      ],
      { duration: 400, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' }
    );
  }
}

function spawnPileActivationCutin(pileRect, cardMeta, chainLink, delay = 0, frameBudget = null) {
  if (!isValidRect(pileRect) || !cardMeta || prefersReducedMotion()) return;
  const theme = getFrameSummonTheme(cardMeta);
  const vw = typeof window !== 'undefined' ? (window.innerWidth || 1920) : 1920;
  const vh = typeof window !== 'undefined' ? (window.innerHeight || 1080) : 1080;
  const cx = Math.max(44, Math.min(vw - 44, pileRect.left + pileRect.width / 2));
  const cy = Math.max(96, Math.min(vh - 44, pileRect.top + pileRect.height / 2));

  const cutin = document.createElement('div');
  cutin.className = `vfx-pile-cutin ${getCardFrameClass(cardMeta)}`;
  cutin.style.left = `${cx}px`;
  cutin.style.top = `${cy}px`;
  cutin.style.setProperty('--vfx-color', '#38bdf8');
  cutin.style.setProperty('--vfx-glow', 'rgba(56, 189, 248, 0.75)');

  const img = document.createElement('img');
  img.src = getCardArtUrl(cardMeta);
  img.alt = '';
  img.decoding = 'async';
  img.className = 'vfx-ghost-img';
  cutin.appendChild(img);
  getVfxLayer().appendChild(cutin);

  const label = chainLink ? `CL${chainLink} • ${cardMeta.name || 'ACTIVATE'}` : (cardMeta.name || theme.label);
  spawnCallout(pileRect, label, '#38bdf8', delay + 40, frameBudget);

  const anim = cutin.animate(
    [
      { transform: 'translate(-50%, -20%) scale(0.45)', opacity: 0 },
      { transform: 'translate(-50%, -85%) scale(1.16)', opacity: 1, offset: 0.35 },
      { transform: 'translate(-50%, -92%) scale(1.1)', opacity: 1, offset: 0.72 },
      { transform: 'translate(-50%, -125%) scale(0.75)', opacity: 0 }
    ],
    { duration: 640, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }
  );
  attachVfxElement(cutin, anim, 640 + delay);
}

function spawnSummonBurst(rect, card, delay = 0, _frameBudget = null) {
  if (!isValidRect(rect) || prefersReducedMotion()) return;
  const theme = getFrameSummonTheme(card);
  const c = rectCenter(rect);
  if (!c) return;
  scheduleVfxTimer(() => {
    vfx3d.playSummonSlam3d(c.x, c.y, theme.color);
  }, delay);
}

function spawnCardSendGhost(cardInfo, prevRect, targetRect, cardDef, delay = 0, frameBudget = null) {
  if (!isValidRect(prevRect) || !isValidRect(targetRect) || prefersReducedMotion()) return;
  if (frameBudget) {
    if (frameBudget.sendGhostsShown >= 4) return;
    frameBudget.sendGhostsShown++;
  }

  const ghost = document.createElement('div');
  ghost.className = `vfx-card-ghost ${getCardFrameClass(cardDef)}`;
  ghost.style.left = `${prevRect.left}px`;
  ghost.style.top = `${prevRect.top}px`;
  ghost.style.width = `${prevRect.width}px`;
  ghost.style.height = `${prevRect.height}px`;

  if (cardInfo?.artSrc || cardDef) {
    const img = document.createElement('img');
    img.src = cardInfo?.artSrc || getCardArtUrl(cardDef);
    img.alt = '';
    img.decoding = 'async';
    img.className = 'vfx-ghost-img';
    ghost.appendChild(img);
  }
  getVfxLayer().appendChild(ghost);

  const dx = (targetRect.left + targetRect.width / 2) - (prevRect.left + prevRect.width / 2);
  const dy = (targetRect.top + targetRect.height / 2) - (prevRect.top + prevRect.height / 2);

  const anim = ghost.animate(
    [
      { transform: 'translate3d(0, 0, 0) scale(1) rotate(0deg)', opacity: 0.92 },
      { transform: `translate3d(${dx}px, ${dy}px, 0) scale(0.32) rotate(12deg)`, opacity: 0.08 }
    ],
    { duration: 340, delay, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'both' }
  );

  attachVfxElement(ghost, anim, 340 + delay);
}

function spawnBattleSlashVfx(targetRect, isDirect = false, damageAmount = 0) {
  const c = rectCenter(targetRect);
  if (!c) return;
  const dmg = Number(damageAmount) || 0;
  const isHeavy = Boolean(isDirect) || dmg >= 2000;
  vfx3d.playBattleSlash3d(c.x, c.y, Boolean(isDirect), isHeavy);
  sfx.playAttack(isHeavy, targetRect);
  if (isHeavy) {
    triggerPlaymatMicroShake(true);
  } else if (dmg > 0) {
    triggerPlaymatMicroShake(false);
  }
}

function findCardMetaInStateOrPrev(instanceId, controller, zone, index, newState, prev) {
  if (newState?.players) {
    const pList = typeof controller === 'number' && newState.players[controller]
      ? [newState.players[controller]]
      : newState.players;
    for (const p of pList) {
      const pool = [...(p?.mmz || []), ...(p?.emzSlots || []), p?.emz, ...(p?.gy || []), ...(p?.banished || [])].filter(Boolean);
      const match = instanceId
        ? pool.find((c) => c.instanceId === instanceId)
        : pool.find((c) => c.zone === zone && (c.zoneIndex ?? c.index) === index);
      if (match) return match;
    }
  }
  const prevEntry = instanceId ? prev?.cards?.get(instanceId) : null;
  if (prevEntry) {
    return {
      instanceId,
      passcode: prevEntry.passcode,
      name: 'Monster'
    };
  }
  return null;
}

function spawnLethalCutInBanner(attackerMeta, lethalMeta) {
  if (prefersReducedMotion() || typeof document === 'undefined') return;
  const uiLang = document.documentElement?.lang === 'th' ? 'th' : 'en';
  const bannerTag = lethalMeta.isVictoryForMe
    ? t(uiLang, 'lethalFinisherBanner')
    : t(uiLang, 'lethalStrikeBanner');
  const monsterName = attackerMeta?.name || attackerMeta?.nameTh || (uiLang === 'th' ? 'การโจมตีปิดเกม' : 'Finisher');
  const artUrl = attackerMeta ? getCardArtUrl(attackerMeta) : '';
  const dmgLabel = lethalMeta.damage > 0 ? `-${lethalMeta.damage} LP` : '0 LP';

  const el = document.createElement('div');
  el.className = `vfx-lethal-cutin ${lethalMeta.isVictoryForMe ? 'is-victory' : 'is-defeat'}`;
  el.innerHTML = `
    <div class="vfx-lethal-cutin-band">
      <div class="vfx-lethal-cutin-sheen" aria-hidden="true"></div>
      ${artUrl ? `<div class="vfx-lethal-cutin-art" style="background-image:url('${artUrl}')"></div>` : ''}
      <div class="vfx-lethal-cutin-meta">
        <span class="vfx-lethal-cutin-tag">⚠ ${bannerTag}</span>
        <strong class="vfx-lethal-cutin-name"></strong>
        <span class="vfx-lethal-cutin-dmg">${dmgLabel}</span>
      </div>
    </div>
  `;
  const nameEl = el.querySelector('.vfx-lethal-cutin-name');
  if (nameEl) nameEl.textContent = monsterName;
  getVfxLayer().appendChild(el);

  const anim = el.animate(
    [
      { transform: 'translate3d(-18%, -50%, 0) skewX(-10deg) scale(0.92)', opacity: 0 },
      { transform: 'translate3d(0%, -50%, 0) skewX(-10deg) scale(1.03)', opacity: 1, offset: 0.16 },
      { transform: 'translate3d(0%, -50%, 0) skewX(-10deg) scale(1)', opacity: 1, offset: 0.8 },
      { transform: 'translate3d(14%, -50%, 0) skewX(-10deg) scale(1.04)', opacity: 0 }
    ],
    { duration: 1280, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'both' }
  );
  attachVfxElement(el, anim, 1320);
}

function spawnLethalAttackVfx(attackerRect, targetRect, attackerEl, battle, lethalMeta, prev, newState, myIdx) {
  const attackerMeta = findCardMetaInStateOrPrev(
    battle?.attackerInstanceId,
    battle?.attackerPlayerIndex,
    battle?.attackerZone,
    battle?.attackerIndex,
    newState,
    prev
  );

  sfx.playLethalFinisher(targetRect || attackerRect, lethalMeta.isVictoryForMe);

  const victimWrapperId = lethalMeta.victimPlayerIndex === myIdx ? 'self-lp-wrapper' : 'opp-lp-wrapper';
  const victimWrapper = typeof document !== 'undefined' ? document.getElementById(victimWrapperId) : null;
  if (victimWrapper) {
    victimWrapper.classList.add('is-lp-shattered');
    scheduleVfxTimer(() => {
      victimWrapper.classList.remove('is-lp-shattered');
    }, 1350);
  }

  if (prefersReducedMotion()) return;

  const ac = rectCenter(attackerRect);
  const tc = rectCenter(targetRect);
  if (ac && tc) {
    vfx3d.playLethalAttack3d(ac.x, ac.y, tc.x, tc.y, {
      isDirect: lethalMeta.isDirect,
      isVictory: lethalMeta.isVictoryForMe
    });
  } else if (tc) {
    vfx3d.playLethalAttack3d(tc.x, tc.y + 120, tc.x, tc.y, {
      isDirect: lethalMeta.isDirect,
      isVictory: lethalMeta.isVictoryForMe
    });
  }

  if (isValidRect(attackerRect) && isValidRect(targetRect)) {
    const dx = ((targetRect.left + targetRect.width / 2) - (attackerRect.left + attackerRect.width / 2)) * 0.78;
    const dy = ((targetRect.top + targetRect.height / 2) - (attackerRect.top + attackerRect.height / 2)) * 0.78;
    if (attackerEl) {
      attackerEl.animate(
        [
          { translate: '0px 0px', scale: '1', zIndex: 35 },
          { translate: `${(-dx * 0.14).toFixed(1)}px ${(-dy * 0.14).toFixed(1)}px`, scale: '1.12', zIndex: 35, offset: 0.18 },
          { translate: `${dx.toFixed(1)}px ${dy.toFixed(1)}px`, scale: '1.24', zIndex: 35, offset: 0.52 },
          { translate: '0px 0px', scale: '1', zIndex: 35 }
        ],
        { duration: 460, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
    } else {
      const prevAttacker = battle?.attackerInstanceId ? prev?.cards?.get(battle.attackerInstanceId) : null;
      if (prevAttacker?.artSrc) {
        const ghost = document.createElement('div');
        ghost.className = 'vfx-card-ghost';
        ghost.style.left = `${attackerRect.left}px`;
        ghost.style.top = `${attackerRect.top}px`;
        ghost.style.width = `${attackerRect.width}px`;
        ghost.style.height = `${attackerRect.height}px`;
        const img = document.createElement('img');
        img.src = prevAttacker.artSrc;
        img.alt = '';
        img.className = 'vfx-ghost-img';
        ghost.appendChild(img);
        getVfxLayer().appendChild(ghost);
        const gAnim = ghost.animate(
          [
            { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 0.95 },
            { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(1.22)`, opacity: 0.98, offset: 0.52 },
            { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.75)`, opacity: 0 }
          ],
          { duration: 460, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'both' }
        );
        attachVfxElement(ghost, gAnim, 460);
      }
    }
  }

  scheduleVfxTimer(() => triggerPlaymatMicroShake(true), 160);
  scheduleVfxTimer(() => triggerPlaymatMicroShake(true), 340);
  scheduleVfxTimer(() => spawnLethalCutInBanner(attackerMeta, lethalMeta), 90);
}

function spawnLpDeltaPopup(lpValueEl, delta) {
  if (!lpValueEl || delta === 0) return;
  sfx.playLpDelta(delta);
  const rect = getRectIfVisible(lpValueEl);
  if (!rect) return;

  const pop = document.createElement('div');
  pop.className = `vfx-lp-delta ${delta < 0 ? 'lp-loss' : 'lp-gain'}`;
  pop.textContent = `${delta > 0 ? '+' : ''}${delta} LP`;
  pop.style.left = `${rect.left + rect.width / 2}px`;
  pop.style.top = `${rect.top}px`;
  getVfxLayer().appendChild(pop);

  const startY = prefersReducedMotion() ? '-6px' : '0px';
  const endY = prefersReducedMotion() ? '-8px' : '-34px';
  const anim = pop.animate(
    [
      { transform: `translate(-50%, ${startY}) scale(0.9)`, opacity: 0 },
      { transform: `translate(-50%, -14px) scale(1.12)`, opacity: 1, offset: 0.25 },
      { transform: `translate(-50%, ${endY}) scale(1)`, opacity: 0 }
    ],
    { duration: 860, easing: 'ease-out' }
  );
  attachVfxElement(pop, anim, 860);
}

function animatePositionPivot(cardEl, prevPos, newPos, delay = 0) {
  if (!cardEl || prefersReducedMotion()) return;
  const wasDef = prevPos === POSITIONS.DEF || prevPos === POSITIONS.SET_DEF;
  const nowDef = newPos === POSITIONS.DEF || newPos === POSITIONS.SET_DEF;
  if (wasDef === nowDef) return;

  // Individual `rotate` composes additively with `.def-position`'s `-90deg` CSS transform.
  const startRotate = !wasDef && nowDef ? '90deg' : '-90deg';
  const startScale = !wasDef && nowDef ? '1.35' : '0.74';
  cardEl.animate(
    [
      { rotate: startRotate, scale: startScale },
      { rotate: '0deg', scale: '1.12', offset: 0.65 },
      { rotate: '0deg', scale: '1' }
    ],
    { duration: 280, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' }
  );
}

function animateHandRearrangeFlip(prev, me, myIdx, consumedPrevHandIndices) {
  if (!prev?.handOrder?.length || prefersReducedMotion()) return;
  const survivingOld = prev.handOrder.filter((entry) => !consumedPrevHandIndices.has(entry.index));
  if (survivingOld.length === 0) return;

  let oldCursor = 0;
  for (let newIdx = 0; newIdx < me.hand.length; newIdx++) {
    if (oldCursor >= survivingOld.length) break;
    const card = me.hand[newIdx];
    const oldEntry = survivingOld[oldCursor];
    const cardPasscode = String(card.passcode || card.id || '');
    if (oldEntry.passcode && cardPasscode && oldEntry.passcode !== cardPasscode) {
      continue;
    }
    oldCursor++;
    const newEl = resolveLiveCardEl(myIdx, 'HAND', newIdx, myIdx);
    if (!newEl) continue;
    const newRect = newEl.getBoundingClientRect();
    const dx = oldEntry.rect.left - newRect.left;
    if (Math.abs(dx) > 6 && newEl.getAnimations().length === 0) {
      newEl.animate(
        [
          { translate: `${dx}px 0px` },
          { translate: '0px 0px' }
        ],
        { duration: 230, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
    }
  }
}

function playEventDrivenAnimations(prev, newState, myIdx, filteredEvents = null) {
  const prevSeq = Number(prev?.lastEventSeq || 0);
  const events = Array.isArray(filteredEvents)
    ? filteredEvents
    : (newState.recentEvents || [])
        .filter((ev) => ev && (typeof ev.seq !== 'number' || ev.seq > prevSeq))
        .sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0));
  const me = newState.players[myIdx];
  const oppIdx = 1 - myIdx;
  const opp = newState.players[oppIdx];

  const frameBudget = {
    calloutsShown: 0,
    calloutZones: new Set(),
    sendGhostsShown: 0,
    animatedEls: new Set()
  };

  // Pair material exits and arrival moves cleanly with their resulting SUMMON / SET event
  const summonMaterialMap = new Map();
  const summonOriginMap = new Map();
  const setOriginMap = new Map();
  const setTributeMap = new Map();
  const consumedMoveIndices = new Set();
  const fieldActivatedZones = new Set();
  const consumedPrevHandIndices = new Set();

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === 'MOVE' && ev.from?.controller === myIdx && ev.from?.zone === 'HAND') {
      consumedPrevHandIndices.add(ev.from.index);
    }
    if (ev.type === 'SET') {
      let setOrigin = null;
      const setTribs = [];
      for (let j = i - 1; j >= 0 && j >= i - 5; j--) {
        const candidate = events[j];
        if (candidate.type === 'SUMMON' || candidate.type === 'ATTACK' || candidate.type === 'SET') break;
        if (candidate.type !== 'MOVE' || consumedMoveIndices.has(j)) continue;
        if (!setOrigin && candidate.to?.controller === ev.controller && candidate.to?.zone === ev.zone && candidate.to?.index === ev.index) {
          setOrigin = resolvePrevRect(candidate.from, prev, myIdx);
          consumedMoveIndices.add(j);
          continue;
        }
        const toZ = candidate.to?.zone;
        const fromZ = candidate.from?.zone;
        if ((toZ === 'GY' || toZ === 'BANISHED') && (fromZ === 'MMZ' || fromZ === 'EMZ' || fromZ === 'STZ')) {
          const r = resolvePrevRect(candidate.from, prev, myIdx);
          if (r) setTribs.push(r);
          consumedMoveIndices.add(j);
        }
      }
      if (setOrigin) setOriginMap.set(i, setOrigin);
      if (setTribs.length > 0) setTributeMap.set(i, setTribs);
      continue;
    }
    if (ev.type !== 'SUMMON') continue;

    // Pre-consume this summon's own arrival MOVE so it never fires premature flight/ripple before SUMMON
    let arrivalMoveIdx = -1;
    for (let j = i - 1; j >= 0 && j >= i - 4; j--) {
      const candidate = events[j];
      if (candidate.type === 'SUMMON' || candidate.type === 'ATTACK') break;
      if (
        candidate.type === 'MOVE' &&
        !consumedMoveIndices.has(j) &&
        candidate.to?.controller === ev.controller &&
        candidate.to?.zone === ev.zone &&
        candidate.to?.index === ev.index
      ) {
        arrivalMoveIdx = j;
        consumedMoveIndices.add(j);
        const originRect = resolvePrevRect(candidate.from, prev, myIdx);
        if (originRect) summonOriginMap.set(i, originRect);
        break;
      }
    }

    const mats = [];
    for (let j = i - 1; j >= 0 && j >= i - 7; j--) {
      if (j === arrivalMoveIdx) continue;
      const candidate = events[j];
      if (candidate.type === 'SUMMON' || candidate.type === 'ATTACK') break;
      if (candidate.type !== 'MOVE' || consumedMoveIndices.has(j)) continue;
      const toZ = candidate.to?.zone;
      const fromZ = candidate.from?.zone;
      const isMaterialExit = (
        toZ === 'GY' || toZ === 'BANISHED' || toZ === 'EXTRA' || toZ === 'OVERLAY'
      ) && (
        fromZ === 'MMZ' || fromZ === 'EMZ' || fromZ === 'HAND' || fromZ === 'STZ' || fromZ === 'GY'
      );
      if (isMaterialExit) {
        const r = resolvePrevRect(candidate.from, prev, myIdx);
        if (r) mats.push(r);
        consumedMoveIndices.add(j);
      }
    }
    // Also grab immediate post-summon OVERLAY attaches (e.g. Xyz Summon material absorption)
    for (let k = i + 1; k < events.length && k <= i + 6; k++) {
      const candidate = events[k];
      if (candidate.type === 'SUMMON') break;
      if (candidate.type === 'MOVE' && candidate.to?.zone === 'OVERLAY' && candidate.to?.controller === ev.controller) {
        const r = resolvePrevRect(candidate.from, prev, myIdx);
        if (r) mats.push(r);
        consumedMoveIndices.add(k);
      }
    }
    summonMaterialMap.set(i, mats);
  }

  let specialSummonCountThisBatch = 0;
  events.forEach((e) => {
    if (e.type === 'SUMMON' && e.summonKind === 'SPECIAL') specialSummonCountThisBatch++;
  });

  let drawStagger = 0;
  let stepOrder = 0;

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    const delay = Math.min(stepOrder * 55, 220);

    if (ev.type === 'DRAW') {
      const isSelfDraw = ev.controller === myIdx;
      const drawCount = Math.max(1, ev.count || 1);
      scheduleVfxTimer(() => sfx.playCardDraw(isSelfDraw ? prev.piles.selfDeck : prev.piles.oppDeck), delay);
      if (isSelfDraw) {
        const deckOrigin = prev.piles.selfDeck;
        const startIdx = Math.max(0, me.hand.length - drawCount);
        for (let hIdx = startIdx; hIdx < me.hand.length; hIdx++) {
          const cardEl = resolveLiveCardEl(myIdx, 'HAND', hIdx, myIdx);
          if (cardEl && isValidRect(deckOrigin) && !frameBudget.animatedEls.has(cardEl) && cardEl.getAnimations().length === 0) {
            frameBudget.animatedEls.add(cardEl);
            animateElementFlight(cardEl, deckOrigin, cardEl.getBoundingClientRect(), {
              duration: 280,
              delay: drawStagger * 50,
              startScale: 0.72,
              startRotateDeg: -10
            });
            drawStagger++;
          }
        }
      } else if (isValidRect(prev.piles.oppDeck || prev.piles.oppHud)) {
        const oppOrigin = isValidRect(prev.piles.oppDeck) ? prev.piles.oppDeck : prev.piles.oppHud;
        const backs = document.querySelectorAll('#opp-hand-bar .opp-hand-card-back');
        const startIdx = Math.max(0, backs.length - drawCount);
        for (let bIdx = startIdx; bIdx < backs.length; bIdx++) {
          const b = backs[bIdx];
          if (b && !frameBudget.animatedEls.has(b) && b.getAnimations().length === 0) {
            frameBudget.animatedEls.add(b);
            animateElementFlight(b, oppOrigin, b.getBoundingClientRect(), {
              duration: 260,
              delay: (bIdx - startIdx) * 50,
              startScale: 0.85,
              startRotateDeg: 10
            });
          }
        }
      }
      stepOrder++;
      continue;
    }

    if (ev.type === 'SUMMON') {
      const cardEl = resolveLiveCardEl(ev.controller, ev.zone, ev.index, myIdx);
      const toRect = resolveLiveRect({ controller: ev.controller, zone: ev.zone, index: ev.index }, prev, myIdx);
      const mats = summonMaterialMap.get(i) || [];
      const frame = ev.meta?.frame;
      const zoneKey = `${ev.controller}:${ev.zone}:${ev.index}`;
      fieldActivatedZones.add(zoneKey);

      if (ev.summonKind === 'FLIP') {
        spawnMonsterFlipVfx(toRect, cardEl, 'FLIP SUMMON!', delay, frameBudget);
        scheduleVfxTimer(() => sfx.playCardFlip(toRect), delay);
      } else if (frame === MONSTER_FRAMES.FUSION) {
        spawnFusionSummonVfx(toRect, cardEl, mats, delay, frameBudget, ev.meta);
      } else if (frame === MONSTER_FRAMES.SYNCHRO) {
        spawnSynchroSummonVfx(toRect, cardEl, mats, delay, frameBudget, ev.meta);
      } else if (frame === MONSTER_FRAMES.XYZ) {
        spawnXyzSummonVfx(toRect, cardEl, mats, delay, frameBudget, ev.meta);
      } else if (frame === MONSTER_FRAMES.LINK) {
        spawnLinkSummonVfx(toRect, cardEl, mats, delay, frameBudget, ev.meta);
      } else if (frame === 'RITUAL') {
        spawnRitualSummonVfx(toRect, cardEl, mats, delay, frameBudget, ev.meta);
      } else if (mats.length > 0 && ev.summonKind === 'NORMAL') {
        spawnTributeSummonVfx(toRect, cardEl, mats, delay, frameBudget, ev.meta);
      } else {
        const originRect = summonOriginMap.get(i) || null;
        const isMainBoss = isBossMonster(ev.meta);
        if (originRect && cardEl && toRect && !frameBudget.animatedEls.has(cardEl)) {
          frameBudget.animatedEls.add(cardEl);
          animateElementFlight(cardEl, originRect, toRect, { duration: 250, delay, startScale: 1.06, midScale: 1.12 });
        } else {
          animateCardSlam(cardEl, delay, frameBudget, isMainBoss);
        }
        if (ev.summonKind === 'SPECIAL') {
          const summoner = newState.players?.[ev.controller];
          const hasBothScales = Boolean(
            summoner?.stz?.[0]?.isPendulum && !summoner.stz[0].isFaceDown &&
            summoner?.stz?.[4]?.isPendulum && !summoner.stz[4].isFaceDown
          );
          if (hasBothScales && (specialSummonCountThisBatch >= 2 || ev.meta?.isPendulum)) {
            spawnPendulumBeamVfx(toRect, ev.controller, myIdx, delay);
            if (isMainBoss) scheduleVfxTimer(() => sfx.playBossCutIn(), delay + 60);
          } else {
            const matPts = mats.length > 0 ? rectsToPoints(mats) : [];
            scheduleVfxTimer(() => {
              const c = rectCenter(toRect);
              if (c) {
                if (matPts.length > 0) {
                  vfx3d.playTribute3d(matPts, c.x, c.y, '#facc15');
                } else {
                  vfx3d.playSummonSlam3d(c.x, c.y, isMainBoss ? '#f5c542' : '#2dd4bf');
                }
              }
              sfx.playSummon('SPECIAL', toRect, isMainBoss);
            }, delay);
          }
        } else {
          scheduleVfxTimer(() => {
            const c = rectCenter(toRect);
            if (c) vfx3d.playSummonSlam3d(c.x, c.y, isMainBoss ? '#f5c542' : '#38bdf8');
            sfx.playSummon('NORMAL', toRect, isMainBoss);
          }, delay);
        }
        if (isMainBoss) {
          scheduleVfxTimer(() => triggerPlaymatMicroShake(false), delay);
          spawnBossCutIn(ev.meta, ev.summonKind === 'SPECIAL' ? 'SPECIAL SUMMON' : 'BOSS SUMMON', '#f5c542', delay + 40);
        }
      }
      stepOrder++;
      continue;
    }

    if (ev.type === 'SET') {
      const zoneKey = `${ev.controller}:${ev.zone}:${ev.index}`;
      fieldActivatedZones.add(zoneKey);
      const cardEl = resolveLiveCardEl(ev.controller, ev.zone, ev.index, myIdx);
      const toRect = resolveLiveRect({ controller: ev.controller, zone: ev.zone, index: ev.index }, prev, myIdx);
      const originRect = setOriginMap.get(i) || null;
      const tributeMats = setTributeMap.get(i) || [];
      if (cardEl && originRect && toRect && !frameBudget.animatedEls.has(cardEl)) {
        frameBudget.animatedEls.add(cardEl);
        animateElementFlight(cardEl, originRect, toRect, { duration: 300, delay, startScale: 1.06, midScale: 1.12, flipYDeg: 180 });
      }
      if (tributeMats.length > 0) {
        spawnMaterialOrbs(tributeMats, toRect, '#f59e0b', 'rgba(245, 158, 11, 0.85)', delay);
        scheduleVfxTimer(() => sfx.playSummon('TRIBUTE', toRect, false), delay);
      } else {
        spawnPlacementRipple(toRect, true, delay + 80);
      }
      stepOrder++;
      continue;
    }

    if (ev.type === 'POS_CHANGE') {
      const zoneKey = `${ev.controller}:${ev.zone}:${ev.index}`;
      if (fieldActivatedZones.has(zoneKey)) continue;
      fieldActivatedZones.add(zoneKey);
      const cardEl = resolveLiveCardEl(ev.controller, ev.zone, ev.index, myIdx);
      const rect = resolveLiveRect({ controller: ev.controller, zone: ev.zone, index: ev.index }, prev, myIdx);

      if (ev.prevFaceDown && !ev.nowFaceDown) {
        const isSelf = ev.controller === myIdx;
        const destGy = isSelf ? prev.piles.selfGy : prev.piles.oppGy;
        if (ev.meta?.kind === 'TRAP') {
          spawnTrapFlipVfx(rect, ev.meta, cardEl, cardEl ? null : destGy, delay, frameBudget);
        } else if (ev.meta?.kind === 'SPELL') {
          spawnSpellActivationVfx(rect, ev.meta, cardEl, cardEl ? null : destGy, delay, frameBudget);
        } else {
          spawnMonsterFlipVfx(rect, cardEl, 'FLIP!', delay, frameBudget);
        }
      } else if (!ev.prevFaceDown && ev.nowFaceDown) {
        if (cardEl && !prefersReducedMotion() && !frameBudget.animatedEls.has(cardEl)) {
          frameBudget.animatedEls.add(cardEl);
          const isDef = isDefCardEl(cardEl);
          const baseRot = isDef ? -90 : 0;
          const baseScale = isDef ? 0.76 : 1;
          cardEl.animate(
            [
              { transform: `perspective(680px) rotate(${baseRot}deg) scale(${(1.08 * baseScale).toFixed(3)}) rotateY(-180deg)` },
              { transform: `perspective(680px) rotate(${baseRot}deg) scale(${baseScale.toFixed(3)}) rotateY(0deg)` }
            ],
            { duration: 300, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'backwards' }
          );
        }
        spawnPlacementRipple(rect, true, delay + 80);
      } else if (cardEl && !frameBudget.animatedEls.has(cardEl)) {
        frameBudget.animatedEls.add(cardEl);
        animatePositionPivot(cardEl, ev.prevPosition, ev.position, delay);
      }
      stepOrder++;
      continue;
    }

    if (ev.type === 'CHAINING') {
      const zoneKey = `${ev.controller}:${ev.zone}:${ev.index}`;
      const isFieldSlot = ev.zone === 'MMZ' || ev.zone === 'STZ' || ev.zone === 'FIELD' || ev.zone === 'EMZ';
      const isSelf = ev.controller === myIdx;
      const destGy = isSelf ? prev.piles.selfGy : prev.piles.oppGy;

      if (isFieldSlot) {
        const cardEl = resolveLiveCardEl(ev.controller, ev.zone, ev.index, myIdx);
        const rect = resolveLiveRect({ controller: ev.controller, zone: ev.zone, index: ev.index }, prev, myIdx);
        const c = rectCenter(rect);
        scheduleVfxTimer(() => {
          sfx.playChainAlert(ev.chainLink || 1, rect);
          if (c) vfx3d.playChainLink3d(c.x, c.y, ev.chainLink || 1);
        }, delay);
        if (ev.meta?.kind === 'SPELL') {
          if (!fieldActivatedZones.has(zoneKey)) {
            fieldActivatedZones.add(zoneKey);
            spawnSpellActivationVfx(rect, ev.meta, cardEl, cardEl ? null : destGy, delay, frameBudget);
            scheduleVfxTimer(() => sfx.playSpellActivate(rect), delay + 20);
          }
        } else if (ev.meta?.kind === 'TRAP') {
          if (!fieldActivatedZones.has(zoneKey)) {
            fieldActivatedZones.add(zoneKey);
            spawnTrapFlipVfx(rect, ev.meta, cardEl, cardEl ? null : destGy, delay, frameBudget);
            scheduleVfxTimer(() => sfx.playTrapActivate(rect), delay + 20);
          }
        } else if (!fieldActivatedZones.has(zoneKey)) {
          fieldActivatedZones.add(zoneKey);
          spawnSummonBurst(rect, { ...ev.meta, zone: ev.zone }, delay, frameBudget);
          if (cardEl && !prefersReducedMotion() && !frameBudget.animatedEls.has(cardEl)) {
            frameBudget.animatedEls.add(cardEl);
            cardEl.animate(
              [
                { translate: '0px 0px', scale: '1' },
                { translate: '0px -8px', scale: '1.16', offset: 0.42 },
                { translate: '0px 0px', scale: '1' }
              ],
              { duration: 420, delay, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
            );
          }
        }
      } else {
        // Activated in Hand, GY, Banished, Extra, or Deck -> crisp Cut-In ghost above that zone
        const pileRect = resolveLiveRect({ controller: ev.controller, zone: ev.zone, index: ev.index }, prev, myIdx)
          || resolvePrevRect({ controller: ev.controller, zone: ev.zone, index: ev.index }, prev, myIdx);
        const pc = rectCenter(pileRect);
        scheduleVfxTimer(() => {
          sfx.playChainAlert(ev.chainLink || 1, pileRect);
          if (pc) vfx3d.playChainLink3d(pc.x, pc.y, ev.chainLink || 1);
        }, delay);
        spawnPileActivationCutin(pileRect, ev.meta, ev.chainLink, delay, frameBudget);
      }
      stepOrder++;
      continue;
    }

    if (ev.type === 'MOVE' && !consumedMoveIndices.has(i)) {
      const from = ev.from;
      const to = ev.to;
      if (!from || !to) continue;
      if (from.zone === 'HAND' && to.zone === 'HAND' && from.controller === to.controller) continue;

      const fromRect = resolvePrevRect(from, prev, myIdx);
      const toIsField = to.zone === 'MMZ' || to.zone === 'STZ' || to.zone === 'FIELD' || to.zone === 'EMZ';

      if (to.zone === 'HAND') {
        const cardEl = resolveLiveCardEl(to.controller, 'HAND', to.index, myIdx);
        const toRect = resolveLiveRect(to, prev, myIdx);
        if (cardEl && fromRect && toRect && !frameBudget.animatedEls.has(cardEl)) {
          frameBudget.animatedEls.add(cardEl);
          animateElementFlight(cardEl, fromRect, toRect, {
            duration: 280,
            delay: drawStagger * 45,
            startScale: 0.72,
            startRotateDeg: to.controller === myIdx ? -10 : 10
          });
          drawStagger++;
        }
      } else if (toIsField) {
        const cardEl = resolveLiveCardEl(to.controller, to.zone, to.index, myIdx);
        const toRect = resolveLiveRect(to, prev, myIdx);
        const zoneKey = `${to.controller}:${to.zone}:${to.index}`;
        const isPendulumScalePlace = ev.meta?.isPendulum && to.zone === 'STZ' && (to.index === 0 || to.index === 4) && !to.isFaceDown;

        if (cardEl && fromRect && toRect && !frameBudget.animatedEls.has(cardEl)) {
          frameBudget.animatedEls.add(cardEl);
          animateElementFlight(cardEl, fromRect, toRect, {
            duration: 290,
            delay,
            startScale: 1.06,
            midScale: 1.13,
            flipYDeg: to.isFaceDown ? 180 : 0
          });
        }
        if (isPendulumScalePlace && !fieldActivatedZones.has(zoneKey)) {
          fieldActivatedZones.add(zoneKey);
          spawnCallout(toRect, 'PENDULUM SCALE', '#2dd4bf', delay + 50, frameBudget);
          spawnPlacementRipple(toRect, false, delay);
        } else if (ev.meta?.kind === 'SPELL' && !to.isFaceDown && !fieldActivatedZones.has(zoneKey)) {
          fieldActivatedZones.add(zoneKey);
          const isSelf = to.controller === myIdx;
          spawnSpellActivationVfx(toRect, ev.meta, cardEl, cardEl ? null : (isSelf ? prev.piles.selfGy : prev.piles.oppGy), delay, frameBudget);
        } else if (!fieldActivatedZones.has(zoneKey)) {
          spawnPlacementRipple(toRect, to.isFaceDown, delay + 70);
        }
      } else if (to.zone === 'GY' || to.zone === 'BANISHED' || to.zone === 'EXTRA' || to.zone === 'DECK') {
        const isFromVisibleOrSelf = from.zone !== 'DECK' && from.zone !== 'EXTRA';
        const isFromField = from.zone === 'MMZ' || from.zone === 'EMZ' || from.zone === 'STZ' || from.zone === 'FIELD';
        const toRect = resolveLiveRect(to, prev, myIdx);
        if (isFromField && fromRect && (to.zone === 'GY' || to.zone === 'BANISHED')) {
          const fc = rectCenter(fromRect);
          if (fc) {
            scheduleVfxTimer(() => {
              if (to.zone === 'BANISHED') {
                vfx3d.playBanish3d(fc.x, fc.y);
                sfx.playBanish(fromRect);
              } else {
                vfx3d.playShatter3d(fc.x, fc.y, '#fb7185');
                sfx.playDestroy(fromRect);
              }
            }, delay);
          }
        }
        if (isFromVisibleOrSelf && fromRect && toRect) {
          const prevZoneEntry = prev.zones.get(`${from.controller}:${from.zone}:${from.index}`);
          spawnCardSendGhost(prevZoneEntry, fromRect, toRect, ev.meta, delay, frameBudget);
        }
      }
      stepOrder++;
    }
  }

  // Smoothly slide surviving cards in player hand after draws/plays/discards
  animateHandRearrangeFlip(prev, me, myIdx, consumedPrevHandIndices);

  // Also ensure any opponent draws animate from deck when no explicit HAND cardEl existed
  const oppDraws = (opp?.hand?.length ?? 0) - prev.oppHandCount;
  const oppDeckOrigin = isValidRect(prev.piles.oppDeck) ? prev.piles.oppDeck : prev.piles.oppHud;
  if (oppDraws > 0 && isValidRect(oppDeckOrigin)) {
    const backs = document.querySelectorAll('#opp-hand-bar .opp-hand-card-back');
    for (let i = Math.max(0, backs.length - oppDraws); i < backs.length; i++) {
      const b = backs[i];
      if (b && !frameBudget.animatedEls.has(b) && b.getAnimations().length === 0) {
        frameBudget.animatedEls.add(b);
        animateElementFlight(b, oppDeckOrigin, b.getBoundingClientRect(), {
          duration: 260,
          delay: (i - (backs.length - oppDraws)) * 50,
          startScale: 0.85
        });
      }
    }
  }
}

function playLegacyBoardDiffAnimations(prev, newState, myIdx) {
  const oppIdx = 1 - myIdx;
  const me = newState.players[myIdx];
  const opp = newState.players[oppIdx];

  // Hand Draws (Deck -> Hand)
  let drawStagger = 0;
  for (const card of me.hand) {
    if (!prev.cards.has(card.instanceId)) {
      const cardEl = document.querySelector(`.duel-card[data-instance-id="${card.instanceId}"]`);
      const origin = prev.piles.selfDeck;
      if (cardEl && origin) {
        animateElementFlight(cardEl, origin, cardEl.getBoundingClientRect(), {
          duration: 300,
          delay: drawStagger * 55,
          startScale: 0.72
        });
        drawStagger++;
      }
    }
  }

  // Opponent Hand Draws
  const newOppDraws = opp.hand.length - prev.oppHandCount;
  if (newOppDraws > 0 && prev.piles.oppDeck) {
    const backs = document.querySelectorAll('#opp-hand-bar .opp-hand-card-back');
    for (let i = Math.max(0, backs.length - newOppDraws); i < backs.length; i++) {
      const b = backs[i];
      animateElementFlight(b, prev.piles.oppDeck, b.getBoundingClientRect(), {
        duration: 280,
        delay: (i - (backs.length - newOppDraws)) * 55,
        startScale: 0.85
      });
    }
  }

  // Field Placement / Summon / Flip / Position Swap
  const fieldSets = [
    ...me.mmz, me.emz, ...me.stz, me.fieldSpell,
    ...opp.mmz, opp.emz, ...opp.stz, opp.fieldSpell
  ].filter(Boolean);

  for (const card of fieldSets) {
    const prevEntry = prev.cards.get(card.instanceId);
    const cardEl = document.querySelector(`.duel-card[data-instance-id="${card.instanceId}"]`);
    if (!cardEl) continue;
    const slotEl = resolveZoneSlotEl(card.controller, card.zone, card.index ?? card.zoneIndex, myIdx);
    const toRect = getRectIfVisible(slotEl) || cardEl.getBoundingClientRect();

    if (!prevEntry || (prevEntry.zone !== card.zone && prevEntry.zone !== 'MMZ' && prevEntry.zone !== 'EMZ' && prevEntry.zone !== 'STZ' && prevEntry.zone !== 'FIELD')) {
      const isSelfOwned = card.controller === myIdx;
      const isExtra = [
        MONSTER_FRAMES.FUSION,
        MONSTER_FRAMES.SYNCHRO,
        MONSTER_FRAMES.XYZ,
        MONSTER_FRAMES.LINK
      ].includes(card.frame);

      let originRect = prevEntry?.rect || null;
      if (!originRect) {
        originRect = isExtra
          ? (isSelfOwned ? prev.piles.selfExtra : prev.piles.oppExtra)
          : (isSelfOwned ? prev.piles.selfDeck : prev.piles.oppDeck);
      }
      if (originRect) {
        animateElementFlight(cardEl, originRect, toRect, { duration: 310, startScale: 1.15 });
      }
      const isLegacyTribute = !isExtra &&
        card.frame !== 'RITUAL' &&
        card.kind === 'MONSTER' &&
        Number(card.level || 0) >= 5 &&
        card.position !== POSITIONS.SET &&
        card.position !== POSITIONS.SET_DEF;
      const tributedRects = [];
      if (isLegacyTribute) {
        const ownerState = newState.players[card.controller];
        const gyIds = new Set([...(ownerState?.gy || []), ...(ownerState?.banished || [])].map((c) => c.instanceId));
        for (const [prevId, pEntry] of prev.cards.entries()) {
          if (pEntry.controller === card.controller && (pEntry.zone === 'MMZ' || pEntry.zone === 'EMZ') && gyIds.has(prevId)) {
            if (isValidRect(pEntry.rect)) tributedRects.push(pEntry.rect);
          }
        }
      }
      if (card.frame === MONSTER_FRAMES.FUSION) spawnFusionSummonVfx(toRect, cardEl, [], 0, null, card);
      else if (card.frame === MONSTER_FRAMES.SYNCHRO) spawnSynchroSummonVfx(toRect, cardEl, [], 0, null, card);
      else if (card.frame === MONSTER_FRAMES.XYZ) spawnXyzSummonVfx(toRect, cardEl, [], 0, null, card);
      else if (card.frame === MONSTER_FRAMES.LINK) spawnLinkSummonVfx(toRect, cardEl, [], 0, null, card);
      else if (card.frame === 'RITUAL') spawnRitualSummonVfx(toRect, cardEl, [], 0, null, card);
      else if (isLegacyTribute && tributedRects.length > 0) spawnTributeSummonVfx(toRect, cardEl, tributedRects, 0, null, card);
      else if (isBossMonster(card)) {
        const c = rectCenter(toRect);
        if (c) vfx3d.playSummonSlam3d(c.x, c.y, '#f5c542');
        sfx.playSummon('SPECIAL', toRect, true);
        spawnBossCutIn(card, 'BOSS SUMMON', '#f5c542', 40);
      }
      else if (card.kind === 'SPELL' && card.position !== POSITIONS.SET) spawnSpellActivationVfx(toRect, card, cardEl, null);
      else spawnSummonBurst(toRect, card);
    } else if (prevEntry.position !== card.position) {
      const wasFaceDown = prevEntry.position === POSITIONS.SET || prevEntry.position === POSITIONS.SET_DEF;
      const nowFaceUp = card.position !== POSITIONS.SET && card.position !== POSITIONS.SET_DEF;
      if (wasFaceDown && nowFaceUp) {
        if (card.kind === 'TRAP') spawnTrapFlipVfx(toRect, card, cardEl, null);
        else if (card.kind === 'SPELL') spawnSpellActivationVfx(toRect, card, cardEl, null);
        else spawnMonsterFlipVfx(toRect, cardEl, 'FLIP!');
      } else {
        animatePositionPivot(cardEl, prevEntry.position, card.position);
      }
    }
  }

  // Sent to GY / Banished
  const inspectPileFlights = (pileCards, destRect) => {
    if (!destRect) return;
    for (const c of pileCards) {
      const prevEntry = prev.cards.get(c.instanceId);
      if (prevEntry && (prevEntry.zone === 'MMZ' || prevEntry.zone === 'EMZ' || prevEntry.zone === 'STZ' || prevEntry.zone === 'FIELD' || prevEntry.zone === 'HAND')) {
        spawnCardSendGhost(prevEntry, prevEntry.rect, destRect, c);
      }
    }
  };
  inspectPileFlights(me.gy.slice(-6), prev.piles.selfGy);
  inspectPileFlights(opp.gy.slice(-6), prev.piles.oppGy);
  inspectPileFlights(me.banished.slice(-4), prev.piles.selfBanished);
  inspectPileFlights(opp.banished.slice(-4), prev.piles.oppBanished);
}

/**
 * Diff previous board snapshot against new state & newly rendered DOM, playing smooth animations.
 */
const TURN_BANNER_DURATION_MS = 1500;
const PHASE_BANNER_DURATION_MS = 850;
const TURN_BANNER_GAP_MS = 50;

const PHASE_BANNER_LABELS = {
  DP: 'DRAW PHASE',
  SP: 'STANDBY PHASE',
  MP1: 'MAIN PHASE 1',
  BP: 'BATTLE PHASE',
  MP2: 'MAIN PHASE 2',
  EP: 'END PHASE'
};

const turnBannerState = {
  duelId: null,
  seenKeys: new Set(),
  queue: [],
  active: false,
  activeItem: null,
  hideTimer: null,
  nextTimer: null
};

export function collectTurnTransitions(prevState, newState) {
  if (!newState || typeof newState.turnCount !== 'number') return [];
  const isNewDuel = !prevState || prevState.duelId !== newState.duelId;
  const prevSeq = !isNewDuel ? Number(prevState.eventSeq || 0) : -1;

  if (Array.isArray(newState.recentEvents)) {
    const newTurnEvents = newState.recentEvents
      .filter((ev) => ev && ev.type === 'NEW_TURN' && (isNewDuel || Number(ev.seq) > prevSeq))
      .sort((a, b) => Number(a.seq) - Number(b.seq));
    if (newTurnEvents.length > 0) {
      return newTurnEvents.map((ev) => ({
        turnCount: Number(ev.turnCount ?? newState.turnCount),
        turnPlayer: Number(ev.turnPlayer ?? newState.turnPlayer),
        turnPlayerName: ev.turnPlayerName || ''
      }));
    }
  }

  if (isNewDuel || prevState.turnCount !== newState.turnCount || prevState.turnPlayer !== newState.turnPlayer) {
    return [{
      turnCount: newState.turnCount,
      turnPlayer: newState.turnPlayer,
      turnPlayerName: newState.players?.[newState.turnPlayer]?.name || ''
    }];
  }

  return [];
}

export function getTurnBannerDisplay(transition, myIdx) {
  const isSelfTurn = transition.turnPlayer === myIdx;
  return {
    isSelfTurn,
    isPhaseBanner: false,
    turnCount: transition.turnCount,
    turnPlayer: transition.turnPlayer,
    text: isSelfTurn ? 'YOUR TURN' : 'YOUR OPPONENT TURN',
    themeClass: isSelfTurn ? 'is-self-turn' : 'is-opp-turn',
    subText: `TURN ${transition.turnCount}`,
    durationMs: TURN_BANNER_DURATION_MS
  };
}

export function getPhaseBannerDisplay(phase, turnCount, turnPlayer, myIdx) {
  const isSelfTurn = turnPlayer === myIdx;
  const label = PHASE_BANNER_LABELS[phase] || String(phase || '').toUpperCase();
  const battleClass = phase === 'BP' ? ' is-battle-phase' : '';
  return {
    isSelfTurn,
    isPhaseBanner: true,
    phase,
    turnCount,
    turnPlayer,
    text: label,
    themeClass: `is-phase-change ${isSelfTurn ? 'is-self-turn' : 'is-opp-turn'}${battleClass}`,
    subText: `TURN ${turnCount} • ${isSelfTurn ? 'YOUR TURN' : 'OPPONENT TURN'}`,
    durationMs: PHASE_BANNER_DURATION_MS
  };
}

export function resetTurnChangeBannerQueue() {
  if (turnBannerState.hideTimer) {
    clearTimeout(turnBannerState.hideTimer);
    turnBannerState.hideTimer = null;
  }
  if (turnBannerState.nextTimer) {
    clearTimeout(turnBannerState.nextTimer);
    turnBannerState.nextTimer = null;
  }
  turnBannerState.queue = [];
  turnBannerState.active = false;
  turnBannerState.activeItem = null;
  turnBannerState.duelId = null;
  turnBannerState.seenKeys.clear();

  if (typeof document !== 'undefined') {
    const banner = document.getElementById('turn-change-banner');
    if (banner) {
      banner.innerHTML = '';
    }
  }
}

function clearActiveBannerSlot() {
  if (turnBannerState.hideTimer) {
    clearTimeout(turnBannerState.hideTimer);
    turnBannerState.hideTimer = null;
  }
  if (turnBannerState.nextTimer) {
    clearTimeout(turnBannerState.nextTimer);
    turnBannerState.nextTimer = null;
  }
  turnBannerState.active = false;
  turnBannerState.activeItem = null;
  if (typeof document !== 'undefined') {
    const banner = document.getElementById('turn-change-banner');
    if (banner) banner.innerHTML = '';
  }
}

function pumpTurnBannerQueue() {
  if (turnBannerState.active || turnBannerState.queue.length === 0) return;
  if (typeof document === 'undefined') return;

  const duelScreen = document.getElementById('screen-duel');
  const banner = document.getElementById('turn-change-banner');
  if (!banner || (duelScreen && !duelScreen.classList.contains('active'))) {
    resetTurnChangeBannerQueue();
    return;
  }

  turnBannerState.active = true;
  const item = turnBannerState.queue.shift();
  turnBannerState.activeItem = item;
  const durationMs = item.durationMs || TURN_BANNER_DURATION_MS;

  banner.innerHTML = '';
  const card = document.createElement('div');
  card.className = `turn-banner-card ${item.themeClass}`;
  card.dataset.turnText = item.text;
  if (item.isPhaseBanner) {
    card.style.animationDuration = `${durationMs}ms`;
  }

  const sweep = document.createElement('div');
  sweep.className = 'turn-banner-sweep';
  sweep.setAttribute('aria-hidden', 'true');

  const sub = document.createElement('div');
  sub.className = 'turn-banner-sub';
  sub.textContent = item.subText;

  const title = document.createElement('div');
  title.className = 'turn-banner-title';
  title.textContent = item.text;
  if (item.isPhaseBanner) {
    title.style.animationDuration = `${durationMs}ms`;
  }

  card.append(sweep, sub, title);
  banner.appendChild(card);

  turnBannerState.hideTimer = setTimeout(() => {
    turnBannerState.hideTimer = null;
    if (banner.contains(card)) {
      banner.innerHTML = '';
    }
    turnBannerState.active = false;
    turnBannerState.activeItem = null;
    if (turnBannerState.queue.length > 0) {
      turnBannerState.nextTimer = setTimeout(() => {
        turnBannerState.nextTimer = null;
        pumpTurnBannerQueue();
      }, TURN_BANNER_GAP_MS);
    }
  }, durationMs);
}

export function enqueueTurnChangeBanners(prevState, newState, myIdx, opts = {}) {
  if (!newState) return;
  const isAiStep = Boolean(opts.isAiStep);
  if (newState.duelId && turnBannerState.duelId !== newState.duelId) {
    resetTurnChangeBannerQueue();
    turnBannerState.duelId = newState.duelId;
  }

  const rawTransitions = collectTurnTransitions(prevState, newState);
  // If multiple turns resolved in one jump, only announce the current/latest turn so stale turns never flood.
  const transitions = rawTransitions.length > 1
    ? [rawTransitions[rawTransitions.length - 1]]
    : rawTransitions;

  let enqueuedTurnBanner = false;
  for (const tr of transitions) {
    const key = `${newState.duelId || 'duel'}:${tr.turnCount}:${tr.turnPlayer}`;
    if (turnBannerState.seenKeys.has(key)) continue;
    turnBannerState.seenKeys.add(key);

    // Drop any queued stale phase banners or older turn banners when a new turn begins
    turnBannerState.queue = turnBannerState.queue.filter(
      (item) => !item.isPhaseBanner && Number(item.turnCount || 0) >= tr.turnCount
    );
    // Interrupt a stale phase banner from an earlier turn immediately so the new turn banner is crisp
    if (
      turnBannerState.active &&
      turnBannerState.activeItem?.isPhaseBanner &&
      Number(turnBannerState.activeItem.turnCount || 0) < tr.turnCount
    ) {
      clearActiveBannerSlot();
    }

    turnBannerState.queue.push(getTurnBannerDisplay(tr, myIdx));
    enqueuedTurnBanner = true;
  }

  // Enqueue phase change banner cleanly without flooding:
  // - Never announce automatic DP / SP micro-phases or MP1 right on a turn switch.
  // - During opponent / AI turns, only announce Battle Phase (BP) so AI phase cycling never floods banners.
  const isOppOrAiTurn = isAiStep || newState.turnPlayer !== myIdx;
  const phaseChanged = Boolean(
    prevState &&
    prevState.duelId === newState.duelId &&
    newState.phase &&
    prevState.phase !== newState.phase &&
    PHASE_BANNER_LABELS[newState.phase]
  );
  const shouldAnnouncePhase = phaseChanged && !enqueuedTurnBanner && (
    isOppOrAiTurn
      ? newState.phase === 'BP'
      : (newState.phase === 'BP' || newState.phase === 'MP2' || newState.phase === 'EP')
  );

  if (shouldAnnouncePhase) {
    sfx.playPhaseChange();
    const phaseKey = `phase:${newState.duelId || 'duel'}:${newState.turnCount}:${newState.turnPlayer}:${newState.phase}`;
    if (!turnBannerState.seenKeys.has(phaseKey)) {
      turnBannerState.seenKeys.add(phaseKey);
      // Coalesce: keep at most 1 pending phase banner in queue (replace any older pending phase banner)
      turnBannerState.queue = turnBannerState.queue.filter((item) => !item.isPhaseBanner);
      turnBannerState.queue.push(
        getPhaseBannerDisplay(newState.phase, newState.turnCount, newState.turnPlayer, myIdx)
      );
    }
  }

  // Hard cap queue to 2 entries (at most 1 turn + 1 phase) so stale banners can never pile up
  if (turnBannerState.queue.length > 2) {
    turnBannerState.queue = turnBannerState.queue.slice(-2);
  }

  pumpTurnBannerQueue();
}

export function playBoardDiffAnimations(prev, newState, myIdx) {
  if (!prev || !newState || prev.duelId !== newState.duelId) return;
  const oppIdx = 1 - myIdx;
  const me = newState.players[myIdx];
  const opp = newState.players[oppIdx];

  // 1. Floating LP Delta Popups
  if (me.lp !== prev.selfLp) {
    spawnLpDeltaPopup(document.getElementById('self-lp-value'), me.lp - prev.selfLp);
  }
  if (opp.lp !== prev.oppLp) {
    spawnLpDeltaPopup(document.getElementById('opp-lp-value'), opp.lp - prev.oppLp);
  }

  // 2. Card Placing, Summon Mechanics (Fusion/Synchro/Xyz/Link/Ritual), Spell Activation, Trap & Monster Flips
  const prevSeq = Number(prev.lastEventSeq || 0);
  const hasOcgEventStream = Array.isArray(newState.recentEvents) && typeof newState.eventSeq === 'number';
  const freshOcgEvents = hasOcgEventStream
    ? newState.recentEvents
        .filter((ev) => ev && (typeof ev.seq !== 'number' || ev.seq > prevSeq))
        .sort((a, b) => Number(a.seq || 0) - Number(b.seq || 0))
    : [];

  if (prev.isInitialRender || !hasOcgEventStream) {
    playLegacyBoardDiffAnimations(prev, newState, myIdx);
  } else if (freshOcgEvents.length > 0 && Number(newState.eventSeq || 0) > prevSeq) {
    playEventDrivenAnimations(prev, newState, myIdx, freshOcgEvents);
  }

  // 2b. Newly negated field card SFX + shatter cue
  if (prev.negatedIds) {
    for (const p of [me, opp]) {
      const fieldArr = [...(p?.mmz || []), ...(p?.stz || []), ...(p?.emzSlots || []), p?.emz, p?.fieldSpell];
      for (const fc of fieldArr) {
        if (fc?.effectsNegated && fc.instanceId && !prev.negatedIds.has(fc.instanceId)) {
          const el = document.querySelector(`.duel-card[data-instance-id="${fc.instanceId}"]`);
          const rect = getRectIfVisible(el);
          if (rect) {
            const c = rectCenter(rect);
            if (c) vfx3d.playShatter3d(c.x, c.y, '#fb7185');
            sfx.playNegate(rect);
          }
        }
      }
    }
  }

  // 3. Battle Attack Lunge & Slash VFX (with Lethal Finisher escalation)
  const battle = newState.lastBattleEvent;
  const lethalMeta = isBattleEventLethal(battle, prev, newState, myIdx);
  const isFreshBattle = Boolean(battle && Number(battle.seq || 0) > Number(prev.lastBattleSeq || 0));

  if (lethalMeta.isLethal || isFreshBattle) {
    const attackerEl = (battle.attackerInstanceId && document.querySelector(`.duel-card[data-instance-id="${battle.attackerInstanceId}"]`))
      || resolveLiveCardEl(battle.attackerPlayerIndex, battle.attackerZone || 'MMZ', battle.attackerIndex ?? 0, myIdx);
    const attackerRect = getRectIfVisible(attackerEl)
      || (battle.attackerInstanceId && isValidRect(prev.cards.get(battle.attackerInstanceId)?.rect) ? prev.cards.get(battle.attackerInstanceId).rect : null)
      || resolvePrevRect({ controller: battle.attackerPlayerIndex, zone: battle.attackerZone || 'MMZ', index: battle.attackerIndex ?? 0 }, prev, myIdx);

    let targetRect = null;
    if (battle.directAttack) {
      const isPlayerAttacking = battle.attackerPlayerIndex === myIdx;
      targetRect = isPlayerAttacking
        ? getRectIfVisible('#opp-lp-value') || prev.piles.oppHud
        : getRectIfVisible('#self-lp-value') || prev.piles.selfLp;
    } else if (battle.targetInstanceId || typeof battle.targetIndex === 'number') {
      const targetEl = (battle.targetInstanceId && document.querySelector(`.duel-card[data-instance-id="${battle.targetInstanceId}"]`))
        || resolveLiveCardEl(battle.targetPlayerIndex, battle.targetZone || 'MMZ', battle.targetIndex ?? 0, myIdx);
      targetRect = getRectIfVisible(targetEl)
        || (battle.targetInstanceId && isValidRect(prev.cards.get(battle.targetInstanceId)?.rect) ? prev.cards.get(battle.targetInstanceId).rect : null)
        || resolvePrevRect({ controller: battle.targetPlayerIndex, zone: battle.targetZone || 'MMZ', index: battle.targetIndex ?? 0 }, prev, myIdx);
    }
    if (!isValidRect(targetRect) && lethalMeta.isLethal) {
      const victimIsMe = lethalMeta.victimPlayerIndex === myIdx;
      targetRect = victimIsMe
        ? getRectIfVisible('#self-lp-value') || prev.piles.selfLp
        : getRectIfVisible('#opp-lp-value') || prev.piles.oppHud;
    }

    if (lethalMeta.isLethal) {
      spawnLethalAttackVfx(attackerRect, targetRect, attackerEl, battle, lethalMeta, prev, newState, myIdx);
    } else {
      if (isValidRect(attackerRect) && isValidRect(targetRect)) {
        sfx.playBattleDeclare(attackerRect);
      }

      if (isValidRect(attackerRect) && isValidRect(targetRect) && !prefersReducedMotion()) {
        const ac = rectCenter(attackerRect);
        const tc = rectCenter(targetRect);
        if (ac && tc) {
          vfx3d.playAttackBeam3d(ac.x, ac.y, tc.x, tc.y, Boolean(battle.directAttack));
        }
        const dx = ((targetRect.left + targetRect.width / 2) - (attackerRect.left + attackerRect.width / 2)) * 0.72;
        const dy = ((targetRect.top + targetRect.height / 2) - (attackerRect.top + attackerRect.height / 2)) * 0.72;
        if (attackerEl) {
          attackerEl.animate(
            [
              { translate: '0px 0px', scale: '1', zIndex: 30 },
              { translate: `${dx.toFixed(1)}px ${dy.toFixed(1)}px`, scale: '1.16', zIndex: 30, offset: 0.42 },
              { translate: '0px 0px', scale: '1', zIndex: 30 }
            ],
            { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
          );
        } else {
          // Attacker was destroyed during battle (mutual crash / stronger DEF): play a crisp ghost lunge
          const prevAttacker = battle.attackerInstanceId ? prev.cards.get(battle.attackerInstanceId) : null;
          if (prevAttacker?.artSrc) {
            const ghost = document.createElement('div');
            ghost.className = 'vfx-card-ghost';
            ghost.style.left = `${attackerRect.left}px`;
            ghost.style.top = `${attackerRect.top}px`;
            ghost.style.width = `${attackerRect.width}px`;
            ghost.style.height = `${attackerRect.height}px`;
            const img = document.createElement('img');
            img.src = prevAttacker.artSrc;
            img.alt = '';
            img.className = 'vfx-ghost-img';
            ghost.appendChild(img);
            getVfxLayer().appendChild(ghost);
            const gAnim = ghost.animate(
              [
                { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 0.92 },
                { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(1.14)`, opacity: 0.96, offset: 0.48 },
                { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(0.7)`, opacity: 0 }
              ],
              { duration: 340, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'both' }
            );
            attachVfxElement(ghost, gAnim, 340);
          }
        }
      }

      if (isValidRect(targetRect)) {
        scheduleVfxTimer(() => {
          spawnBattleSlashVfx(targetRect, battle.directAttack, battle.damage);
        }, prefersReducedMotion() ? 0 : 110);
      }
    }
  }
}
