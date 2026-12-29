/**
 * @fileoverview Master Duel Forbidden & Limited (Banlist) Registry
 * Shared between Server (Node ESM) and Browser Client (ES Modules).
 * Provides 0 (Forbidden), 1 (Limited), 2 (Semi-Limited), and 3 (Unlimited) copy limits by passcode.
 */

export const MASTER_DUEL_BANLIST = {
  // Forbidden (0 copies)
  55144522: 0, // Pot of Greed
  79571449: 0, // Graceful Charity
  74191942: 0, // Painful Choice
  44763025: 0, // Delinquent Duo
  17375316: 0, // Confiscation
  42829885: 0, // The Forceful Sentry
  61740673: 0, // Imperial Order
  5851097: 0,  // Vanity's Emptiness
  76375976: 0, // Mystic Mine
  50588353: 0, // Crystron Halqifibrax
  88581108: 0, // True King of All Calamities
  63504681: 0, // Number 86: Heroic Champion - Rhongomyniad
  83152482: 0, // Union Carrier
  3040496: 0,  // Chaos Ruler, the Chaotic Magical Dragon
  60549248: 0, // Block Dragon
  74078255: 0, // Tearlaments Merrli
  62320425: 0, // Agido the Ancient Sentinel
  25926710: 0, // Kelbek the Ancient Vanguard
  3679218: 0,  // Knightmare Mermaid
  55428242: 0, // Knightmare Goblin
  90809975: 0, // Toadally Awesome
  52085072: 0, // Substitoad
  69015963: 0, // Cyber-Stein
  85602018: 0, // Last Will
  42703248: 0, // Giant Trunade
  46411259: 0, // Metamorphosis
  85115440: 0, // Zoodiac Broadbull
  34086406: 0, // Lavalval Chain
  54719828: 0, // Number 16: Shock Master
  90884403: 0, // Phantasmal Lord Ultimitl Bishbaalkin
  1845204: 0,  // Instant Fusion
  73628505: 0, // Terraforming
  63362460: 0, // Destiny HERO - Celestial
  42110604: 0, // Appointer of the Red Lotus
  56421754: 0, // Gimmick Puppet Nightmare
  41855169: 0, // Jowgen the Spiritualist
  73356503: 0, // Barrier Statue of the Stormwinds

  // Limited (1 copy)
  18144506: 1, // Harpie's Feather Duster
  83764718: 1, // Monster Reborn
  81439173: 1, // Foolish Burial
  32807846: 1, // Reinforcement of the Army
  2295440: 1,  // One for One
  65681983: 1, // Crossout Designator
  75500286: 1, // Gold Sarcophagus
  19613556: 1, // Heavy Storm
  4031928: 1,  // Change of Heart
  45986603: 1, // Snatch Steal
  82732705: 1, // Skill Drain
  90846359: 1, // Rivalry of Warlords
  53334471: 1, // Gozen Match
  24207889: 1, // There Can Be Only One
  58921041: 1, // Anti-Spell Fragrance
  30241314: 1, // Macro Cosmos
  81674782: 1, // Dimensional Fissure
  73599290: 1, // Soul Drain
  29301450: 1, // S:P Little Knight
  90448279: 1, // Divine Arsenal AA-ZEUS - Sky Thunder
  44362883: 1, // Branded Fusion
  37961969: 1, // Tearlaments Havnis
  572850: 1,   // Tearlaments Scheiren
  73956664: 1, // Tearlaments Reinoheart
  77103950: 1, // Primeval Planet Perlereino
  32909498: 1, // Kashtira Fenrir
  34848821: 1, // Snake-Eye Ash
  80845034: 1, // WANTED: Seeker of Sinful Spoils
  85106525: 1, // Bonfire
  1984618: 1,  // Nadir Servant
  84211599: 1, // Pot of Prosperity
  49238328: 1, // Pot of Extravagance
  35261759: 1, // Pot of Desires
  72892473: 1, // Card Destruction
  38814750: 1, // PSY-Framegear Gamma
  11110587: 1, // That Grass Looks Greener
  58577036: 1, // Reasoning
  43040603: 1, // Monster Gate
  55623480: 1, // Fairy Tail - Snow
  92107604: 1, // Runick Fountain
  48905153: 1, // Zoodiac Drident

  // Semi-Limited (2 copies)
  23434538: 2, // Maxx "C"
  24224830: 2, // Called by the Grave
  91800273: 2, // Dimension Shifter
  62962630: 2, // Aluber the Jester of Despia
  36637374: 2, // Branded Opening
  48130397: 2, // Super Polymerization
  35269904: 2, // Triple Tactics Thrust
  68304193: 2, // Kashtira Unicorn
  80453041: 2, // Phantom of Yubel
  27890049: 2, // Sangen Summoning
  73881652: 2, // Purrely Delicious Memory
  9411399: 2,  // Destiny HERO - Malicious
  14532163: 2, // Lightning Storm
  23002292: 2, // Red Reboot
  86281779: 2  // D.D. Dynamite
};

/**
 * Returns the Master Duel copy limit (0, 1, 2, or 3) for a given passcode or card object.
 * @param {number|string|Object} cardOrPasscode
 * @returns {0|1|2|3}
 */
export function getBanlistLimit(cardOrPasscode) {
  const raw = typeof cardOrPasscode === 'object' && cardOrPasscode !== null
    ? (cardOrPasscode.passcode ?? (String(cardOrPasscode.id || '').startsWith('cdb_') ? String(cardOrPasscode.id).slice(4) : 0))
    : cardOrPasscode;
  const code = Number(raw);
  if (!Number.isInteger(code) || code <= 0) return 3;
  const limit = MASTER_DUEL_BANLIST[code];
  return limit === 0 || limit === 1 || limit === 2 ? limit : 3;
}

export function getBanlistLabel(limit) {
  if (limit === 0) return 'FORBIDDEN';
  if (limit === 1) return 'LIMITED';
  if (limit === 2) return 'SEMI-LIMITED';
  return 'UNLIMITED';
}

/**
 * Audits combined copies across Main, Extra, and Side Deck against the Master Duel F&L list.
 * @param {Array<{ card: Object, count: number }>} entries
 * @returns {{ ok: boolean, violations: Array<{ cardId: string, passcode: number, name: string, count: number, limit: number }> }}
 */
export function auditBanlistEntries(entries = []) {
  const totalsByCode = new Map();
  for (const entry of entries) {
    if (!entry?.card) continue;
    const code = Number(entry.card.passcode || 0);
    const key = code > 0 ? `p:${code}` : `id:${entry.card.id}`;
    const prev = totalsByCode.get(key) || { card: entry.card, code, count: 0 };
    prev.count += Math.max(0, Number(entry.count) || 0);
    totalsByCode.set(key, prev);
  }
  const violations = [];
  for (const { card, code, count } of totalsByCode.values()) {
    const limit = getBanlistLimit(code || card);
    if (count > limit) {
      violations.push({
        cardId: card.id,
        passcode: code,
        name: card.name || card.id,
        count,
        limit
      });
    }
  }
  return { ok: violations.length === 0, violations };
}
