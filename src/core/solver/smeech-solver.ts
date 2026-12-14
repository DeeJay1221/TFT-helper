import type { ChampionMeta, DataSnapshot, TraitMeta } from '../../shared/data-types'
import type {
  ActivatedTraitInfo,
  EmblemAssignment,
  SmeechBoardPlan,
  SmeechSolverInput,
  SmeechSolverResult
} from '../../shared/solver-types'

const SMEECH_ID = 'DA_Smeech19'
const SONA_ID = 'DA_Sona19'

const MUTUAL_EXCLUSION_PAIRS: Array<[string, string]> = [
  ['DA_AkaliKDA19', 'DA_Akali_TrueDamage19']
]

const FALLBACK_MIN_UNITS: Record<string, number> = {
  DA_OceanSong19: 3
}

// Standard TFT shop roll odds by player level for costs 1..5
const SHOP_ODDS: Record<number, Record<number, number>> = {
  7: { 1: 0.19, 2: 0.3, 3: 0.4, 4: 0.1, 5: 0.01 },
  8: { 1: 0.17, 2: 0.24, 3: 0.32, 4: 0.24, 5: 0.03 },
  9: { 1: 0.15, 2: 0.18, 3: 0.25, 4: 0.3, 5: 0.12 },
  10: { 1: 0.05, 2: 0.1, 3: 0.2, 4: 0.4, 5: 0.25 }
}

interface InternalChamp {
  idx: number
  id: string
  meta: ChampionMeta
  traitIndices: number[]
  traitMask: number
  isOwned: boolean
  isTarget: boolean
  isCoreTarget: boolean
  isEnsemble: boolean
  targetWeight: number
  acquireCost: number
  mutexPartnerIdx: number
}

interface BeamNode {
  indices: number[] // sorted champion indices
  key: string
  counts: Int8Array
  activeTraits: number
  partialScore: number
  overlapWeight: number
  ownedCount: number
  acquireCost: number
  beamScore: number
}

export function getPlayableChampions(snapshot: DataSnapshot): ChampionMeta[] {
  return Object.values(snapshot.champions)
    .filter(
      (c) =>
        c.id.startsWith('DA_') &&
        c.cost >= 1 &&
        c.cost <= 7 &&
        c.traitIds.length > 0
    )
    .sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'zh-CN'))
}

export function getNonUniqueTraits(
  snapshot: DataSnapshot,
  minUnitsOverrides: Record<string, number> = FALLBACK_MIN_UNITS
): TraitMeta[] {
  return Object.values(snapshot.traits)
    .filter((t) => !t.isUnique)
    .map((t) => {
      const ov = minUnitsOverrides[t.id]
      if (ov && t.minUnits !== ov) {
        return { ...t, minUnits: ov }
      }
      return t
    })
    .sort((a, b) => a.minUnits - b.minUnits || a.name.localeCompare(b.name, 'zh-CN'))
}

export function mapEmblemItemToTraitId(
  emblemItemId: string,
  traits: Record<string, TraitMeta>
): string | null {
  const stem = emblemItemId.replace(/_Emblem$/i, '').toLowerCase()
  for (const tid of Object.keys(traits)) {
    if (tid.toLowerCase() === stem) return tid
  }
  return null
}

function computeUnitAcquireCost(
  champ: ChampionMeta,
  isOwned: boolean,
  playerLevel: number
): number {
  if (isOwned) return 0
  const lvl = Math.min(10, Math.max(7, Math.round(playerLevel || 9)))
  const costTier = Math.min(5, Math.max(1, champ.cost))
  const odds = SHOP_ODDS[lvl]?.[costTier] ?? 0.05
  let cost = champ.cost + 0.35 / Math.max(0.01, odds)
  if (champ.isUnlockable) {
    cost += champ.cost >= 7 ? 10 : 3.5
  }
  return Number(cost.toFixed(2))
}

