/**
 * @fileoverview Automatic Card & Deck Bug Checker
 * Validates new card definitions against the game schema, `cards.cdb`, Lua scripts,
 * and live `ocgcore-wasm` loading so buggy card codes are caught before entering the game.
 */

import { OcgDuelMode, OcgLocation, OcgPosition, OcgType } from 'ocgcore-wasm';
import { validateCardSchema } from './schema.js';
import { getCardById, expandDeckRecipe } from './index.js';
import { getCoreInitScripts, readOcgCardData, readOcgScript } from '../engine/OcgCardDb.js';
import { getSharedOcgCore, YGOProEngine } from '../engine/YGOProEngine.js';

/**
 * Run static health checks on a single card definition:
 *  1. `validateCardSchema(card)`
 *  2. Numeric `passcode` lookup in `cards.cdb`
 *  3. Required Lua script existence + `initial_effect` / `LoadCardScriptAlias` check
 *     (for non-Token, non-pure-Normal monsters)
 *
 * @param {Object} card
 * @param {{
 *   readData?: (code: number) => Object|null,
 *   readScript?: (name: string) => string|null,
 *   requireOcg?: boolean
 * }} [opts]
 * @returns {{ ok: boolean, id: string, passcode: string, name: string, errors: string[] }}
 */
export function checkCardStaticHealth(
  card,
  { readData = readOcgCardData, readScript = readOcgScript, requireOcg = true } = {}
) {
  const schemaResult = validateCardSchema(card);
  const errors = [...schemaResult.errors];
  const id = String(card?.id || '');
  const passcodeStr = String(card?.passcode || '');
  const name = String(card?.name || '');

  const passcode = Number(card?.passcode);
  if (!passcode || !Number.isInteger(passcode) || passcode <= 0) {
    if (requireOcg) {
      errors.push('Missing or invalid numeric passcode');
    }
    return { ok: errors.length === 0, id, passcode: passcodeStr, name, errors };
  }

  const data = readData(passcode);
  if (!data) {
    errors.push(`Missing cards.cdb entry for passcode ${passcode}`);
    return { ok: false, id, passcode: String(passcode), name, errors };
  }

  const isPureNormal = Boolean(
    (data.type & OcgType.NORMAL) &&
    !(data.type & OcgType.EFFECT) &&
    !(data.type & OcgType.PENDULUM)
  );
  const isToken = Boolean(data.type & OcgType.TOKEN);

  if (!isPureNormal && !isToken) {
    const primary = readScript(`c${passcode}.lua`);
    const alias = data.alias ? readScript(`c${data.alias}.lua`) : null;
    const scriptText = primary ?? alias;
    if (!scriptText || !String(scriptText).trim()) {
      errors.push(`Missing Lua script c${passcode}.lua${data.alias ? ` (alias c${data.alias}.lua)` : ''}`);
    } else if (!/initial_effect|LoadCardScriptAlias/.test(scriptText)) {
      errors.push(`Lua script for passcode ${passcode} is missing initial_effect / LoadCardScriptAlias`);
    }
  }

  return {
    ok: errors.length === 0,
    id,
    passcode: String(passcode),
    name,
    errors
  };
}

/**
 * Verify a batch of cards statically AND by loading each passing card's Lua script
 * inside a real `ocgcore-wasm` duel handle (`duelNewCard`).
 *
 * @param {Array<Object>} cards
 * @param {{
 *   core?: import('ocgcore-wasm').OcgCoreSync | null,
 *   readData?: (code: number) => Object|null,
 *   readScript?: (name: string) => string|null
 * }} [opts]
 * @returns {Promise<{
 *   ok: boolean,
 *   checkedCount: number,
 *   failedCards: Array<{ id: string, passcode: string, name: string, errors: string[] }>,
 *   failedPasscodes: Set<string>,
 *   initErrors: string[]
 * }>}
 */
