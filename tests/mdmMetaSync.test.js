import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deckTypeToPresetId,
  shareToTierLabel,
  computeLastScheduledAt,
  computeNextSyncAt,
  isSnapshotStale,
  isValidSnapshot,
  orderListsByConsensus,
  buildMetaDeckSnapshot,
  syncMdmMeta,
  toPersistedCards,
  MDM_SYNC_ANCHOR_ISO,
  WEEK_MS
} from '../src/meta/mdmMetaSync.js';
import { PRESET_DECKS, applyMetaDecks, getCardById, registerRuntimeCards } from '../src/cards/index.js';
import { MDM_TOP50_DECKS } from '../src/cards/decks/mdm_top50_decks.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_FILE = path.join(__dirname, '..', 'src', 'cards', 'mdm_meta_snapshot.json');

// ---------- fixtures ----------
const hex = (n) => n.toString(16).padStart(24, '0');
const CARD_DB = new Map(); // mdm _id -> { passcode, frame }
function mdmCard(n, frame = 'EFFECT') {
  const _id = hex(n);
  CARD_DB.set(_id, { passcode: String(10000000 + n), frame });
  return _id;
}
const entry = (_id, amount) => ({ card: { _id }, amount });

// 13 distinct main cards x3 + 1 = 40 cards; 3 extra monsters.
const mainIds = Array.from({ length: 14 }, (_, i) => mdmCard(i + 1));
const extraIds = [mdmCard(100, 'XYZ'), mdmCard(101, 'LINK'), mdmCard(102, 'SYNCHRO')];
const altArtOfFirst = hex(999); // different MDM _id, same passcode as mainIds[0]
CARD_DB.set(altArtOfFirst, { passcode: CARD_DB.get(mainIds[0]).passcode, frame: 'EFFECT' });
const unknownCard = mdmCard(500); // resolvable passcode, but the game has no card for it

function list({ id, type, typeId, main, extra = extraIds.map((e) => entry(e, 1)), created = '2026-12-01T00:00:00.000Z', weight = 1 }) {
  return { _id: id, created, deckType: { _id: typeId, name: type }, rankedType: { statsWeight: weight }, main, extra };
}
const standardMain = () => [...mainIds.slice(0, 13).map((m) => entry(m, 3)), entry(mainIds[13], 1)];

const resolveCard = (passcode) => {
  if (passcode === CARD_DB.get(unknownCard).passcode) return null;
  for (const v of CARD_DB.values()) {
    if (v.passcode === passcode) return { id: `cdb_${passcode}`, passcode, name: `Card ${passcode}`, frame: v.frame, strings: ['x'], effects: [] };
  }
  return null;
};
const passcodes = new Map([...CARD_DB].map(([k, v]) => [k, v.passcode]));

// ---------- tests ----------
test('deckTypeToPresetId keeps the original MDM preset ids stable', () => {
  assert.equal(deckTypeToPresetId('Elfnote'), 'mdm_elfnote');
  assert.equal(deckTypeToPresetId('D/D/D'), 'mdm_d_d_d');
  assert.equal(deckTypeToPresetId('R.B.'), 'mdm_r_b');
  assert.equal(deckTypeToPresetId('Snake-Eye Yummy'), 'mdm_snake_eye_yummy');
  const bundledIds = new Set(MDM_TOP50_DECKS.map((d) => d.id));
  for (const d of MDM_TOP50_DECKS) {
    assert.ok(bundledIds.has(deckTypeToPresetId(d.name.replace(/ \(MDM\)$/, ''))), d.name);
  }
});

test('shareToTierLabel maps list share to tiers surfaced by the Meta filter', () => {
  assert.equal(shareToTierLabel(0.1), 'Tier 1');
  assert.equal(shareToTierLabel(0.05), 'Tier 2');
  assert.equal(shareToTierLabel(0.025), 'Tier 3');
  assert.equal(shareToTierLabel(0.015), 'High Potential');
  assert.equal(shareToTierLabel(0.001), 'Top Deck');
});

