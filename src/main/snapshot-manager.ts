import { EventEmitter } from 'node:events'
import type { TftDataAdapter } from '../core/data/adapter'
import { SnapshotStore } from '../core/data/snapshot-store'
import type {
  CompDetail,
  DataSnapshot,
  SnapshotStatus,
  TierRulesConfig,
  TraitOverridesConfig
} from '../shared/data-types'
import type { RankPreset, UnlocksConfig } from '../shared/types'

export const RANK_PRESET_MAP: Record<RankPreset, string[]> = {
  ALL: ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'],
  PLATINUM_PLUS: ['PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'],
  EMERALD_PLUS: ['EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'],
  DIAMOND_PLUS: ['DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'],
  MASTER_PLUS: ['MASTER', 'GRANDMASTER', 'CHALLENGER']
}

export interface SnapshotManagerDeps {
  adapter: TftDataAdapter
  store: SnapshotStore
  tierRules: TierRulesConfig
  traitOverrides: TraitOverridesConfig
  unlocks: UnlocksConfig
  isInMatch: () => boolean
  logger?: (msg: string) => void
}

export class SnapshotManager extends EventEmitter {
  private deps: SnapshotManagerDeps
  private loading = false
  private lastError: string | null = null
  private rankPreset: RankPreset = 'PLATINUM_PLUS'
  private timer: NodeJS.Timeout | null = null
  private activeRefresh: Promise<DataSnapshot | null> | null = null

  constructor(deps: SnapshotManagerDeps) {
    super()
    this.deps = deps
  }

  init(): void {
    const cached = this.deps.store.loadFromDisk()
    if (cached) {
      this.deps.logger?.(
        `loaded cached snapshot (${cached.set}, comps=${cached.comps.length}, fetchedAt=${cached.fetchedAt})`
      )
      this.emit('updated', this.getStatus())
    }

    // Refresh on startup if missing or stale (and not currently in a match)
    if (!cached || this.deps.store.isStale(this.deps.tierRules.dataFilter.refreshIntervalHours)) {
      if (!this.deps.isInMatch()) {
        void this.refresh(false)
      }
    }

    // Periodic check every 30 min; refreshes only when stale and outside a match
    this.timer = setInterval(() => {
      if (this.deps.isInMatch()) return
      if (this.deps.store.isStale(this.deps.tierRules.dataFilter.refreshIntervalHours)) {
        void this.refresh(false)
      }
    }, 30 * 60 * 1000)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  getRankPreset(): RankPreset {
    return this.rankPreset
  }

  async setRankPreset(preset: RankPreset): Promise<SnapshotStatus> {
    if (preset === this.rankPreset) return this.getStatus()
    this.rankPreset = preset
    if (!this.deps.isInMatch()) {
      await this.refresh(true)
    } else {
      this.lastError = '对局中禁止联网刷新，对局结束后将按新段位更新'
      this.emit('updated', this.getStatus())
    }
    return this.getStatus()
  }

  getSnapshot(): DataSnapshot | null {
    return this.deps.store.getSnapshot()
  }

  getStatus(): SnapshotStatus {
    return this.deps.store.getStatus(this.loading, this.lastError)
  }

  async refresh(force = true): Promise<DataSnapshot | null> {
    if (this.activeRefresh) return this.activeRefresh
    if (this.deps.isInMatch()) {
      this.lastError = '对局进行中（已锁定离线快照，零网络请求）'
      this.emit('updated', this.getStatus())
      return this.deps.store.getSnapshot()
    }
    if (!force && !this.deps.store.isStale(this.deps.tierRules.dataFilter.refreshIntervalHours)) {
      return this.deps.store.getSnapshot()
    }

    this.loading = true
    this.lastError = null
    this.emit('updated', this.getStatus())

    const task = (async () => {
      try {
        this.deps.logger?.(`fetching snapshot from ${this.deps.adapter.name} (rankPreset=${this.rankPreset})`)
        const snap = await this.deps.adapter.fetchSnapshot({
          tierRules: this.deps.tierRules,
          traitOverrides: this.deps.traitOverrides,
          unlocks: this.deps.unlocks,
          filterOverride: {
            ranks: RANK_PRESET_MAP[this.rankPreset]
          },
          prefetchTopDetails: 15
        })
        this.deps.store.saveSnapshot(snap)
        this.deps.logger?.(
          `snapshot saved: set=${snap.set}, comps=${snap.comps.length}, items=${Object.keys(snap.items).length}, augs=${Object.keys(snap.augments).length}, games=${snap.totalGames}, unmapped=(u:${snap.unmappedIds.units.length},i:${snap.unmappedIds.items.length},a:${snap.unmappedIds.augments.length})`
        )
        return snap
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        this.lastError = `刷新失败（已保留本地快照）：${msg}`
        this.deps.logger?.(`snapshot refresh error: ${msg}`)
        return this.deps.store.getSnapshot()
      } finally {
        this.loading = false
        this.activeRefresh = null
        this.emit('updated', this.getStatus())
      }
    })()

    this.activeRefresh = task
    return task
  }

  async getCompDetail(compClusterId: string): Promise<CompDetail | null> {
    const snap = this.deps.store.getSnapshot()
    if (!snap) return null
    const cached = snap.compDetails[compClusterId]
    // Use cache immediately if it already includes itemStats & unitBuilds, or if currently in a match
    if (cached && ((cached.itemStats && cached.unitBuilds) || this.deps.isInMatch())) {
      return cached
    }

    // Strictly zero network requests during a match
    if (this.deps.isInMatch()) return cached ?? null

    const comp = snap.comps.find((c) => c.clusterId === compClusterId)
    if (!comp) return cached ?? null

    try {
      const detail = await this.deps.adapter.fetchCompDetail(
        snap.clusterGroupId,
        compClusterId,
        comp.unitIds,
        this.deps.tierRules.dataFilter.queue
      )
      this.deps.store.mergeCompDetail(detail)
      return detail
    } catch (err) {
      this.deps.logger?.(
        `fetchCompDetail(${compClusterId}) error: ${err instanceof Error ? err.message : String(err)}`
      )
      return cached ?? null
    }
  }
}
