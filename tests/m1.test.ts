import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  assignUniquePositions,
  cellToHexCoords,
  classifyItemCategory,
  formatCompDisplayName,
  isUniqueTrait
} from '../src/core/data/normalizer'
import { SnapshotStore } from '../src/core/data/snapshot-store'
import { buildTeamPlannerCode } from '../src/core/data/team-code'
import {
  assignPercentileTiers,
  computeCarouselPriority,
  computePlacementMetrics
} from '../src/core/data/tier-calculator'
import type { DataSnapshot, ItemMeta, TraitOverridesConfig } from '../src/shared/data-types'

describe('M1 TierCalculator', () => {
  it('computes avgPlacement, top4Rate, winRate from 8-element and 9-element arrays', () => {
    const m8 = computePlacementMetrics([100, 100, 100, 100, 100, 100, 100, 100], 8000)
    expect(m8.sampleCount).toBe(800)
    expect(m8.avgPlacement).toBe(4.5)
    expect(m8.top4Rate).toBe(0.5)
    expect(m8.winRate).toBe(0.125)
    expect(m8.pickRate).toBe(0.8)

    // 9th element is MetaTFT's total field and must not distort placement avg
    const m9 = computePlacementMetrics([200, 0, 0, 0, 0, 0, 0, 0, 200])
    expect(m9.sampleCount).toBe(200)
    expect(m9.avgPlacement).toBe(1)
    expect(m9.winRate).toBe(1)
  })

  it('assigns percentile S/A/B/C/D tiers and marks low samples separately', () => {
    const entries = [
      { id: 'c1', sampleCount: 1000, avgPlacement: 3.6 },
      { id: 'c2', sampleCount: 1000, avgPlacement: 3.8 },
      { id: 'c3', sampleCount: 1000, avgPlacement: 3.9 },
      { id: 'c4', sampleCount: 1000, avgPlacement: 4.1 },
      { id: 'c5', sampleCount: 1000, avgPlacement: 4.2 },
      { id: 'c6', sampleCount: 1000, avgPlacement: 4.3 },
      { id: 'c7', sampleCount: 1000, avgPlacement: 4.4 },
      { id: 'c8', sampleCount: 1000, avgPlacement: 4.6 },
      { id: 'c9', sampleCount: 1000, avgPlacement: 4.8 },
      { id: 'c10', sampleCount: 1000, avgPlacement: 5.1 },
      { id: 'low', sampleCount: 120, avgPlacement: 2.5 }
    ]

    const tiers = assignPercentileTiers(entries, 500, {
      S: 0.1,
      A: 0.3,
      B: 0.7,
      C: 0.9,
      D: 1.0
    })

    expect(tiers.get('c1')?.tier).toBe('S')
    expect(tiers.get('c2')?.tier).toBe('A')
    expect(tiers.get('c3')?.tier).toBe('A')
    expect(tiers.get('c4')?.tier).toBe('B')
    expect(tiers.get('c7')?.tier).toBe('B')
    expect(tiers.get('c8')?.tier).toBe('C')
    expect(tiers.get('c9')?.tier).toBe('C')
    expect(tiers.get('c10')?.tier).toBe('D')
    expect(tiers.get('low')?.tier).toBe('LOW_SAMPLE')
  })

  it('derives carousel component priority from recommended builds', () => {
    const itemsMap: Record<string, ItemMeta> = {
      DA_Component_BFSword: { id: 'DA_Component_BFSword', name: '暴风大剑', category: 'component', composition: [], iconUrl: '' },
      DA_Component_SparringGloves: { id: 'DA_Component_SparringGloves', name: '拳套', category: 'component', composition: [], iconUrl: '' },
      DA_Component_RecurveBow: { id: 'DA_Component_RecurveBow', name: '反曲之弓', category: 'component', composition: [], iconUrl: '' },
      DA_InfinityEdge: { id: 'DA_InfinityEdge', name: '无尽之刃', category: 'completed', composition: ['DA_Component_BFSword', 'DA_Component_SparringGloves'], iconUrl: '' },
      DA_LastWhisper: { id: 'DA_LastWhisper', name: '最后的轻语', category: 'completed', composition: ['DA_Component_RecurveBow', 'DA_Component_SparringGloves'], iconUrl: '' }
    }
    const prio = computeCarouselPriority(
      [{ unitId: 'DA_Jhin19', items: ['DA_InfinityEdge', 'DA_LastWhisper'], avgPlacement: 3.8, count: 500, placeChange: -0.3 }],
      itemsMap
    )
    expect(prio[0]).toEqual({ componentId: 'DA_Component_SparringGloves', count: 2 })
    expect(prio).toHaveLength(3)
  })
})

