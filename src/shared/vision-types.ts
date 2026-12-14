import type { AugmentRarity, TierGrade } from './data-types'

export type ChoiceKind = 'augment' | 'armory'

export interface LexiconEntry {
  id: string
  name: string
  aliases?: string[]
}

export interface FuzzyMatchResult {
  id: string
  name: string
  confidence: number
}

export interface OverlayChoiceBadge {
  slotIndex: number
  kind: ChoiceKind
  entityId: string | null
  rawText: string
  name: string
  tier: TierGrade
  avgPlacement: number | null
  top4Rate: number | null
  sampleCount: number | null
  isLowSample: boolean
  targetBadge: string | null
  recommendedUnitName?: string | null
  /** Positive means placement gain in target comp (e.g. +0.45 => ▲0.45) */
  targetDelta?: number | null
  compAvgPlacement?: number | null
  isBestPick?: boolean
  confidence: number
  desc?: string
  iconUrl?: string
  rarity?: AugmentRarity
}

export interface ActiveChoiceOverlay {
  kind: ChoiceKind
  stageLabel: string
  badges: OverlayChoiceBadge[]
  updatedAt: string
}

export interface DetectedTraitStatus {
  traitId: string
  name: string
  active: boolean
  count: number | null
  minUnits: number
  isUnique: boolean
}

export interface TraitConflict {
  traitId: string
  traitName: string
  boardMinCount: number
  ownedCount: number
  message: string
}

export interface BoardConsistencyReport {
  activeNonUniqueCount: number
  detectedTraits: DetectedTraitStatus[]
  conflicts: TraitConflict[]
  updatedAt: string
}

export interface LivePerceptionState {
  stageLabel: string | null
  playerLevel: number | null
  playerGold: number | null
  benchItemIds: string[]
  shopUnitIds: Array<string | null>
  boardReport: BoardConsistencyReport | null
  itemTemplatesReady: boolean
  lastPrepScanAt: string | null
}
