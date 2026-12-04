/**
 * @fileoverview Pure Lethal Attack Prediction & Battle Finisher Detection.
 * Zero DOM dependencies so it can run both in browser UI and Node unit tests.
 */

function collectFieldMonsters(player) {
  if (!player) return [];
  const raw = [
    ...(Array.isArray(player.mmz) ? player.mmz : []),
    ...(Array.isArray(player.emzSlots) ? player.emzSlots : []),
    player.emz
  ];
  const seen = new Set();
  const out = [];
  for (const c of raw) {
    if (!c || !c.instanceId || seen.has(c.instanceId)) continue;
    seen.add(c.instanceId);
    out.push(c);
  }
  return out;
}

function readNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(0, n) : fallback;
}

function isTargetFaceDown(target) {
  if (!target) return false;
  return Boolean(
    target.isFaceDown ||
    target.position === 'SET' ||
    target.position === 'SET_DEF'
  );
}

/**
 * Predict battle damage between an attacker and target (or direct attack).
 * Never reveals hidden stats for face-down monsters.
 */
export function computeBattleDamagePreview(attacker, target, isDirect = false) {
  const atk = readNum(attacker?.currentAtk ?? attacker?.atk, 0);
  if (isDirect || !target) {
    return {
      expectedDamage: atk,
      selfDamage: 0,
      outcome: 'DIRECT',
      isKnown: true
    };
  }

  if (isTargetFaceDown(target)) {
    return {
      expectedDamage: 0,
      selfDamage: 0,
      outcome: 'UNKNOWN_SET',
      isKnown: false
    };
  }

  const pos = target.position || 'ATK';
  if (pos === 'DEF') {
    const targetDef = readNum(target.currentDef ?? target.def, 0);
    const hasPiercing = Boolean(attacker?.piercing || attacker?.hasPiercing);
    if (hasPiercing && atk > targetDef) {
      return {
        expectedDamage: atk - targetDef,
        selfDamage: 0,
        outcome: 'PIERCE_DEF',
        isKnown: true
      };
    }
    if (atk < targetDef) {
      return {
        expectedDamage: 0,
        selfDamage: targetDef - atk,
        outcome: 'BOUNCE_DEF',
        isKnown: true
      };
    }
    return {
      expectedDamage: 0,
      selfDamage: 0,
      outcome: 'DESTROY_DEF',
      isKnown: true
    };
  }

  // Face-up ATK (or default)
  const targetAtk = readNum(target.currentAtk ?? target.atk, 0);
  if (atk > targetAtk) {
    return {
      expectedDamage: atk - targetAtk,
      selfDamage: 0,
      outcome: 'DESTROY_ATK',
      isKnown: true
    };
  }
  if (atk === targetAtk) {
    return {
      expectedDamage: 0,
      selfDamage: 0,
      outcome: 'CRASH',
      isKnown: true
    };
  }
  return {
    expectedDamage: 0,
    selfDamage: targetAtk - atk,
    outcome: 'SELF_DAMAGE',
    isKnown: true
  };
}

/**
 * Evaluate whether a single declared attack is lethal to defenderLp (or self-lethal).
 */
export function evaluateAttackLethality(attacker, target, defenderLp, options = {}) {
  const isDirect = Boolean(options.isDirect || !target);
  const lp = readNum(defenderLp, 0);
  const preview = computeBattleDamagePreview(attacker, target, isDirect);
  const isLethal = lp > 0 && preview.isKnown && preview.expectedDamage >= lp;
  const attackerLp = options.attackerLp != null ? readNum(options.attackerLp, 0) : null;
  const isSelfLethal = attackerLp !== null && attackerLp > 0 && preview.selfDamage >= attackerLp;

  return {
    isLethal,
    isSelfLethal,
    expectedDamage: preview.expectedDamage,
    selfDamage: preview.selfDamage,
    remainingLp: Math.max(0, lp - preview.expectedDamage),
    overkill: isLethal ? preview.expectedDamage - lp : 0,
    outcome: preview.outcome,
    isDirect,
    isKnown: preview.isKnown
  };
}