describe('M1 Normalizer & Hex Positioning', () => {
  it('classifies item categories accurately', () => {
    expect(classifyItemCategory('DA_Component_BFSword', [])).toBe('component')
    expect(classifyItemCategory('DA_InfinityEdge', ['a', 'b'])).toBe('completed')
    expect(classifyItemCategory('DA_Artifact_AegisOfDawn', [])).toBe('artifact')
    expect(classifyItemCategory('DA_AdaptiveHelm_Radiant', [])).toBe('radiant')
    expect(classifyItemCategory('DA_Arcanist19_Emblem', ['a', 'b'])).toBe('emblem')
  })

  it('respects unique trait suffix and manual overrides', () => {
    const overrides: TraitOverridesConfig = {
      version: '1.0.0',
      set: 'TFTSet19',
      forceNonUnique: ['心之钢', 'R&B', '合奏'],
      forceUnique: [],
      ensembleTraitName: '合奏'
    }
    expect(isUniqueTrait('DA_Amumu19_UniqueTrait', 'EMO', 1, overrides)).toBe(true)
    expect(isUniqueTrait('DA_Heartsteel19', '心之钢', 1, overrides)).toBe(false)
    expect(isUniqueTrait('DA_Ensemble19', '合奏', 0, overrides)).toBe(false)
    expect(isUniqueTrait('DA_Virtuosos19', '古典乐', 5, overrides)).toBe(false)
  })

  it('maps cell_1..cell_28 to visual 4x7 hex coordinates without collisions', () => {
    // Frontline middle (Thresh)
    expect(cellToHexCoords('cell_25')).toEqual({ cell: 25, row: 0, col: 3 })
    // Backline right corner (Jhin)
    expect(cellToHexCoords('cell_7')).toEqual({ cell: 7, row: 3, col: 6 })
    // Backline left corner (Lucian)
    expect(cellToHexCoords('cell_1')).toEqual({ cell: 1, row: 3, col: 0 })

    const assigned = assignUniquePositions(['u1', 'u2'], {
      u1: { unit: 'u1', positions: [{ cell: 'cell_7', count: 100 }, { cell: 'cell_6', count: 20 }] },
      u2: { unit: 'u2', positions: [{ cell: 'cell_7', count: 50 }, { cell: 'cell_1', count: 40 }] }
    })
    expect(assigned).toHaveLength(2)
    expect(new Set(assigned.map((a) => a.cell)).size).toBe(2)
    expect(assigned.find((a) => a.unitId === 'u1')?.cell).toBe(7)
    expect(assigned.find((a) => a.unitId === 'u2')?.cell).toBe(1)
  })

  it('formats Chinese comp display names', () => {
    const name = formatCompDisplayName(
      [
        { name: 'DA_Virtuosos19', type: 'trait' },
        { name: 'DA_Thresh19', type: 'unit' }
      ],
      { DA_Virtuosos19: { id: 'DA_Virtuosos19', name: '古典乐', iconUrl: '', minUnits: 2, breakpoints: [2, 4], isUnique: false, isEnsemble: false } },
      { DA_Thresh19: { id: 'DA_Thresh19', name: '锤石', cost: 4, traits: [], traitIds: [], iconUrl: '', isUnlockable: true } },
      'fallback'
    )
    expect(name).toBe('古典乐 锤石')
  })

  it('encodes official Set 19 Team Planner codes padded to 10 slots', () => {
    const champs = {
      DA_19_Ahri: { id: 'DA_19_Ahri', name: '阿狸', cost: 4, traits: [], traitIds: [], iconUrl: '', plannerCode: '3e9', isUnlockable: false },
      DA_Thresh19: { id: 'DA_Thresh19', name: '锤石', cost: 4, traits: [], traitIds: [], iconUrl: '', plannerCode: '41a', isUnlockable: true },
      DA_NoCode: { id: 'DA_NoCode', name: '假人', cost: 0, traits: [], traitIds: [], iconUrl: '', isUnlockable: false }
    }
    const built = buildTeamPlannerCode(['DA_19_Ahri', 'DA_NoCode', 'DA_Thresh19', 'DA_19_Ahri'], champs, 'TFTSet19')
    expect(built).not.toBeNull()
    expect(built!.includedUnitIds).toEqual(['DA_19_Ahri', 'DA_Thresh19'])
    expect(built!.code).toBe('023e941a000000000000000000000000TFTSet19')
    expect(built!.code).toHaveLength(40)
    expect(buildTeamPlannerCode(['DA_NoCode'], champs, 'TFTSet19')).toBeNull()
  })
})

describe('M1 SnapshotStore', () => {
  it('saves, reloads, checks staleness, and merges comp details', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tft-snap-'))
    try {
      const store = new SnapshotStore(dir)
      expect(store.loadFromDisk()).toBeNull()
      expect(store.isStale(6)).toBe(true)

      const mockSnap: DataSnapshot = {
        schemaVersion: 1,
        fetchedAt: new Date().toISOString(),
        set: 'TFTSet19',
        clusterGroupId: 430,
        patchLabel: 'current',
        days: 3,
        ranks: ['PLATINUM'],
        totalGames: 100000,
        isFallbackPatch: false,
        champions: {},
        traits: {},
        items: {},
        augments: {},
        comps: [],
        compDetails: {},
        unmappedIds: { units: [], items: [], augments: [] }
      }
      store.saveSnapshot(mockSnap)
      expect(store.isStale(6)).toBe(false)

      const reloaded = new SnapshotStore(dir).loadFromDisk()
      expect(reloaded?.set).toBe('TFTSet19')
      expect(reloaded?.totalGames).toBe(100000)

      store.mergeCompDetail({
        clusterId: '430000',
        fetchedAt: new Date().toISOString(),
        positioning: [{ unitId: 'DA_Thresh19', cell: 25, row: 0, col: 3 }],
        earlyOptions: {},
        lateOptions: {},
        levelTimings: []
      })
      const reloaded2 = new SnapshotStore(dir).loadFromDisk()
      expect(reloaded2?.compDetails['430000']?.positioning).toHaveLength(1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
