import type { CompSummary, DataSnapshot, ItemMeta } from '../../shared/data-types'
import type {
  CompRecommendation,
  MatchedItemDetail,
  RecommendInput,
  RecommendResult
} from '../../shared/recommender-types'

const SMEECH_ID = 'DA_Smeech19'

export function getStageFitWeights(stage: number): { itemWeight: number; unitWeight: number } {
  if (stage <= 2) return { itemWeight: 0.7, unitWeight: 0.3 }
  if (stage === 3) return { itemWeight: 0.5, unitWeight: 0.5 }
  return { itemWeight: 0.25, unitWeight: 0.75 }
}

function collectCompTargetItems(comp: CompSummary): string[] {
  const result: string[] = []
  const seenUnits = new Set<string>()
  for (const b of comp.builds) {
    if (seenUnits.has(b.unitId)) continue
    seenUnits.add(b.unitId)
    for (const iid of b.items) {
      result.push(iid)
    }
    if (seenUnits.size >= 3) break
  }
  if (result.length === 0) {
    return comp.topItemIds.slice(0, 6)
  }
  return result.slice(0, 9)
}

function evaluateItemFit(
  comp: CompSummary,
  ownedItemIds: string[],
  emblemTraitIds: string[],
  itemsMap: Record<string, ItemMeta>
): { itemFit: number; matchedItems: MatchedItemDetail[] } {
  const targetItems = collectCompTargetItems(comp)
  if (targetItems.length === 0 || (ownedItemIds.length === 0 && emblemTraitIds.length === 0)) {
    return { itemFit: 0, matchedItems: [] }
  }

  // Mutable inventory count map
  const inv = new Map<string, number>()
  for (const iid of ownedItemIds) {
    inv.set(iid, (inv.get(iid) ?? 0) + 1)
  }

  const matchedItems: MatchedItemDetail[] = []
  const remainingTargets: string[] = []
  let score = 0

  // Bonus: matching emblem for a trait present in this comp
  const compTraitSet = new Set(comp.traitTags.map((t) => t.traitId))
  for (const etid of emblemTraitIds) {
    if (compTraitSet.has(etid)) {
      score += 1.0
    }
  }

  // Pass 1: exact owned completed/artifact/emblem items
  for (const tid of targetItems) {
    const have = inv.get(tid) ?? 0
    if (have > 0) {
      inv.set(tid, have - 1)
      matchedItems.push({ itemId: tid, mode: 'owned' })
      score += 1.0
    } else {
      remainingTargets.push(tid)
    }
  }

  // Pass 2: exact 2-component craftable items
  const stillRemaining: string[] = []
  for (const tid of remainingTargets) {
    const meta = itemsMap[tid]
    if (!meta || meta.composition.length !== 2) {
      stillRemaining.push(tid)
      continue
    }
    const [c1, c2] = meta.composition
    if (c1 === c2) {
      if ((inv.get(c1) ?? 0) >= 2) {
        inv.set(c1, (inv.get(c1) ?? 0) - 2)
        matchedItems.push({ itemId: tid, mode: 'craftable' })
        score += 0.95
        continue
      }
    } else if ((inv.get(c1) ?? 0) >= 1 && (inv.get(c2) ?? 0) >= 1) {
      inv.set(c1, (inv.get(c1) ?? 0) - 1)
      inv.set(c2, (inv.get(c2) ?? 0) - 1)
      matchedItems.push({ itemId: tid, mode: 'craftable' })
      score += 0.95
      continue
    }
    stillRemaining.push(tid)
  }

  // Pass 3: partial 1-component progress
  for (const tid of stillRemaining) {
    const meta = itemsMap[tid]
    if (!meta || meta.composition.length !== 2) continue
    const [c1, c2] = meta.composition
    if ((inv.get(c1) ?? 0) >= 1) {
      inv.set(c1, (inv.get(c1) ?? 0) - 1)
      matchedItems.push({ itemId: tid, mode: 'partial' })
      score += 0.38
    } else if (c2 !== c1 && (inv.get(c2) ?? 0) >= 1) {
      inv.set(c2, (inv.get(c2) ?? 0) - 1)
      matchedItems.push({ itemId: tid, mode: 'partial' })
      score += 0.38
    }
  }

  // Normalize against realistic achievable core items (cap denominator at 4.5 so 4-5 full items nears 1.0)
  const denom = Math.min(4.5, Math.max(1.5, targetItems.length * 0.7))
  const itemFit = Number(Math.min(1, score / denom).toFixed(4))
  return { itemFit, matchedItems }
}