export async function checkCardsInOcgCore(
  cards = [],
  { core = null, readData = readOcgCardData, readScript = readOcgScript } = {}
) {
  const failedByKey = new Map();
  const failedPasscodes = new Set();
  const staticPassing = [];

  const recordFailure = (card, errList) => {
    const passcode = String(card?.passcode || '');
    const id = String(card?.id || '');
    const key = passcode || id || `idx_${failedByKey.size}`;
    if (passcode) failedPasscodes.add(passcode);
    const existing = failedByKey.get(key);
    if (existing) {
      for (const e of errList) {
        if (!existing.errors.includes(e)) existing.errors.push(e);
      }
    } else {
      failedByKey.set(key, {
        id,
        passcode,
        name: String(card?.name || ''),
        errors: [...errList]
      });
    }
  };

  for (const card of cards) {
    const health = checkCardStaticHealth(card, { readData, readScript, requireOcg: true });
    if (!health.ok) {
      recordFailure(card, health.errors);
    } else {
      staticPassing.push(card);
    }
  }

  const initErrors = [];
  if (staticPassing.length > 0) {
    const ocgCore = core || await getSharedOcgCore();
    const { constant, utility } = getCoreInitScripts();
    let currentCard = null;
    let currentCardErrors = [];

    const handle = ocgCore.createDuel({
      flags: OcgDuelMode.MODE_MR5,
      seed: [1n, 2n, 3n, 4n],
      team1: { startingLP: 8000, startingDrawCount: 5, drawCountPerTurn: 1 },
      team2: { startingLP: 8000, startingDrawCount: 5, drawCountPerTurn: 1 },
      cardReader: (c) => readData(c),
      scriptReader: (name) => readScript(name),
      errorHandler: (type, text) => {
        const msg = String(text || '').trim();
        if (!msg || msg.includes('c0.lua')) return;
        const formatted = `[ocgcore ${type}] ${msg}`;
        if (currentCard) {
          currentCardErrors.push(formatted);
        } else {
          initErrors.push(formatted);
        }
      }
    });

    try {
      if (constant) ocgCore.loadScript(handle, 'constant.lua', constant);
      if (utility) ocgCore.loadScript(handle, 'utility.lua', utility);

      let seq = 0;
      for (const card of staticPassing) {
        currentCard = card;
        currentCardErrors = [];
        try {
          ocgCore.duelNewCard(handle, {
            team: 0,
            duelist: 0,
            code: Number(card.passcode),
            con: 0,
            loc: OcgLocation.DECK,
            seq: seq++,
            pos: OcgPosition.FACEDOWN_DEFENSE
          });
        } catch (err) {
          currentCardErrors.push(err instanceof Error ? err.message : String(err));
        }
        if (currentCardErrors.length > 0) {
          recordFailure(card, currentCardErrors);
        }
        currentCard = null;
      }
    } finally {
      ocgCore.destroyDuel(handle);
    }
  }

  const failedCards = [...failedByKey.values()];
  return {
    ok: failedCards.length === 0 && initErrors.length === 0,
    checkedCount: cards.length,
    failedCards,
    failedPasscodes,
    initErrors
  };
}

/**
 * Instantiate `YGOProEngine` for every deck and verify exact Main/Extra card counts
 * with zero `[ygopro-core` warnings or exceptions.
 *
 * @param {Array<Object>} decks
 * @param {{
 *   core?: import('ocgcore-wasm').OcgCoreSync | null,
 *   resolveCard?: (id: string) => Object|null
 * }} [opts]
 * @returns {Promise<{
 *   ok: boolean,
 *   checkedDecks: number,
 *   failures: Array<Object>,
 *   warnings: Array<{ deck: string, msg: string }>
 * }>}
 */
export async function checkDecksInOcgCore(
  decks = [],
  { core = null, resolveCard = getCardById } = {}
) {
  const ocgCore = core || await getSharedOcgCore();
  const failures = [];
  const warnings = [];
  const origWarn = console.warn;
  let currentDeckId = '';

  console.warn = (...args) => {
    const msg = args.map(String).join(' ');
    if (msg.includes('[ygopro-core')) {
      warnings.push({ deck: currentDeckId, msg });
    } else {
      origWarn(...args);
    }
  };

  try {
    for (const deck of decks) {
      currentDeckId = String(deck?.id || '');
      const mainRecipe = Array.isArray(deck?.mainDeckRecipe) ? deck.mainDeckRecipe : [];
      const extraRecipe = Array.isArray(deck?.extraDeckRecipe) ? deck.extraDeckRecipe : [];
      const expectedMain = mainRecipe.reduce((n, r) => n + (r.count || 1), 0);
      const expectedExtra = extraRecipe.reduce((n, r) => n + (r.count || 1), 0);
      const mainCards = expandDeckRecipe(mainRecipe).map((id) => resolveCard(id));
      const extraCards = expandDeckRecipe(extraRecipe).map((id) => resolveCard(id));
      const allCards = [...mainCards, ...extraCards];

      let eng = null;
      try {
        eng = new YGOProEngine({
          core: ocgCore,
          deck1Cards: allCards,
          deck2Cards: allCards,
          isSoloVsAi: false,
          aiDifficulty: 'normal',
          aiSeed: 7
        });
        const p0 = eng.state.players[0];
        const actualMain = (p0.hand?.length || 0) + (p0.deck?.length ?? 0);
        const actualExtra = p0.extra?.length ?? 0;
        if (actualMain !== expectedMain || actualExtra !== expectedExtra) {
          failures.push({
            deck: currentDeckId,
            expectedMain,
            actualMain,
            expectedExtra,
            actualExtra
          });
        }
      } catch (err) {
        failures.push({
          deck: currentDeckId,
          error: err instanceof Error ? err.message : String(err)
        });
      } finally {
        if (eng) eng.destroy();
      }
    }
  } finally {
    console.warn = origWarn;
  }

  return {
    ok: failures.length === 0 && warnings.length === 0,
    checkedDecks: decks.length,
    failures,
    warnings
  };
}
