import { useEffect, useMemo, useState } from 'react'
import { getPlayableChampions } from '../../../core/solver/smeech-solver'
import type { DataSnapshot } from '../../../shared/data-types'
import type { RecommendResult } from '../../../shared/recommender-types'
import type { MatchPlannerState } from '../../../shared/solver-types'
import type { LivePerceptionState } from '../../../shared/vision-types'

interface RecommendTabProps {
  snapshot: DataSnapshot | null
  plannerState: MatchPlannerState
  livePerception: LivePerceptionState
  targetCompId: string | null
  refreshNonce: number
  onSetTargetComp: (clusterId: string | null) => void
}

const COST_CLASS = (cost: number) => `cost-${Math.min(5, Math.max(1, cost || 1))}`

const STAGE_OPTIONS = [
  { stage: 2, label: '2阶段 (装备70%)' },
  { stage: 3, label: '3阶段 (均衡50%)' },
  { stage: 4, label: '4阶段+ (棋子75%)' }
]

export function RecommendTab({
  snapshot,
  plannerState,
  livePerception,
  targetCompId,
  refreshNonce,
  onSetTargetComp
}: RecommendTabProps) {
  const [result, setResult] = useState<RecommendResult | null>(null)
  const [drawer, setDrawer] = useState<'none' | 'items' | 'units'>('none')
  const [itemFilter, setItemFilter] = useState<'component' | 'completed'>('component')
  const [unitQuery, setUnitQuery] = useState('')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const handleCopyComp = async (clusterId: string, compName: string) => {
    const comp = snapshot?.comps.find((c) => c.clusterId === clusterId)
    if (!comp) return
    const res = await window.tftApi.copyTeamCode(comp.unitIds, compName)
    if (res.ok) {
      setCopiedId(clusterId)
      setTimeout(() => setCopiedId((prev) => (prev === clusterId ? null : prev)), 1800)
    }
  }

  const runRecommend = () => {
    if (!snapshot) return
    void window.tftApi.recommendComps().then((res) => {
      if (res) setResult(res)
    })
  }

  // Refresh on explicit hotkey (refreshNonce) or first mount / snapshot load / stage change
  useEffect(() => {
    runRecommend()
  }, [
    snapshot?.fetchedAt,
    plannerState.currentStage,
    plannerState.ownedItemIds.length,
    plannerState.ownedUnitIds.length,
    plannerState.emblemTraitIds.length,
    refreshNonce
  ])

  const components = useMemo(() => {
    if (!snapshot) return []
    return Object.values(snapshot.items)
      .filter((it) => it.category === 'component')
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  }, [snapshot])

  const completedItems = useMemo(() => {
    if (!snapshot) return []
    return Object.values(snapshot.items)
      .filter((it) => it.category === 'completed')
      .sort((a, b) => a.avgPlacement - b.avgPlacement)
  }, [snapshot])

  const playableChamps = useMemo(() => {
    if (!snapshot) return []
    return getPlayableChampions(snapshot).filter((c) => c.id !== 'DA_Smeech19')
  }, [snapshot])

  if (!snapshot) {
    return <div className="empty-box">暂无快照数据，请先在「热门阵容」页拉取。</div>
  }

  const ownedItemCounts = new Map<string, number>()
  for (const id of plannerState.ownedItemIds) {
    ownedItemCounts.set(id, (ownedItemCounts.get(id) ?? 0) + 1)
  }

  const addItem = (itemId: string) => {
    void window.tftApi.updatePlannerState({
      ownedItemIds: [...plannerState.ownedItemIds, itemId]
    })
  }

  const removeOneItem = (itemId: string) => {
    const idx = plannerState.ownedItemIds.indexOf(itemId)
    if (idx < 0) return
    const next = [...plannerState.ownedItemIds]
    next.splice(idx, 1)
    void window.tftApi.updatePlannerState({ ownedItemIds: next })
  }

  const toggleUnit = (unitId: string) => {
    const prev = plannerState.ownedUnitIds
    const next = prev.includes(unitId)
      ? prev.filter((u) => u !== unitId)
      : [...prev, unitId]
    void window.tftApi.updatePlannerState({ ownedUnitIds: next })
  }

  const ownedUnitSet = new Set(plannerState.ownedUnitIds)
  const filteredChamps = playableChamps.filter((c) => {
    const q = unitQuery.trim().toLowerCase()
    if (!q) return true
    return c.name.toLowerCase().includes(q) || c.traits.some((t) => t.toLowerCase().includes(q))
  })

  return (
    <div className="tab-stack">
      {/* Stage & Trigger Controls */}
      <section className="card">
        <div className="card-title">
          <span>智能阵容推荐（装备 + 棋子契合）</span>
          <div className="row-inline">
            <button
              className="btn-secondary"
              onClick={() => void window.tftApi.scanPrepNow()}
              title="立即扫描左侧装备栏、羁绊栏与商店"
            >
              扫描局内
            </button>
            <button
              className="btn-secondary"
              onClick={runRecommend}
              title="快捷键 Ctrl+Shift+R"
            >
              刷新
            </button>
          </div>
        </div>

        <div className="meta-bar">
          <span>
            2D 自动感知：装备栏 {livePerception.benchItemIds.length} 件 · 商店购入追踪
            {livePerception.itemTemplatesReady ? '就绪' : '初始化中'}
          </span>
          {livePerception.playerGold !== null && (
            <span className="mono">{livePerception.playerGold}金</span>
          )}
        </div>

        <div className="seg-group seg-3">
          {STAGE_OPTIONS.map((opt) => (
            <button
              key={opt.stage}
              className={`seg-btn ${plannerState.currentStage === opt.stage ? 'active' : ''}`}
              onClick={() =>
                void window.tftApi.updatePlannerState({ currentStage: opt.stage })
              }
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="picker-tabs picker-tabs-2">
          <button
            className={`picker-tab ${drawer === 'items' ? 'active' : ''}`}
            onClick={() => setDrawer(drawer === 'items' ? 'none' : 'items')}
          >
            已有散件/成装 ({plannerState.ownedItemIds.length})
          </button>
          <button
            className={`picker-tab ${drawer === 'units' ? 'active' : ''}`}
            onClick={() => setDrawer(drawer === 'units' ? 'none' : 'units')}
          >
            已有棋子 ({plannerState.ownedUnitIds.length})
          </button>
        </div>

        {/* Held items strip */}
        {ownedItemCounts.size > 0 && (
          <div className="chip-row">
            <span className="sub-label">当前装备：</span>
            {[...ownedItemCounts.entries()].map(([iid, cnt]) => {
              const it = snapshot.items[iid]
              return (
                <span
                  key={iid}
                  className="owned-item-chip"
                  onClick={() => removeOneItem(iid)}
                  title={`${it?.name ?? iid}（点击 -1）`}
                >
                  {it && <img className="item-icon-xs" src={it.iconUrl} alt={it.name} />}
                  <span>
                    {it?.name ?? iid}
                    {cnt > 1 ? ` ×${cnt}` : ''}
                  </span>
                </span>
              )
            })}
            <button
              className="btn-ghost-sm"
              onClick={() => void window.tftApi.updatePlannerState({ ownedItemIds: [] })}
            >
              清空
            </button>
          </div>
        )}

        {/* Item Picker Drawer */}
        {drawer === 'items' && (
          <div className="picker-drawer">
            <div className="seg-group">
              <button
                className={`seg-btn ${itemFilter === 'component' ? 'active' : ''}`}
                onClick={() => setItemFilter('component')}
              >
                基础散件（点一下 +1）
              </button>
              <button
                className={`seg-btn ${itemFilter === 'completed' ? 'active' : ''}`}
                onClick={() => setItemFilter('completed')}
              >
                已有成装（+1）
              </button>
            </div>
            <div className="item-picker-grid">
              {(itemFilter === 'component' ? components : completedItems).map((it) => {
                const cnt = ownedItemCounts.get(it.id) ?? 0
                return (
                  <button
                    key={it.id}
                    className={`btn-item-pick ${cnt > 0 ? 'has-item' : ''}`}
                    onClick={() => addItem(it.id)}
                    title={it.name}
                  >
                    <img className="item-icon-md" src={it.iconUrl} alt={it.name} />
                    <span className="picker-unit-name">{it.name}</span>
                    {cnt > 0 && <span className="item-cnt-badge">{cnt}</span>}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Unit Picker Drawer (shared with Smeech Planner) */}
        {drawer === 'units' && (
          <div className="picker-drawer">
            <div className="toolbar-row">
              <input
                className="text-input"
                value={unitQuery}
                onChange={(e) => setUnitQuery(e.target.value)}
                placeholder="搜索棋子名/羁绊，点击勾选（与史密奇规划共享）..."
              />
              <button
                className="btn-ghost"
                onClick={() => void window.tftApi.updatePlannerState({ ownedUnitIds: [] })}
              >
                清空
              </button>
            </div>
            <div className="champ-picker-grid">
              {filteredChamps.map((ch) => (
                <div
                  key={ch.id}
                  className={`picker-unit ${ownedUnitSet.has(ch.id) ? 'selected' : ''}`}
                  onClick={() => toggleUnit(ch.id)}
                  title={`${ch.name} (${ch.cost}费)`}
                >
                  <img
                    className={`unit-icon-sm ${COST_CLASS(ch.cost)}`}
                    src={ch.iconUrl}
                    alt={ch.name}
                    loading="lazy"
                  />
                  <span className="picker-unit-name">{ch.name}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <p className="hint-line">
          支持在选秀后、每阶段 x-1 或随时按 <kbd>Ctrl+Shift+R</kbd> 刷新推荐（M4 视觉版将自动同步装备栏与商店购入）。
        </p>
      </section>

      {/* Recommendations Top 5 */}
      {result && (
        <div className="comps-list">
          {result.recommendations.map((rec, idx) => {
            const isTarget = targetCompId === rec.clusterId
            return (
              <div
                key={rec.clusterId}
                className={`comp-card ${isTarget ? 'comp-card-target' : ''}`}
              >
                <div className="comp-card-top">
                  <div className="comp-card-title-group">
                    <span className="plan-idx">#{idx + 1}</span>
                    <span className={`tier-badge tier-${rec.tier}`}>{rec.tier}</span>
                    <span className="comp-name">{rec.compName}</span>
                    <span className="pill-level">{rec.levelling}</span>
                  </div>
                  <div className="comp-card-stats mono">
                    <span className="metric-overlap">
                      {Math.round(rec.totalScore * 100)}分
                    </span>
                    <span className="stat-avg">{rec.avgPlacement.toFixed(2)}</span>
                  </div>
                </div>

                {/* Fit breakdown */}
                <div className="fit-bars mono">
                  <span>装备契合 {Math.round(rec.itemFit * 100)}%</span>
                  <span>·</span>
                  <span>棋子契合 {Math.round(rec.unitFit * 100)}%</span>
                  <span>·</span>
                  <span>前4 {(rec.top4Rate * 100).toFixed(0)}%</span>
                </div>

                {/* Human-readable reasons + 3-star chase targets */}
                <div className="reason-list">
                  {rec.star3UnitIds.length > 0 && (
                    <span className="chase-chip chase-3">
                      追三：{rec.star3UnitIds
                        .slice(0, 4)
                        .map((uid) => snapshot.champions[uid]?.name ?? uid)
                        .join('/')}
                    </span>
                  )}
                  {rec.reasons.map((r, i) => (
                    <span key={i} className="reason-chip">
                      {r}
                    </span>
                  ))}
                </div>

                {/* Missing core units + Pin button */}
                <div className="comp-card-foot">
                  <div className="missing-cores">
                    {rec.missingCoreUnitIds.length > 0 ? (
                      <>
                        <span className="foot-meta">缺核心：</span>
                        {rec.missingCoreUnitIds.map((uid) => {
                          const ch = snapshot.champions[uid]
                          return (
                            <img
                              key={uid}
                              className={`unit-icon-xs ${COST_CLASS(ch?.cost ?? 1)}`}
                              src={ch?.iconUrl}
                              alt={ch?.name ?? uid}
                              title={`缺核心：${ch?.name ?? uid}`}
                            />
                          )
                        })}
                      </>
                    ) : (
                      <span className="status-ok">核心弈子已齐！</span>
                    )}
                  </div>
                  <div className="row-inline">
                    <button
                      className="btn-copy-code"
                      onClick={() => void handleCopyComp(rec.clusterId, rec.compName)}
                      title="复制官方 S19 小队代码"
                    >
                      {copiedId === rec.clusterId ? '已复制 ✓' : '复制代码'}
                    </button>
                    <button
                      className={isTarget ? 'btn-pin-active' : 'btn-pin'}
                      onClick={() => onSetTargetComp(isTarget ? null : rec.clusterId)}
                    >
                      {isTarget ? '★ 当前目标' : '设为目标'}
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
