import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getStageFitWeights, recommendComps } from '../src/core/recommender/comp-recommender'
import { evaluateChoiceTexts } from '../src/core/vision/choice-evaluator'
import {
  buildArmoryItemLexicon,
  buildAugmentLexicon,
  computeTextSimilarity,
  matchAgainstLexicon
} from '../src/core/vision/fuzzy-matcher'
import type { DataSnapshot } from '../src/shared/data-types'

const SNAPSHOT_PATH = resolve(__dirname, '../cache/snapshot-v1.json')
const hasRealSnapshot = existsSync(SNAPSHOT_PATH)

function loadRealSnapshot(): DataSnapshot {
  return JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as DataSnapshot
}

describe('M4 Comp Recommender', () => {
  it('shifts fit weights from items (stage 2) to units (stage 4+)', () => {
    expect(getStageFitWeights(2)).toEqual({ itemWeight: 0.7, unitWeight: 0.3 })
    expect(getStageFitWeights(3)).toEqual({ itemWeight: 0.5, unitWeight: 0.5 })
    expect(getStageFitWeights(4)).toEqual({ itemWeight: 0.25, unitWeight: 0.75 })
  })

  it('matches component crafting paths and ranks fitting comps on live S19 snapshot', () => {
    if (!hasRealSnapshot) return
    const snap = loadRealSnapshot()

    // Early game stage 2 with AD components (BF Sword + Gloves + Bow + Cloak + Chain Vest)
    const res = recommendComps(snap, {
      ownedUnitIds: [],
      ownedItemIds: [
        'DA_Component_BFSword',
        'DA_Component_SparringGloves',
        'DA_Component_RecurveBow',
        'DA_Component_ChainVest',
        'DA_Component_NegatronCloak'
      ],
      emblemTraitIds: [],
      stage: 2,
      topN: 5
    })

    expect(res.recommendations).toHaveLength(5)
    expect(res.itemWeight).toBe(1) // 0 units -> pure item weight
    const top = res.recommendations[0]
    expect(top.itemFit).toBeGreaterThan(0.3)
    expect(top.matchedItems.some((m) => m.mode === 'craftable')).toBe(true)
    expect(top.reasons.some((r) => r.includes('散件可合'))).toBe(true)
  })

  it('ranks a comp #1 when its core units and items are owned at stage 4', () => {
    if (!hasRealSnapshot) return
    const snap = loadRealSnapshot()
    const threshComp = snap.comps.find((c) => c.name.includes('锤石'))!
    expect(threshComp).toBeDefined()

    const res = recommendComps(snap, {
      ownedUnitIds: threshComp.unitIds.filter((u) => u !== 'DA_Smeech19').slice(0, 6),
      ownedItemIds: threshComp.builds[0]?.items ?? [],
      emblemTraitIds: [],
      stage: 4,
      topN: 5
    })

    expect(res.recommendations[0].clusterId).toBe(threshComp.clusterId)
    expect(res.recommendations[0].unitFit).toBeGreaterThan(0.5)
    expect(res.recommendations[0].reasons.length).toBeGreaterThan(0)
  })
})

describe('M2 Fuzzy Matcher & Choice Evaluator', () => {
  it('corrects realistic Chinese OCR typos and distinguishes + variants', () => {
    expect(computeTextSimilarity('高级贷款+', '高级贷款+')).toBe(1)
    expect(computeTextSimilarity('高级贷款+', '高级贷款')).toBeLessThan(0.95)

    if (!hasRealSnapshot) return
    const snap = loadRealSnapshot()
    const augLex = buildAugmentLexicon(snap)
    const itemLex = buildArmoryItemLexicon(snap)

    // Deliberate 1-char OCR typos
    const m1 = matchAgainstLexicon('高级货款+', augLex)
    expect(m1?.name).toBe('高级贷款+')
    expect(m1!.confidence).toBeGreaterThan(0.65)

    const m2 = matchAgainstLexicon('闪若金麟', augLex)
    expect(m2?.name).toBe('闪若金鳞')

    const m3 = matchAgainstLexicon('无尽之刀', itemLex)
    expect(m3?.name).toBe('无尽之刃')
  })

  it('evaluates augment & armory choices and flags target comp bonuses', () => {
    if (!hasRealSnapshot) return
    const snap = loadRealSnapshot()
    const threshComp = snap.comps.find((c) => c.name.includes('锤石'))!
    const coreItemId = threshComp.builds[0]?.items[0]
    const coreItemName = coreItemId ? snap.items[coreItemId]?.name : '无尽之刃'

    const augEval = evaluateChoiceTexts(
      snap,
      'augment',
      ['高级货款+', '闪若金麟', '志存高远'],
      '3-2',
      threshComp.clusterId
    )
    expect(augEval.badges).toHaveLength(3)
    expect(augEval.badges[0].name).toBe('高级贷款+')
    expect(augEval.badges[1].name).toBe('闪若金鳞')

    const armoryEval = evaluateChoiceTexts(
      snap,
      'armory',
      ['黎明圣盾', coreItemName, '法师纹章'],
      '4-2',
      threshComp.clusterId
    )
    expect(armoryEval.badges).toHaveLength(3)
    expect(armoryEval.badges[1].targetBadge).toBeTruthy()
    expect(armoryEval.badges[1].avgPlacement).not.toBeNull()
    expect(armoryEval.badges.filter((b) => b.isBestPick)).toHaveLength(1)
  })

  it('prioritizes artifacts with strong target-comp itemStats and recommends carrier unit', () => {
    if (!hasRealSnapshot) return
    const snap = loadRealSnapshot()
    const threshComp = snap.comps.find((c) => c.name.includes('锤石'))!
    // Inject synthetic per-comp itemStats matching live MetaTFT comp_details schema
    snap.compDetails[threshComp.clusterId] = {
      ...(snap.compDetails[threshComp.clusterId] ?? {
        clusterId: threshComp.clusterId,
        fetchedAt: new Date().toISOString(),
        positioning: [],
        earlyOptions: {},
        lateOptions: {},
        levelTimings: []
      }),
      itemStats: {
        DA_Artifact_GoldCollector: {
          itemId: 'DA_Artifact_GoldCollector',
          avgPlacement: 3.75,
          count: 9500,
          bestUnitId: 'DA_Jhin19',
          bestUnitAvg: 3.74,
          placeChange: -0.51
        },
        DA_Artifact_WitsEnd: {
          itemId: 'DA_Artifact_WitsEnd',
          avgPlacement: 4.65,
          count: 180,
          bestUnitId: 'DA_Lucian19',
          bestUnitAvg: 4.65,
          placeChange: 0.25
        }
      }
    }

    const evalRes = evaluateChoiceTexts(
      snap,
      'armory',
      ['智慧末刃', '收集者', '黎明核心'],
      '3-5',
      threshComp.clusterId
    )
    const collector = evalRes.badges[1]
    expect(collector.isBestPick).toBe(true)
    expect(collector.recommendedUnitName).toBe('烬')
    expect(collector.targetDelta).toBe(0.51)
    expect(collector.targetBadge).toContain('给烬')
    expect(collector.targetBadge).toContain('▲0.51')
  })
})
