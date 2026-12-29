/**
 * @fileoverview Master Duel Meta (masterduelmeta.com) weekly deck sync.
 *
 * Pure, I/O-injectable module (no `fs`, no timers):
 *  - `fetchRecentTopDecks()` pulls recent ranked/tournament top-deck lists from the public MDM API.
 *  - `buildMetaDeckSnapshot()` aggregates them into the game's preset-deck shape (top N deck types,
 *    tier derived from list share, the most "typical" legal list per deck type as the recipe).
 *  - `syncMdmMeta()` orchestrates both and returns a JSON-serialisable snapshot.
 *  - `computeNextSyncAt()` / `isSnapshotStale()` implement the weekly schedule anchored on a fixed date.
 *
 * Card resolution (passcode -> game card meta) is injected via `resolveCard`, so the server/CLI can
 * plug in the local card registry + cards.cdb while tests use fixtures.
 */

export const MDM_API_BASE = 'https://www.masterduelmeta.com/api/v1';
export const MDM_SNAPSHOT_SCHEMA_VERSION = 1;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Weekly schedule anchor: Saturday 2026-12-05 09:00 (UTC+7) - the day auto-updates started. */
export const MDM_SYNC_ANCHOR_ISO = '2026-12-05T02:00:00.000Z';

const DEFAULT_WINDOW_DAYS = 30;
const DEFAULT_DECK_LIMIT = 50;
const PAGE_SIZE = 500;
const MAX_PAGES = 20;
const CARD_BATCH_SIZE = 60;
const REQUEST_TIMEOUT_MS = 20_000;
const USER_AGENT = 'yugioh-masterduel-web/1.0 (+https://github.com/uknowzaza-code/yugioh-masterduel)';
const EXTRA_FRAMES = ['FUSION', 'SYNCHRO', 'XYZ', 'LINK'];
const THEME_COLORS = ['#38bdf8', '#a855f7', '#f43f5e', '#f59e0b', '#10b981', '#ec4899', '#6366f1', '#14b8a6', '#f97316', '#84cc16'];

/**
 * @typedef {{ card: { _id: string, name?: string }, amount: number }} MdmDeckEntry
 * @typedef {{ _id: string, created: string, deckType?: { _id: string, name: string },
 *   rankedType?: { statsWeight?: number }, main?: MdmDeckEntry[], extra?: MdmDeckEntry[], illegal?: boolean }} MdmTopDeck
 * @typedef {{ id: string, passcode: string, name?: string, frame?: string }} GameCard
 */

/**
 * Convert a deck-type name into the stable preset id used by the game (`mdm_<slug>`).
 * Matches the ids of the original hand-imported MDM Top 50 list so saved selections survive updates.
 * @param {string} name
 * @returns {string}
 */
export function deckTypeToPresetId(name) {
  const slug = String(name || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `mdm_${slug || 'unknown'}`;
}

/**
 * Map a deck type's share of recent lists to a tier label.
 * Labels starting with "Tier" are surfaced by the lobby's "Meta" filter.
 * @param {number} share 0..1
 * @returns {string}
 */
export function shareToTierLabel(share) {
  if (share >= 0.07) return 'Tier 1';
  if (share >= 0.035) return 'Tier 2';
  if (share >= 0.02) return 'Tier 3';
  if (share >= 0.01) return 'High Potential';
  return 'Top Deck';
}

/**
 * Most recent scheduled sync time at or before `nowMs`, on the weekly grid anchored at `anchorIso`.
 * @param {number} nowMs
 * @param {string} [anchorIso]
 * @param {number} [intervalMs]
 * @returns {number}
 */
export function computeLastScheduledAt(nowMs, anchorIso = MDM_SYNC_ANCHOR_ISO, intervalMs = WEEK_MS) {
  const anchor = Date.parse(anchorIso);
  if (!Number.isFinite(anchor) || !Number.isFinite(nowMs) || intervalMs <= 0) {
    throw new Error('computeLastScheduledAt: invalid anchor, now or interval');
  }
  if (nowMs < anchor) return anchor - intervalMs;
  return anchor + Math.floor((nowMs - anchor) / intervalMs) * intervalMs;
}

/**
 * Next scheduled sync time strictly after `nowMs`.
 * @param {number} nowMs
 * @param {string} [anchorIso]
 * @param {number} [intervalMs]
 * @returns {number}
 */
export function computeNextSyncAt(nowMs, anchorIso = MDM_SYNC_ANCHOR_ISO, intervalMs = WEEK_MS) {
  return computeLastScheduledAt(nowMs, anchorIso, intervalMs) + intervalMs;
}

/**
 * A snapshot is stale when it was synced before the most recent weekly slot.
 * @param {{ syncedAt?: string } | null | undefined} snapshot
 * @param {number} nowMs
 * @param {string} [anchorIso]
 * @returns {boolean}
 */
export function isSnapshotStale(snapshot, nowMs, anchorIso = MDM_SYNC_ANCHOR_ISO) {
  const syncedMs = Date.parse(snapshot?.syncedAt || '');
  if (!Number.isFinite(syncedMs)) return true;
  return syncedMs < computeLastScheduledAt(nowMs, anchorIso);
}

/**
 * Validate a snapshot loaded from disk / the network before applying it.
 * @param {unknown} snapshot
 * @returns {snapshot is { schemaVersion: number, syncedAt: string, decks: object[], cards: object[] }}
 */
export function isValidSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const s = /** @type {Record<string, unknown>} */ (snapshot);
  if (s.schemaVersion !== MDM_SNAPSHOT_SCHEMA_VERSION) return false;
  if (!Number.isFinite(Date.parse(String(s.syncedAt || '')))) return false;
  if (!Array.isArray(s.decks) || s.decks.length === 0 || !Array.isArray(s.cards)) return false;
  return s.decks.every((d) => d && typeof d.id === 'string'
    && Array.isArray(d.mainDeckRecipe) && d.mainDeckRecipe.length > 0
    && Array.isArray(d.extraDeckRecipe));
}

