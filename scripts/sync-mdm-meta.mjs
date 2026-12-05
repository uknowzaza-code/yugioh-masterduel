#!/usr/bin/env node
/**
 * Sync the Master Duel Meta deck snapshot into `src/cards/mdm_meta_snapshot.json` (committed seed).
 * Run weekly by `.github/workflows/weekly-mdm-meta-sync.yml`, or manually: `npm run sync-meta`.
 * Requires the ProjectIgnis card DB in `data/ygopro/cdb` to resolve non-bundled cards.
 */

import { syncMdmMeta } from '../src/meta/mdmMetaSync.js';
import { resolveGameCard, isBundledCard, writeSnapshotFile, MDM_SEED_SNAPSHOT_FILE } from '../src/meta/mdmMetaScheduler.js';

try {
  const snapshot = await syncMdmMeta({ resolveCard: resolveGameCard, isBundledCard });
  writeSnapshotFile(MDM_SEED_SNAPSHOT_FILE, snapshot);
  console.log(`Synced ${snapshot.decks.length} decks / ${snapshot.cards.length} cards from ${snapshot.totalLists} lists.`);
  for (const d of snapshot.decks.slice(0, 10)) console.log(`  ${d.mdmRank}. ${d.name} — ${d.mdmTier}`);
  if (snapshot.skippedDeckTypes.length > 0) {
    console.log(`Skipped (unresolvable cards): ${snapshot.skippedDeckTypes.join(', ')}`);
  }
} catch (err) {
  console.error('MDM meta sync failed:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
