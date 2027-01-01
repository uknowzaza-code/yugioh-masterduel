/**
 * @fileoverview Master Duel-Style Interactive Deck Editor Pro
 * Features:
 * - Search all 13,000+ cards in cards.cdb + built-in/custom cards
 * - Main Deck (40-60), Extra Deck (0-15), and Side Deck (0-15)
 * - Master Duel F&L Banlist badges (0/1/2) with toggleable Strict / Unlimited mode
 * - 5-Card Sample Hand Tester (+ Draw 6th & Re-Draw)
 * - Direct Export YDK & Export YDKE preserving #main, #extra, and !side
 */

import {
  getCardById,
  registerRuntimeCards,
  registerCustomDecks
} from '/src/cards/index.js';
import {
  getBanlistLimit,
  getBanlistLabel,
  auditBanlistEntries
} from '/src/cards/banlist.js';
import { buildYdkeUrl } from '/src/cards/ydke.js';
import { getCardArtUrl, generateProceduralCardSvg } from './cardArt.js';
import { launchBossCutInStage } from './bossCutIn.js';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isExtraCard(card) {
  if (!card) return false;
  return Boolean(card.isExtraDeck || ['FUSION', 'SYNCHRO', 'XYZ', 'LINK'].includes(card.frame));
}

function getCardPasscode(card) {
  if (!card) return 0;
  const raw = card.passcode ?? (String(card.id || '').startsWith('cdb_') ? String(card.id).slice(4) : 0);
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : 0;
}

function renderBanlistBadgeHtml(card) {
  const limit = getBanlistLimit(card);
  if (limit >= 3) return '';
  const cls = limit === 0 ? 'de-ban-0' : (limit === 1 ? 'de-ban-1' : 'de-ban-2');
  const title = `Master Duel Banlist: ${getBanlistLabel(limit)} (max ${limit})`;
  return `<span class="de-ban-badge ${cls}" title="${escapeHtml(title)}">${limit}</span>`;
}