function evaluateBoardWithEmblems(
  picked: InternalChamp[],
  traitList: TraitMeta[],
  emblemTraitIndices: number[],
  minActiveTraits: number
): {
  activeTraits: ActivatedTraitInfo[]
  emblemAssignments: EmblemAssignment[]
} | null {
  const T = traitList.length
  const counts = new Int8Array(T)

  for (const c of picked) {
    for (const ti of c.traitIndices) {
      counts[ti]++
    }
  }

  const emblemAssignments: EmblemAssignment[] = []
  const hostItemCount = new Map<string, number>()

  // Prefer hosting emblems on non-core transition units
  const hostOrder = [...picked].sort((a, b) => {
    if (a.isCoreTarget !== b.isCoreTarget) return a.isCoreTarget ? 1 : -1
    if (a.isTarget !== b.isTarget) return a.isTarget ? 1 : -1
    return a.meta.cost - b.meta.cost
  })

  for (const eti of emblemTraitIndices) {
    const bit = 1 << eti
    const host = hostOrder.find(
      (u) => (u.traitMask & bit) === 0 && (hostItemCount.get(u.id) ?? 0) < 3
    )
    if (!host) continue
    counts[eti]++
    hostItemCount.set(host.id, (hostItemCount.get(host.id) ?? 0) + 1)
    emblemAssignments.push({
      traitId: traitList[eti].id,
      hostUnitId: host.id
    })
  }

  const activeTraits: ActivatedTraitInfo[] = []
  for (let i = 0; i < T; i++) {
    if (counts[i] >= traitList[i].minUnits) {
      activeTraits.push({
        traitId: traitList[i].id,
        count: counts[i],
        minUnits: traitList[i].minUnits
      })
    }
  }

  if (activeTraits.length < minActiveTraits) return null
  return { activeTraits, emblemAssignments }
}

function canStillReachTarget(
  counts: Int8Array,
  minUnitsArr: Int8Array,
  remainingSlots: number,
  maxDeg: number,
  emblemCount: number,
  minActiveTraits: number
): boolean {
  const T = counts.length
  let active = 0
  let need1 = 0
  let need2 = 0
  let need3 = 0

  for (let i = 0; i < T; i++) {
    const gap = minUnitsArr[i] - counts[i]
    if (gap <= 0) {
      active++
    } else if (gap === 1) {
      need1++
    } else if (gap === 2) {
      need2++
    } else if (gap === 3) {
      need3++
    }
  }

  if (active >= minActiveTraits) return true
  const deficit = minActiveTraits - active
  let budget = remainingSlots * maxDeg + emblemCount
  let potential = 0

  const take1 = Math.min(need1, budget)
  potential += take1
  budget -= take1
  if (potential >= deficit) return true

  const take2 = Math.min(need2, Math.floor(budget / 2))
  potential += take2
  budget -= take2 * 2
  if (potential >= deficit) return true

  const take3 = Math.min(need3, Math.floor(budget / 3))
  potential += take3
  return potential >= deficit
}

function computePartialMetrics(
  counts: Int8Array,
  minUnitsArr: Int8Array,
  emblemCounts: Int8Array
): { active: number; partialScore: number } {
  const T = counts.length
  let active = 0
  let partialScore = 0
  for (let i = 0; i < T; i++) {
    const effective = counts[i] + emblemCounts[i]
    const req = minUnitsArr[i]
    if (effective >= req) {
      active++
    } else if (effective > 0) {
      // Strong reward for being 1 unit away from activating a trait
      const gap = req - effective
      partialScore += gap === 1 ? 0.65 : 0.25
    }
  }
  return { active, partialScore }
}

function insertSorted(arr: number[], val: number): number[] {
  const out = new Array<number>(arr.length + 1)
  let i = 0
  while (i < arr.length && arr[i] < val) {
    out[i] = arr[i]
    i++
  }
  out[i] = val
  while (i < arr.length) {
    out[i + 1] = arr[i]
    i++
  }
  return out
}

export function rescorePlans(
  plans: SmeechBoardPlan[],
  alpha: number,
  topN = 3
): SmeechBoardPlan[] {
  if (plans.length === 0) return []
  const clampedAlpha = Math.min(1, Math.max(0, alpha))
  const maxCost = Math.max(1, ...plans.map((p) => p.acquireCost))
  const minCost = Math.min(...plans.map((p) => p.acquireCost))
  const span = Math.max(1, maxCost - minCost)

  return plans
    .map((p) => {
      const normAcquireCost = Number(((p.acquireCost - minCost) / span).toFixed(4))
      const score = Number(
        (clampedAlpha * p.targetOverlap - (1 - clampedAlpha) * normAcquireCost).toFixed(4)
      )
      return { ...p, normAcquireCost, score }
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      if (b.activeTraitCount !== a.activeTraitCount) return b.activeTraitCount - a.activeTraitCount
      return a.acquireCost - b.acquireCost
    })
    .slice(0, topN)
}

interface BeamProfile {
  name: string
  width: number
  scoreFn: (node: Omit<BeamNode, 'beamScore'>, targetWeightDenom: number) => number
  initialSeeds?: number[][] // optional pre-seeded champion index lists
}