/**
 * Analyze all legal attack declarations on the board for lethal opportunities
 * as well as incoming lethal danger during the opponent's Battle Phase.
 */
export function analyzeBoardLethalAttacks(state, legal, myIdx) {
  const oppIdx = 1 - myIdx;
  const me = state?.players?.[myIdx];
  const opp = state?.players?.[oppIdx];
  const oppLp = readNum(opp?.lp, 0);
  const selfLp = readNum(me?.lp, 0);

  const lethalAttackers = new Set();
  const lethalTargetsByAttacker = new Map();
  const anyLethalTargetIds = new Set();
  let hasDirectLethal = false;
  let hasAnySingleHitLethal = false;
  let maxSingleAttackDamage = 0;

  const selfMons = collectFieldMonsters(me);
  const oppMons = collectFieldMonsters(opp);
  const selfById = new Map(selfMons.map((m) => [m.instanceId, m]));
  const oppById = new Map(oppMons.map((m) => [m.instanceId, m]));

  const attackTargetsMap = legal?.attackTargets || {};
  for (const [attackerId, rawAtkInfo] of Object.entries(attackTargetsMap)) {
    const attacker = selfById.get(attackerId);
    if (!attacker || !rawAtkInfo) continue;

    let canDirect = false;
    const targetIds = [];
    if (Array.isArray(rawAtkInfo)) {
      for (const item of rawAtkInfo) {
        if (item?.isDirect) canDirect = true;
        else if (item?.instanceId) targetIds.push(item.instanceId);
      }
    } else {
      canDirect = Boolean(rawAtkInfo.canDirectAttack);
      for (const tId of (rawAtkInfo.targets || [])) {
        if (tId) targetIds.push(tId);
      }
    }

    const targetMap = new Map();
    let directLethal = false;
    let directDamage = 0;
    let maxLethalDamage = 0;
    let hasAnyLethal = false;

    if (canDirect) {
      const evalRes = evaluateAttackLethality(attacker, null, oppLp, {
        isDirect: true,
        attackerLp: selfLp
      });
      directDamage = evalRes.expectedDamage;
      if (evalRes.expectedDamage > maxSingleAttackDamage) {
        maxSingleAttackDamage = evalRes.expectedDamage;
      }
      if (evalRes.isLethal) {
        directLethal = true;
        hasAnyLethal = true;
        hasDirectLethal = true;
        hasAnySingleHitLethal = true;
        maxLethalDamage = Math.max(maxLethalDamage, evalRes.expectedDamage);
      }
    }

    for (const targetId of targetIds) {
      const target = oppById.get(targetId);
      if (!target) continue;
      const evalRes = evaluateAttackLethality(attacker, target, oppLp, {
        isDirect: false,
        attackerLp: selfLp
      });
      targetMap.set(targetId, evalRes);
      if (evalRes.expectedDamage > maxSingleAttackDamage) {
        maxSingleAttackDamage = evalRes.expectedDamage;
      }
      if (evalRes.isLethal) {
        hasAnyLethal = true;
        hasAnySingleHitLethal = true;
        anyLethalTargetIds.add(targetId);
        maxLethalDamage = Math.max(maxLethalDamage, evalRes.expectedDamage);
      }
    }

    if (hasAnyLethal) {
      lethalAttackers.add(attackerId);
    }

    lethalTargetsByAttacker.set(attackerId, {
      directLethal,
      directDamage,
      maxLethalDamage,
      hasAnyLethal,
      targetMap
    });
  }

  let selfLethalDanger = false;
  if (
    state &&
    state.winner == null &&
    state.turnPlayer === oppIdx &&
    state.phase === 'BP' &&
    selfLp > 0
  ) {
    for (const oppMon of oppMons) {
      if (isTargetFaceDown(oppMon) || (oppMon.position && oppMon.position !== 'ATK')) {
        continue;
      }
      if (selfMons.length === 0) {
        if (evaluateAttackLethality(oppMon, null, selfLp, { isDirect: true }).isLethal) {
          selfLethalDanger = true;
          break;
        }
      } else {
        for (const myMon of selfMons) {
          if (evaluateAttackLethality(oppMon, myMon, selfLp, { isDirect: false }).isLethal) {
            selfLethalDanger = true;
            break;
          }
        }
        if (selfLethalDanger) break;
      }
    }
  }

  return {
    lethalAttackers,
    lethalTargetsByAttacker,
    anyLethalTargetIds,
    hasDirectLethal,
    hasAnySingleHitLethal,
    maxSingleAttackDamage,
    selfLethalDanger,
    oppLp,
    selfLp
  };
}