test('weekly schedule is anchored on Saturday 2026-12-05 and repeats every 7 days', () => {
  const anchor = Date.parse(MDM_SYNC_ANCHOR_ISO);
  assert.equal(new Date(anchor).getUTCDay(), 6, 'anchor must be a Saturday');
  assert.equal(computeNextSyncAt(anchor + 1000), anchor + WEEK_MS);
  assert.equal(computeNextSyncAt(anchor + WEEK_MS + 1), anchor + 2 * WEEK_MS);
  assert.equal(computeLastScheduledAt(anchor + 3 * WEEK_MS + 5), anchor + 3 * WEEK_MS);
  assert.equal(computeNextSyncAt(anchor - 1000), anchor);

  const now = anchor + 2 * WEEK_MS + 3600_000;
  assert.equal(isSnapshotStale(null, now), true);
  assert.equal(isSnapshotStale({ syncedAt: 'garbage' }, now), true);
  assert.equal(isSnapshotStale({ syncedAt: new Date(anchor + WEEK_MS).toISOString() }, now), true);
  assert.equal(isSnapshotStale({ syncedAt: new Date(anchor + 2 * WEEK_MS + 60_000).toISOString() }, now), false);
  assert.throws(() => computeNextSyncAt(NaN));
});

test('orderListsByConsensus prefers the most typical list, then weight, then recency', () => {
  const typical = list({ id: 'a', type: 'X', typeId: hex(1), main: standardMain() });
  const odd = list({ id: 'b', type: 'X', typeId: hex(1), main: [...standardMain().slice(1), entry(unknownCard, 3)], weight: 10 });
  const typical2 = list({ id: 'c', type: 'X', typeId: hex(1), main: standardMain(), created: '2026-12-03T00:00:00.000Z' });
  const ordered = orderListsByConsensus([odd, typical, typical2]).map((l) => l._id);
  assert.deepEqual(ordered, ['c', 'a', 'b']);
});

test('buildMetaDeckSnapshot ranks deck types, skips unresolvable lists and merges alt arts', () => {
  const typeA = hex(7001);
  const typeB = hex(7002);
  const typeC = hex(7003);
  const altArtMain = standardMain();
  altArtMain[0] = entry(mainIds[0], 2);
  altArtMain.push(entry(altArtOfFirst, 1));
  const lists = [
    list({ id: 'a1', type: 'Alpha', typeId: typeA, main: standardMain() }),
    list({ id: 'a2', type: 'Alpha', typeId: typeA, main: standardMain() }),
    list({ id: 'a3', type: 'Alpha', typeId: typeA, main: altArtMain }),
    // Beta's most typical list has an unknown card -> falls back to its other list.
    list({ id: 'b1', type: 'Beta', typeId: typeB, main: [...standardMain().slice(0, 12), entry(unknownCard, 3), entry(mainIds[13], 1)] }),
    list({ id: 'b2', type: 'Beta', typeId: typeB, main: [...standardMain().slice(0, 12), entry(unknownCard, 3), entry(mainIds[13], 1)] }),
    list({ id: 'b3', type: 'Beta', typeId: typeB, main: standardMain(), extra: [entry(extraIds[0], 2)] }),
    // Gamma only has unplayable lists -> skipped entirely.
    list({ id: 'c1', type: 'Gamma', typeId: typeC, main: [...standardMain().slice(1), entry(unknownCard, 3)] }),
    // Illegal (too small) list is ignored.
    list({ id: 'x', type: 'Tiny', typeId: hex(7004), main: [entry(mainIds[0], 3)] })
  ];
  const snap = buildMetaDeckSnapshot(lists, { passcodes, coverByDeckType: new Map([[typeA, extraIds[0]]]), resolveCard, limit: 50 });

  assert.deepEqual(snap.decks.map((d) => d.id), ['mdm_alpha', 'mdm_beta']);
  assert.deepEqual(snap.skippedDeckTypes, ['Gamma']);
  assert.equal(snap.totalLists, 7);

  const [alpha, beta] = snap.decks;
  assert.equal(alpha.mdmRank, 1);
  assert.equal(alpha.mdmTier, 'Tier 1');
  assert.equal(alpha.coverCardId, `cdb_${CARD_DB.get(extraIds[0]).passcode}`);
  assert.deepEqual(alpha.styles, ['SYNCHRO', 'XYZ', 'LINK']);
  assert.equal(alpha.mainDeckRecipe.reduce((n, r) => n + r.count, 0), 40);
  assert.ok(alpha.mainDeckRecipe.every((r) => r.count >= 1 && r.count <= 3));
  assert.equal(new Set(alpha.mainDeckRecipe.map((r) => r.id)).size, alpha.mainDeckRecipe.length);
  assert.equal(alpha.isMdmAutoSync, true);

  assert.equal(beta.mdmRank, 2);
  assert.deepEqual(beta.extraDeckRecipe, [{ id: `cdb_${CARD_DB.get(extraIds[0]).passcode}`, count: 2 }]);
  assert.deepEqual(beta.styles, ['XYZ']);

  const cardIds = new Set(snap.cards.map((c) => c.id));
  for (const d of snap.decks) {
    for (const r of [...d.mainDeckRecipe, ...d.extraDeckRecipe]) assert.ok(cardIds.has(r.id), r.id);
    assert.ok(cardIds.has(d.coverCardId));
  }
  assert.throws(() => buildMetaDeckSnapshot(lists, { passcodes }), /resolveCard/);
});

