import type {
  CompDetail,
  DataFilterConfig,
  DataSnapshot,
  TierRulesConfig,
  TraitOverridesConfig
} from '../../shared/data-types'
import type { UnlocksConfig } from '../../shared/types'

export interface FetchSnapshotContext {
  tierRules: TierRulesConfig
  traitOverrides: TraitOverridesConfig
  unlocks: UnlocksConfig
  filterOverride?: Partial<DataFilterConfig>
  prefetchTopDetails?: number
}

export interface TftDataAdapter {
  readonly name: string
  fetchSnapshot(ctx: FetchSnapshotContext): Promise<DataSnapshot>
  fetchCompDetail(
    clusterGroupId: number,
    compClusterId: string,
    unitIds: string[],
    queue?: number
  ): Promise<CompDetail>
}
