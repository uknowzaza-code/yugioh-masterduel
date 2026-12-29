/**
 * @fileoverview CLI Card & Deck Validator
 * รันด้วยคำสั่ง `npm run validate-cards` เพื่อตรวจสอบความถูกต้องของการ์ดทุกใบ
 * (ทั้งการ์ดหลัก, custom_cards.json และ weekly Master Duel Meta snapshot),
 * โครงสร้าง Schema, ฐานข้อมูล cards.cdb, สคริปต์ Lua และการโหลดจริงใน ocgcore-wasm
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getAllCards,
  PRESET_DECKS,
  registerCustomCards,
  registerRuntimeCards,
  getCardById
} from '../src/cards/index.js';
import { validateCardSchema } from '../src/cards/schema.js';
import { checkCardsInOcgCore } from '../src/cards/cardBugChecker.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const customCardsPath = path.join(__dirname, '..', 'src', 'cards', 'custom_cards.json');
const metaSnapshotPath = path.join(__dirname, '..', 'src', 'cards', 'mdm_meta_snapshot.json');

if (fs.existsSync(customCardsPath)) {
  try {
    const raw = JSON.parse(fs.readFileSync(customCardsPath, 'utf8'));
    const res = registerCustomCards(raw);
    if (res.errors.length > 0) {
      console.error('❌ พบข้อผิดพลาดใน custom_cards.json:', res.errors);
      process.exit(1);
    }
  } catch (err) {
    console.error('❌ ไม่สามารถอ่านไฟล์ custom_cards.json:', err.message);
    process.exit(1);
  }
}

let metaSnapshot = null;
if (fs.existsSync(metaSnapshotPath)) {
  try {
    metaSnapshot = JSON.parse(fs.readFileSync(metaSnapshotPath, 'utf8'));
    if (Array.isArray(metaSnapshot?.cards) && metaSnapshot.cards.length > 0) {
      registerRuntimeCards(metaSnapshot.cards);
    }
  } catch (err) {
    console.error('❌ ไม่สามารถอ่านไฟล์ mdm_meta_snapshot.json:', err.message);
    process.exit(1);
  }
}

const allCards = getAllCards();
let totalErrors = 0;

console.log(`🔍 กำลังตรวจสอบฐานข้อมูลการ์ดทั้งหมด ${allCards.length} ใบ (Schema + cards.cdb + Lua + ocgcore-wasm)...`);
for (const card of allCards) {
  const result = validateCardSchema(card);
  if (!result.valid) {
    console.error(`❌ การ์ด "${card.id}" ไม่ผ่านเกณฑ์ Schema:`, result.errors);
    totalErrors += result.errors.length;
  }
}

const ocgReport = await checkCardsInOcgCore(allCards);
if (ocgReport.initErrors.length > 0) {
  console.error('❌ พบข้อผิดพลาดในการโหลด constant.lua / utility.lua:', ocgReport.initErrors);
  totalErrors += ocgReport.initErrors.length;
}
if (ocgReport.failedCards.length > 0) {
  for (const failed of ocgReport.failedCards) {
    console.error(`❌ การ์ด "${failed.id}" (passcode ${failed.passcode}, ${failed.name}) พบข้อผิดพลาด:`, failed.errors);
    totalErrors += failed.errors.length;
  }
}

const decksToCheck = Array.isArray(metaSnapshot?.decks) && metaSnapshot.decks.length > 0
  ? metaSnapshot.decks
  : PRESET_DECKS;

console.log(`🔍 กำลังตรวจสอบโครงสร้างเด็คยอดนิยมทั้ง ${decksToCheck.length} เด็ค...`);
for (const deck of decksToCheck) {
  let mainCount = 0;
  for (const item of deck.mainDeckRecipe) {
    if (!getCardById(item.id)) {
      console.error(`❌ เด็ค "${deck.id}" อ้างอิงการ์ดที่ไม่มีในระบบ: "${item.id}"`);
      totalErrors++;
    }
    mainCount += item.count;
  }
  let extraCount = 0;
  for (const item of deck.extraDeckRecipe) {
    if (!getCardById(item.id)) {
      console.error(`❌ เด็ค "${deck.id}" (Extra Deck) อ้างอิงการ์ดที่ไม่มีในระบบ: "${item.id}"`);
      totalErrors++;
    }
    extraCount += item.count;
  }
  console.log(`   ✅ ${deck.nameTh} — Main Deck: ${mainCount} ใบ, Extra Deck: ${extraCount} ใบ`);
}

if (totalErrors > 0) {
  console.error(`\n❌ พบข้อผิดพลาดรวม ${totalErrors} รายการ`);
  process.exit(1);
}

console.log(`\n🎉 ผ่านการตรวจสอบสมบูรณ์! การ์ดทั้งหมด ${allCards.length} ใบ (ผ่าน ocgcore-wasm 100%) และเด็คทั้ง ${decksToCheck.length} เด็คพร้อมใช้งาน!`);
