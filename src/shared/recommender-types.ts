import type { TierGrade } from './data-types'

export interface MatchedItemDetail {
  itemId: string
  mode: 'owned' | 'craftable' | 'partial'
}

export interface CompRecommendation {
  clusterId: string
  compName: string
  tier: TierGrade
  levelling: string
  avgPlacement: number
  top4Rate: number
  totalScore: number
  fitScore: number
  itemFit: number
  unitFit: number
  metaStrength: number
  matchedItems: MatchedItemDetail[]
  ownedUnitIds: string[]
  missingCoreUnitIds: string[]
  star3UnitIds: string[]
  reasons: string[]
}

export interface RecommendInput {
  ownedUnitIds: string[]
  ownedItemIds: string[]
  emblemTraitIds: string[]
  stage: number
  topN?: number
}

export interface RecommendResult {
  stage: number
  itemWeight: number
  unitWeight: number
  recommendations: CompRecommendation[]
  computedAt: string
}