/**
 * Determine whether the latest battle event caused a lethal finishing blow,
 * handling both immediate battle hits and post-chain battle resolutions.
 */
export function isBattleEventLethal(battle, prev, newState, myIdx) {
  if (!battle || !newState || newState.winReason === 'surrender') {
    return {
      isLethal: false,
      isFreshBattle: false,
      isPostChainLethal: false,
      isVictoryForMe: false,
      victimPlayerIndex: -1,
      damage: 0,
      isDirect: Boolean(battle?.directAttack)
    };
  }

  const battleSeq = Number(battle.seq || 0);
  const prevSeq = Number(prev?.lastBattleSeq || 0);
  const battleDmg = Number(battle.damage || 0);
  const prevDmg = Number(prev?.lastBattleDamage || 0);

  const isFreshBattle = battleSeq > prevSeq;
  const isPostChainLethal = battleSeq === prevSeq && prev?.winner == null && battleDmg > prevDmg;

  if (!isFreshBattle && !isPostChainLethal) {
    return {
      isLethal: false,
      isFreshBattle: false,
      isPostChainLethal: false,
      isVictoryForMe: false,
      victimPlayerIndex: -1,
      damage: 0,
      isDirect: Boolean(battle.directAttack)
    };
  }

  const attackerIdx = Number(battle.attackerPlayerIndex ?? -1);
  const defenderIdx = (attackerIdx === 0 || attackerIdx === 1) ? 1 - attackerIdx : -1;

  const getPrevLp = (idx) => {
    if (idx === myIdx) return readNum(prev?.selfLp, 0);
    if (idx === 1 - myIdx) return readNum(prev?.oppLp, 0);
    return 0;
  };
  const getNewLp = (idx) => readNum(newState.players?.[idx]?.lp, 0);

  const defenderPrevLp = defenderIdx >= 0 ? getPrevLp(defenderIdx) : 0;
  const defenderNewLp = defenderIdx >= 0 ? getNewLp(defenderIdx) : 0;
  const attackerPrevLp = attackerIdx >= 0 ? getPrevLp(attackerIdx) : 0;
  const attackerNewLp = attackerIdx >= 0 ? getNewLp(attackerIdx) : 0;

  const defenderDied = defenderIdx >= 0 && defenderPrevLp > 0 && (defenderNewLp <= 0 || battleDmg >= defenderPrevLp);
  const attackerDied = attackerIdx >= 0 && attackerPrevLp > 0 && attackerNewLp <= 0;

  const isLethal = Boolean(battle.isLethal || defenderDied || attackerDied);
  const victimPlayerIndex = defenderDied ? defenderIdx : (attackerDied ? attackerIdx : defenderIdx);

  const lpDelta = victimPlayerIndex >= 0
    ? Math.max(0, getPrevLp(victimPlayerIndex) - getNewLp(victimPlayerIndex))
    : 0;
  const effectiveDamage = Math.max(battleDmg, lpDelta);

  return {
    isLethal,
    isFreshBattle,
    isPostChainLethal,
    isVictoryForMe: victimPlayerIndex !== myIdx && victimPlayerIndex >= 0,
    victimPlayerIndex,
    damage: effectiveDamage,
    isDirect: Boolean(battle.directAttack)
  };
}
