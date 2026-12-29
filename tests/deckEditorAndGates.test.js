import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import { getBanlistLimit, getBanlistLabel, auditBanlistEntries } from '../src/cards/banlist.js';
import {
  resolveSoloGates,
  recordSoloDuelOutcome,
  isPlaymatUnlockedByGate
} from '../public/js/soloGates.js';

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3097;
      srv.close(() => resolve(port));
    });
  });
}

test('Master Duel F&L Banlist limits and audit detect Forbidden/Limited/Semi-Limited accurately', () => {
  assert.equal(getBanlistLimit(55144522), 0); // Pot of Greed
  assert.equal(getBanlistLabel(0), 'FORBIDDEN');
  assert.equal(getBanlistLimit(18144506), 1); // Harpie's Feather Duster
  assert.equal(getBanlistLabel(1), 'LIMITED');
  assert.equal(getBanlistLimit(23434538), 2); // Maxx "C"
  assert.equal(getBanlistLabel(2), 'SEMI-LIMITED');
  assert.equal(getBanlistLimit(89631139), 3); // Blue-Eyes White Dragon

  const audit = auditBanlistEntries([
    { card: { id: 'cdb_55144522', passcode: 55144522, name: 'Pot of Greed' }, count: 1 },
    { card: { id: 'cdb_23434538', passcode: 23434538, name: 'Maxx "C"' }, count: 2 },
    { card: { id: 'cdb_23434538', passcode: 23434538, name: 'Maxx "C"' }, count: 1 }, // 3rd in Side -> violates Semi-Limited (2)
    { card: { id: 'cdb_89631139', passcode: 89631139, name: 'Blue-Eyes White Dragon' }, count: 3 }
  ]);
  assert.equal(audit.ok, false);
  assert.equal(audit.violations.length, 2);
});

test('Solo Gate Ladder unlocks Gate II, Title, and Playmat upon clearing Gate I', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); }
  };

  const mockDecks = Array.from({ length: 10 }, (_, i) => ({
    id: `deck_${i}`,
    name: `Meta Deck ${i + 1}`,
    isCustomYdk: false
  }));

  let gates = resolveSoloGates(mockDecks);
  assert.equal(gates[0].isUnlocked, true);
  assert.equal(gates[1].isUnlocked, false);
  assert.equal(isPlaymatUnlockedByGate('sanctuary_gold'), false);
  assert.equal(isPlaymatUnlockedByGate('ruins'), true);

  const { progress, newlyClearedGate } = recordSoloDuelOutcome({ isWin: true, gateId: 'gate_1_bronze' });
  assert.equal(newlyClearedGate?.id, 'gate_1_bronze');
  assert.equal(progress.wins, 1);
  assert.equal(progress.streak, 1);
  assert.ok(progress.unlockedTitles.includes('Sanctuary Initiate'));
  assert.equal(isPlaymatUnlockedByGate('sanctuary_gold', progress), true);

  gates = resolveSoloGates(mockDecks, progress);
  assert.equal(gates[0].isCleared, true);
  assert.equal(gates[1].isUnlocked, true);
});

test('Deck Editor Pro API enforces Strict Banlist, allows Unlimited warnings, and persists Side Deck', async () => {
  const port = await getFreePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), MDM_META_AUTO_SYNC: '0' },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const createdIds = [];
  try {
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const r = await fetch(`${base}/api/custom-decks`);
        if (r.ok) {
          ready = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(ready, true, 'Server should boot for Deck Editor Pro API test');

    // 1. Strict mode blocks Forbidden Pot of Greed (55144522)
    const strictRes = await fetch(`${base}/api/custom-decks/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '__STRICT_BAN_TEST__',
        banlistMode: 'strict',
        mainDeckRecipe: [
          { passcode: 55144522, count: 1 },
          { passcode: 89631139, count: 3 }
        ],
        extraDeckRecipe: [],
        sideDeckRecipe: []
      })
    });
    assert.equal(strictRes.status, 400);
    const strictData = await strictRes.json();
    assert.equal(strictData.ok, false);
    assert.ok(Array.isArray(strictData.banlistViolations) && strictData.banlistViolations.length === 1);

    // 2. Unlimited mode saves with warning + preserves Side Deck
    const unlimRes = await fetch(`${base}/api/custom-decks/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '__UNLIM_SIDE_TEST__',
        banlistMode: 'unlimited',
        mainDeckRecipe: [
          { passcode: 55144522, count: 1 },
          { passcode: 89631139, count: 3 }
        ],
        extraDeckRecipe: [{ passcode: 84815190, count: 1 }],
        sideDeckRecipe: [{ passcode: 14558127, count: 2 }]
      })
    });
    assert.equal(unlimRes.status, 200);
    const unlimData = await unlimRes.json();
    assert.equal(unlimData.ok, true);
    createdIds.push(unlimData.deck.id);
    assert.equal(unlimData.stats.mainCount, 4);
    assert.equal(unlimData.stats.extraCount, 1);
    assert.equal(unlimData.stats.sideCount, 2);
    assert.equal(unlimData.stats.banlistViolations.length, 1);
    assert.equal(unlimData.deck.sideDeckRecipe.length, 1);

    // 3. YDK import preserves !side cards in sideDeckRecipe
    const ydkRes = await fetch(`${base}/api/custom-decks/import-ydk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: '__YDK_SIDE_TEST__',
        ydkText: '#main\n89631139\n#extra\n84815190\n!side\n14558127\n24224830'
      })
    });
    assert.equal(ydkRes.status, 200);
    const ydkData = await ydkRes.json();
    assert.equal(ydkData.ok, true);
    createdIds.push(ydkData.deck.id);
    assert.equal(ydkData.stats.sideCount, 2);
    assert.equal(ydkData.deck.sideDeckRecipe.length, 2);
  } finally {
    for (const id of createdIds) {
      try {
        await fetch(`${base}/api/custom-decks?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch {}
    }
    child.kill();
  }
});
