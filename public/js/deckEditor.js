/**
 * @fileoverview Master Duel-Style Interactive Deck Editor
 * Lets players edit any deck (or build a new deck from scratch) by searching all 13,000+ cards
 * in cards.cdb + built-in/custom cards, adding/removing up to 3 copies per card, setting cover art,
 * sorting, and saving directly to custom_decks.json.
 */

import {
  getCardById,
  registerRuntimeCards,
  registerCustomDecks
} from '/src/cards/index.js';
import { getCardArtUrl, generateProceduralCardSvg } from './cardArt.js';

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

export function createDeckEditorController({ getLang, onDeckSaved, showToast }) {
  const state = {
    editingDeckId: null,
    name: '',
    coverCardId: '',
    mainMap: new Map(), // cardId -> { card, count }
    extraMap: new Map(), // cardId -> { card, count }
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
    for (const entry of state.mainMap.values()) main += entry.count;
    for (const entry of state.extraMap.values()) extra += entry.count;
    return { main, extra };
  }

  function getTotalCopiesOfCard(cardId) {
    return (state.mainMap.get(cardId)?.count || 0) + (state.extraMap.get(cardId)?.count || 0);
  }

  function setStatus(msg, tone = '') {
    const el = document.getElementById('deck-editor-status');
    if (!el) return;
    el.textContent = msg;
    el.className = tone ? `deck-editor-status is-${tone}` : 'deck-editor-status';
  }

  function renderInspector() {
    const box = document.getElementById('deck-editor-inspector');
    if (!box) return;
    const card = state.inspectedCard;
    if (!card) {
      box.innerHTML = `<div class="de-inspector-empty">Hover or select any card to inspect stats, effect text, and add or remove copies.</div>`;
      return;
    }
    const artUrl = getCardArtUrl(card);
    const copies = getTotalCopiesOfCard(card.id);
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
      </div>
      <div class="de-insp-name">${escapeHtml(card.name)}</div>
      <div class="de-insp-meta">${escapeHtml(subLine)}</div>
      <div class="de-insp-stats">${escapeHtml(statLine)}</div>
      <div class="de-insp-actions">
        <button type="button" class="btn-gold btn-sm" id="de-insp-add" ${copies >= 3 ? 'disabled' : ''}>+ Add (${copies}/3)</button>
        <button type="button" class="btn-secondary btn-sm" id="de-insp-rem" ${copies <= 0 ? 'disabled' : ''}>- Remove</button>
        <button type="button" class="btn-mini" id="de-insp-cover" ${copies <= 0 || isCover ? 'disabled' : ''}>${isCover ? 'Cover Art' : 'Set Cover'}</button>
      </div>
      <div class="de-insp-desc">${escapeHtml(card.description || card.descriptionTh || 'No effect text.')}</div>
    `;
    const img = box.querySelector('.de-insp-art');
    if (img) {
      img.addEventListener('error', () => {
        img.src = generateProceduralCardSvg(card);
      }, { once: true });
    }
    box.querySelector('#de-insp-add')?.addEventListener('click', () => addCard(card));
    box.querySelector('#de-insp-rem')?.addEventListener('click', () => removeCard(card.id));
    box.querySelector('#de-insp-cover')?.addEventListener('click', () => {
      state.coverCardId = card.id;
      renderDeckPanes();
      renderInspector();
    });
  }

  function addCard(card) {
    if (!card || !card.id) return;
    const isExtra = isExtraCard(card);
    const map = isExtra ? state.extraMap : state.mainMap;
    const totals = getTotals();
    const currentCopies = getTotalCopiesOfCard(card.id);

    if (currentCopies >= 3) {
      setStatus(`Max 3 copies of "${card.name}" allowed.`, 'warn');
      return;
    }
    if (isExtra && totals.extra >= 15) {
      setStatus('Extra Deck is full (max 15 cards).', 'warn');
      return;
    }
    if (!isExtra && totals.main >= 60) {
      setStatus('Main Deck is full (max 60 cards).', 'warn');
      return;
    }

    const existing = map.get(card.id);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(card.id, { card, count: 1 });
    }
    if (!state.coverCardId) state.coverCardId = card.id;
    state.inspectedCard = card;
    setStatus('');
    renderDeckPanes();
    renderCatalog();
    renderInspector();
  }

  function removeCard(cardId) {
    const map = state.extraMap.has(cardId) ? state.extraMap : state.mainMap;
    const existing = map.get(cardId);
    if (!existing) return;
    if (existing.count > 1) {
      existing.count -= 1;
    } else {
      map.delete(cardId);
      if (state.coverCardId === cardId) {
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
    renderDeckPanes();
  }

  function renderDeckSection(containerEl, map) {
    if (!containerEl) return;
    containerEl.innerHTML = '';
    if (map.size === 0) {
      containerEl.innerHTML = `<div class="de-empty-zone">No cards yet. Search the catalog on the right and click + to add any card.</div>`;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const { card, count } of map.values()) {
      const tile = document.createElement('div');
      const isCover = state.coverCardId === card.id;
      tile.className = `de-card-tile${isCover ? ' is-cover' : ''}`;
      tile.title = `${card.name} (x${count}) - Left-click to inspect, Right-click to remove 1`;
      tile.innerHTML = `
        <img class="de-card-img" src="${escapeHtml(getCardArtUrl(card))}" alt="${escapeHtml(card.name)}" loading="lazy" decoding="async" />
        <span class="de-count-badge">x${count}</span>
        ${isCover ? '<span class="de-cover-tag">COVER</span>' : ''}
        <div class="de-tile-controls">
          <button type="button" class="de-tile-btn de-tile-minus" title="Remove 1 copy">-</button>
          <button type="button" class="de-tile-btn de-tile-plus" title="Add 1 copy" ${count >= 3 ? 'disabled' : ''}>+</button>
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
        removeCard(card.id);
      });
      tile.querySelector('.de-tile-minus')?.addEventListener('click', (e) => {
        e.stopPropagation();
        removeCard(card.id);
      });
      tile.querySelector('.de-tile-plus')?.addEventListener('click', (e) => {
        e.stopPropagation();
        addCard(card);
      });
      frag.appendChild(tile);
    }
    containerEl.appendChild(frag);
  }

  function renderDeckPanes() {
    const { main, extra } = getTotals();
    const mainBadge = document.getElementById('de-main-count');
    const extraBadge = document.getElementById('de-extra-count');
    if (mainBadge) {
      mainBadge.textContent = `Main Deck: ${main} / 60`;
      mainBadge.className = `de-section-count ${main >= 40 && main <= 60 ? 'is-valid' : 'is-warn'}`;
    }
    if (extraBadge) {
      extraBadge.textContent = `Extra Deck: ${extra} / 15`;
      extraBadge.className = `de-section-count ${extra <= 15 ? 'is-valid' : 'is-warn'}`;
    }
    renderDeckSection(document.getElementById('de-main-grid'), state.mainMap);
    renderDeckSection(document.getElementById('de-extra-grid'), state.extraMap);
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
      const item = document.createElement('div');
      item.className = 'de-catalog-card';
      item.innerHTML = `
        <img class="de-catalog-img" src="${escapeHtml(getCardArtUrl(card))}" alt="${escapeHtml(card.name)}" loading="lazy" decoding="async" />
        ${copies > 0 ? `<span class="de-count-badge">x${copies}</span>` : ''}
        <button type="button" class="de-catalog-add-btn" title="Add to Deck" ${copies >= 3 ? 'disabled' : ''}>+</button>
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
    const { main, extra } = getTotals();
    if (main === 0) {
      setStatus('Add at least 1 card to Main Deck before saving.', 'error');
      return;
    }
    if (main < 40) {
      setStatus(`Warning: Main Deck has ${main} cards (Master Rule requires 40-60). Saving anyway...`, 'warn');
    } else if (main > 60 || extra > 15) {
      setStatus('Main Deck must be <= 60 cards and Extra Deck <= 15 cards.', 'error');
      return;
    }

    const saveBtn = document.getElementById('de-btn-save');
    if (saveBtn) saveBtn.disabled = true;
    try {
      const payload = {
        id: state.editingDeckId || undefined,
        name: deckName,
        coverCardId: state.coverCardId,
        mainDeckRecipe: Array.from(state.mainMap.values()).map(({ card, count }) => ({
          id: card.id,
          passcode: card.passcode,
          count
        })),
        extraDeckRecipe: Array.from(state.extraMap.values()).map(({ card, count }) => ({
          id: card.id,
          passcode: card.passcode,
          count
        }))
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
      const msg = lang === 'th'
        ? `บันทึกเด็ค "${data.deck.name}" สำเร็จ! (Main ${data.stats.mainCount} / Extra ${data.stats.extraCount})`
        : `Saved deck "${data.deck.name}" (Main ${data.stats.mainCount} / Extra ${data.stats.extraCount})`;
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

    document.getElementById('de-btn-sort')?.addEventListener('click', sortDeck);
    document.getElementById('de-btn-clear')?.addEventListener('click', () => {
      state.mainMap.clear();
      state.extraMap.clear();
      state.coverCardId = '';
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
    state.editingDeckId = deck?.isCustomYdk ? deck.id : null;
    state.name = deck ? (deck.isCustomYdk ? deck.name : `${deck.name} (Custom)`) : 'My Custom Deck';
    state.coverCardId = deck?.coverCardId || '';

    const loadEntries = (recipe, fallbackMap) => {
      for (const item of (recipe || [])) {
        const card = getCardById(item.id);
        if (!card) continue;
        const map = isExtraCard(card) ? state.extraMap : fallbackMap;
        const prev = map.get(card.id);
        const qty = Math.max(1, Math.min(3, Number(item.count) || 1));
        map.set(card.id, { card, count: Math.min(3, (prev?.count || 0) + qty) });
      }
    };
    if (deck) {
      loadEntries(deck.mainDeckRecipe, state.mainMap);
      loadEntries(deck.extraDeckRecipe, state.extraMap);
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
    renderDeckPanes();
    renderInspector();
    document.getElementById('dialog-deck-editor')?.showModal();
    runCatalogSearch();
  }

  return { open };
}
