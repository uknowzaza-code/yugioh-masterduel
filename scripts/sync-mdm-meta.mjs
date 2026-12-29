#!/usr/bin/env node
/**
 * Sync the Master Duel Meta deck snapshot into `src/cards/mdm_meta_snapshot.json` (committed seed).
 * Run weekly by `.github/workflows/weekly-mdm-meta-sync.yml`, or manually: `npm run sync-meta`.
 * Requires the ProjectIgnis card DB (`data/ygopro/cdb`) and Lua scripts (`data/ygopro/scripts`)
 * so every new card is verified against `ocgcore-wasm` before writing the snapshot.
 */

import { syncMdmMeta } from '../src/meta/mdmMetaSync.js';
import {
  resolveGameCard,
  verifyMdmCandidateCards,
  isBundledCard,
  writeSnapshotFile,
  MDM_SEED_SNAPSHOT_FILE
} from '../src/meta/mdmMetaScheduler.js';
import { checkDecksInOcgCore } from '../src/cards/cardBugChecker.js';
import { registerRuntimeCards, getCardById } from '../src/cards/index.js';

try {
  const snapshot = await syncMdmMeta({
    resolveCard: resolveGameCard,
    verifyCards: verifyMdmCandidateCards,
    isBundledCard
  });

  if (snapshot.rejectedBuggyCards?.length > 0) {
    console.warn(`Rejected ${snapshot.rejectedBuggyCards.length} buggy card(s) during ocgcore verification:`);
    for (const bad of snapshot.rejectedBuggyCards) {
      console.warn(`  - ${bad.passcode} ${bad.name || bad.id}: ${bad.errors.join('; ')}`);
    }
  }

  registerRuntimeCards(snapshot.cards);
  const deckAudit = await checkDecksInOcgCore(snapshot.decks, { resolveCard: getCardById });
  if (!deckAudit.ok) {
    console.error('Deck audit in ocgcore-wasm failed — snapshot NOT written:');
    if (deckAudit.failures.length > 0) console.error('Failures:', JSON.stringify(deckAudit.failures, null, 2));
    if (deckAudit.warnings.length > 0) console.error('Warnings:', JSON.stringify(deckAudit.warnings, null, 2));
    process.exitCode = 1;
  } else {
    writeSnapshotFile(MDM_SEED_SNAPSHOT_FILE, snapshot);
    console.log(
      `Synced & verified ${snapshot.decks.length} decks / ${snapshot.cards.length} new cards from ${snapshot.totalLists} lists (0 ocgcore errors).`
    );
    for (const d of snapshot.decks.slice(0, 10)) console.log(`  ${d.mdmRank}. ${d.name} — ${d.mdmTier}`);
    if (snapshot.skippedDeckTypes.length > 0) {
      console.log(`Skipped (unresolvable/buggy cards): ${snapshot.skippedDeckTypes.join(', ')}`);
    }
  }
} catch (err) {
  console.error('MDM meta sync failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
