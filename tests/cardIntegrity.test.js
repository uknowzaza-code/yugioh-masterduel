import test from 'node:test';
import assert from 'node:assert/strict';
import { OcgDuelMode, OcgLocation, OcgPosition, OcgType } from 'ocgcore-wasm';
import { CARD_REGISTRY, expandDeckRecipe, getCardById, getPresetDeckById } from '../src/cards/index.js';
import { getCoreInitScripts, getUiCardMeta, readOcgCardData, readOcgScript } from '../src/engine/OcgCardDb.js';
import { getSharedOcgCore, YGOProEngine } from '../src/engine/YGOProEngine.js';

const RIKKA_ALIAS_PASSCODES = [
  42651293, // Primrose the Rikka Fairy Duo
  78646298, // Rikka Black Princess
  94078362, // Teardrop the Rikka Sacred Queen
  20477370, // Rikka Sacred Queen Strenna
  81611932  // Rikka Moonlit Waters
];

const REDMD_PASSCODES = [88264978, 88264979];

test('All CARD_REGISTRY cards resolve CDB data and required Lua scripts', () => {
  const missingData = [];
  const missingScripts = [];

  for (const card of CARD_REGISTRY.values()) {
    const code = Number(card.passcode);
    assert.ok(code > 0, `Card ${card.id} must have a numeric passcode`);

    const data = readOcgCardData(code);
    if (!data) {
      missingData.push({ id: card.id, name: card.name, code });
      continue;
    }

    const isPureNormal = Boolean(
      (data.type & OcgType.NORMAL) &&
      !(data.type & OcgType.EFFECT) &&
      !(data.type & OcgType.PENDULUM)
    );
    const isToken = Boolean(data.type & OcgType.TOKEN);

    if (!isPureNormal && !isToken) {
      const hasPrimary = readOcgScript(`c${code}.lua`) !== null;
      const hasAlias = data.alias ? readOcgScript(`c${data.alias}.lua`) !== null : false;
      if (!hasPrimary && !hasAlias) {
        missingScripts.push({ id: card.id, name: card.name, code, alias: data.alias });
      }
    }
  }

  assert.deepEqual(missingData, [], `Missing CDB entries: ${JSON.stringify(missingData)}`);
  assert.deepEqual(missingScripts, [], `Missing Lua scripts: ${JSON.stringify(missingScripts)}`);
});

test('Rikka official passcodes resolve prerelease CDB/scripts and mdm_rikka loads 40+15 cleanly', async () => {
  for (const code of RIKKA_ALIAS_PASSCODES) {
    const data = readOcgCardData(code);
    assert.ok(data, `readOcgCardData(${code}) should resolve via prerelease fallback`);
    assert.equal(data.code, code, `readOcgCardData(${code}).code should preserve official passcode`);

    const meta = getUiCardMeta(code);
    assert.ok(meta && meta.name, `getUiCardMeta(${code}) should return metadata`);

    const script = readOcgScript(`c${code}.lua`);
    assert.ok(script && script.includes('initial_effect'), `readOcgScript(c${code}.lua) should return Lua script`);
  }

  const rikkaDeck = getPresetDeckById('mdm_rikka');
  assert.equal(rikkaDeck.id, 'mdm_rikka');
  const mainCards = expandDeckRecipe(rikkaDeck.mainDeckRecipe).map((id) => getCardById(id));
  const extraCards = expandDeckRecipe(rikkaDeck.extraDeckRecipe).map((id) => getCardById(id));
  const allCards = [...mainCards, ...extraCards];

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.map(String).join(' '));

  const core = await getSharedOcgCore();
  let engine = null;
  try {
    engine = new YGOProEngine({
      core,
      deck1Cards: allCards,
      deck2Cards: allCards,
      isSoloVsAi: false,
      aiDifficulty: 'hard',
      aiSeed: 42
    });

    const p0 = engine.state.players[0];
    const actualMain = (p0.hand?.length || 0) + (p0.deck?.length ?? 0);
    const actualExtra = p0.extra?.length ?? 0;
    assert.equal(actualMain, 40, 'mdm_rikka Main Deck must load exactly 40 cards');
    assert.equal(actualExtra, 15, 'mdm_rikka Extra Deck must load exactly 15 cards (including Xyz monsters)');
  } finally {
    console.warn = origWarn;
    if (engine) engine.destroy();
  }

  const coreWarnings = warnings.filter((w) => w.includes('[ygopro-core'));
  assert.deepEqual(coreWarnings, [], `Unexpected ygopro-core warnings: ${JSON.stringify(coreWarnings)}`);
});

test('Red-Eyes Darkness Metal Dragon (88264978 & 88264979) loads cleanly in ocgcore-wasm', async () => {
  const core = await getSharedOcgCore();
  const { constant, utility } = getCoreInitScripts();
  const luaErrors = [];

  const handle = core.createDuel({
    flags: OcgDuelMode.MODE_MR5,
    seed: [1n, 2n, 3n, 4n],
    team1: { startingLP: 8000, startingDrawCount: 5, drawCountPerTurn: 1 },
    team2: { startingLP: 8000, startingDrawCount: 5, drawCountPerTurn: 1 },
    cardReader: (c) => readOcgCardData(c),
    scriptReader: (name) => readOcgScript(name),
    errorHandler: (type, text) => {
      const msg = String(text || '');
      if (msg && !msg.includes('c0.lua')) luaErrors.push({ type, msg });
    }
  });

  try {
    if (constant) core.loadScript(handle, 'constant.lua', constant);
    if (utility) core.loadScript(handle, 'utility.lua', utility);

    REDMD_PASSCODES.forEach((code, idx) => {
      assert.ok(readOcgScript('c88264978.lua'), 'c88264978.lua must resolve via OcgCardDb');
      core.duelNewCard(handle, {
        team: 0,
        duelist: 0,
        code,
        con: 0,
        loc: OcgLocation.DECK,
        seq: idx,
        pos: OcgPosition.FACEDOWN_DEFENSE
      });
    });
  } finally {
    core.destroyDuel(handle);
  }

  assert.deepEqual(luaErrors, [], `REDMD Lua errors: ${JSON.stringify(luaErrors)}`);
});