function evaluateUnitFit(
  comp: CompSummary,
  ownedUnitSet: Set<string>
): { unitFit: number; ownedUnitIds: string[]; missingCoreUnitIds: string[] } {
  const coreSet = new Set(comp.coreUnitIds)
  const relevantUnits = comp.unitIds.filter((uid) => uid !== SMEECH_ID)
  if (relevantUnits.length === 0) {
    return { unitFit: 0, ownedUnitIds: [], missingCoreUnitIds: [] }
  }

  let totalWeight = 0
  let matchedWeight = 0
  const ownedUnitIds: string[] = []
  const missingCoreUnitIds: string[] = []

  for (const uid of relevantUnits) {
    const w = coreSet.has(uid) ? 2.0 : 1.0
    totalWeight += w
    if (ownedUnitSet.has(uid)) {
      matchedWeight += w
      ownedUnitIds.push(uid)
    } else if (coreSet.has(uid)) {
      missingCoreUnitIds.push(uid)
    }
  }

  const unitFit = totalWeight > 0 ? Number((matchedWeight / totalWeight).toFixed(4)) : 0
  return { unitFit, ownedUnitIds, missingCoreUnitIds }
}

function computeMetaStrength(comp: CompSummary): number {
  if (comp.tier === 'LOW_SAMPLE' || comp.stats.sampleCount < 200) {
    return 0.15
  }
  // Map avgPlacement: 3.95 -> 1.0, 4.95 -> 0.0
  const raw = (4.95 - comp.stats.avgPlacement) / 1.0
  return Number(Math.min(1, Math.max(0, raw)).toFixed(4))
}

export function recommendComps(
  snapshot: DataSnapshot,
  input: RecommendInput
): RecommendResult {
  const stage = Math.max(1, Math.min(7, Math.round(input.stage || 2)))
  const topN = input.topN ?? 5
  const hasItems = input.ownedItemIds.length > 0 || input.emblemTraitIds.length > 0
  const hasUnits = input.ownedUnitIds.length > 0

  let { itemWeight, unitWeight } = getStageFitWeights(stage)
  if (hasItems && !hasUnits) {
    itemWeight = 1
    unitWeight = 0
  } else if (hasUnits && !hasItems) {
    itemWeight = 0
    unitWeight = 1
  }

  const ownedUnitSet = new Set(input.ownedUnitIds)
  const results: CompRecommendation[] = []

  for (const comp of snapshot.comps) {
    if (comp.stats.sampleCount < 200) continue

    const { itemFit, matchedItems } = evaluateItemFit(
      comp,
      input.ownedItemIds,
      input.emblemTraitIds,
      snapshot.items
    )
    const { unitFit, ownedUnitIds, missingCoreUnitIds } = evaluateUnitFit(
      comp,
      ownedUnitSet
    )
    const metaStrength = computeMetaStrength(comp)

    const fitScore = Number((itemWeight * itemFit + unitWeight * unitFit).toFixed(4))
    const totalScore = Number(
      (hasItems || hasUnits ? 0.65 * fitScore + 0.35 * metaStrength : metaStrength).toFixed(4)
    )

    // Build concise Chinese reasons
    const reasons: string[] = []
    const ownedNames = matchedItems
      .filter((m) => m.mode === 'owned')
      .map((m) => snapshot.items[m.itemId]?.name ?? m.itemId)
    const craftNames = matchedItems
      .filter((m) => m.mode === 'craftable')
      .map((m) => snapshot.items[m.itemId]?.name ?? m.itemId)
    const matchingEmblems = input.emblemTraitIds
      .filter((tid) => comp.traitTags.some((t) => t.traitId === tid))
      .map((tid) => `${snapshot.traits[tid]?.name ?? tid}纹章`)

    if (matchingEmblems.length > 0) {
      reasons.push(`契合${matchingEmblems.join('/')}`)
    }
    if (ownedNames.length > 0) {
      reasons.push(`已有成装：${[...new Set(ownedNames)].slice(0, 2).join('、')}`)
    }
    if (craftNames.length > 0) {
      reasons.push(`散件可合：${[...new Set(craftNames)].slice(0, 2).join('、')}`)
    }
    if (ownedUnitIds.length > 0) {
      const coreOwned = ownedUnitIds.filter((uid) => comp.coreUnitIds.includes(uid))
      const showIds = coreOwned.length > 0 ? coreOwned : ownedUnitIds
      reasons.push(
        `已有${coreOwned.length > 0 ? '核心' : '弈子'}：${showIds
          .slice(0, 3)
          .map((uid) => snapshot.champions[uid]?.name ?? uid)
          .join('、')}`
      )
    }
    if (reasons.length === 0) {
      reasons.push(`版本高胜率 ${comp.tier} 级阵容（均名 ${comp.stats.avgPlacement.toFixed(2)}）`)
    }

    results.push({
      clusterId: comp.clusterId,
      compName: comp.name,
      tier: comp.tier,
      levelling: comp.levelling,
      avgPlacement: comp.stats.avgPlacement,
      top4Rate: comp.stats.top4Rate,
      totalScore,
      fitScore,
      itemFit,
      unitFit,
      metaStrength,
      matchedItems,
      ownedUnitIds,
      missingCoreUnitIds,
      star3UnitIds: comp.star3UnitIds ?? [],
      reasons
    })
  }

  results.sort((a, b) => {
    if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore
    return a.avgPlacement - b.avgPlacement
  })

  return {
    stage,
    itemWeight,
    unitWeight,
    recommendations: results.slice(0, topN),
    computedAt: new Date().toISOString()
  }
}