export function solveSmeechBoards(
  snapshot: DataSnapshot,
  input: SmeechSolverInput,
  minUnitsOverrides: Record<string, number> = FALLBACK_MIN_UNITS
): SmeechSolverResult {
  const t0 = performance.now()
  const boardSizes = input.boardSizes ?? [7, 8, 9]
  const maxK = Math.max(...boardSizes)
  const minActiveTraits = input.minActiveTraits ?? 9
  const topPerSize = input.topPerSize ?? 3

  const traitList = getNonUniqueTraits(snapshot, minUnitsOverrides)
  const T = traitList.length
  const traitIdxById = new Map<string, number>()
  const minUnitsArr = new Int8Array(T)
  let ensembleTraitIdx = -1

  for (let i = 0; i < T; i++) {
    traitIdxById.set(traitList[i].id, i)
    minUnitsArr[i] = traitList[i].minUnits
    if (traitList[i].isEnsemble) ensembleTraitIdx = i
  }

  const ownedSet = new Set(input.ownedUnitIds)
  const ensembleSet = new Set(input.ensembleUnitIds)
  const targetSet = new Set(input.targetUnitIds)
  const coreTargetSet = new Set(input.targetCoreUnitIds)

  const mutexById = new Map<string, string>()
  for (const [a, b] of MUTUAL_EXCLUSION_PAIRS) {
    mutexById.set(a, b)
    mutexById.set(b, a)
  }

  const playable = getPlayableChampions(snapshot)
  const candidates: InternalChamp[] = []

  for (const c of playable) {
    if (c.id === SMEECH_ID) continue
    if (c.id === SONA_ID && !ownedSet.has(c.id)) continue

    const isOwned = ownedSet.has(c.id)
    const isTarget = targetSet.has(c.id)
    const isEnsemble = ensembleSet.has(c.id)

    // Allow owned, target, ensemble (except Sona handled above), and all non-unlockables
    if (
      !input.includeAllUnlockables &&
      c.isUnlockable &&
      !isOwned &&
      !isTarget
    ) {
      continue
    }

    const tIndices: number[] = []
    let mask = 0
    for (const tid of c.traitIds) {
      const idx = traitIdxById.get(tid)
      if (idx !== undefined && (mask & (1 << idx)) === 0) {
        tIndices.push(idx)
        mask |= 1 << idx
      }
    }
    if (ensembleTraitIdx >= 0 && isEnsemble && (mask & (1 << ensembleTraitIdx)) === 0) {
      tIndices.push(ensembleTraitIdx)
      mask |= 1 << ensembleTraitIdx
    }

    if (tIndices.length === 0) continue

    const isCoreTarget = coreTargetSet.has(c.id)
    const targetWeight = isTarget ? (isCoreTarget ? 2 : 1) : 0

    candidates.push({
      idx: candidates.length,
      id: c.id,
      meta: c,
      traitIndices: tIndices,
      traitMask: mask,
      isOwned,
      isTarget,
      isCoreTarget,
      isEnsemble,
      targetWeight,
      acquireCost: computeUnitAcquireCost(c, isOwned, input.playerLevel),
      mutexPartnerIdx: -1
    })
  }

  const idxById = new Map(candidates.map((c) => [c.id, c.idx]))
  for (const c of candidates) {
    const partnerId = mutexById.get(c.id)
    if (partnerId) {
      c.mutexPartnerIdx = idxById.get(partnerId) ?? -1
    }
  }

  const totalTargetWeight = input.targetUnitIds.reduce(
    (sum, uid) => sum + (coreTargetSet.has(uid) ? 2 : 1),
    0
  )

  const emblemTraitIndices: number[] = []
  const emblemCounts = new Int8Array(T)
  for (const rawId of input.emblemTraitIds) {
    const idx =
      traitIdxById.get(rawId) ??
      (() => {
        const mapped = mapEmblemItemToTraitId(rawId, snapshot.traits)
        return mapped ? traitIdxById.get(mapped) : undefined
      })()
    if (idx !== undefined) {
      emblemTraitIndices.push(idx)
      emblemCounts[idx]++
    }
  }

  const maxDeg = Math.max(2, ...candidates.map((c) => c.traitIndices.length))

  // Build ensemble 3-unit seeds if >= 3 playable ensemble units exist
  const ensembleCandidates = candidates.filter((c) => c.isEnsemble)
  const ensembleTriples: number[][] = []
  if (ensembleCandidates.length >= 3) {
    const topEns = [...ensembleCandidates]
      .sort((a, b) => {
        if (b.targetWeight !== a.targetWeight) return b.targetWeight - a.targetWeight
        if (b.traitIndices.length !== a.traitIndices.length) {
          return b.traitIndices.length - a.traitIndices.length
        }
        return a.acquireCost - b.acquireCost
      })
      .slice(0, 7)

    for (let i = 0; i < topEns.length; i++) {
      for (let j = i + 1; j < topEns.length; j++) {
        for (let k = j + 1; k < topEns.length; k++) {
          const triple = [topEns[i].idx, topEns[j].idx, topEns[k].idx].sort((a, b) => a - b)
          ensembleTriples.push(triple)
        }
      }
    }
  }

  const profiles: BeamProfile[] = [
    // 1. Pure Trait-Density beam (discovers tightest 7/8-unit unlock boards!)
    {
      name: 'density',
      width: 55,
      scoreFn: (n, tw) =>
        n.activeTraits * 12 +
        n.partialScore * 5.2 +
        (tw > 0 ? (n.overlapWeight / tw) * 2.5 : 0) -
        n.acquireCost * 0.08
    },
    // 2. Target-Overlap guided beam
    {
      name: 'target',
      width: 45,
      scoreFn: (n, tw) =>
        n.activeTraits * 8.5 +
        n.partialScore * 3.8 +
        (tw > 0 ? (n.overlapWeight / tw) * 14 : 0) +
        n.ownedCount * 1.2 -
        n.acquireCost * 0.06
    },
    // 3. Owned & Low-Cost guided beam
    {
      name: 'cost',
      width: 45,
      scoreFn: (n) =>
        n.activeTraits * 9 +
        n.partialScore * 4.2 +
        n.ownedCount * 3.2 -
        n.acquireCost * 0.25
    }
  ]

  // 4. Dedicated Ensemble-Guaranteed beam when match has >=3 playable Ensemble champions
  if (ensembleTriples.length > 0) {
    profiles.push({
      name: 'ensemble',
      width: 55,
      initialSeeds: ensembleTriples,
      scoreFn: (n, tw) =>
        n.activeTraits * 11 +
        n.partialScore * 4.8 +
        (tw > 0 ? (n.overlapWeight / tw) * 6 : 0) +
        n.ownedCount * 1.5 -
        n.acquireCost * 0.1
    })
  }

  const foundBySize = new Map<number, Map<string, SmeechBoardPlan>>()
  for (const sz of boardSizes) foundBySize.set(sz, new Map())
  const sizeSet = new Set(boardSizes)

  const recordSolution = (K: number, indices: number[]) => {
    const bucket = foundBySize.get(K)
    if (!bucket) return
    const picked = indices.map((i) => candidates[i])
    const ev = evaluateBoardWithEmblems(picked, traitList, emblemTraitIndices, minActiveTraits)
    if (!ev) return

    const sortedIds = picked.map((u) => u.id).sort()
    const key = sortedIds.join('|')
    if (bucket.has(key)) return

    const overlapWeight = picked.reduce((s, u) => s + u.targetWeight, 0)
    const targetOverlap =
      totalTargetWeight > 0 ? Number((overlapWeight / totalTargetWeight).toFixed(4)) : 0
    const acquireCost = Number(picked.reduce((s, u) => s + u.acquireCost, 0).toFixed(2))

    const unitSet = new Set(sortedIds)
    const freeSlots = Math.max(0, 9 - K)
    const suggestedFreeSlotUnitIds = input.targetUnitIds
      .filter((uid) => !unitSet.has(uid) && uid !== SMEECH_ID)
      .sort((a, b) => (coreTargetSet.has(b) ? 1 : 0) - (coreTargetSet.has(a) ? 1 : 0))
      .slice(0, freeSlots)

    bucket.set(key, {
      id: `${K}:${key}`,
      boardSize: K,
      unitIds: sortedIds,
      ownedUnitIds: sortedIds.filter((uid) => ownedSet.has(uid)),
      missingUnitIds: sortedIds.filter((uid) => !ownedSet.has(uid)),
      keepUnitIds: sortedIds.filter((uid) => targetSet.has(uid)),
      sellAfterUnlockUnitIds: sortedIds.filter((uid) => !targetSet.has(uid)),
      freeSlots,
      suggestedFreeSlotUnitIds,
      emblemAssignments: ev.emblemAssignments,
      activeTraits: ev.activeTraits,
      activeTraitCount: ev.activeTraits.length,
      targetOverlap,
      acquireCost,
      normAcquireCost: 0,
      score: 0
    })
  }

  const buildNodeFromIndices = (
    indices: number[],
    profile: BeamProfile
  ): BeamNode => {
    const counts = new Int8Array(T)
    let overlapWeight = 0
    let ownedCount = 0
    let acquireCost = 0
    for (const idx of indices) {
      const c = candidates[idx]
      for (const ti of c.traitIndices) counts[ti]++
      overlapWeight += c.targetWeight
      if (c.isOwned) ownedCount++
      acquireCost += c.acquireCost
    }
    const { active, partialScore } = computePartialMetrics(counts, minUnitsArr, emblemCounts)
    const base = {
      indices,
      key: indices.join(','),
      counts,
      activeTraits: active,
      partialScore,
      overlapWeight,
      ownedCount,
      acquireCost
    }
    return {
      ...base,
      beamScore: profile.scoreFn(base, totalTargetWeight)
    }
  }

  // Run each beam profile from startDepth -> maxK
  for (const profile of profiles) {
    let beam: BeamNode[]
    let startDepth: number

    if (profile.initialSeeds && profile.initialSeeds.length > 0) {
      startDepth = profile.initialSeeds[0].length
      beam = profile.initialSeeds.map((seed) => buildNodeFromIndices(seed, profile))
    } else {
      startDepth = 0
      beam = [buildNodeFromIndices([], profile)]
    }

    for (let depth = startDepth; depth < maxK; depth++) {
      const nextDepth = depth + 1
      const remainingToMax = maxK - nextDepth
      const nextMap = new Map<string, BeamNode>()

      for (const node of beam) {
        for (let ci = 0; ci < candidates.length; ci++) {
          const ch = candidates[ci]
          // Skip if already in node or mutex partner is in node
          if (node.indices.includes(ci)) continue
          if (ch.mutexPartnerIdx >= 0 && node.indices.includes(ch.mutexPartnerIdx)) continue

          const nextIndices = insertSorted(node.indices, ci)
          const key = nextIndices.join(',')
          if (nextMap.has(key)) continue

          const nextCounts = new Int8Array(node.counts)
          for (const ti of ch.traitIndices) nextCounts[ti]++

          // Prune if mathematically impossible to reach minActiveTraits even by maxK
          if (
            !canStillReachTarget(
              nextCounts,
              minUnitsArr,
              remainingToMax,
              maxDeg,
              emblemTraitIndices.length,
              minActiveTraits
            )
          ) {
            continue
          }

          const { active, partialScore } = computePartialMetrics(
            nextCounts,
            minUnitsArr,
            emblemCounts
          )

          // If we just landed on a requested board size K and hit >= minActiveTraits, record it!
          if (sizeSet.has(nextDepth) && active >= minActiveTraits) {
            recordSolution(nextDepth, nextIndices)
          }

          const base = {
            indices: nextIndices,
            key,
            counts: nextCounts,
            activeTraits: active,
            partialScore,
            overlapWeight: node.overlapWeight + ch.targetWeight,
            ownedCount: node.ownedCount + (ch.isOwned ? 1 : 0),
            acquireCost: node.acquireCost + ch.acquireCost
          }
          nextMap.set(key, {
            ...base,
            beamScore: profile.scoreFn(base, totalTargetWeight)
          })
        }
      }

      if (nextMap.size === 0) break

      // Keep top-W nodes for next depth (preferring nodes that can still reach 9 traits early)
      const allNext = [...nextMap.values()]
      allNext.sort((a, b) => b.beamScore - a.beamScore)
      beam = allNext.slice(0, profile.width)
    }
  }

  const plansBySize: Record<number, SmeechBoardPlan[]> = {}
  const candidatePoolBySize: Record<number, SmeechBoardPlan[]> = {}

  for (const K of boardSizes) {
    const rawPool = [...(foundBySize.get(K)?.values() ?? [])]
    // Keep compact Pareto-diverse candidate pool (<= 60) for instant slider re-ranking over IPC
    const compactMap = new Map<string, SmeechBoardPlan>()
    for (const sampleAlpha of [0, 0.35, 0.5, 0.7, 1]) {
      for (const p of rescorePlans(rawPool, sampleAlpha, 18)) {
        compactMap.set(p.id, p)
      }
    }
    const pool = [...compactMap.values()]
    candidatePoolBySize[K] = pool
    plansBySize[K] = rescorePlans(pool, input.alpha, topPerSize)
  }

  return {
    elapsedMs: Number((performance.now() - t0).toFixed(2)),
    plansBySize,
    candidatePoolBySize,
    playableUnitCount: candidates.length,
    nonUniqueTraitCount: T
  }
}
