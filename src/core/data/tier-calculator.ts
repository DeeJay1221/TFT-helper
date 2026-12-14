import type {
  CarouselComponentNeed,
  ItemMeta,
  PlacementMetrics,
  TierCutoffs,
  TierGrade,
  UnitBuildRecommendation
} from '../../shared/data-types'

/**
 * Computes placement statistics from MetaTFT's 8-element [p1..p8]
 * or 9-element [p1..p8, total] distribution array.
 */
export function computePlacementMetrics(
  places: number[],
  totalMatches?: number
): PlacementMetrics {
  const buckets = places.slice(0, 8)
  let sampleCount = 0
  let weightedSum = 0
  let top4Count = 0
  let winCount = 0

  for (let i = 0; i < buckets.length; i++) {
    const c = Math.max(0, Number(buckets[i]) || 0)
    sampleCount += c
    weightedSum += c * (i + 1)
    if (i < 4) top4Count += c
    if (i === 0) winCount += c
  }

  if (sampleCount === 0) {
    return {
      sampleCount: 0,
      avgPlacement: 4.5,
      top4Rate: 0,
      winRate: 0,
      pickRate: totalMatches ? 0 : undefined
    }
  }

  return {
    sampleCount,
    avgPlacement: Number((weightedSum / sampleCount).toFixed(2)),
    top4Rate: Number((top4Count / sampleCount).toFixed(4)),
    winRate: Number((winCount / sampleCount).toFixed(4)),
    pickRate:
      totalMatches && totalMatches > 0
        ? Number(((sampleCount * 8) / totalMatches).toFixed(3))
        : undefined
  }
}

export interface RankableEntry {
  id: string
  sampleCount: number
  avgPlacement: number
}

export interface TierAssignment {
  tier: TierGrade
  percentile?: number
}

/**
 * Assigns S/A/B/C/D tiers by ascending avgPlacement percentile within a homogeneous pool.
 * Entries below minSampleSize are marked LOW_SAMPLE and excluded from the percentile pool.
 */
export function assignPercentileTiers(
  entries: RankableEntry[],
  minSampleSize: number,
  cutoffs: TierCutoffs
): Map<string, TierAssignment> {
  const result = new Map<string, TierAssignment>()
  const eligible: RankableEntry[] = []

  for (const e of entries) {
    if (e.sampleCount < minSampleSize) {
      result.set(e.id, { tier: 'LOW_SAMPLE' })
    } else {
      eligible.push(e)
    }
  }

  if (eligible.length === 0) return result

  eligible.sort((a, b) => {
    if (a.avgPlacement !== b.avgPlacement) return a.avgPlacement - b.avgPlacement
    return b.sampleCount - a.sampleCount
  })

  const n = eligible.length
  for (let i = 0; i < n; i++) {
    // 1-based rank / n gives percentile in (0, 1]
    const percentile = Number(((i + 1) / n).toFixed(4))
    let tier: TierGrade = 'D'
    if (percentile <= cutoffs.S) tier = 'S'
    else if (percentile <= cutoffs.A) tier = 'A'
    else if (percentile <= cutoffs.B) tier = 'B'
    else if (percentile <= cutoffs.C) tier = 'C'
    result.set(eligible[i].id, { tier, percentile })
  }

  return result
}

/**
 * Derives carousel component priority from top item builds of a comp's core units.
 */
export function computeCarouselPriority(
  builds: UnitBuildRecommendation[],
  itemsMap: Record<string, ItemMeta>,
  topItemIds: string[] = []
): CarouselComponentNeed[] {
  const counts = new Map<string, number>()

  // Pick top 1 build per unique core unit (up to 3 units)
  const seenUnits = new Set<string>()
  const selectedBuilds: UnitBuildRecommendation[] = []
  for (const b of builds) {
    if (seenUnits.has(b.unitId)) continue
    seenUnits.add(b.unitId)
    selectedBuilds.push(b)
    if (selectedBuilds.length >= 3) break
  }

  const addItemComponents = (itemId: string) => {
    const meta = itemsMap[itemId]
    if (!meta) return
    if (meta.category === 'component') {
      counts.set(itemId, (counts.get(itemId) ?? 0) + 1)
      return
    }
    for (const compId of meta.composition) {
      if (itemsMap[compId]?.category === 'component') {
        counts.set(compId, (counts.get(compId) ?? 0) + 1)
      }
    }
  }

  if (selectedBuilds.length > 0) {
    for (const b of selectedBuilds) {
      for (const itemId of b.items) addItemComponents(itemId)
    }
  } else {
    for (const itemId of topItemIds.slice(0, 6)) {
      addItemComponents(itemId)
    }
  }

  return [...counts.entries()]
    .map(([componentId, count]) => ({ componentId, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 7)
}
