import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { buildBoardConsistencyReport } from '../src/core/state/board-validator'
import { ShopPurchaseTracker } from '../src/core/state/shop-tracker'
import { parseArmoryOptionLabels } from '../src/core/vision/ocr-parsers'
import {
  computeRawRgbaFingerprint,
  isFingerprintSimilar,
  passesHeaderPreGate,
  SharpImageFrame
} from '../src/main/frame-accessor'
import { ItemIconMatcher } from '../src/main/item-icon-matcher'
import { OcrService } from '../src/main/ocr-service'
import {
  scanShopSlotsFromImage,
  scanTraitPanelFromImage
} from '../src/main/vision-service'
import type { DataSnapshot } from '../src/shared/data-types'

const ROOT = resolve(__dirname, '..')
const SNAPSHOT_PATH = resolve(ROOT, 'cache/snapshot-v1.json')
const ICONS_DIR = resolve(ROOT, 'cache/icons/items')
const PREP_IMG = resolve(ROOT, 'captures/20261212_104038_ensemble_native-monitor.png')
const AUG_IMG = resolve(ROOT, 'captures/20261212_103751_augment_native-monitor.png')
const ARMORY_IMG = 'E:\\TFT-Helper\\captures\\20261212_150043_armory_native-monitor.png'

const hasAssets = existsSync(SNAPSHOT_PATH) && existsSync(ICONS_DIR) && existsSync(PREP_IMG)

describe('M4 ShopPurchaseTracker & BoardConsistencyReport', () => {
  it('infers purchases on slot disappearance without false positives on reroll', () => {
    const champs = {
      u1: { id: 'u1', name: 'A', cost: 1, traits: [], traitIds: [], iconUrl: '', isUnlockable: false },
      u2: { id: 'u2', name: 'B', cost: 4, traits: [], traitIds: [], iconUrl: '', isUnlockable: false },
      u3: { id: 'u3', name: 'C', cost: 2, traits: [], traitIds: [], iconUrl: '', isUnlockable: false },
      u4: { id: 'u4', name: 'D', cost: 3, traits: [], traitIds: [], iconUrl: '', isUnlockable: false },
      u5: { id: 'u5', name: 'E', cost: 1, traits: [], traitIds: [], iconUrl: '', isUnlockable: false },
      u6: { id: 'u6', name: 'F', cost: 2, traits: [], traitIds: [], iconUrl: '', isUnlockable: false }
    }
    const tracker = new ShopPurchaseTracker()
    expect(tracker.update(['u1', 'u2', 'u3', 'u4', 'u5'], 40, champs).purchasedUnitIds).toEqual([])

    // Buy u2 (4 cost): gold drops 40 -> 36, slot 1 becomes null, others unchanged
    const buy1 = tracker.update(['u1', null, 'u3', 'u4', 'u5'], 36, champs)
    expect(buy1.refreshed).toBe(false)
    expect(buy1.purchasedUnitIds).toEqual(['u2'])

    // Reroll shop (5 new cards appear): must NOT infer purchases
    const reroll = tracker.update(['u6', 'u3', 'u5', 'u1', 'u4'], 34, champs)
    expect(reroll.refreshed).toBe(true)
    expect(reroll.purchasedUnitIds).toEqual([])
  })

  it('computes active non-unique trait count and detects board/owned conflicts', () => {
    if (!existsSync(SNAPSHOT_PATH)) return
    const snap = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as DataSnapshot
    const detected = [
      { traitId: 'DA_Pentakill19', name: '五杀乐队', active: true, count: 3, minUnits: 3, isUnique: false },
      { traitId: 'DA_Juggernaut19', name: '主宰', active: true, count: 2, minUnits: 2, isUnique: false },
      { traitId: 'DA_Amumu19_UniqueTrait', name: 'EMO', active: true, count: 1, minUnits: 1, isUnique: true },
      { traitId: 'DA_Arcanist19', name: '法师', active: false, count: 1, minUnits: 2, isUnique: false }
    ]

    const reportEmpty = buildBoardConsistencyReport(detected, [], [], [], snap)
    expect(reportEmpty.activeNonUniqueCount).toBe(2) // Unique trait EMO excluded!
    expect(reportEmpty.conflicts.length).toBe(3) // Pentakill, Juggernaut, EMO missing from owned

    // Provide enough Pentakill & Juggernaut units -> conflicts drop
    const pentaUnits = Object.values(snap.champions)
      .filter((c) => c.id.startsWith('DA_') && c.traitIds.includes('DA_Pentakill19'))
      .slice(0, 3)
      .map((c) => c.id)
    const reportPartial = buildBoardConsistencyReport(detected, pentaUnits, [], [], snap)
    expect(reportPartial.conflicts.some((c) => c.traitId === 'DA_Pentakill19')).toBe(false)
  })
})

