import type { DataSnapshot } from '../../shared/data-types'
import type {
  BoardConsistencyReport,
  DetectedTraitStatus,
  TraitConflict
} from '../../shared/vision-types'

/**
 * Cross-validates live traits read from the left trait panel against
 * the user's tracked ownedUnitIds (+ ensemble + emblems), and computes
 * live active non-unique trait progress (X / 9) for Smeech.
 */
export function buildBoardConsistencyReport(
  detectedTraits: DetectedTraitStatus[],
  ownedUnitIds: string[],
  ensembleUnitIds: string[],
  emblemTraitIds: string[],
  snapshot: DataSnapshot
): BoardConsistencyReport {
  const activeNonUniqueTraits = detectedTraits.filter((t) => t.active && !t.isUnique)

  // Count traits implied by ownedUnitIds + ensemble + emblems
  const ownedCounts = new Map<string, number>()
  const ensSet = new Set(ensembleUnitIds)
  const ensembleTraitId = Object.values(snapshot.traits).find((t) => t.isEnsemble)?.id

  for (const uid of new Set(ownedUnitIds)) {
    const ch = snapshot.champions[uid]
    if (!ch) continue
    const added = new Set<string>()
    for (const tid of ch.traitIds) {
      if (added.has(tid)) continue
      added.add(tid)
      ownedCounts.set(tid, (ownedCounts.get(tid) ?? 0) + 1)
    }
    if (ensembleTraitId && ensSet.has(uid) && !added.has(ensembleTraitId)) {
      ownedCounts.set(ensembleTraitId, (ownedCounts.get(ensembleTraitId) ?? 0) + 1)
    }
  }
  for (const etid of emblemTraitIds) {
    ownedCounts.set(etid, (ownedCounts.get(etid) ?? 0) + 1)
  }

  const conflicts: TraitConflict[] = []
  for (const dt of detectedTraits) {
    const expectedMin = dt.count ?? (dt.active ? dt.minUnits : 1)
    const have = ownedCounts.get(dt.traitId) ?? 0
    if (dt.active && have < expectedMin) {
      conflicts.push({
        traitId: dt.traitId,
        traitName: dt.name,
        boardMinCount: expectedMin,
        ownedCount: have,
        message: `场上【${dt.name}】已激活(≥${expectedMin})，已有棋子仅记录 ${have} 人`
      })
    }
  }

  return {
    activeNonUniqueCount: activeNonUniqueTraits.length,
    detectedTraits,
    conflicts,
    updatedAt: new Date().toISOString()
  }
}