test('syncMdmMeta fetches via the MDM API and produces a valid, compact snapshot', async () => {
  const typeA = hex(8001);
  const lists = [
    list({ id: 's1', type: 'Alpha', typeId: typeA, main: standardMain() }),
    list({ id: 's2', type: 'Alpha', typeId: typeA, main: standardMain() })
  ];
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    const u = new URL(url);
    let body;
    if (u.pathname.endsWith('/top-decks')) body = u.searchParams.get('page') === '1' ? lists : [];
    else if (u.pathname.endsWith('/deck-types')) body = [{ _id: typeA, card: extraIds[1] }];
    else if (u.pathname.endsWith('/cards')) {
      const ids = u.searchParams.get('_id[$in]').split(',');
      body = ids.filter((id) => CARD_DB.has(id)).map((id) => ({ _id: id, konamiID: CARD_DB.get(id).passcode }));
    } else throw new Error(`unexpected url ${url}`);
    return { ok: true, status: 200, json: async () => body };
  };
  const bundledPasscode = CARD_DB.get(mainIds[1]).passcode;
  const nowMs = Date.parse('2026-12-05T09:00:00.000Z');
  const snap = await syncMdmMeta({ fetchImpl, resolveCard, nowMs, isBundledCard: (c) => c.passcode === bundledPasscode });

  assert.ok(isValidSnapshot(snap));
  assert.equal(snap.syncedAt, '2026-12-05T09:00:00.000Z');
  assert.equal(snap.decks.length, 1);
  assert.equal(snap.decks[0].coverCardId, `cdb_${CARD_DB.get(extraIds[1]).passcode}`);
  assert.ok(!snap.cards.some((c) => c.passcode === bundledPasscode), 'bundled cards are not persisted');
  assert.ok(snap.cards.every((c) => !('strings' in c) && !('effects' in c)), 'heavy/empty fields stripped');
  assert.ok(calls.every((u) => u.startsWith('https://www.masterduelmeta.com/api/v1/')));
  assert.ok(calls[0].includes('created[$gte]=') && calls[0].includes('2026-11-05'));

  const failing = async () => ({ ok: false, status: 503, json: async () => ({}) });
  await assert.rejects(syncMdmMeta({ fetchImpl: failing, resolveCard, nowMs }), /503/);
});

test('toPersistedCards keeps authored effects and sorts by id', () => {
  const out = toPersistedCards([
    { id: 'b', passcode: '2', strings: [], effects: [] },
    { id: 'a', passcode: '1', effects: [{ type: 'X' }] }
  ]);
  assert.deepEqual(out, [{ id: 'a', passcode: '1', effects: [{ type: 'X' }] }, { id: 'b', passcode: '2' }]);
});

test('applyMetaDecks swaps PRESET_DECKS in place and falls back to the bundled list', () => {
  const original = [...PRESET_DECKS];
  try {
    const fake = { id: 'mdm_fake', mainDeckRecipe: [{ id: 'x', count: 3 }], extraDeckRecipe: [] };
    assert.equal(applyMetaDecks([fake, { id: 'broken' }]), 1);
    assert.equal(PRESET_DECKS[0].id, 'mdm_fake');
    assert.equal(applyMetaDecks([]), MDM_TOP50_DECKS.length);
    assert.equal(PRESET_DECKS[0].id, MDM_TOP50_DECKS[0].id);
  } finally {
    PRESET_DECKS.length = 0;
    PRESET_DECKS.push(...original);
  }
});

