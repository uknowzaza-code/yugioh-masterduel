import test from 'node:test';
import assert from 'node:assert/strict';
import { isBossMonster, resolveCardAnimationProfile } from '../src/constants/vfxClassifier.js';
import { getUiCardMeta } from '../src/engine/OcgCardDb.js';

test('Iconic Boss Monsters (including 0-ATK, low-ATK Link-4+, Ritual, and Main Deck bosses) get Boss Cut-In', () => {
  const bossPasscodes = [
    86066372, // Accesscode Talker (Link-4, 2300 ATK)
    4280258,  // Apollousa, Bow of the Goddess (Link-4, ?/0 ATK)
    63436931, // Crimson Dragon (Synchro Lv12, 0 ATK)
    83257450, // The Unstoppable Exodia Incarnate (Fusion Lv10, 0 ATK)
    89631139, // Blue-Eyes White Dragon (Main Deck Lv8, 3000 ATK)
    27204311, // Nibiru, the Primal Being (Main Deck Lv11, 3000 ATK)
    90448279, // Divine Arsenal AA-ZEUS - Sky Thunder (Xyz Rank 12, 3000 ATK)
    84815190, // Baronne de Fleur (Synchro Lv10, 3000 ATK)
    34909328  // Ryzeal Detonator (Xyz Rank 4, 3000 ATK)
  ];

  for (const code of bossPasscodes) {
    const meta = getUiCardMeta(code);
    assert.ok(meta, `Card ${code} should exist in OcgCardDb`);
    assert.equal(isBossMonster(meta), true, `${meta.name} (${meta.frame}, ATK ${meta.atk}) MUST trigger Boss Cut-In`);
  }
});

test('Non-Boss Stepping Stones, Extenders & Tokens do NOT trigger false-positive Boss Cut-Ins', () => {
  const nonBossPasscodes = [
    80532587, // Elder Entity N'tss (Fusion Lv4, 2500 ATK — GY fodder)
    14558127, // Ash Blossom & Joyous Spring (Lv3 hand trap)
    23434538, // Maxx "C" (Lv2 hand trap)
    65741786, // I:P Masquerena (Link-2)
    29301450  // S:P Little Knight (Link-2)
  ];

  for (const code of nonBossPasscodes) {
    const meta = getUiCardMeta(code);
    assert.ok(meta, `Card ${code} should exist in OcgCardDb`);
    assert.equal(isBossMonster(meta), false, `${meta.name} (${meta.frame}, ATK ${meta.atk}) should NOT trigger Boss Cut-In`);
  }

  // Synthetic stepping stones & Tokens
  assert.equal(isBossMonster({ kind: 'MONSTER', frame: 'TOKEN', level: 11, atk: 5000 }), false);
  assert.equal(isBossMonster({ kind: 'MONSTER', frame: 'XYZ', rank: 4, atk: 2500, name: 'Ryzeal Duo Drive' }), false);
  assert.equal(isBossMonster({ kind: 'MONSTER', frame: 'FUSION', level: 6, atk: 2500, name: 'El Shaddoll Apkallone' }), false);
});

test('Brand-new custom cards & YDK imports automatically receive matching 3D VFX, SFX & Boss Cut-In without manual config', () => {
  const newCustomFusionBoss = { kind: 'MONSTER', frame: 'FUSION', level: 10, atk: 3400, def: 2800, name: 'My Custom Fusion' };
  const p1 = resolveCardAnimationProfile(newCustomFusionBoss, 'SPECIAL');
  assert.deepEqual({ vfx: p1.vfx, sfxKind: p1.sfxKind, isBoss: p1.isBoss }, { vfx: 'FUSION', sfxKind: 'FUSION', isBoss: true });

  const newCustomLink4LowAtk = { kind: 'MONSTER', frame: 'LINK', linkRating: 4, atk: 2100, name: 'My Custom Link-4' };
  const p2 = resolveCardAnimationProfile(newCustomLink4LowAtk, 'SPECIAL');
  assert.deepEqual({ vfx: p2.vfx, sfxKind: p2.sfxKind, isBoss: p2.isBoss }, { vfx: 'LINK', sfxKind: 'LINK', isBoss: true });

  const newCustomStarter = { kind: 'MONSTER', frame: 'EFFECT', level: 4, atk: 1800, def: 1200, name: 'My Custom Starter' };
  const p3 = resolveCardAnimationProfile(newCustomStarter, 'NORMAL');
  assert.deepEqual({ vfx: p3.vfx, sfxKind: p3.sfxKind, isBoss: p3.isBoss }, { vfx: 'NORMAL', sfxKind: 'NORMAL', isBoss: false });

  const newCustomRitualBoss = { kind: 'MONSTER', frame: 'RITUAL', level: 8, atk: 3000, def: 2500, name: 'My Custom Ritual' };
  const p4 = resolveCardAnimationProfile(newCustomRitualBoss, 'SPECIAL');
  assert.deepEqual({ vfx: p4.vfx, sfxKind: p4.sfxKind, isBoss: p4.isBoss }, { vfx: 'RITUAL', sfxKind: 'RITUAL', isBoss: true });
});
