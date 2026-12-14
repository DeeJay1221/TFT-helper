import { useEffect, useMemo, useState } from 'react'
import {
  getNonUniqueTraits,
  getPlayableChampions,
  rescorePlans
} from '../../../core/solver/smeech-solver'
import type { DataSnapshot } from '../../../shared/data-types'
import type {
  MatchPlannerState,
  SmeechBoardPlan,
  SmeechSolverResult
} from '../../../shared/solver-types'
import type { LivePerceptionState } from '../../../shared/vision-types'

interface SmeechPlannerTabProps {
  snapshot: DataSnapshot | null
  targetCompId: string | null
  plannerState: MatchPlannerState
  livePerception: LivePerceptionState
}

type PickerMode = 'none' | 'ensemble' | 'owned' | 'emblems'
type SizeFilter = 'all' | 7 | 8 | 9

const COST_CLASS = (cost: number) => `cost-${Math.min(5, Math.max(1, cost || 1))}`

export function SmeechPlannerTab({
  snapshot,
  targetCompId,
  plannerState,
  livePerception
}: SmeechPlannerTabProps) {
  const [pickerMode, setPickerMode] = useState<PickerMode>('none')
  const [pickerQuery, setPickerQuery] = useState('')
  const [sizeFilter, setSizeFilter] = useState<SizeFilter>('all')
  const [localAlpha, setLocalAlpha] = useState(plannerState.alpha)
  const [solverResult, setSolverResult] = useState<SmeechSolverResult | null>(null)
  const [solving, setSolving] = useState(false)
  const [copiedPlanId, setCopiedPlanId] = useState<string | null>(null)

  const handleCopyPlanCode = async (plan: SmeechBoardPlan, idx: number) => {
    const combinedUnits = [...plan.unitIds, ...plan.suggestedFreeSlotUnitIds]
    const res = await window.tftApi.copyTeamCode(
      combinedUnits,
      `史密奇 ${plan.boardSize}人口方案#${idx + 1}`
    )
    if (res.ok) {
      setCopiedPlanId(plan.id)
      setTimeout(() => setCopiedPlanId((prev) => (prev === plan.id ? null : prev)), 1800)
    }
  }

  useEffect(() => {
    setLocalAlpha(plannerState.alpha)
  }, [plannerState.alpha])

  const targetComp = useMemo(() => {
    if (!snapshot || !targetCompId) return null
    return snapshot.comps.find((c) => c.clusterId === targetCompId) ?? null
  }, [snapshot, targetCompId])

  const playableChamps = useMemo(() => {
    if (!snapshot) return []
    return getPlayableChampions(snapshot).filter((c) => c.id !== 'DA_Smeech19')
  }, [snapshot])

  const nonUniqueTraits = useMemo(() => {
    if (!snapshot) return []
    return getNonUniqueTraits(snapshot)
  }, [snapshot])

  // Re-run solver whenever structural inputs change (alpha re-scores locally in <0.1ms)
  const solveSignature = JSON.stringify({
    e: plannerState.ensembleUnitIds,
    o: plannerState.ownedUnitIds,
    m: plannerState.emblemTraitIds,
    l: plannerState.playerLevel,
    u: plannerState.includeAllUnlockables,
    t: targetCompId,
    f: snapshot?.fetchedAt
  })

  useEffect(() => {
    if (!snapshot) return
    let active = true
    setSolving(true)
    window.tftApi
      .solveSmeech()
      .then((res) => {
        if (active) setSolverResult(res)
      })
      .finally(() => {
        if (active) setSolving(false)
      })
    return () => {
      active = false
    }
  }, [solveSignature, snapshot])

  // Instant re-ranking when dragging alpha slider
  const rankedBySize = useMemo<Record<number, SmeechBoardPlan[]>>(() => {
    if (!solverResult) return { 7: [], 8: [], 9: [] }
    return {
      7: rescorePlans(solverResult.candidatePoolBySize[7] ?? [], localAlpha, 3),
      8: rescorePlans(solverResult.candidatePoolBySize[8] ?? [], localAlpha, 3),
      9: rescorePlans(solverResult.candidatePoolBySize[9] ?? [], localAlpha, 3)
    }
  }, [solverResult, localAlpha])

  if (!snapshot) {
    return <div className="empty-box">暂无快照数据，请先在「热门阵容」页拉取。</div>
  }

  const ensembleSet = new Set(plannerState.ensembleUnitIds)
  const ownedSet = new Set(plannerState.ownedUnitIds)

  const toggleInList = (field: 'ensembleUnitIds' | 'ownedUnitIds', unitId: string) => {
    const prev = plannerState[field]
    const next = prev.includes(unitId)
      ? prev.filter((id) => id !== unitId)
      : [...prev, unitId]
    void window.tftApi.updatePlannerState({ [field]: next })
  }

  const addEmblem = (traitId: string) => {
    if (!traitId) return
    void window.tftApi.updatePlannerState({
      emblemTraitIds: [...plannerState.emblemTraitIds, traitId]
    })
  }

  const removeEmblemAt = (idx: number) => {
    const next = plannerState.emblemTraitIds.filter((_, i) => i !== idx)
    void window.tftApi.updatePlannerState({ emblemTraitIds: next })
  }

  const filteredPickerChamps = playableChamps.filter((c) => {
    const q = pickerQuery.trim().toLowerCase()
    if (!q) return true
    return (
      c.name.toLowerCase().includes(q) ||
      c.traits.some((t) => t.toLowerCase().includes(q))
    )
  })

  const sizesToRender: number[] = sizeFilter === 'all' ? [7, 8, 9] : [sizeFilter]

  return (
    <div className="tab-stack">
      {/* Header Context Card */}
      <section className="card card-compact">
        <div className="card-title">
          <span>史密奇 · 9 羁绊自动规划器</span>
          <div className="row-inline">
            <button
              className="btn-primary"
              onClick={() => void window.tftApi.scanEnsembleNow()}
              title="打开小队规划器并筛选「合奏」后点击或按 Ctrl+Shift+E"
            >
              识别合奏
            </button>
            <button
              className="btn-ghost-sm"
              onClick={() => void window.tftApi.resetPlannerState()}
            >
              重置
            </button>
          </div>
        </div>
        <div className="meta-bar">
          <span>
            目标阵容：
            <b style={{ color: targetComp ? '#fcd34d' : '#94a3b8' }}>
              {targetComp ? targetComp.name : '未选定（仅按最低成本）'}
            </b>
          </span>
          {solverResult && <span className="mono">{solverResult.elapsedMs}ms</span>}
        </div>
        {plannerState.ensembleUnitIds.length === 0 && (
          <div className="warn-inline">
            本局「合奏」未设置：打开小队规划器筛选「合奏」后按 <kbd>Ctrl+Shift+E</kbd> 自动识别，或点下方「合奏」手动勾选。
          </div>
        )}
        {livePerception.boardReport && (
          <div className="live-trait-box">
            <div className="meta-bar">
              <span>
                实时左侧羁绊栏：已激活非单人{' '}
                <b
                  style={{
                    color:
                      livePerception.boardReport.activeNonUniqueCount >= 9 ? '#4ade80' : '#7dd3fc'
                  }}
                >
                  {livePerception.boardReport.activeNonUniqueCount} / 9
                </b>
              </span>
              {livePerception.stageLabel && (
                <span className="mono">
                  {livePerception.stageLabel}
                  {livePerception.playerLevel ? ` · ${livePerception.playerLevel}级` : ''}
                </span>
              )}
            </div>
            {livePerception.boardReport.conflicts.length > 0 && (
              <div className="conflict-inline">
                ⚠ 棋盘自洽校验：{livePerception.boardReport.conflicts.slice(0, 2).map((c) => c.message).join('；')}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Match Inputs Selector Bar */}
      <section className="card">
        <div className="picker-tabs">
          <button
            className={`picker-tab ${pickerMode === 'ensemble' ? 'active' : ''}`}
            onClick={() => setPickerMode(pickerMode === 'ensemble' ? 'none' : 'ensemble')}
          >
            合奏 ({plannerState.ensembleUnitIds.length})
          </button>
          <button
            className={`picker-tab ${pickerMode === 'owned' ? 'active' : ''}`}
            onClick={() => setPickerMode(pickerMode === 'owned' ? 'none' : 'owned')}
          >
            已有棋子 ({plannerState.ownedUnitIds.length})
          </button>
          <button
            className={`picker-tab ${pickerMode === 'emblems' ? 'active' : ''}`}
            onClick={() => setPickerMode(pickerMode === 'emblems' ? 'none' : 'emblems')}
          >
            纹章 ({plannerState.emblemTraitIds.length})
          </button>
        </div>

        {/* Selected Chips Summary */}
        {plannerState.emblemTraitIds.length > 0 && (
          <div className="chip-row">
            <span className="sub-label">纹章：</span>
            {plannerState.emblemTraitIds.map((tid, idx) => (
              <span
                key={`${tid}-${idx}`}
                className="emblem-chip"
                onClick={() => removeEmblemAt(idx)}
                title="点击移除"
              >
                {snapshot.traits[tid]?.name ?? tid} ×
              </span>
            ))}
          </div>
        )}

        {/* Expandable Champion Picker (Ensemble or Owned) */}
        {(pickerMode === 'ensemble' || pickerMode === 'owned') && (
          <div className="picker-drawer">
            <div className="toolbar-row">
              <input
                className="text-input"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder={
                  pickerMode === 'ensemble'
                    ? '搜索棋子/羁绊，点头像勾选本局【合奏】...'
                    : '搜索棋子/羁绊，点头像勾选【场上+备战席已有】...'
                }
              />
              {pickerMode === 'owned' && targetComp && (
                <button
                  className="btn-secondary"
                  onClick={() =>
                    void window.tftApi.updatePlannerState({
                      ownedUnitIds: targetComp.unitIds.filter((id) => id !== 'DA_Smeech19')
                    })
                  }
                  title="把当前目标阵容的棋子一键标记为已持有"
                >
                  导入目标
                </button>
              )}
              <button
                className="btn-ghost"
                onClick={() =>
                  void window.tftApi.updatePlannerState(
                    pickerMode === 'ensemble' ? { ensembleUnitIds: [] } : { ownedUnitIds: [] }
                  )
                }
              >
                清空
              </button>
            </div>
            <div className="champ-picker-grid">
              {filteredPickerChamps.map((ch) => {
                const selected =
                  pickerMode === 'ensemble' ? ensembleSet.has(ch.id) : ownedSet.has(ch.id)
                return (
                  <div
                    key={ch.id}
                    className={`picker-unit ${selected ? 'selected' : ''}`}
                    onClick={() =>
                      toggleInList(
                        pickerMode === 'ensemble' ? 'ensembleUnitIds' : 'ownedUnitIds',
                        ch.id
                      )
                    }
                    title={`${ch.name} (${ch.cost}费 · ${ch.traits.join('/')})`}
                  >
                    <img
                      className={`unit-icon-sm ${COST_CLASS(ch.cost)}`}
                      src={ch.iconUrl}
                      alt={ch.name}
                      loading="lazy"
                    />
                    <span className="picker-unit-name">{ch.name}</span>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* Expandable Emblem Picker */}
        {pickerMode === 'emblems' && (
          <div className="picker-drawer">
            <div className="emblem-grid">
              {nonUniqueTraits.map((t) => (
                <button
                  key={t.id}
                  className="btn-emblem-add"
                  onClick={() => addEmblem(t.id)}
                >
                  + {t.name}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Alpha Slider + Level + Unlockable Toggle */}
        <div className="slider-block">
          <div className="slider-labels">
            <span>省钱贴近现有 ({Math.round((1 - localAlpha) * 100)}%)</span>
            <span>贴近目标阵容 ({Math.round(localAlpha * 100)}%)</span>
          </div>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={localAlpha}
            onChange={(e) => setLocalAlpha(Number(e.target.value))}
            onMouseUp={() => void window.tftApi.updatePlannerState({ alpha: localAlpha })}
            className="alpha-slider"
          />
        </div>

        <div className="controls-row">
          <div className="seg-group">
            {[7, 8, 9].map((lvl) => (
              <button
                key={lvl}
                className={`seg-btn ${plannerState.playerLevel === lvl ? 'active' : ''}`}
                onClick={() => void window.tftApi.updatePlannerState({ playerLevel: lvl })}
              >
                {lvl}级概率
              </button>
            ))}
          </div>
          <label className="toggle-row-sm">
            <input
              type="checkbox"
              checked={plannerState.includeAllUnlockables}
              onChange={(e) =>
                void window.tftApi.updatePlannerState({
                  includeAllUnlockables: e.target.checked
                })
              }
            />
            <span>含全部需解锁弈子</span>
          </label>
        </div>
      </section>

      {/* Population Size Filter */}
      <div className="seg-group seg-4">
        <button
          className={`seg-btn ${sizeFilter === 'all' ? 'active' : ''}`}
          onClick={() => setSizeFilter('all')}
        >
          全部人口
        </button>
        {[7, 8, 9].map((sz) => (
          <button
            key={sz}
            className={`seg-btn ${sizeFilter === sz ? 'active' : ''}`}
            onClick={() => setSizeFilter(sz as 7 | 8 | 9)}
          >
            {sz}人口 ({rankedBySize[sz]?.length ?? 0})
          </button>
        ))}
      </div>

      {solving && <div className="meta-bar">正在求解最优 9 羁绊组合...</div>}

      {/* Solution Groups */}
      {sizesToRender.map((sz) => {
        const plans = rankedBySize[sz] ?? []
        return (
          <div key={sz} className="size-group">
            <div className="size-group-title">
              <span>
                {sz} 人口解锁方案（空余 {9 - sz} 格可放目标核心）
              </span>
              <span className="mono">{plans.length > 0 ? `Top ${plans.length}` : '无可行解'}</span>
            </div>

            {plans.length === 0 ? (
              <div className="empty-inline">
                当前条件下 {sz} 人口无法凑出 9 个非单人羁绊（设置本局「合奏」或添加「纹章」后可降低所需人口）。
              </div>
            ) : (
              plans.map((plan, idx) => (
                <div key={plan.id} className="plan-card">
                  <div className="plan-head">
                    <div className="plan-rank">
                      <span className="plan-idx">#{idx + 1}</span>
                      <span className="plan-traits-cnt">{plan.activeTraitCount} 羁绊</span>
                    </div>
                    <div className="plan-metrics mono">
                      {targetComp && (
                        <span className="metric-overlap">
                          重合 {Math.round(plan.targetOverlap * 100)}%
                        </span>
                      )}
                      <span className="metric-owned">
                        已有 {plan.ownedUnitIds.length}/{plan.boardSize}
                      </span>
                      <span className="metric-cost">缺 {plan.missingUnitIds.length} 卡</span>
                      <button
                        className="btn-copy-code"
                        onClick={() => void handleCopyPlanCode(plan, idx)}
                        title="复制本套解锁方案小队代码（含空位建议目标核），游戏内小队规划器粘贴即可高亮商店"
                      >
                        {copiedPlanId === plan.id ? '已复制 ✓' : '复制代码'}
                      </button>
                    </div>
                  </div>

                  {/* Units strip with owned/keep/sell visual tags */}
                  <div className="plan-units-row">
                    {plan.unitIds.map((uid) => {
                      const ch = snapshot.champions[uid]
                      const isOwned = plan.ownedUnitIds.includes(uid)
                      const isKeep = plan.keepUnitIds.includes(uid)
                      const isEns = ensembleSet.has(uid)
                      return (
                        <div
                          key={uid}
                          className="plan-unit-tile"
                          title={`${ch?.name ?? uid} · ${isOwned ? '已有' : '需补'} · ${
                            isKeep ? '目标留用' : '解锁后可卖'
                          }${isEns ? ' · 本局合奏' : ''}`}
                        >
                          <div className="unit-avatar-wrap">
                            <img
                              className={`unit-icon-md ${COST_CLASS(ch?.cost ?? 1)} ${
                                isOwned ? 'unit-owned-glow' : ''
                              }`}
                              src={ch?.iconUrl}
                              alt={ch?.name ?? uid}
                              loading="lazy"
                            />
                            {isOwned && <span className="owned-check">✓</span>}
                            {isEns && <span className="ens-badge">合</span>}
                          </div>
                          <span className={`plan-unit-tag ${isKeep ? 'tag-keep' : 'tag-sell'}`}>
                            {ch?.name ?? uid}
                          </span>
                        </div>
                      )
                    })}
                  </div>

                  {/* Actionable annotations */}
                  {plan.emblemAssignments.length > 0 && (
                    <div className="plan-note">
                      <span>纹章分配：</span>
                      {plan.emblemAssignments.map((ea, i) => (
                        <span key={i} className="note-highlight">
                          {snapshot.traits[ea.traitId]?.name}纹章→
                          {snapshot.champions[ea.hostUnitId]?.name}
                        </span>
                      ))}
                    </div>
                  )}

                  {plan.suggestedFreeSlotUnitIds.length > 0 && (
                    <div className="plan-note">
                      <span>空余 {plan.freeSlots} 格建议放：</span>
                      {plan.suggestedFreeSlotUnitIds.map((uid) => (
                        <span key={uid} className="note-keep">
                          {snapshot.champions[uid]?.name ?? uid}
                        </span>
                      ))}
                    </div>
                  )}

                  {targetComp && plan.sellAfterUnlockUnitIds.length > 0 && (
                    <div className="plan-note">
                      <span>解锁后可卖：</span>
                      <span className="note-sell">
                        {plan.sellAfterUnlockUnitIds
                          .map((uid) => snapshot.champions[uid]?.name ?? uid)
                          .join('、')}
                      </span>
                    </div>
                  )}

                  {/* Active 9+ traits pills */}
                  <div className="trait-pills">
                    {plan.activeTraits.map((at) => {
                      const tMeta = snapshot.traits[at.traitId]
                      const isSpecial = at.minUnits === 1 || tMeta?.isEnsemble
                      return (
                        <span
                          key={at.traitId}
                          className={`trait-pill ${isSpecial ? 'trait-pill-special' : ''}`}
                        >
                          {tMeta?.name ?? at.traitId} {at.count}/{at.minUnits}
                        </span>
                      )
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        )
      })}
    </div>
  )
}
