/**
 * @fileoverview Server-side weekly Master Duel Meta deck auto-update.
 *
 * - On boot: applies the freshest valid snapshot (runtime cache in `data/meta/` vs. the committed seed
 *   in `src/cards/mdm_meta_snapshot.json`), so the game always starts with the latest known meta.
 * - If that snapshot predates the current weekly slot (anchored Saturday 2026-12-05 09:00 UTC+7),
 *   it syncs from masterduelmeta.com in the background, then re-arms a timer for the next weekly slot.
 * - Failures never crash the server: the previous decks stay active and a retry is scheduled.
 *
 * Set `MDM_META_AUTO_SYNC=0` to disable network syncing (snapshots are still applied).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerRuntimeCards, applyMetaDecks, getCardById, BUILT_IN_CARDS } from '../cards/index.js';
import { checkCardStaticHealth, checkCardsInOcgCore } from '../cards/cardBugChecker.js';
import { getUiCardMeta } from '../engine/OcgCardDb.js';
import {
  syncMdmMeta,
  isValidSnapshot,
  isSnapshotStale,
  computeNextSyncAt
} from './mdmMetaSync.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..', '..');
export const MDM_SEED_SNAPSHOT_FILE = path.join(ROOT_DIR, 'src', 'cards', 'mdm_meta_snapshot.json');
export const MDM_CACHE_SNAPSHOT_FILE = path.join(ROOT_DIR, 'data', 'meta', 'mdm_meta_snapshot.json');

const RETRY_DELAY_MS = 6 * 60 * 60 * 1000;
const BOOT_SYNC_DELAY_MS = 5_000;
const SCHEDULE_FIRE_BUFFER_MS = 5_000;
const BUNDLED_CARD_IDS = new Set(BUILT_IN_CARDS.map((c) => c.id));

/** Bundled cards ship with the game, so snapshots don't need to persist them. */
export function isBundledCard(card) {
  return BUNDLED_CARD_IDS.has(card?.id);
}

/** @type {{ snapshot: object | null, syncing: boolean, lastError: string | null, nextSyncAt: number | null, timer: NodeJS.Timeout | null }} */
const state = { snapshot: null, syncing: false, lastError: null, nextSyncAt: null, timer: null };

/**
 * Resolve a passcode to a game card: local hand-authored registry first, then cards.cdb.
 * Cards that fail static schema, CDB, or Lua script checks are rejected automatically.
 * @param {string} passcode
 */
export function resolveGameCard(passcode) {
  const local = getCardById(String(passcode));
  const candidate = (local?.id && local.passcode) ? local : getUiCardMeta(Number(passcode));
  if (!candidate?.id || !candidate.passcode) return null;
  const health = checkCardStaticHealth(candidate);
  if (!health.ok) {
    console.warn(`[MDM Meta] Rejecting buggy card ${candidate.id} (${candidate.passcode}): ${health.errors.join('; ')}`);
    return null;
  }
  return candidate;
}

/**
 * Verify all candidate cards in `ocgcore-wasm` so any card with a Lua syntax or runtime bug
 * is excluded before building weekly meta decks.
 * @param {Array<Object>} cards
 */
export async function verifyMdmCandidateCards(cards) {
  return checkCardsInOcgCore(cards);
}

function readSnapshotFile(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return isValidSnapshot(parsed) ? parsed : null;
  } catch (err) {
    console.warn(`[MDM Meta] Ignoring unreadable snapshot ${path.basename(file)}:`, err.message);
    return null;
  }
}

/** Pick the most recently synced valid snapshot among the seed and the runtime cache. */
export function loadBestSnapshot() {
  const candidates = [readSnapshotFile(MDM_CACHE_SNAPSHOT_FILE), readSnapshotFile(MDM_SEED_SNAPSHOT_FILE)].filter(Boolean);
  candidates.sort((a, b) => Date.parse(b.syncedAt) - Date.parse(a.syncedAt));
  return candidates[0] || null;
}

/**
 * Register a snapshot's cards and swap it in as the active preset deck list.
 * @param {{ decks: object[], cards: object[] }} snapshot
 */
