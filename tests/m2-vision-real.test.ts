import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { evaluateChoiceTexts } from '../src/core/vision/choice-evaluator'
import {
  isChoiceScreenHeader,
  parseArmoryOptionLabels,
  parseEnsembleChampions,
  parsePlayerGold,
  parsePlayerLevel,
  parseStageRound,
  parseTraitPanelNames
} from '../src/core/vision/ocr-parsers'
import { OcrService } from '../src/main/ocr-service'
import type { DataSnapshot } from '../src/shared/data-types'
import type { RoiConfig } from '../src/shared/types'

const ROOT = resolve(__dirname, '..')
const SNAPSHOT_PATH = resolve(ROOT, 'cache/snapshot-v1.json')
const ROI_PATH = resolve(ROOT, 'config/roi-2560x1440.json')
const AUG_IMG = resolve(ROOT, 'captures/20261212_103751_augment_native-monitor.png')
const ENS_IMG = resolve(ROOT, 'captures/20261212_104029_ensemble_native-monitor.png')
const PREP_IMG = resolve(ROOT, 'captures/20261212_104038_ensemble_native-monitor.png')
const ARMORY_IMG = 'E:\\TFT-Helper\\captures\\20261212_150043_armory_native-monitor.png'

const hasAllRealAssets =
  existsSync(SNAPSHOT_PATH) &&
  existsSync(AUG_IMG) &&
  existsSync(ENS_IMG) &&
  existsSync(PREP_IMG)

describe('M2/M3 OCR Parsers', () => {
  it('parses choice header, stage/round, level, and gold reliably', () => {
    expect(isChoiceScreenHeader(['明6 选择一个'])).toBe(true)
    expect(isChoiceScreenHeader([])).toBe(false)
    expect(parseStageRound(['总3-2'])).toEqual({ stage: 3, round: 2, label: '3-2' })
    expect(parsePlayerLevel(['7级'])).toBe(7)
    expect(parsePlayerGold(['62'])).toBe(62)
  })
})

describe('M2/M3 Real 2560x1440 Screenshot Vision Regression', () => {
  it(
    'recognizes Augment 3-choice screen, Ensemble 7 champions, and Prep HUD from live captures',
    async () => {
      if (!hasAllRealAssets) return

      const snap = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as DataSnapshot
      const roi = JSON.parse(readFileSync(ROI_PATH, 'utf-8')) as RoiConfig
      const ocr = new OcrService()

      // 1. Augment 3-choice screen
      const headerTexts = await ocr.detectRegion(AUG_IMG, 2560, 1440, roi.regions.choiceHeader)
      expect(isChoiceScreenHeader(headerTexts)).toBe(true)

      const stageTexts = await ocr.detectRegion(AUG_IMG, 2560, 1440, roi.regions.stageRound)
      expect(parseStageRound(stageTexts)?.label).toBe('3-2')

      const s1 = (await ocr.detectRegion(AUG_IMG, 2560, 1440, roi.regions.augmentSlot1)).join('')
      const s2 = (await ocr.detectRegion(AUG_IMG, 2560, 1440, roi.regions.augmentSlot2)).join('')
      const s3 = (await ocr.detectRegion(AUG_IMG, 2560, 1440, roi.regions.augmentSlot3)).join('')

      const evaluated = evaluateChoiceTexts(snap, 'augment', [s1, s2, s3], '3-2', null)
      expect(evaluated.badges).toHaveLength(3)
      expect(evaluated.badges[0].name).toBe('源计划上行链路')
      expect(evaluated.badges[1].name).toBe('飞升')
      expect(evaluated.badges[2].name).toBe('DD街区+')
      expect(evaluated.badges.every((b) => b.entityId !== null)).toBe(true)

      // 2. Ensemble planner screen -> all 7 champions recognized
      const ensTexts = await ocr.detectRegion(
        ENS_IMG,
        2560,
        1440,
        roi.regions.ensemblePlannerGrid
      )
      const ensIds = parseEnsembleChampions(ensTexts, snap)
      const ensNames = ensIds.map((id) => snap.champions[id]?.name)
      for (const expected of ['凯南', '瑟提', '卡尔萨斯', '伊芙琳', '巴德', '崔斯特', '娑娜']) {
        expect(ensNames).toContain(expected)
      }

      // 3. Prep screen -> NO false positive choice header + accurate stage/level/gold/traits
      const prepHeader = await ocr.detectRegion(PREP_IMG, 2560, 1440, roi.regions.choiceHeader)
      expect(isChoiceScreenHeader(prepHeader)).toBe(false)

      const prepStage = await ocr.detectRegion(PREP_IMG, 2560, 1440, roi.regions.stageRound)
      expect(parseStageRound(prepStage)?.label).toBe('3-5')

      const prepLvl = await ocr.detectRegion(PREP_IMG, 2560, 1440, roi.regions.playerLevel)
      expect(parsePlayerLevel(prepLvl)).toBe(7)

      const prepGold = await ocr.detectRegion(PREP_IMG, 2560, 1440, roi.regions.playerGold)
      expect(parsePlayerGold(prepGold)).toBe(62)

      const traitTexts = await ocr.detectRegion(PREP_IMG, 2560, 1440, roi.regions.traitPanel)
      const traitNames = parseTraitPanelNames(traitTexts, snap).map((id) => snap.traits[id]?.name)
      expect(traitNames).toContain('五杀乐队')
      expect(traitNames).toContain('花式射手')
      expect(traitNames).toContain('主宰')
      expect(traitNames).toContain('法师')

      // 4. Real Armory (Artifact 4-choose-1) screenshot regression
      if (existsSync(ARMORY_IMG)) {
        const armHdr = await ocr.detectRegion(ARMORY_IMG, 2560, 1440, roi.regions.armoryHeader)
        expect(isChoiceScreenHeader(armHdr)).toBe(true)

        const armBand = await ocr.detectRegion(ARMORY_IMG, 2560, 1440, roi.regions.armoryTextBand)
        const armLabels = parseArmoryOptionLabels(armBand)
        expect(armLabels).toHaveLength(4)

        const armEval = evaluateChoiceTexts(snap, 'armory', armLabels, '3-5', null)
        expect(armEval.badges.map((b) => b.name)).toEqual([
          '虚空护手',
          '黎明核心',
          '斯塔缇克电刃',
          '智慧末刃'
        ])
        expect(armEval.badges.filter((b) => b.isBestPick)).toHaveLength(1)

        // Ensure normal prep board does NOT false-trigger armoryHeader
        const prepArmHdr = await ocr.detectRegion(PREP_IMG, 2560, 1440, roi.regions.armoryHeader)
        expect(isChoiceScreenHeader(prepArmHdr)).toBe(false)
      }
    },
    60_000
  )
})