async function fetchJson(fetchImpl, url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`MDM API ${res.status} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetch recent top-deck lists (newest first) created within the last `windowDays`.
 * @param {{ fetchImpl?: typeof fetch, nowMs?: number, windowDays?: number }} [opts]
 * @returns {Promise<MdmTopDeck[]>}
 */
export async function fetchRecentTopDecks({ fetchImpl = fetch, nowMs = Date.now(), windowDays = DEFAULT_WINDOW_DAYS } = {}) {
  const since = new Date(nowMs - windowDays * 24 * 60 * 60 * 1000).toISOString();
  const fields = 'deckType,created,rankedType,main,extra,illegal';
  const all = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const url = `${MDM_API_BASE}/top-decks?created[$gte]=${encodeURIComponent(since)}`
      + `&sort=-created&fields=${fields}&limit=${PAGE_SIZE}&page=${page}`;
    const batch = await fetchJson(fetchImpl, url);
    if (!Array.isArray(batch)) throw new Error('MDM API: unexpected top-decks payload');
    all.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return all;
}

/**
 * Resolve MDM card `_id`s to Konami passcodes in batches.
 * @param {string[]} mdmCardIds
 * @param {{ fetchImpl?: typeof fetch }} [opts]
 * @returns {Promise<Map<string, string>>}
 */
export async function fetchCardPasscodes(mdmCardIds, { fetchImpl = fetch } = {}) {
  const unique = [...new Set(mdmCardIds.filter((id) => /^[a-f0-9]{24}$/i.test(String(id))))];
  const result = new Map();
  for (let i = 0; i < unique.length; i += CARD_BATCH_SIZE) {
    const chunk = unique.slice(i, i + CARD_BATCH_SIZE);
    const url = `${MDM_API_BASE}/cards?_id[$in]=${chunk.join(',')}&fields=_id,konamiID&limit=${chunk.length}`;
    const rows = await fetchJson(fetchImpl, url);
    if (!Array.isArray(rows)) throw new Error('MDM API: unexpected cards payload');
    for (const row of rows) {
      const code = String(row?.konamiID || '').trim();
      if (row?._id && /^\d{4,10}$/.test(code)) result.set(row._id, String(Number(code)));
    }
  }
  return result;
}

/**
 * Fetch each deck type's representative ("cover") MDM card id.
 * @param {string[]} deckTypeIds
 * @param {{ fetchImpl?: typeof fetch }} [opts]
 * @returns {Promise<Map<string, string>>} deckTypeId -> MDM card _id
 */
export async function fetchDeckTypeCovers(deckTypeIds, { fetchImpl = fetch } = {}) {
  const unique = [...new Set(deckTypeIds.filter((id) => /^[a-f0-9]{24}$/i.test(String(id))))];
  const result = new Map();
  for (let i = 0; i < unique.length; i += CARD_BATCH_SIZE) {
    const chunk = unique.slice(i, i + CARD_BATCH_SIZE);
    const url = `${MDM_API_BASE}/deck-types?_id[$in]=${chunk.join(',')}&fields=_id,card&limit=${chunk.length}`;
    const rows = await fetchJson(fetchImpl, url);
    if (!Array.isArray(rows)) throw new Error('MDM API: unexpected deck-types payload');
    for (const row of rows) {
      if (row?._id && typeof row.card === 'string') result.set(row._id, row.card);
    }
  }
  return result;
}

function isStructurallyLegal(deck) {
  if (deck?.illegal === true || !deck?.deckType?.name) return false;
  const main = Array.isArray(deck.main) ? deck.main : [];
  const extra = Array.isArray(deck.extra) ? deck.extra : [];
  const sum = (list) => list.reduce((n, e) => n + (Number(e?.amount) || 0), 0);
  const okEntries = (list) => list.every((e) => e?.card?._id && Number.isInteger(e.amount) && e.amount >= 1 && e.amount <= 3);
  const mainCount = sum(main);
  const extraCount = sum(extra);
  return okEntries(main) && okEntries(extra) && mainCount >= 40 && mainCount <= 60 && extraCount <= 15;
}

/**
 * Group legal lists by deck type and rank deck types by recent popularity.
 * @param {MdmTopDeck[]} topDecks
 * @param {number} limit
 */
export function rankDeckTypes(topDecks, limit = DEFAULT_DECK_LIMIT) {
  const groups = new Map();
  let total = 0;
  for (const deck of topDecks) {
    if (!isStructurallyLegal(deck)) continue;
    total++;
    const key = deck.deckType._id || deck.deckType.name;
    if (!groups.has(key)) {
      groups.set(key, { deckTypeId: deck.deckType._id || '', name: deck.deckType.name, lists: [], weight: 0 });
    }
    const g = groups.get(key);
    g.lists.push(deck);
    g.weight += Number(deck.rankedType?.statsWeight) || 1;
  }
  const ranked = [...groups.values()]
    .sort((a, b) => b.lists.length - a.lists.length || b.weight - a.weight || a.name.localeCompare(b.name))
    .slice(0, limit);
  return { ranked, total };
}

/**
 * Order a deck type's lists from most to least "typical": lists whose cards appear in the most other
 * lists of the same deck type score highest; ties prefer higher-weight (e.g. tournament) then newer lists.
 * @param {MdmTopDeck[]} lists
 * @returns {MdmTopDeck[]}
 */
export function orderListsByConsensus(lists) {
  const freq = new Map();
  for (const list of lists) {
    const seen = new Set([...(list.main || []), ...(list.extra || [])].map((e) => e.card._id));
    for (const id of seen) freq.set(id, (freq.get(id) || 0) + 1);
  }
  const score = (list) => {
    const entries = [...(list.main || []), ...(list.extra || [])];
    const copies = entries.reduce((n, e) => n + e.amount, 0) || 1;
    return entries.reduce((n, e) => n + (freq.get(e.card._id) || 0) * e.amount, 0) / copies;
  };
  return lists
    .map((list) => ({ list, s: score(list), w: Number(list.rankedType?.statsWeight) || 1, t: Date.parse(list.created) || 0 }))
    .sort((a, b) => b.s - a.s || b.w - a.w || b.t - a.t)
    .map((x) => x.list);
}

function toRecipe(entries, passcodes, resolveCard, usedCards) {
  const counts = new Map();
  const order = [];
  for (const entry of entries) {
    const code = passcodes.get(entry.card._id);
    const card = code ? resolveCard(code) : null;
    if (!card?.id) return null;
    usedCards.set(card.id, card);
    if (!counts.has(card.id)) {
      counts.set(card.id, 0);
      order.push(card.id);
    }
    counts.set(card.id, Math.min(3, counts.get(card.id) + entry.amount));
  }
  return order.map((id) => ({ id, count: counts.get(id) }));
}

function buildDeckObject({ name, rank, tier, listCount, share, mainDeckRecipe, extraDeckRecipe, coverCardId, styles }) {
  const mainTotal = mainDeckRecipe.reduce((n, r) => n + r.count, 0);
  const extraTotal = extraDeckRecipe.reduce((n, r) => n + r.count, 0);
  const styleText = styles.join('/');
  const sharePct = (share * 100).toFixed(1);
  return {
    id: deckTypeToPresetId(name),
    name: `${name} (MDM)`,
    nameTh: `${rank}. ${name} (${tier})`,
    mdmRank: rank,
    mdmTier: tier,
    styles,
    badge: `${tier.toUpperCase()} • ${styles.slice(0, 2).join(' / ')}`,
    themeColor: THEME_COLORS[(rank - 1) % THEME_COLORS.length],
    coverCardId,
    difficulty: `Master Duel Meta (${listCount} recent lists • ${sharePct}% • M:${mainTotal} E:${extraTotal})`,
    summary: `Competitive ${name} list auto-synced weekly from Master Duel Meta (${tier}, ${styleText}).`,
    summaryTh: `เด็ค "${name}" อัปเดตอัตโนมัติทุกสัปดาห์จาก Master Duel Meta (${tier}) สายเล่นหลัก ${styleText} จัดมาครบ Main ${mainTotal} ใบ + Extra ${extraTotal} ใบ`,
    comboGuide: [
      `1. Open with ${name} starters and search cards to establish board presence cleanly.`,
      '2. Chain Hand Traps and Quick-Play disruptions (Ash Blossom / Impermanence / Maxx "C") on your opponent\'s turn.',
      `3. Climb into Extra Deck bosses (${styles.join(' / ')}) to break boards and push for game!`
    ],
    comboGuideTh: [
      `1. เปิดเกมด้วยตัวตั้งต้นของสาย ${name} เพื่อค้นหาการ์ดหลักและเพิ่มมอนสเตอร์บนสนาม`,
      '2. ใช้ Hand Trap / การ์ดขัดจังหวะเพื่อตัดเกมฝ่ายตรงข้ามในจังหวะสำคัญด้วยระบบ Chain Link',
      `3. ต่อยอดลง Extra Deck (${styles.join(' / ')}) เพื่อปิดบอร์ดและโจมตีปิดเกม!`
    ],
    mainDeckRecipe,
    extraDeckRecipe,
    isMdmAutoSync: true
  };
}

/**
 * Pure aggregation step: turn raw MDM lists into game preset decks + the card metas they reference.
 * Lists containing any card that cannot be resolved locally are skipped (next most typical list is used).
 *
 * @param {MdmTopDeck[]} topDecks
 * @param {{
 *   passcodes: Map<string, string>,
 *   coverByDeckType?: Map<string, string>,
 *   resolveCard: (passcode: string) => GameCard | null,
 *   limit?: number
 * }} ctx
 * @returns {{ decks: object[], cards: GameCard[], totalLists: number, skippedDeckTypes: string[] }}
 */
export function buildMetaDeckSnapshot(topDecks, { passcodes, coverByDeckType = new Map(), resolveCard, limit = DEFAULT_DECK_LIMIT }) {
  if (typeof resolveCard !== 'function') throw new TypeError('buildMetaDeckSnapshot: resolveCard is required');
  const { ranked, total } = rankDeckTypes(topDecks, Number.MAX_SAFE_INTEGER);
  const decks = [];
  const usedCards = new Map();
  const skippedDeckTypes = [];
  const seenIds = new Set();

  for (const group of ranked) {
    if (decks.length >= limit) break;
    const presetId = deckTypeToPresetId(group.name);
    if (seenIds.has(presetId)) continue;

    let built = null;
    for (const list of orderListsByConsensus(group.lists)) {
      const deckCards = new Map();
      const mainDeckRecipe = toRecipe(list.main || [], passcodes, resolveCard, deckCards);
      const extraDeckRecipe = mainDeckRecipe ? toRecipe(list.extra || [], passcodes, resolveCard, deckCards) : null;
      if (!mainDeckRecipe || !extraDeckRecipe) continue;
      const mainTotal = mainDeckRecipe.reduce((n, r) => n + r.count, 0);
      if (mainTotal < 40) continue;
      built = { mainDeckRecipe, extraDeckRecipe, deckCards };
      break;
    }
    if (!built) {
      skippedDeckTypes.push(group.name);
      continue;
    }

    const styles = [...new Set(built.extraDeckRecipe
      .map((r) => built.deckCards.get(r.id)?.frame)
      .filter((f) => EXTRA_FRAMES.includes(f)))]
      .sort((a, b) => EXTRA_FRAMES.indexOf(a) - EXTRA_FRAMES.indexOf(b));
    if (styles.length === 0) styles.push('CONTROL');

    let coverCardId = built.mainDeckRecipe[0].id;
    const coverCode = passcodes.get(coverByDeckType.get(group.deckTypeId) || '');
    const coverCard = coverCode ? resolveCard(coverCode) : null;
    if (coverCard?.id) {
      coverCardId = coverCard.id;
      built.deckCards.set(coverCard.id, coverCard);
    }

    for (const [id, card] of built.deckCards) usedCards.set(id, card);
    seenIds.add(presetId);
    const share = total > 0 ? group.lists.length / total : 0;
    decks.push(buildDeckObject({
      name: group.name,
      rank: decks.length + 1,
      tier: shareToTierLabel(share),
      listCount: group.lists.length,
      share,
      mainDeckRecipe: built.mainDeckRecipe,
      extraDeckRecipe: built.extraDeckRecipe,
      coverCardId,
      styles
    }));
  }

  return { decks, cards: [...usedCards.values()], totalLists: total, skippedDeckTypes };
}

/**
 * Full network sync: fetch lists, resolve cards, optionally verify candidate cards for bugs,
 * and aggregate into a snapshot.
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   resolveCard: (passcode: string) => GameCard | null,
 *   verifyCards?: ((cards: GameCard[]) => Promise<{ failedPasscodes?: Set<string>, failedCards?: Array<Object> }>) | null,
 *   isBundledCard?: (card: GameCard) => boolean,
 *   nowMs?: number,
 *   windowDays?: number,
 *   limit?: number
 * }} opts
 */
export async function syncMdmMeta({
  fetchImpl = fetch,
  resolveCard,
  verifyCards = null,
  isBundledCard = () => false,
  nowMs = Date.now(),
  windowDays = DEFAULT_WINDOW_DAYS,
  limit = DEFAULT_DECK_LIMIT
}) {
  const topDecks = await fetchRecentTopDecks({ fetchImpl, nowMs, windowDays });
  // Resolve only what the top deck types (plus headroom for skipped types) can need.
  const { ranked } = rankDeckTypes(topDecks, Math.ceil(limit * 1.4));
  const deckTypeIds = ranked.map((g) => g.deckTypeId).filter(Boolean);
  const coverByDeckType = await fetchDeckTypeCovers(deckTypeIds, { fetchImpl });
  const cardIds = new Set(coverByDeckType.values());
  for (const g of ranked) {
    for (const list of g.lists) {
      for (const e of [...(list.main || []), ...(list.extra || [])]) cardIds.add(e.card._id);
    }
  }
  const passcodes = await fetchCardPasscodes([...cardIds], { fetchImpl });

  let safeResolveCard = resolveCard;
  let rejectedBuggyCards = [];
  if (typeof verifyCards === 'function') {
    const candidateByCode = new Map();
    for (const code of new Set(passcodes.values())) {
      const card = resolveCard(code);
      if (card?.id) candidateByCode.set(String(code), card);
    }
    const report = await verifyCards([...candidateByCode.values()]);
    const failedCards = Array.isArray(report?.failedCards) ? report.failedCards : [];
    const badPasscodes = report?.failedPasscodes instanceof Set
      ? report.failedPasscodes
      : new Set(failedCards.map((f) => String(f.passcode || '')).filter(Boolean));
    rejectedBuggyCards = failedCards;
    if (badPasscodes.size > 0) {
      safeResolveCard = (code) => (badPasscodes.has(String(code)) ? null : resolveCard(code));
    }
  }

  // Pass every list so tier shares use the full sample as denominator.
  const { decks, cards, skippedDeckTypes } = buildMetaDeckSnapshot(topDecks, {
    passcodes,
    coverByDeckType,
    resolveCard: safeResolveCard,
    limit
  });
  if (decks.length === 0) throw new Error('MDM sync produced no playable decks');

  return {
    schemaVersion: MDM_SNAPSHOT_SCHEMA_VERSION,
    source: 'https://www.masterduelmeta.com',
    syncedAt: new Date(nowMs).toISOString(),
    windowDays,
    totalLists: topDecks.length,
    skippedDeckTypes,
    rejectedBuggyCards,
    decks,
    cards: toPersistedCards(cards, isBundledCard)
  };
}

/**
 * Keep only cards the game does not already bundle, minus fields re-derivable from cards.cdb
 * (`strings`) or empty for cdb-backed cards (`effects`), to keep the snapshot/API payload small.
 * @param {GameCard[]} cards
 * @param {(card: GameCard) => boolean} isBundledCard
 * @returns {GameCard[]}
 */
export function toPersistedCards(cards, isBundledCard = () => false) {
  return cards
    .filter((card) => !isBundledCard(card))
    .map(({ strings: _strings, effects, ...rest }) => (Array.isArray(effects) && effects.length > 0 ? { ...rest, effects } : rest))
    .sort((a, b) => a.id.localeCompare(b.id));
}