export function applySnapshot(snapshot) {
  registerRuntimeCards(snapshot.cards);
  const count = applyMetaDecks(snapshot.decks);
  state.snapshot = snapshot;
  return count;
}

/** Write atomically (tmp + rename) so a crash never leaves a half-written snapshot. */
export function writeSnapshotFile(file, snapshot) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  fs.renameSync(tmp, file);
}

function armTimer(delayMs, task) {
  if (state.timer) clearTimeout(state.timer);
  state.timer = setTimeout(task, Math.max(1_000, Math.min(delayMs, 2_147_000_000)));
  state.timer.unref?.();
}

function scheduleNextWeekly(nowMs = Date.now()) {
  state.nextSyncAt = computeNextSyncAt(nowMs);
  armTimer(state.nextSyncAt - nowMs + SCHEDULE_FIRE_BUFFER_MS, () => { void runMdmMetaSync(); });
}

/**
 * Sync now from masterduelmeta.com, persist to the runtime cache and apply. Concurrent calls coalesce.
 * @returns {Promise<{ ok: boolean, deckCount?: number, error?: string }>}
 */
export async function runMdmMetaSync() {
  if (state.syncing) return { ok: false, error: 'sync already in progress' };
  state.syncing = true;
  try {
    const snapshot = await syncMdmMeta({
      resolveCard: resolveGameCard,
      verifyCards: verifyMdmCandidateCards,
      isBundledCard
    });
    if (snapshot.rejectedBuggyCards?.length > 0) {
      console.warn(
        `[MDM Meta] Excluded ${snapshot.rejectedBuggyCards.length} buggy card(s):`,
        snapshot.rejectedBuggyCards.map((c) => `${c.passcode} (${c.name || c.id}): ${c.errors.join('; ')}`)
      );
    }
    writeSnapshotFile(MDM_CACHE_SNAPSHOT_FILE, snapshot);
    const deckCount = applySnapshot(snapshot);
    state.lastError = null;
    console.log(`[MDM Meta] Synced ${deckCount} decks from Master Duel Meta (${snapshot.totalLists} lists).`);
    scheduleNextWeekly();
    return { ok: true, deckCount };
  } catch (err) {
    state.lastError = err instanceof Error ? err.message : String(err);
    console.error('[MDM Meta] Weekly sync failed, keeping current decks:', state.lastError);
    const now = Date.now();
    state.nextSyncAt = Math.min(now + RETRY_DELAY_MS, computeNextSyncAt(now));
    armTimer(state.nextSyncAt - now, () => { void runMdmMetaSync(); });
    return { ok: false, error: state.lastError };
  } finally {
    state.syncing = false;
  }
}

/**
 * Apply the best local snapshot and start the weekly auto-update loop.
 * @param {{ autoSync?: boolean }} [opts]
 */
export function startMdmMetaScheduler({ autoSync = process.env.MDM_META_AUTO_SYNC !== '0' } = {}) {
  const best = loadBestSnapshot();
  if (best) {
    const count = applySnapshot(best);
    console.log(`[MDM Meta] Loaded ${count} meta decks (synced ${best.syncedAt}).`);
  }
  if (!autoSync) return;

  const now = Date.now();
  if (isSnapshotStale(best, now)) {
    state.nextSyncAt = now + BOOT_SYNC_DELAY_MS;
    armTimer(BOOT_SYNC_DELAY_MS, () => { void runMdmMetaSync(); });
  } else {
    scheduleNextWeekly(now);
  }
}

/** Public status for `/api/meta-decks`. */
export function getMdmMetaStatus() {
  return {
    syncedAt: state.snapshot?.syncedAt || null,
    nextSyncAt: state.nextSyncAt ? new Date(state.nextSyncAt).toISOString() : null,
    syncing: state.syncing,
    lastError: state.lastError
  };
}

/** Active snapshot (decks + cards) or null when running on the bundled fallback list. */
export function getActiveMdmSnapshot() {
  return state.snapshot;
}
