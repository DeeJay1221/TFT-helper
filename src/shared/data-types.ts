export type TierGrade = 'S' | 'A' | 'B' | 'C' | 'D' | 'LOW_SAMPLE' | 'UNRANKED'

export type ItemCategory =
  | 'component'
  | 'completed'
  | 'artifact'
  | 'radiant'
  | 'emblem'
  | 'other'

export type AugmentRarity = 'Silver' | 'Gold' | 'Prismatic' | 'Unknown'

export interface TierCutoffs {
  S: number
  A: number
  B: number
  C: number
  D: number
}

export interface DataFilterConfig {
  queue: number
  ranks: string[]
  days: number
  patch: string
  fallbackToPreviousPatchMinGames: number
  refreshIntervalHours: number
}

export interface TierRulesConfig {
  version: string
  dataFilter: DataFilterConfig
  tiering: {
    method: 'percentile'
    minSampleSize: number
    cutoffs: TierCutoffs
  }
}

export interface TraitOverridesConfig {
  version: string
  set: string
  forceNonUnique: string[]
  forceUnique: string[]
  minUnitsOverrides?: Record<string, number>
  ensembleTraitName: string
}

export interface PlacementMetrics {
  sampleCount: number
  avgPlacement: number
  top4Rate: number
  winRate: number
  pickRate?: number
}

export interface ChampionMeta {
  id: string
  name: string
  cost: number
  traits: string[]
  traitIds: string[]
  iconUrl: string
  plannerCode?: string
  isUnlockable: boolean
  unlockCondition?: string
  unlockMinLevel?: number | null
}

export interface TraitMeta {
  id: string
  name: string
  iconUrl: string
  minUnits: number
  breakpoints: number[]
  isUnique: boolean
  isEnsemble: boolean
}

export interface ItemMeta {
  id: string
  name: string
  category: ItemCategory
  composition: string[]
  iconUrl: string
  desc?: string
}

export interface AugmentMeta {
  id: string
  name: string
  enName: string
  rarity: AugmentRarity
  rounds: string[]
  desc: string
  iconUrl: string
  associatedTraits: string[]
}

export interface RankedItem extends ItemMeta, PlacementMetrics {
  tier: TierGrade
  percentile?: number
  topUnitIds?: string[]
}

export interface RankedAugment extends AugmentMeta {
  tier: TierGrade
  avgPlacement: number | null
  sampleCount: number | null
  source: 'percentile' | 'curated'
}

export interface UnitBuildRecommendation {
  unitId: string
  items: string[]
  avgPlacement: number
  count: number
  placeChange: number
}

export interface CompTraitTag {
  traitId: string
  level: number
}

export interface CompAugmentRec {
  augmentId: string
  tier: 'S' | 'A' | 'B'
}

export interface CarouselComponentNeed {
  componentId: string
  count: number
}

export interface CompSummary {
  clusterId: string
  name: string
  tier: TierGrade
  levelling: string
  unitIds: string[]
  coreUnitIds: string[]
  star3UnitIds?: string[]
  star4UnitIds?: string[]
  traitTags: CompTraitTag[]
  stats: PlacementMetrics
  builds: UnitBuildRecommendation[]
  topItemIds: string[]
  carouselPriority: CarouselComponentNeed[]
  unlockableUnitIds: string[]
  recommendedAugments: CompAugmentRec[]
}

export interface HexPosition {
  unitId: string
  cell: number
  row: number
  col: number
}

export interface BoardVariation {
  level: number
  unitIds: string[]
  avgPlacement: number
  count: number
  winRate?: number
}

export interface LevelTiming {
  level: number
  stageRound: string
  count: number
}

export interface CompItemStat {
  itemId: string
  avgPlacement: number
  count: number
  bestUnitId: string | null
  bestUnitAvg: number | null
  /** Negative means placement improves (better); positive means worse */
  placeChange: number | null
}

export interface UnitBuildOption {
  items: string[]
  tier: TierGrade
  avgPlacement: number
  placeChange: number
  count: number
  score: number
  hasSpecialItem: boolean
}

export interface UnitSingleItemStat {
  itemId: string
  count: number
  avgPlacement: number
  placeChange: number
  unitPickRate: number
}

export interface CompDetail {
  clusterId: string
  fetchedAt: string
  positioning: HexPosition[]
  earlyOptions: Record<string, BoardVariation[]>
  lateOptions: Record<string, BoardVariation[]>
  levelTimings: LevelTiming[]
  itemStats?: Record<string, CompItemStat>
  unitBuilds?: Record<string, UnitBuildOption[]>
  unitSingleItems?: Record<string, UnitSingleItemStat[]>
}

export interface DataSnapshot {
  schemaVersion: number
  fetchedAt: string
  set: string
  clusterGroupId: number
  patchLabel: string
  days: number
  ranks: string[]
  totalGames: number
  isFallbackPatch: boolean
  champions: Record<string, ChampionMeta>
  traits: Record<string, TraitMeta>
  items: Record<string, RankedItem>
  augments: Record<string, RankedAugment>
  comps: CompSummary[]
  compDetails: Record<string, CompDetail>
  unmappedIds: {
    units: string[]
    items: string[]
    augments: string[]
  }
}

export interface SnapshotStatus {
  loading: boolean
  hasSnapshot: boolean
  fetchedAt: string | null
  set: string | null
  patchLabel: string | null
  days: number | null
  ranks: string[]
  totalGames: number
  isFallbackPatch: boolean
  compsCount: number
  itemsCount: number
  augmentsCount: number
  lastError: string | null
}
