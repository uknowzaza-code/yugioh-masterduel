/**
 * Universal Automatic Boss & Animation Classifier
 * Works dynamically for ALL built-in cards, ALL ~14,000 YDK/YDKE imported cards
 * from cards.cdb, and ANY newly created AI Card Studio custom card without manual registration.
 */

export function isBossMonster(cardMeta) {
  if (!cardMeta) return false;
  if (typeof cardMeta.isBoss === 'boolean') return cardMeta.isBoss;
  if (cardMeta.kind && cardMeta.kind !== 'MONSTER') return false;

  const frame = String(cardMeta.frame || '').toUpperCase();
  if (frame === 'TOKEN') return false;

  const atk = Number(cardMeta.atk ?? -1);
  const level = Number(cardMeta.level || 0);
  const rank = Number(cardMeta.rank || 0);
  const link = Number(cardMeta.linkRating || 0);

  if (frame === 'LINK') {
    if (link >= 4) return true; // Accesscode Talker (2300), Apollousa (?), Allied Code Talker (2300), Underworld Goddess
    if (link === 3 && atk >= 2500) return true;
    return false; // Excludes Link-1/2 extenders & utility (Linkuriboh, I:P, S:P)
  }
  if (frame === 'SYNCHRO') {
    if (level >= 10) return true; // Crimson Dragon (Lv12 0 ATK), Baronne, Chengying, Psychic End Punisher
    if (level >= 8 && atk >= 2800) return true;
    return false;
  }
  if (frame === 'FUSION') {
    if (level >= 10) return true; // The Unstoppable Exodia Incarnate (0 ATK), Chimeratech Megafleet (0 ATK)
    if (level >= 8 && atk >= 2800) return true;
    if (level >= 7 && atk >= 3000) return true;
    return false; // Excludes Elder Entity N'tss (Lv4 2500), El Shaddoll Apkallone (Lv6 2500), Mudragon, Garura
  }
  if (frame === 'XYZ') {
    if (rank >= 9) return true; // AA-ZEUS, TY-PHON, Dyson Sphere
    if (rank >= 5 && atk >= 2800) return true;
    if (rank <= 4 && atk >= 2900) return true; // Ryzeal Detonator (3000), Utopic Draco Future (3000); excludes Duo Drive / Eclipse Twins / Mikailis
    return false;
  }
  if (frame === 'RITUAL') {
    if (level >= 10) return true;
    if (level >= 8 && (atk >= 2500 || atk === 0)) return true; // Ame no Murakumo no Mitsurugi (3200), etc.
    return false;
  }

  // Main Deck Bosses (Normal / Effect / Pendulum): Blue-Eyes White Dragon (3000), Nibiru (Lv11), Vidolium (Lv12 5000), Lovely Labrynth (2900)
  if (level >= 10) return true;
  if (level >= 8 && atk >= 2900) return true;
  return false;
}

export function resolveCardAnimationProfile(cardMeta, summonKind = 'NORMAL') {
  const frame = String(cardMeta?.frame || 'EFFECT').toUpperCase();
  const boss = isBossMonster(cardMeta);
  if (frame === 'FUSION') return { vfx: 'FUSION', sfxKind: 'FUSION', label: 'FUSION SUMMON', color: '#e879f9', isBoss: boss };
  if (frame === 'SYNCHRO') return { vfx: 'SYNCHRO', sfxKind: 'SYNCHRO', label: 'SYNCHRO SUMMON', color: '#4ade80', isBoss: boss };
  if (frame === 'XYZ') return { vfx: 'XYZ', sfxKind: 'XYZ', label: 'XYZ SUMMON', color: '#fbbf24', isBoss: boss };
  if (frame === 'LINK') return { vfx: 'LINK', sfxKind: 'LINK', label: 'LINK SUMMON', color: '#38bdf8', isBoss: boss };
  if (frame === 'RITUAL') return { vfx: 'RITUAL', sfxKind: 'RITUAL', label: 'RITUAL SUMMON', color: '#60a5fa', isBoss: boss };
  if (cardMeta?.isPendulum && summonKind === 'SPECIAL') {
    return { vfx: 'PENDULUM', sfxKind: 'PENDULUM', label: 'PENDULUM SUMMON', color: '#2dd4bf', isBoss: boss };
  }
  return {
    vfx: summonKind === 'SPECIAL' ? 'SPECIAL' : 'NORMAL',
    sfxKind: summonKind === 'SPECIAL' ? 'SPECIAL' : 'NORMAL',
    label: summonKind === 'SPECIAL' ? 'SPECIAL SUMMON' : 'SUMMON',
    color: boss ? '#f5c542' : (summonKind === 'SPECIAL' ? '#2dd4bf' : '#38bdf8'),
    isBoss: boss
  };
}
