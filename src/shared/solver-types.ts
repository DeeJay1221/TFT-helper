export interface EmblemAssignment {
  traitId: string
  hostUnitId: string
}

export interface ActivatedTraitInfo {
  traitId: string
  count: number
  minUnits: number
}

export interface SmeechBoardPlan {
  id: string
  boardSize: number
  unitIds: string[]
  ownedUnitIds: string[]
  missingUnitIds: string[]
  keepUnitIds: string[]
  sellAfterUnlockUnitIds: string[]
  freeSlots: number
  suggestedFreeSlotUnitIds: string[]
  emblemAssignments: EmblemAssignment[]
  activeTraits: ActivatedTraitInfo[]
  activeTraitCount: number
  targetOverlap: number
  acquireCost: number
  normAcquireCost: number
  score: number
}

export interface SmeechSolverInput {
  /** Champions that received the dynamic "合奏" trait in this match */
  ensembleUnitIds: string[]
  /** Champions currently owned on board + bench */
  ownedUnitIds: string[]
  /** Emblem trait IDs currently held (duplicates allowed if holding 2 of same emblem) */
  emblemTraitIds: string[]
  /** Planning player level for shop-odds cost model (default 9) */
  playerLevel: number
  /** Target comp unit IDs (optional) */
  targetUnitIds: string[]
  /** Target comp core carry/tank unit IDs (2x overlap weight) */
  targetCoreUnitIds: string[]
  /** Weight slider in [0, 1]: 0 = lowest acquire cost, 1 = highest target overlap */
  alpha: number
  /** Board sizes to solve for (default [7, 8, 9]) */
  boardSizes?: number[]
  /** Minimum active non-unique traits required (default 9) */
  minActiveTraits?: number
  /** Whether to allow arbitrary un-unlocked champions outside owned & target comp */
  includeAllUnlockables?: boolean
  /** Max plans returned per board size (default 3) */
  topPerSize?: number
}

export interface SmeechSolverResult {
  elapsedMs: number
  plansBySize: Record<number, SmeechBoardPlan[]>
  candidatePoolBySize: Record<number, SmeechBoardPlan[]>
  playableUnitCount: number
  nonUniqueTraitCount: number
}

export interface MatchPlannerState {
  ensembleUnitIds: string[]
  ownedUnitIds: string[]
  ownedItemIds: string[]
  emblemTraitIds: string[]
  playerLevel: number
  currentStage: number
  alpha: number
  includeAllUnlockables: boolean
}