export function createDeckEditorController({ getLang, onDeckSaved, showToast }) {
  const state = {
    editingDeckId: null,
    name: '',
    coverCardId: '',
    banlistMode: 'unlimited', // 'unlimited' | 'strict'
    addTarget: 'auto', // 'auto' (Main/Extra) | 'side'
    mainMap: new Map(), // cardId -> { card, count }
    extraMap: new Map(), // cardId -> { card, count }
    sideMap: new Map(), // cardId -> { card, count }
    sampleHandOpen: false,
    sampleShuffledDeck: [],
    sampleHandCount: 5,
    inspectedCard: null,
    searchQuery: '',
    searchKind: 'ALL',
    searchFrame: 'ALL',
    searchResults: [],
    searchAbort: null,
    searchTimer: null,
    initialized: false
  };

  function getTotals() {
    let main = 0;
    let extra = 0;
    let side = 0;
    for (const entry of state.mainMap.values()) main += entry.count;
    for (const entry of state.extraMap.values()) extra += entry.count;
    for (const entry of state.sideMap.values()) side += entry.count;
    return { main, extra, side };
  }

  function getTotalCopiesOfCard(cardId) {
    return (
      (state.mainMap.get(cardId)?.count || 0) +
      (state.extraMap.get(cardId)?.count || 0) +
      (state.sideMap.get(cardId)?.count || 0)
    );
  }

  function getEffectiveCopyLimit(card) {
    return state.banlistMode === 'strict' ? getBanlistLimit(card) : 3;
  }

  function getCurrentBanlistAudit() {
    const allEntries = [
      ...state.mainMap.values(),
      ...state.extraMap.values(),
      ...state.sideMap.values()
    ];
    return auditBanlistEntries(allEntries);
  }

  function setStatus(msg, tone = '') {
    const el = document.getElementById('deck-editor-status');
    if (!el) return;
    el.textContent = msg;
    el.className = tone ? `deck-editor-status is-${tone}` : 'deck-editor-status';
  }

  function renderBanlistBanner() {
    const pill = document.getElementById('de-banlist-summary');
    const toggleBtn = document.getElementById('de-btn-banlist-mode');
    const audit = getCurrentBanlistAudit();
    if (toggleBtn) {
      toggleBtn.textContent = state.banlistMode === 'strict' ? 'Banlist: Strict MD' : 'Banlist: Unlimited';
      toggleBtn.classList.toggle('is-strict', state.banlistMode === 'strict');
    }
    if (pill) {
      if (audit.ok) {
        pill.textContent = 'MD Legal';
        pill.className = 'de-banlist-pill is-legal';
        pill.title = 'Zero Master Duel Forbidden & Limited violations';
      } else {
        const names = audit.violations.map((v) => `${v.name} (${v.count}/${v.limit})`).join(', ');
        pill.textContent = `F&L: ${audit.violations.length} alert${audit.violations.length > 1 ? 's' : ''}`;
        pill.className = 'de-banlist-pill is-alert';
        pill.title = `Master Duel F&L warnings: ${names}`;
      }
    }
  }

  function renderInspector() {
    const box = document.getElementById('deck-editor-inspector');
    if (!box) return;
    const card = state.inspectedCard;
    if (!card) {
      box.innerHTML = `<div class="de-inspector-empty">Hover or select any card to inspect stats, effect text, Master Duel F&amp;L limit, and add or remove copies.</div>`;
      return;
    }
    const artUrl = getCardArtUrl(card);
    const copies = getTotalCopiesOfCard(card.id);
    const maxCopies = getEffectiveCopyLimit(card);
    const mdLimit = getBanlistLimit(card);
    const mdLabel = getBanlistLabel(mdLimit);
    const isCover = state.coverCardId === card.id;
    const statLine = card.kind === 'MONSTER'
      ? (card.frame === 'LINK'
        ? `ATK ${card.atk ?? 0} / LINK-${card.linkRating || 1}`
        : `ATK ${card.atk ?? 0} / DEF ${card.def ?? 0}`)
      : `${card.kind} (${card.subtype || 'Normal'})`;
    const subLine = card.kind === 'MONSTER'
      ? [
          card.attribute,
          card.race,
          card.frame,
          card.rank ? `Rank ${card.rank}` : (card.level ? `Lv.${card.level}` : '')
        ].filter(Boolean).join(' / ')
      : card.kind;

    box.innerHTML = `
      <div class="de-insp-art-frame">
        <img class="de-insp-art" src="${escapeHtml(artUrl)}" alt="${escapeHtml(card.name)}" />
        ${renderBanlistBadgeHtml(card)}
      </div>
      <div class="de-insp-name">${escapeHtml(card.name)}</div>
      <div class="de-insp-meta">${escapeHtml(subLine)}</div>
      <div class="de-insp-stats">${escapeHtml(statLine)}</div>
      <div class="de-insp-ban-note is-limit-${mdLimit}">Master Duel F&amp;L: ${escapeHtml(mdLabel)} (max ${mdLimit})</div>
      <div class="de-insp-actions">
        <button type="button" class="btn-gold btn-sm" id="de-insp-add" ${copies >= maxCopies ? 'disabled' : ''}>+ Deck (${copies}/${maxCopies})</button>
        <button type="button" class="btn-secondary btn-sm" id="de-insp-add-side" ${copies >= maxCopies ? 'disabled' : ''}>+ Side</button>
        <button type="button" class="btn-secondary btn-sm" id="de-insp-rem" ${copies <= 0 ? 'disabled' : ''}>- Remove</button>
        <button type="button" class="btn-mini" id="de-insp-cover" ${copies <= 0 || isCover ? 'disabled' : ''}>${isCover ? 'Cover Art' : 'Set Cover'}</button>
        ${card.kind === 'MONSTER' ? '<button type="button" class="btn-mini btn-cutin-preview" id="de-insp-preview-cutin" title="Preview Full-Stage Boss Cut-In for this monster">Preview Cut-In</button>' : ''}
      </div>
      <div class="de-insp-desc">${escapeHtml(card.description || card.descriptionTh || 'No effect text.')}</div>
    `;
    const img = box.querySelector('.de-insp-art');
    if (img) {
      img.addEventListener('error', () => {
        img.src = generateProceduralCardSvg(card);
      }, { once: true });
    }
    box.querySelector('#de-insp-add')?.addEventListener('click', () => addCard(card, 'auto'));
    box.querySelector('#de-insp-add-side')?.addEventListener('click', () => addCard(card, 'side'));
    box.querySelector('#de-insp-rem')?.addEventListener('click', () => removeCard(card.id));
    box.querySelector('#de-insp-cover')?.addEventListener('click', () => {
      state.coverCardId = card.id;
      renderDeckPanes();
      renderInspector();
    });
    box.querySelector('#de-insp-preview-cutin')?.addEventListener('click', () => {
      launchBossCutInStage(card, {
        forcePreview: true,
        isDeckAce: isCover,
        cameraPunch: false
      });
    });
  }

  function addCard(card, targetMode = state.addTarget) {
    if (!card || !card.id) return;
    const isSide = targetMode === 'side';
    const isExtra = !isSide && isExtraCard(card);
    const map = isSide ? state.sideMap : (isExtra ? state.extraMap : state.mainMap);
    const totals = getTotals();
    const currentCopies = getTotalCopiesOfCard(card.id);
    const maxCopies = getEffectiveCopyLimit(card);

    if (currentCopies >= maxCopies) {
      const reason = state.banlistMode === 'strict' && maxCopies < 3
        ? `Strict MD Banlist: "${card.name}" is ${getBanlistLabel(maxCopies)} (max ${maxCopies}).`
        : `Max 3 copies of "${card.name}" across Main/Extra/Side.`;
      setStatus(reason, 'warn');
      return;
    }
    if (isSide && totals.side >= 15) {
      setStatus('Side Deck is full (max 15 cards).', 'warn');
      return;
    }
    if (isExtra && totals.extra >= 15) {
      setStatus('Extra Deck is full (max 15 cards).', 'warn');
      return;
    }
    if (!isSide && !isExtra && totals.main >= 60) {
      setStatus('Main Deck is full (max 60 cards).', 'warn');
      return;
    }

    const existing = map.get(card.id);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(card.id, { card, count: 1 });
    }
    if (!state.coverCardId && !isSide) state.coverCardId = card.id;
    state.inspectedCard = card;

    const mdLimit = getBanlistLimit(card);
    if (state.banlistMode === 'unlimited' && currentCopies + 1 > mdLimit) {
      setStatus(`Banlist warning: "${card.name}" is ${getBanlistLabel(mdLimit)} (${currentCopies + 1}/${mdLimit}).`, 'warn');
    } else {
      setStatus('');
    }
    renderDeckPanes();
    renderCatalog();
    renderInspector();
  }

  function removeCard(cardId, preferredSection = null) {
    let map = null;
    if (preferredSection === 'side' && state.sideMap.has(cardId)) map = state.sideMap;
    else if (preferredSection === 'extra' && state.extraMap.has(cardId)) map = state.extraMap;
    else if (preferredSection === 'main' && state.mainMap.has(cardId)) map = state.mainMap;
    else map = state.sideMap.has(cardId) ? state.sideMap : (state.extraMap.has(cardId) ? state.extraMap : state.mainMap);

    const existing = map?.get(cardId);
    if (!existing) return;
    if (existing.count > 1) {
      existing.count -= 1;
    } else {
      map.delete(cardId);
      if (state.coverCardId === cardId && !state.mainMap.has(cardId) && !state.extraMap.has(cardId)) {
        const firstExtra = state.extraMap.keys().next().value;
        const firstMain = state.mainMap.keys().next().value;
        state.coverCardId = firstExtra || firstMain || '';
      }
    }
    setStatus('');
    renderDeckPanes();
    renderCatalog();
    renderInspector();
  }

  function sortDeck() {
    const kindWeight = (c) => (c.kind === 'MONSTER' ? 0 : c.kind === 'SPELL' ? 1 : 2);
    const sortMap = (m) => {
      const sorted = Array.from(m.entries()).sort(([, a], [, b]) => {
        const kw = kindWeight(a.card) - kindWeight(b.card);
        if (kw !== 0) return kw;
        const lvDiff = (b.card.level || b.card.rank || b.card.linkRating || 0) - (a.card.level || a.card.rank || a.card.linkRating || 0);
        if (lvDiff !== 0) return lvDiff;
        const atkDiff = (b.card.atk || 0) - (a.card.atk || 0);
        if (atkDiff !== 0) return atkDiff;
        return String(a.card.name || '').localeCompare(String(b.card.name || ''));
      });
      m.clear();
      for (const [k, v] of sorted) m.set(k, v);
    };
    sortMap(state.mainMap);
    sortMap(state.extraMap);
    sortMap(state.sideMap);
    renderDeckPanes();
  }

  function drawFreshSampleHand() {
    const expanded = [];
    for (const { card, count } of state.mainMap.values()) {
      for (let i = 0; i < count; i++) expanded.push(card);
    }
    for (let i = expanded.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [expanded[i], expanded[j]] = [expanded[j], expanded[i]];
    }
    state.sampleShuffledDeck = expanded;
    state.sampleHandCount = Math.min(5, expanded.length);
    renderSampleHand();
  }

  function renderSampleHand() {
    const panel = document.getElementById('de-sample-hand-panel');
    const strip = document.getElementById('de-sample-hand-cards');
    const statsEl = document.getElementById('de-sample-hand-stats');
    const draw6Btn = document.getElementById('de-btn-draw-6th');
    if (!panel || !strip) return;

    panel.classList.toggle('hidden', !state.sampleHandOpen);
    if (!state.sampleHandOpen) return;

    const hand = state.sampleShuffledDeck.slice(0, state.sampleHandCount);
    strip.innerHTML = '';
    if (hand.length === 0) {
      strip.innerHTML = `<div class="de-empty-zone">Add cards to your Main Deck to simulate opening hands.</div>`;
      if (statsEl) statsEl.textContent = '0 cards';
      if (draw6Btn) draw6Btn.disabled = true;
      return;
    }

    let monsters = 0;
    let spells = 0;
    let traps = 0;
    const frag = document.createDocumentFragment();
    for (const card of hand) {
      if (card.kind === 'MONSTER') monsters++;
      else if (card.kind === 'SPELL') spells++;
      else traps++;

      const tile = document.createElement('div');
      tile.className = 'de-sample-card';
      tile.innerHTML = `
        <img src="${escapeHtml(getCardArtUrl(card))}" alt="${escapeHtml(card.name)}" />
        <div class="de-tile-name">${escapeHtml(card.name)}</div>
      `;
      const img = tile.querySelector('img');
      img?.addEventListener('error', () => {
        img.src = generateProceduralCardSvg(card);
      }, { once: true });
      tile.addEventListener('mouseenter', () => {
        state.inspectedCard = card;
        renderInspector();
      });
      tile.addEventListener('click', () => {
        state.inspectedCard = card;
        renderInspector();
      });
      frag.appendChild(tile);
    }
    strip.appendChild(frag);
    if (statsEl) {
      statsEl.textContent = `Showing ${hand.length} cards: ${monsters} Monster, ${spells} Spell, ${traps} Trap`;
    }
    if (draw6Btn) {
      draw6Btn.disabled = state.sampleHandCount >= Math.min(8, state.sampleShuffledDeck.length);
    }
  }

  async function exportEditorDeck(format) {
    const deckName = String(document.getElementById('de-deck-name-input')?.value || state.name || 'Custom Deck').trim();
    const toCodes = (map) => {
      const list = [];
      for (const { card, count } of map.values()) {
        const code = getCardPasscode(card);
        if (!code) continue;
        for (let i = 0; i < count; i++) list.push(code);
      }
      return list;
    };
    const mainCodes = toCodes(state.mainMap);
    const extraCodes = toCodes(state.extraMap);
    const sideCodes = toCodes(state.sideMap);
    if (mainCodes.length === 0 && extraCodes.length === 0 && sideCodes.length === 0) {
      setStatus('Nothing to export yet.', 'warn');
      return;
    }

    let text = '';
    if (format === 'ydke') {
      text = buildYdkeUrl(mainCodes, extraCodes, sideCodes);
    } else {
      const lines = [
        `#created by Yu-Gi-Oh! Master Duel Web (${deckName})`,
        '#main',
        ...mainCodes.map(String),
        '#extra',
        ...extraCodes.map(String),
        '!side',
        ...sideCodes.map(String)
      ];
      text = lines.join('\n');
    }

    try {
      await navigator.clipboard.writeText(text);
      const label = format === 'ydke' ? 'YDKE' : 'YDK';
      showToast?.(`Copied ${label} (Main ${mainCodes.length} / Extra ${extraCodes.length} / Side ${sideCodes.length})`);
      setStatus(`Copied ${label} to clipboard.`, '');
    } catch {
      setStatus('Clipboard blocked by browser; save deck to export.', 'warn');
    }
  }

  function renderDeckSection(containerEl, map, sectionName) {
    if (!containerEl) return;
    containerEl.innerHTML = '';
    if (map.size === 0) {
      const hint = sectionName === 'side'
        ? 'Side Deck is empty (0-15). Toggle "Add to: Side" or click "+ Side" in Inspector.'
        : 'No cards yet. Search the catalog on the right and click + to add any card.';
      containerEl.innerHTML = `<div class="de-empty-zone">${hint}</div>`;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const { card, count } of map.values()) {
      const tile = document.createElement('div');
      const isCover = sectionName !== 'side' && state.coverCardId === card.id;
      const totalCopies = getTotalCopiesOfCard(card.id);
      const maxCopies = getEffectiveCopyLimit(card);
      const isOverBan = totalCopies > getBanlistLimit(card);
      tile.className = `de-card-tile${isCover ? ' is-cover' : ''}${isOverBan ? ' is-ban-violation' : ''}`;
      tile.title = `${card.name} (x${count}) - Left-click to inspect, Right-click to remove 1`;
      tile.innerHTML = `
        <img class="de-card-img" src="${escapeHtml(getCardArtUrl(card))}" alt="${escapeHtml(card.name)}" loading="lazy" decoding="async" />
        ${renderBanlistBadgeHtml(card)}
        <span class="de-count-badge">x${count}</span>
        ${isCover ? '<span class="de-cover-tag">COVER</span>' : ''}
        <div class="de-tile-controls">
          <button type="button" class="de-tile-btn de-tile-minus" title="Remove 1 copy">-</button>
          <button type="button" class="de-tile-btn de-tile-plus" title="Add 1 copy" ${totalCopies >= maxCopies ? 'disabled' : ''}>+</button>
        </div>
        <div class="de-tile-name">${escapeHtml(card.name)}</div>
      `;
      const img = tile.querySelector('img');
      img?.addEventListener('error', () => {
        img.src = generateProceduralCardSvg(card);
      }, { once: true });
      tile.addEventListener('mouseenter', () => {
        state.inspectedCard = card;
        renderInspector();
      });
      tile.addEventListener('click', () => {
        state.inspectedCard = card;
        renderInspector();
      });
      tile.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        removeCard(card.id, sectionName);
      });
      tile.querySelector('.de-tile-minus')?.addEventListener('click', (e) => {
        e.stopPropagation();
        removeCard(card.id, sectionName);
      });
      tile.querySelector('.de-tile-plus')?.addEventListener('click', (e) => {
        e.stopPropagation();
        addCard(card, sectionName === 'side' ? 'side' : 'auto');
      });
      frag.appendChild(tile);
    }
    containerEl.appendChild(frag);
  }

  function renderDeckPanes() {
    const { main, extra, side } = getTotals();
    const mainBadge = document.getElementById('de-main-count');
    const extraBadge = document.getElementById('de-extra-count');
    const sideBadge = document.getElementById('de-side-count');
    if (mainBadge) {
      mainBadge.textContent = `Main Deck: ${main} / 60`;
      mainBadge.className = `de-section-count ${main >= 40 && main <= 60 ? 'is-valid' : 'is-warn'}`;
    }
    if (extraBadge) {
      extraBadge.textContent = `Extra Deck: ${extra} / 15`;
      extraBadge.className = `de-section-count ${extra <= 15 ? 'is-valid' : 'is-warn'}`;
    }
    if (sideBadge) {
      sideBadge.textContent = `Side Deck: ${side} / 15`;
      sideBadge.className = `de-section-count ${side <= 15 ? 'is-valid' : 'is-warn'}`;
    }
    renderDeckSection(document.getElementById('de-main-grid'), state.mainMap, 'main');
    renderDeckSection(document.getElementById('de-extra-grid'), state.extraMap, 'extra');
    renderDeckSection(document.getElementById('de-side-grid'), state.sideMap, 'side');
    renderBanlistBanner();
  }

  function renderCatalog() {
    const grid = document.getElementById('de-catalog-grid');
    if (!grid) return;
    grid.innerHTML = '';
    if (!state.searchResults.length) {
      grid.innerHTML = `<div class="de-empty-zone">No matching cards found. Try searching by name (e.g. Ash Blossom, Blue-Eyes, Zeus) or passcode.</div>`;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const card of state.searchResults) {
      const copies = getTotalCopiesOfCard(card.id);
      const maxCopies = getEffectiveCopyLimit(card);
      const item = document.createElement('div');
      item.className = 'de-catalog-card';
      item.innerHTML = `
        <img class="de-catalog-img" src="${escapeHtml(getCardArtUrl(card))}" alt="${escapeHtml(card.name)}" loading="lazy" decoding="async" />
        ${renderBanlistBadgeHtml(card)}
        ${copies > 0 ? `<span class="de-count-badge">x${copies}</span>` : ''}
        <button type="button" class="de-catalog-add-btn" title="${state.addTarget === 'side' ? 'Add to Side Deck' : 'Add to Deck'}" ${copies >= maxCopies ? 'disabled' : ''}>+</button>
        <div class="de-tile-name">${escapeHtml(card.name)}</div>
      `;
      const img = item.querySelector('img');
      img?.addEventListener('error', () => {
        img.src = generateProceduralCardSvg(card);
      }, { once: true });
      item.addEventListener('mouseenter', () => {
        state.inspectedCard = card;
        renderInspector();
      });
      item.addEventListener('click', () => {
        state.inspectedCard = card;
        renderInspector();
      });
      item.addEventListener('dblclick', () => addCard(card));
      item.querySelector('.de-catalog-add-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        addCard(card);
      });
      frag.appendChild(item);
    }
    grid.appendChild(frag);
  }

  async function runCatalogSearch() {
    if (state.searchAbort) state.searchAbort.abort();
    const ctrl = new AbortController();
    state.searchAbort = ctrl;
    const countEl = document.getElementById('de-catalog-count');
    if (countEl) countEl.textContent = 'Searching...';
    try {
      const params = new URLSearchParams({
        q: state.searchQuery,
        kind: state.searchKind,
        frame: state.searchFrame,
        limit: '72'
      });
      const res = await fetch(`/api/cards/search?${params.toString()}`, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.searchResults = Array.isArray(data.cards) ? data.cards : [];
      if (countEl) countEl.textContent = `${state.searchResults.length} cards`;
      renderCatalog();
    } catch (err) {
      if (err?.name === 'AbortError') return;
      if (countEl) countEl.textContent = 'Search failed';
    }
  }

  async function saveDeck() {
    const nameInput = document.getElementById('de-deck-name-input');
    const deckName = String(nameInput?.value || '').trim();
    const { main, extra, side } = getTotals();
    if (main === 0) {
      setStatus('Add at least 1 card to Main Deck before saving.', 'error');
      return;
    }
    if (main > 60 || extra > 15 || side > 15) {
      setStatus('Limits: Main <= 60, Extra <= 15, Side <= 15.', 'error');
      return;
    }
    const audit = getCurrentBanlistAudit();
    if (state.banlistMode === 'strict' && !audit.ok) {
      const preview = audit.violations.slice(0, 3).map((v) => `${v.name} (${v.count}/${v.limit})`).join(', ');
      setStatus(`Strict MD Banlist blocked save: ${preview}`, 'error');
      return;
    }
    if (main < 40) {
      setStatus(`Warning: Main Deck has ${main} cards (standard is 40-60). Saving anyway...`, 'warn');
    }

    const saveBtn = document.getElementById('de-btn-save');
    if (saveBtn) saveBtn.disabled = true;
    try {
      const serialize = (m) => Array.from(m.values()).map(({ card, count }) => ({
        id: card.id,
        passcode: card.passcode,
        count
      }));
      const payload = {
        id: state.editingDeckId || undefined,
        name: deckName,
        coverCardId: state.coverCardId,
        banlistMode: state.banlistMode,
        mainDeckRecipe: serialize(state.mainMap),
        extraDeckRecipe: serialize(state.extraMap),
        sideDeckRecipe: serialize(state.sideMap)
      };
      const res = await fetch('/api/custom-decks/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setStatus(data.error || 'Failed to save deck.', 'error');
        return;
      }
      if (Array.isArray(data.cards)) registerRuntimeCards(data.cards);
      if (Array.isArray(data.customDecks)) registerCustomDecks(data.customDecks, { replace: true });
      document.getElementById('dialog-deck-editor')?.close();
      onDeckSaved?.(data.deck);
      const lang = getLang?.() || 'en';
      const sideMsg = data.stats.sideCount > 0 ? ` / Side ${data.stats.sideCount}` : '';
      const msg = lang === 'th'
        ? `บันทึกเด็ค "${data.deck.name}" สำเร็จ! (Main ${data.stats.mainCount} / Extra ${data.stats.extraCount}${sideMsg})`
        : `Saved deck "${data.deck.name}" (Main ${data.stats.mainCount} / Extra ${data.stats.extraCount}${sideMsg})`;
      showToast?.(msg, 'success');
    } catch (err) {
      setStatus(`Error: ${err.message}`, 'error');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  function bindOnce() {
    if (state.initialized) return;
    state.initialized = true;

    const searchInput = document.getElementById('de-catalog-search');
    searchInput?.addEventListener('input', () => {
      state.searchQuery = searchInput.value.trim();
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(runCatalogSearch, 180);
    });

    document.querySelectorAll('.de-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.de-filter-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        state.searchKind = btn.getAttribute('data-de-kind') || 'ALL';
        state.searchFrame = btn.getAttribute('data-de-frame') || 'ALL';
        runCatalogSearch();
      });
    });

    document.getElementById('de-btn-add-target')?.addEventListener('click', (e) => {
      state.addTarget = state.addTarget === 'side' ? 'auto' : 'side';
      e.currentTarget.textContent = state.addTarget === 'side' ? 'Add to: Side' : 'Add to: Main/Extra';
      e.currentTarget.classList.toggle('active', state.addTarget === 'side');
      renderCatalog();
    });

    document.getElementById('de-btn-banlist-mode')?.addEventListener('click', () => {
      state.banlistMode = state.banlistMode === 'strict' ? 'unlimited' : 'strict';
      renderDeckPanes();
      renderCatalog();
      renderInspector();
    });

    document.getElementById('de-btn-sample-hand')?.addEventListener('click', () => {
      state.sampleHandOpen = !state.sampleHandOpen;
      if (state.sampleHandOpen) drawFreshSampleHand();
      else renderSampleHand();
    });
    document.getElementById('de-btn-redraw-hand')?.addEventListener('click', drawFreshSampleHand);
    document.getElementById('de-btn-draw-6th')?.addEventListener('click', () => {
      state.sampleHandCount = Math.min(state.sampleShuffledDeck.length, state.sampleHandCount + 1);
      renderSampleHand();
    });
    document.getElementById('de-btn-close-hand')?.addEventListener('click', () => {
      state.sampleHandOpen = false;
      renderSampleHand();
    });

    document.getElementById('de-btn-export-ydk')?.addEventListener('click', () => exportEditorDeck('ydk'));
    document.getElementById('de-btn-export-ydke')?.addEventListener('click', () => exportEditorDeck('ydke'));
    document.getElementById('de-btn-sort')?.addEventListener('click', sortDeck);
    document.getElementById('de-btn-clear')?.addEventListener('click', () => {
      state.mainMap.clear();
      state.extraMap.clear();
      state.sideMap.clear();
      state.coverCardId = '';
      state.sampleHandOpen = false;
      renderSampleHand();
      renderDeckPanes();
      renderCatalog();
      renderInspector();
    });
    document.getElementById('de-btn-save')?.addEventListener('click', saveDeck);
  }

  function open(deck = null) {
    bindOnce();
    state.mainMap.clear();
    state.extraMap.clear();
    state.sideMap.clear();
    state.sampleHandOpen = false;
    state.editingDeckId = deck?.isCustomYdk ? deck.id : null;
    state.banlistMode = deck?.banlistMode === 'strict' ? 'strict' : 'unlimited';
    state.name = deck ? (deck.isCustomYdk ? deck.name : `${deck.name} (Custom)`) : 'My Custom Deck';
    state.coverCardId = deck?.coverCardId || '';

    const loadEntries = (recipe, section) => {
      for (const item of (recipe || [])) {
        const card = getCardById(item.id);
        if (!card) continue;
        const map = section === 'side' ? state.sideMap : (isExtraCard(card) ? state.extraMap : state.mainMap);
        const prev = map.get(card.id);
        const qty = Math.max(1, Math.min(3, Number(item.count) || 1));
        map.set(card.id, { card, count: Math.min(3, (prev?.count || 0) + qty) });
      }
    };
    if (deck) {
      loadEntries(deck.mainDeckRecipe, 'main');
      loadEntries(deck.extraDeckRecipe, 'extra');
      loadEntries(deck.sideDeckRecipe, 'side');
    }

    const nameInput = document.getElementById('de-deck-name-input');
    if (nameInput) nameInput.value = state.name;
    const titleEl = document.getElementById('deck-editor-heading');
    if (titleEl) {
      titleEl.textContent = deck
        ? (deck.isCustomYdk ? `Edit Deck: ${deck.name}` : `Clone & Edit: ${deck.name}`)
        : 'Create New Custom Deck';
    }

    state.inspectedCard = state.extraMap.values().next().value?.card
      || state.mainMap.values().next().value?.card
      || null;
    setStatus('');
    renderSampleHand();
    renderDeckPanes();
    renderInspector();
    document.getElementById('dialog-deck-editor')?.showModal();
    runCatalogSearch();
  }

  return { open };
}