test('committed seed snapshot is valid and every deck is fully playable', () => {
  const snap = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  assert.ok(isValidSnapshot(snap), 'seed snapshot schema');
  assert.ok(snap.decks.length >= 10 && snap.decks.length <= 50, `deck count ${snap.decks.length}`);
  registerRuntimeCards(snap.cards);
  const ids = new Set();
  for (const deck of snap.decks) {
    assert.ok(!ids.has(deck.id), `duplicate id ${deck.id}`);
    ids.add(deck.id);
    const main = deck.mainDeckRecipe.reduce((n, r) => n + r.count, 0);
    const extra = deck.extraDeckRecipe.reduce((n, r) => n + r.count, 0);
    assert.ok(main >= 40 && main <= 60, `${deck.id} main ${main}`);
    assert.ok(extra <= 15, `${deck.id} extra ${extra}`);
    for (const r of [...deck.mainDeckRecipe, ...deck.extraDeckRecipe]) {
      assert.ok(r.count >= 1 && r.count <= 3, `${deck.id} ${r.id} x${r.count}`);
      const card = getCardById(r.id);
      assert.ok(card?.passcode, `${deck.id}: unresolved card ${r.id}`);
    }
    assert.ok(getCardById(deck.coverCardId), `${deck.id}: cover ${deck.coverCardId}`);
  }
});

test('syncMdmMeta excludes decklists containing buggy cards flagged by verifyCards', async () => {
  const typeA = hex(8101);
  const extraClean = mdmCard(250);
  const cleanMain = [...mainIds.slice(1, 14).map((m) => entry(m, 3)), entry(extraClean, 1)];
  const lists = [
    list({ id: 'bug1', type: 'Alpha', typeId: typeA, main: standardMain() }),
    list({ id: 'bug2', type: 'Alpha', typeId: typeA, main: standardMain() }),
    list({ id: 'clean1', type: 'Alpha', typeId: typeA, main: cleanMain })
  ];
  const fetchImpl = async (url) => {
    const u = new URL(url);
    let body;
    if (u.pathname.endsWith('/top-decks')) body = u.searchParams.get('page') === '1' ? lists : [];
    else if (u.pathname.endsWith('/deck-types')) body = [{ _id: typeA, card: extraIds[0] }];
    else if (u.pathname.endsWith('/cards')) {
      const ids = u.searchParams.get('_id[$in]').split(',');
      body = ids.filter((id) => CARD_DB.has(id)).map((id) => ({ _id: id, konamiID: CARD_DB.get(id).passcode }));
    } else throw new Error(`unexpected url ${url}`);
    return { ok: true, status: 200, json: async () => body };
  };
  const buggyPasscode = CARD_DB.get(mainIds[0]).passcode;
  const snap = await syncMdmMeta({
    fetchImpl,
    resolveCard,
    verifyCards: async () => ({
      failedPasscodes: new Set([buggyPasscode]),
      failedCards: [{ id: `cdb_${buggyPasscode}`, passcode: buggyPasscode, name: 'Buggy Card', errors: ['Lua syntax error'] }]
    }),
    nowMs: Date.parse('2026-12-05T09:00:00.000Z')
  });

  assert.equal(snap.rejectedBuggyCards.length, 1);
  assert.equal(snap.rejectedBuggyCards[0].passcode, buggyPasscode);
  assert.equal(snap.decks.length, 1);
  assert.ok(
    !snap.decks[0].mainDeckRecipe.some((r) => r.id === `cdb_${buggyPasscode}`),
    'clean fallback list must not include flagged buggy card'
  );
});

test('lobby UI, server endpoint, and weekly GitHub Actions workflow are wired', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'public', 'index.html'), 'utf8');
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const workflow = fs.readFileSync(path.join(root, '.github', 'workflows', 'weekly-mdm-meta-sync.yml'), 'utf8');

  assert.match(html, /id="meta-sync-status"/);
  assert.match(server, /\/api\/meta-decks/);
  assert.match(server, /startMdmMetaScheduler\(/);
  assert.match(workflow, /cron:\s*['"]0 2 \* \* 6['"]/);
  assert.match(workflow, /BabelCDB\.git/);
  assert.match(workflow, /CardScripts\.git/);
  assert.match(workflow, /scripts\/sync-mdm-meta\.mjs/);
  assert.match(workflow, /npm run validate-cards/);
  assert.match(workflow, /tests\/cardIntegrity\.test\.js/);
});
