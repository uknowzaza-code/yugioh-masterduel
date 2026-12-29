/**
 * @fileoverview Sanctuary Solo Gate Ladder & Progression System
 * Tiered AI Boss Gates (Tier 3 -> Tier 2 -> Tier 1 -> Sanctuary Champion) with persistent
 * localStorage clears, win streaks, unlockable Duelist Titles, and unlockable Sanctuary Playmats.
 */

const STORAGE_KEY = 'ygo_md_solo_gates_v1';

export const GATE_DEFINITIONS = [
  {
    id: 'gate_1_bronze',
    order: 1,
    tierLabel: 'GATE I · TIER 3 TRIAL',
    bossTitle: 'Keeper of the Outer Pillars',
    difficulty: 'normal',
    requiresGateId: null,
    preferredRankIndex: 6,
    rewardTitle: 'Sanctuary Initiate',
    rewardPlaymatId: 'sanctuary_gold',
    rewardPlaymatName: 'Gilded Obsidian Altar'
  },
  {
    id: 'gate_2_silver',
    order: 2,
    tierLabel: 'GATE II · TIER 2 CRUCIBLE',
    bossTitle: 'Warden of the Bronze Arch',
    difficulty: 'normal',
    requiresGateId: 'gate_1_bronze',
    preferredRankIndex: 2,
    rewardTitle: 'Duel Tactician',
    rewardPlaymatId: 'sanctuary_eclipse',
    rewardPlaymatName: 'Imperial Eclipse Sanctum'
  },
  {
    id: 'gate_3_gold',
    order: 3,
    tierLabel: 'GATE III · TIER 1 BASTION',
    bossTitle: 'Vanguard of the High Meta',
    difficulty: 'hard',
    requiresGateId: 'gate_2_silver',
    preferredRankIndex: 1,
    rewardTitle: 'Millennium Vanguard',
    rewardPlaymatId: null,
    rewardPlaymatName: null
  },
  {
    id: 'gate_4_champion',
    order: 4,
    tierLabel: 'GATE IV · APEX CHAMPION',
    bossTitle: 'Sovereign of the Duel Sanctuary',
    difficulty: 'hard',
    requiresGateId: 'gate_3_gold',
    preferredRankIndex: 0,
    rewardTitle: 'Sanctuary Sovereign',
    rewardPlaymatId: 'sanctuary_solar',
    rewardPlaymatName: 'Solar Pharaoh Sanctuary'
  }
];

function defaultProgress() {
  return {
    clearedGateIds: [],
    wins: 0,
    losses: 0,
    streak: 0,
    bestStreak: 0,
    equippedTitle: 'Challenger',
    unlockedTitles: ['Challenger'],
    unlockedPlaymats: []
  };
}

export function loadGateProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultProgress();
    const parsed = JSON.parse(raw);
    return {
      ...defaultProgress(),
      ...parsed,
      clearedGateIds: Array.isArray(parsed.clearedGateIds) ? parsed.clearedGateIds : [],
      unlockedTitles: Array.isArray(parsed.unlockedTitles) && parsed.unlockedTitles.length
        ? parsed.unlockedTitles
        : ['Challenger'],
      unlockedPlaymats: Array.isArray(parsed.unlockedPlaymats) ? parsed.unlockedPlaymats : []
    };
  } catch {
    return defaultProgress();
  }
}

export function saveGateProgress(progress) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage restriction
  }
}

export function isPlaymatUnlockedByGate(playmatId, progress = loadGateProgress()) {
  const gate = GATE_DEFINITIONS.find((g) => g.rewardPlaymatId === playmatId);
  if (!gate) return true;
  return progress.unlockedPlaymats.includes(playmatId) || progress.clearedGateIds.includes(gate.id);
}

export function getGateRequirementForPlaymat(playmatId) {
  return GATE_DEFINITIONS.find((g) => g.rewardPlaymatId === playmatId) || null;
}

export function resolveSoloGates(presetDecks = [], progress = loadGateProgress()) {
  const ranked = presetDecks.filter((d) => !d.isCustomYdk);
  return GATE_DEFINITIONS.map((def) => {
    const deck = ranked[Math.min(def.preferredRankIndex, Math.max(0, ranked.length - 1))] || ranked[0] || null;
    const isCleared = progress.clearedGateIds.includes(def.id);
    const isUnlocked = !def.requiresGateId || progress.clearedGateIds.includes(def.requiresGateId);
    return {
      ...def,
      deck,
      isCleared,
      isUnlocked
    };
  });
}

export function equipDuelistTitle(title) {
  const progress = loadGateProgress();
  if (!progress.unlockedTitles.includes(title)) return progress;
  progress.equippedTitle = title;
  saveGateProgress(progress);
  return progress;
}

/**
 * Records a Solo Duel outcome and unlocks Gate rewards when a Gate boss is defeated.
 * @param {{ isWin: boolean, gateId?: string | null }} opts
 * @returns {{ progress: Object, newlyClearedGate: Object | null }}
 */
export function recordSoloDuelOutcome({ isWin, gateId = null }) {
  const progress = loadGateProgress();
  if (isWin) {
    progress.wins += 1;
    progress.streak += 1;
    if (progress.streak > progress.bestStreak) progress.bestStreak = progress.streak;
  } else {
    progress.losses += 1;
    progress.streak = 0;
  }

  let newlyClearedGate = null;
  if (isWin && gateId) {
    const gate = GATE_DEFINITIONS.find((g) => g.id === gateId);
    if (gate && !progress.clearedGateIds.includes(gate.id)) {
      progress.clearedGateIds.push(gate.id);
      newlyClearedGate = gate;
      if (gate.rewardTitle && !progress.unlockedTitles.includes(gate.rewardTitle)) {
        progress.unlockedTitles.push(gate.rewardTitle);
        progress.equippedTitle = gate.rewardTitle;
      }
      if (gate.rewardPlaymatId && !progress.unlockedPlaymats.includes(gate.rewardPlaymatId)) {
        progress.unlockedPlaymats.push(gate.rewardPlaymatId);
      }
    }
  }

  saveGateProgress(progress);
  return { progress, newlyClearedGate };
}
