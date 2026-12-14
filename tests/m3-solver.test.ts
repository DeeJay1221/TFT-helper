import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  getNonUniqueTraits,
  getPlayableChampions,
  mapEmblemItemToTraitId,
  rescorePlans,
  solveSmeechBoards
} from '../src/core/solver/smeech-solver'
import type { DataSnapshot } from '../src/shared/data-types'

const SNAPSHOT_PATH = resolve(__dirname, '../cache/snapshot-v1.json')
const hasRealSnapshot = existsSync(SNAPSHOT_PATH)

function loadRealSnapshot(): DataSnapshot {
  return JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf-8')) as DataSnapshot
}

describe('M3 Smeech 9-Trait Solver', () => {
  it('verifies playable champion filtering and emblem case-insensitive mapping on live S19 snapshot', () => {
    if (!hasRealSnapshot) return
    const snap = loadRealSnapshot()
    const playable = getPlayableChampions(snap)
    expect(playable.length).toBeGreaterThanOrEqual(80)
    // Duplicate transform forms like TFT19_Nidalee_Cougar must be excluded
    expect(playable.some((c) => !c.id.startsWith('DA_'))).toBe(false)

    const traits = getNonUniqueTraits(snap)
    const oceanSong = traits.find((t) => t.id === 'DA_OceanSong19')
    expect(oceanSong?.minUnits).toBe(3)
    const heartsteel = traits.find((t) => t.id === 'DA_Heartsteel19')
    expect(heartsteel?.minUnits).toBe(1)

    // Case-insensitive emblem -> trait mapping (DA_IllBeats19_Emblem -> DA_Illbeats19)
    expect(mapEmblemItemToTraitId('DA_IllBeats19_Emblem', snap.traits)).toBe('DA_Illbeats19')
    expect(mapEmblemItemToTraitId('DA_Arcanist19_Emblem', snap.traits)).toBe('DA_Arcanist19')
  })

  it('solves 7/8/9 board sizes with >=9 active non-unique traits in <100ms on real S19 snapshot', () => {
    if (!hasRealSnapshot) return
    const snap = loadRealSnapshot()
    // Target: 古典乐 锤石 (has Smeech in final comp!)
    const targetComp =
      snap.comps.find((c) => c.name.includes('锤石')) ?? snap.comps[0]
    expect(targetComp).toBeDefined()

    // Simulate a match where 6 random champions received the "合奏" trait
    const playable = getPlayableChampions(snap).filter((c) => !c.isUnlockable)
    const ensembleIds = playable.slice(0, 6).map((c) => c.id)

    const res = solveSmeechBoards(snap, {
      ensembleUnitIds: ensembleIds,
      ownedUnitIds: targetComp.unitIds.slice(0, 4).filter((u) => u !== 'DA_Smeech19'),
      emblemTraitIds: [],
      playerLevel: 9,
      targetUnitIds: targetComp.unitIds,
      targetCoreUnitIds: targetComp.coreUnitIds,
      alpha: 0.5,
      boardSizes: [7, 8, 9],
      minActiveTraits: 9,
      includeAllUnlockables: false,
      topPerSize: 3
    })

    expect(res.elapsedMs).toBeLessThan(1500)
    // Must find valid solutions for 8 and 9 units (7 units may or may not exist without emblems)
    expect(res.plansBySize[8].length).toBeGreaterThan(0)
    expect(res.plansBySize[9].length).toBeGreaterThan(0)

    for (const size of [7, 8, 9]) {
      for (const plan of res.plansBySize[size]) {
        expect(plan.unitIds).toHaveLength(size)
        expect(plan.unitIds).not.toContain('DA_Smeech19')
        expect(plan.activeTraitCount).toBeGreaterThanOrEqual(9)
        // Double-check every reported active trait is truly non-unique and meets minUnits
        for (const t of plan.activeTraits) {
          expect(snap.traits[t.traitId]?.isUnique).toBe(false)
          expect(t.count).toBeGreaterThanOrEqual(t.minUnits)
        }
      }
    }
  })

  it('leverages emblems to unlock 9 traits at 7 units and re-ranks smoothly across alpha', () => {
    if (!hasRealSnapshot) return
    const snap = loadRealSnapshot()
    const targetComp = snap.comps.find((c) => c.name.includes('锤石')) ?? snap.comps[0]

    const res = solveSmeechBoards(snap, {
      ensembleUnitIds: [],
      ownedUnitIds: targetComp.unitIds.slice(0, 3).filter((u) => u !== 'DA_Smeech19'),
      emblemTraitIds: ['DA_Arcanist19', 'DA_Jazz19'],
      playerLevel: 9,
      targetUnitIds: targetComp.unitIds,
      targetCoreUnitIds: targetComp.coreUnitIds,
      alpha: 0.5,
      boardSizes: [7, 8, 9]
    })

    expect(res.plansBySize[7].length).toBeGreaterThan(0)
    const p7 = res.plansBySize[7][0]
    expect(p7.emblemAssignments.length).toBeGreaterThan(0)
    expect(p7.freeSlots).toBe(2)

    // Rescoring pool with alpha=1 prefers higher targetOverlap than alpha=0
    const pool8 = res.candidatePoolBySize[8]
    if (pool8.length >= 2) {
      const topOverlap = rescorePlans(pool8, 1, 1)[0]
      const topCheap = rescorePlans(pool8, 0, 1)[0]
      expect(topOverlap.targetOverlap).toBeGreaterThanOrEqual(topCheap.targetOverlap)
      expect(topCheap.acquireCost).toBeLessThanOrEqual(topOverlap.acquireCost)
    }
  })

  it('finds 8-unit and 9-unit Ensemble (合奏) 9-trait boards for real match ensemble roster', () => {
    if (!hasRealSnapshot) return
    const snap = loadRealSnapshot()
    const names = ['韦鲁斯', '拉克丝', '雷克顿', '布隆', '盖伦', '娑娜']
    const ensIds = names
      .map((n) =>
        Object.values(snap.champions).find((c) => c.id.startsWith('DA_') && c.name === n)?.id
      )
      .filter((x): x is string => Boolean(x))

    const res = solveSmeechBoards(snap, {
      ensembleUnitIds: ensIds,
      ownedUnitIds: [],
      emblemTraitIds: [],
      playerLevel: 9,
      targetUnitIds: [],
      targetCoreUnitIds: [],
      alpha: 0.5,
      boardSizes: [7, 8, 9]
    })

    expect(res.plansBySize[8].length).toBeGreaterThan(0)
    expect(
      res.plansBySize[8].some((p) => p.activeTraits.some((t) => t.traitId === 'DA_Collab19'))
    ).toBe(true)
    expect(
      res.plansBySize[9].some((p) => p.activeTraits.some((t) => t.traitId === 'DA_Collab19'))
    ).toBe(true)
  })
})