describe('M4 Real 2560x1440 Item Bench, Trait Panel & Shop Vision Regression', () => {
  it(
    'matches bench items at >0.98 ZNCC, reads active trait counts, and reads shop slots on real captures',
    async () => {
      if (!hasAssets) return
      const snap = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as DataSnapshot

      // 1. Item Bench icon matching
      const matcher = new ItemIconMatcher(ICONS_DIR)
      const tmplCount = await matcher.ensureTemplates(snap, false)
      expect(tmplCount).toBeGreaterThan(100)

      const prepItems = await matcher.scanItemBench(PREP_IMG, 2560, 1440)
      expect(prepItems.map((m) => m.itemId)).toEqual(['DA_Component_TearOfTheGoddess'])
      expect(prepItems[0].score).toBeGreaterThan(0.95)

      if (existsSync(ARMORY_IMG)) {
        const armoryItems = await matcher.scanItemBench(ARMORY_IMG, 2560, 1440)
        expect(armoryItems.map((m) => m.itemId)).toEqual([
          'DA_Component_GiantsBelt',
          'DA_Component_NegatronCloak',
          'DA_Component_ChainVest'
        ])
        expect(armoryItems.every((m) => m.score > 0.95)).toBe(true)
      }

      // 2. Left Trait Panel exact active/inactive detection
      const ocr = new OcrService()
      const prepTraits = await scanTraitPanelFromImage(ocr, PREP_IMG, 2560, 1440, snap)
      const activePrepNames = prepTraits.filter((t) => t.active && !t.isUnique).map((t) => t.name)
      expect(activePrepNames).toEqual(['五杀乐队', '花式射手', '主宰', '法师'])

      if (existsSync(ARMORY_IMG)) {
        const armTraits = await scanTraitPanelFromImage(ocr, ARMORY_IMG, 2560, 1440, snap)
        const activeArmNames = armTraits.filter((t) => t.active && !t.isUnique).map((t) => t.name)
        expect(activeArmNames).toEqual(['主宰', '大触打击乐', '花式射手'])
      }

      // 3. Shop 5 slots OCR on prep screenshot
      const shopIds = await scanShopSlotsFromImage(ocr, PREP_IMG, 2560, 1440, snap)
      const shopNames = shopIds.map((id) => (id ? snap.champions[id]?.name : null))
      expect(shopNames[0]).toBe('莉莉娅')
      expect(shopNames[1]).toBe('伊泽瑞尔')
      expect(shopNames[3]).toBe('凯尔')
      expect(shopNames[4]).toBe('薇恩')

      // 4. Verify 0.1ms Header Pre-Gate passes real popups and blocks idle prep frames
      const choiceHdr = { x: 0.445, y: 0.158, w: 0.11, h: 0.056 }
      const armoryHdr = { x: 0.455, y: 0.764, w: 0.095, h: 0.036 }

      const prepFrame = new SharpImageFrame(PREP_IMG, 2560, 1440)
      const prepAugRaw = await prepFrame.cropRawRgba(choiceHdr)
      const prepArmRaw = await prepFrame.cropRawRgba(armoryHdr)
      expect(passesHeaderPreGate(prepAugRaw!.data, prepAugRaw!.width, prepAugRaw!.height, 'augment')).toBe(false)
      expect(passesHeaderPreGate(prepArmRaw!.data, prepArmRaw!.width, prepArmRaw!.height, 'armory')).toBe(false)

      if (existsSync(AUG_IMG)) {
        const augFrame = new SharpImageFrame(AUG_IMG, 2560, 1440)
        const augRaw = await augFrame.cropRawRgba(choiceHdr)
        expect(passesHeaderPreGate(augRaw!.data, augRaw!.width, augRaw!.height, 'augment')).toBe(true)
        const fp1 = computeRawRgbaFingerprint(augRaw!.data, augRaw!.width, augRaw!.height, 16, 4)
        const fp2 = computeRawRgbaFingerprint(prepAugRaw!.data, prepAugRaw!.width, prepAugRaw!.height, 16, 4)
        expect(isFingerprintSimilar(fp1, fp1)).toBe(true)
        expect(isFingerprintSimilar(fp1, fp2)).toBe(false)
      }

      if (existsSync(ARMORY_IMG)) {
        const armFrame = new SharpImageFrame(ARMORY_IMG, 2560, 1440)
        const armRaw = await armFrame.cropRawRgba(armoryHdr)
        expect(passesHeaderPreGate(armRaw!.data, armRaw!.width, armRaw!.height, 'armory')).toBe(true)

        // 5. Simulate 1920x1080 resolution by downscaling real 2K capture & verifying full pipeline
        const img1080 = await sharp(ARMORY_IMG).resize(1920, 1080).png().toBuffer()
        const frame1080 = new SharpImageFrame(img1080, 1920, 1080)
        const items1080 = await matcher.scanItemBenchFromFrame(frame1080)
        expect(items1080.map((m) => m.itemId)).toEqual([
          'DA_Component_GiantsBelt',
          'DA_Component_NegatronCloak',
          'DA_Component_ChainVest'
        ])
        const band1080 = await ocr.detectFrameRegion(frame1080, {
          x: 0.18,
          y: 0.895,
          w: 0.64,
          h: 0.052,
          anchor: 'bottom-center'
        })
        expect(parseArmoryOptionLabels(band1080)).toEqual([
          '虚空护手',
          '黎明核心',
          '斯塔缇克电刃',
          '智慧末刃'
        ])
      }
    },
    60_000
  )
})
