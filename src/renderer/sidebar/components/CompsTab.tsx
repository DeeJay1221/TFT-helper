import { useMemo, useState } from 'react'
import type { CompSummary, DataSnapshot } from '../../../shared/data-types'
import type { RankPreset } from '../../../shared/types'
import { CompDetailView } from './CompDetailView'

interface CompsTabProps {
  snapshot: DataSnapshot | null
  loading: boolean
  lastError: string | null
  rankPreset: RankPreset
  targetCompId: string | null
  onSetTargetComp: (clusterId: string | null) => void
  onChangeRankPreset: (preset: RankPreset) => void
  onRefresh: () => void
}

const RANK_OPTIONS: Array<{ value: RankPreset; label: string }> = [
  { value: 'PLATINUM_PLUS', label: '铂金+' },
  { value: 'EMERALD_PLUS', label: '翡翠+' },
  { value: 'DIAMOND_PLUS', label: '钻石+' },
  { value: 'MASTER_PLUS', label: '大师+' },
  { value: 'ALL', label: '全段位' }
]

const COST_CLASS = (cost: number) => `cost-${Math.min(5, Math.max(1, cost || 1))}`

export function CompsTab({
  snapshot,
  loading,
  lastError,
  rankPreset,
  targetCompId,
  onSetTargetComp,
  onChangeRankPreset,
  onRefresh
}: CompsTabProps) {
  const [query, setQuery] = useState('')
  const [inspectCompId, setInspectCompId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const handleCopyComp = async (clusterId: string, unitIds: string[], name: string) => {
    const res = await window.tftApi.copyTeamCode(unitIds, name)
    if (res.ok) {
      setCopiedId(clusterId)
      setTimeout(() => setCopiedId((prev) => (prev === clusterId ? null : prev)), 1800)
    }
  }

  const inspectComp: CompSummary | null = useMemo(() => {
    if (!snapshot || !inspectCompId) return null
    return snapshot.comps.find((c) => c.clusterId === inspectCompId) ?? null
  }, [snapshot, inspectCompId])

  const targetComp: CompSummary | null = useMemo(() => {
    if (!snapshot || !targetCompId) return null
    return snapshot.comps.find((c) => c.clusterId === targetCompId) ?? null
  }, [snapshot, targetCompId])

  const filteredComps = useMemo(() => {
    if (!snapshot) return []
    const q = query.trim().toLowerCase()
    if (!q) return snapshot.comps
    return snapshot.comps.filter((c) => {
      if (c.name.toLowerCase().includes(q)) return true
      if (c.levelling.toLowerCase().includes(q)) return true
      return c.unitIds.some((uid) =>
        (snapshot.champions[uid]?.name ?? uid).toLowerCase().includes(q)
      )
    })
  }, [snapshot, query])

  if (inspectComp && snapshot) {
    return (
      <CompDetailView
        comp={inspectComp}
        snapshot={snapshot}
        isTarget={targetCompId === inspectComp.clusterId}
        onSetTarget={onSetTargetComp}
        onBack={() => setInspectCompId(null)}
      />
    )
  }

  return (
    <div className="tab-stack">
      {/* Toolbar: Search + Rank Filter + Refresh */}
      <div className="toolbar-row">
        <input
          className="text-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索阵容 / 棋子名（如 锤石、艾希、史密奇）..."
        />
        <select
          className="select-compact"
          value={rankPreset}
          onChange={(e) => onChangeRankPreset(e.target.value as RankPreset)}
          disabled={loading}
        >
          {RANK_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <button className="btn-secondary" disabled={loading} onClick={onRefresh}>
          {loading ? '同步中' : '刷新'}
        </button>
      </div>

      {/* Snapshot metadata line */}
      {snapshot && (
        <div className="meta-bar">
          <span>
            {snapshot.set} · {snapshot.days}天 · {snapshot.totalGames.toLocaleString()} 场
            {snapshot.isFallbackPatch ? ' (含上补丁兜底)' : ''}
          </span>
          <span className="mono">
            {new Date(snapshot.fetchedAt).toLocaleTimeString('zh-CN', {
              hour: '2-digit',
              minute: '2-digit'
            })}
          </span>
        </div>
      )}

      {lastError && <div className="error-box">{lastError}</div>}

      {/* Pinned target comp quick bar */}
      {targetComp && (
        <div className="target-banner" onClick={() => setInspectCompId(targetComp.clusterId)}>
          <span className="target-banner-label">★ 目标阵容</span>
          <span className="target-banner-name">{targetComp.name}</span>
          <span className="target-banner-action">查看攻略 ›</span>
        </div>
      )}

      {!snapshot && loading && (
        <div className="empty-box">正在从 MetaTFT 拉取 S19 中文数据与热门阵容快照...</div>
      )}

      {!snapshot && !loading && (
        <div className="empty-box">
          暂无本地数据快照，请点击右上角「刷新」拉取。
        </div>
      )}

      {/* Comps list */}
      {snapshot && (
        <div className="comps-list">
          {filteredComps.map((comp) => {
            const isTarget = comp.clusterId === targetCompId
            const coreItemMap = new Map<string, string[]>()
            for (const b of comp.builds) {
              if (!coreItemMap.has(b.unitId)) coreItemMap.set(b.unitId, b.items)
            }

            return (
              <div
                key={comp.clusterId}
                className={`comp-card ${isTarget ? 'comp-card-target' : ''}`}
                onClick={() => setInspectCompId(comp.clusterId)}
              >
                <div className="comp-card-top">
                  <div className="comp-card-title-group">
                    <span className={`tier-badge tier-${comp.tier}`}>{comp.tier}</span>
                    <span className="comp-name">{comp.name}</span>
                    <span className="pill-level">{comp.levelling}</span>
                  </div>
                  <div className="comp-card-stats mono">
                    <span className="stat-avg">{comp.stats.avgPlacement.toFixed(2)}</span>
                    <span className="stat-top4">{(comp.stats.top4Rate * 100).toFixed(0)}%前4</span>
                  </div>
                </div>

                {/* Units strip */}
                <div className="comp-units-row">
                  {comp.unitIds.map((uid) => {
                    const ch = snapshot.champions[uid]
                    const recItems = coreItemMap.get(uid)
                    const isStar4 = comp.star4UnitIds?.includes(uid)
                    const isStar3 = comp.star3UnitIds?.includes(uid)
                    return (
                      <div
                        key={uid}
                        className="unit-tile"
                        title={`${ch?.name ?? uid}${isStar4 ? ' (追4星)' : isStar3 ? ' (追3星)' : ''}`}
                      >
                        <div className="unit-avatar-wrap">
                          {(isStar4 || isStar3) && (
                            <span className={`star-crown ${isStar4 ? 'star-4' : 'star-3'}`}>
                              {isStar4 ? '★★★★' : '★★★'}
                            </span>
                          )}
                          <img
                            className={`unit-icon-md ${COST_CLASS(ch?.cost ?? 1)}`}
                            src={ch?.iconUrl}
                            alt={ch?.name ?? uid}
                            loading="lazy"
                          />
                          {ch?.isUnlockable && (
                            <span className="unlock-dot" title={`需解锁: ${ch.unlockCondition}`}>
                              锁
                            </span>
                          )}
                        </div>
                        {recItems && recItems.length > 0 && (
                          <div className="mini-items">
                            {recItems.slice(0, 3).map((iid, idx) => (
                              <img
                                key={`${iid}-${idx}`}
                                className="item-icon-xs"
                                src={snapshot.items[iid]?.iconUrl}
                                alt=""
                              />
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>

                <div className="comp-card-foot">
                  <span className="foot-meta">
                    胜率 {(comp.stats.winRate * 100).toFixed(1)}% · {comp.stats.sampleCount.toLocaleString()}场
                    {comp.unlockableUnitIds.length > 0
                      ? ` · 含${comp.unlockableUnitIds.length}解锁弈子`
                      : ''}
                  </span>
                  <div className="row-inline">
                    <button
                      className="btn-copy-code"
                      onClick={(e) => {
                        e.stopPropagation()
                        void handleCopyComp(comp.clusterId, comp.unitIds, comp.name)
                      }}
                      title="复制官方 S19 小队代码，游戏内小队规划器直接粘贴导入"
                    >
                      {copiedId === comp.clusterId ? '已复制 ✓' : '复制代码'}
                    </button>
                    <button
                      className={isTarget ? 'btn-pin-active' : 'btn-pin'}
                      onClick={(e) => {
                        e.stopPropagation()
                        onSetTargetComp(isTarget ? null : comp.clusterId)
                      }}
                    >
                      {isTarget ? '★ 已设为目标' : '设为目标'}
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
