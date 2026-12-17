import { useEffect, useState } from 'react'
import type {
  CompDetail,
  CompSummary,
  DataSnapshot
} from '../../../shared/data-types'
import { AugmentIcon } from './AugmentIcon'
import { HexBoard } from './HexBoard'

interface CompDetailViewProps {
  comp: CompSummary
  snapshot: DataSnapshot
  isTarget: boolean
  onSetTarget: (clusterId: string | null) => void
  onBack: () => void
}

const COST_CLASS = (cost: number) => `cost-${Math.min(5, Math.max(1, cost || 1))}`

export function CompDetailView({
  comp,
  snapshot,
  isTarget,
  onSetTarget,
  onBack
}: CompDetailViewProps) {
  const [detail, setDetail] = useState<CompDetail | null>(
    snapshot.compDetails[comp.clusterId] ?? null
  )
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [varTab, setVarTab] = useState<'early' | 'late'>('early')
  const [selectedLevel, setSelectedLevel] = useState<string>('4')
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(
    comp.coreUnitIds[0] ?? comp.unitIds[0] ?? null
  )
  const [buildFilter, setBuildFilter] = useState<'standard' | 'all'>('standard')
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const handleCopyCode = async (key: string, unitIds: string[], label: string) => {
    const res = await window.tftApi.copyTeamCode(unitIds, label)
    if (res.ok) {
      setCopiedKey(key)
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800)
    }
  }

  useEffect(() => {
    setSelectedUnitId(comp.coreUnitIds[0] ?? comp.unitIds[0] ?? null)
  }, [comp.clusterId])

  useEffect(() => {
    const cached = snapshot.compDetails[comp.clusterId]
    if (cached && cached.unitBuilds) {
      setDetail(cached)
      return
    }
    if (cached) setDetail(cached)
    let active = true
    setLoadingDetail(true)
    window.tftApi
      .getCompDetail(comp.clusterId)
      .then((res) => {
        if (active && res) setDetail(res)
      })
      .finally(() => {
        if (active) setLoadingDetail(false)
      })
    return () => {
      active = false
    }
  }, [comp.clusterId, snapshot])

  const earlyLevels = detail ? Object.keys(detail.earlyOptions).sort((a, b) => Number(a) - Number(b)) : []
  const lateLevels = detail ? Object.keys(detail.lateOptions).sort((a, b) => Number(a) - Number(b)) : []
  const activeLevels = varTab === 'early' ? earlyLevels : lateLevels
  const activeLevelKey = activeLevels.includes(selectedLevel)
    ? selectedLevel
    : (activeLevels[0] ?? '')
  const activeVariations =
    varTab === 'early'
      ? (detail?.earlyOptions[activeLevelKey] ?? [])
      : (detail?.lateOptions[activeLevelKey] ?? [])

  // Group top 1 build per unique core unit
  const coreBuilds = comp.builds.reduce<typeof comp.builds>((acc, b) => {
    if (!acc.some((x) => x.unitId === b.unitId)) acc.push(b)
    return acc
  }, []).slice(0, 4)

  return (
    <div className="detail-view">
      <div className="detail-header">
        <button className="btn-ghost" onClick={onBack}>
          ← 返回列表
        </button>
        <div className="row-inline">
          <button
            className="btn-secondary"
            onClick={() => void handleCopyCode('main', comp.unitIds, comp.name)}
            title="复制官方 S19 小队代码"
          >
            {copiedKey === 'main' ? '已复制 ✓' : '复制小队代码'}
          </button>
          <button
            className={isTarget ? 'btn-target-active' : 'btn-primary'}
            onClick={() => onSetTarget(isTarget ? null : comp.clusterId)}
          >
            {isTarget ? '★ 当前目标（取消）' : '☆ 设为目标'}
          </button>
        </div>
      </div>

      {/* Summary Banner */}
      <section className="card">
        <div className="comp-head-row">
          <span className={`tier-badge tier-${comp.tier}`}>{comp.tier}</span>
          <span className="comp-title">{comp.name}</span>
          <span className="pill-level">{comp.levelling}</span>
        </div>

        <div className="metrics-strip">
          <div>
            <span className="metric-val">{comp.stats.avgPlacement.toFixed(2)}</span>
            <span className="metric-lbl">平均名次</span>
          </div>
          <div>
            <span className="metric-val">{(comp.stats.top4Rate * 100).toFixed(1)}%</span>
            <span className="metric-lbl">前四率</span>
          </div>
          <div>
            <span className="metric-val">{(comp.stats.winRate * 100).toFixed(1)}%</span>
            <span className="metric-lbl">吃鸡率</span>
          </div>
          <div>
            <span className="metric-val">{comp.stats.sampleCount.toLocaleString()}</span>
            <span className="metric-lbl">场次</span>
          </div>
        </div>

        {/* Trait tags */}
        <div className="trait-pills">
          {comp.traitTags.slice(0, 7).map((tt) => {
            const meta = snapshot.traits[tt.traitId]
            return (
              <span key={tt.traitId} className="trait-pill">
                {meta?.name ?? tt.traitId}
              </span>
            )
          })}
        </div>

        {/* 3-star / 4-star chase summary */}
        {((comp.star3UnitIds?.length ?? 0) > 0 || (comp.star4UnitIds?.length ?? 0) > 0) && (
          <div className="chase-strip">
            <span className="sub-label">追星目标：</span>
            {(comp.star4UnitIds ?? []).map((uid) => (
              <span key={`4-${uid}`} className="chase-chip chase-4">
                {snapshot.champions[uid]?.name ?? uid} ★★★★
              </span>
            ))}
            {(comp.star3UnitIds ?? []).map((uid) => (
              <span key={`3-${uid}`} className="chase-chip chase-3">
                {snapshot.champions[uid]?.name ?? uid} ★★★
              </span>
            ))}
          </div>
        )}
      </section>

      {/* Unlockable champions reminder */}
      {comp.unlockableUnitIds.length > 0 && (
        <section className="card card-unlock">
          <div className="card-title">
            <span>本阵容可解锁弈子提醒 ({comp.unlockableUnitIds.length})</span>
          </div>
          <div className="unlock-list">
            {comp.unlockableUnitIds.map((uid) => {
              const ch = snapshot.champions[uid]
              if (!ch) return null
              return (
                <div key={uid} className="unlock-row">
                  <img className={`unit-icon-sm ${COST_CLASS(ch.cost)}`} src={ch.iconUrl} alt={ch.name} />
                  <div className="unlock-info">
                    <div className="unlock-name">
                      {ch.name}
                      {ch.unlockMinLevel ? <span className="lvl-tag">{ch.unlockMinLevel}级</span> : null}
                    </div>
                    <div className="unlock-cond">{ch.unlockCondition}</div>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      )}

      {/* Hex Positioning */}
      <section className="card">
        <div className="card-title">
          <span>推荐站位（点击棋子查看多套出装）</span>
          {loadingDetail && <span className="hint-inline">加载详情中...</span>}
        </div>
        {detail && detail.positioning.length > 0 ? (
          <HexBoard
            positions={detail.positioning}
            champions={snapshot.champions}
            items={snapshot.items}
            builds={coreBuilds}
            unitBuilds={detail.unitBuilds}
            star3UnitIds={comp.star3UnitIds}
            star4UnitIds={comp.star4UnitIds}
            selectedUnitId={selectedUnitId}
            onSelectUnit={(uid) => setSelectedUnitId(uid)}
          />
        ) : (
          <p className="hint-line">
            {loadingDetail
              ? '正在获取该阵容站位数据...'
              : '暂无缓存站位（对局外点击刷新可预缓存）'}
          </p>
        )}

        {/* Levelling curve */}
        {detail && detail.levelTimings.length > 0 && (
          <div className="level-curve">
            <span className="sub-label">升级节奏：</span>
            {detail.levelTimings
              .filter((lt) => lt.stageRound !== '—' && lt.level >= 5 && lt.level <= 9)
              .map((lt) => (
                <span key={lt.level} className="timing-chip">
                  {lt.level}级 <b>{lt.stageRound}</b>
                </span>
              ))}
          </div>
        )}
      </section>

      {/* Multi-Build Per-Unit Inspector & Carousel Priority */}
      <section className="card">
        <div className="card-title">
          <span>弈子多套出装（S~C分级）& 选秀</span>
          <div className="seg-group">
            <button
              className={`seg-btn ${buildFilter === 'standard' ? 'active' : ''}`}
              onClick={() => setBuildFilter('standard')}
            >
              常规出装
            </button>
            <button
              className={`seg-btn ${buildFilter === 'all' ? 'active' : ''}`}
              onClick={() => setBuildFilter('all')}
            >
              含神器/纹章
            </button>
          </div>
        </div>

        {comp.carouselPriority.length > 0 && (
          <div className="carousel-row">
            <span className="sub-label">选秀：</span>
            {comp.carouselPriority.map((c, idx) => {
              const it = snapshot.items[c.componentId]
              return (
                <span key={c.componentId} className="carousel-chip" title={it?.name ?? c.componentId}>
                  {idx > 0 && <span className="carousel-sep">›</span>}
                  {it && <img className="item-icon-sm" src={it.iconUrl} alt={it.name} />}
                  <span className="carousel-cnt">×{c.count}</span>
                </span>
              )
            })}
          </div>
        )}

        {/* Clickable champion selector strip */}
        {(() => {
          const orderedUnits = [
            ...comp.coreUnitIds,
            ...comp.unitIds.filter((u) => !comp.coreUnitIds.includes(u))
          ]
          const activeUnitId =
            selectedUnitId && orderedUnits.includes(selectedUnitId)
              ? selectedUnitId
              : (orderedUnits[0] ?? null)
          const activeChamp = activeUnitId ? snapshot.champions[activeUnitId] : null
          const allUnitBuilds = activeUnitId ? (detail?.unitBuilds?.[activeUnitId] ?? []) : []
          const filteredBuilds =
            buildFilter === 'standard'
              ? allUnitBuilds.filter((b) => !b.hasSpecialItem)
              : allUnitBuilds
          const displayBuilds =
            filteredBuilds.length > 0 ? filteredBuilds : allUnitBuilds
          const singleItems = activeUnitId ? (detail?.unitSingleItems?.[activeUnitId] ?? []) : []

          return (
            <>
              <div className="unit-selector-strip">
                {orderedUnits.map((uid) => {
                  const ch = snapshot.champions[uid]
                  const bCount = detail?.unitBuilds?.[uid]?.length ?? 0
                  const isSel = uid === activeUnitId
                  const isStar3 = comp.star3UnitIds?.includes(uid)
                  const isStar4 = comp.star4UnitIds?.includes(uid)
                  return (
                    <button
                      key={uid}
                      className={`unit-sel-btn ${isSel ? 'active' : ''}`}
                      onClick={() => setSelectedUnitId(uid)}
                      title={`${ch?.name ?? uid}${isStar4 ? ' (追4星)' : isStar3 ? ' (追3星)' : ''}（${bCount} 套推荐出装）`}
                    >
                      <div className="unit-avatar-wrap">
                        {(isStar4 || isStar3) && (
                          <span className={`star-crown ${isStar4 ? 'star-4' : 'star-3'}`}>
                            {isStar4 ? '★★★★' : '★★★'}
                          </span>
                        )}
                        {ch && (
                          <img
                            className={`unit-icon-sm ${COST_CLASS(ch.cost)}`}
                            src={ch.iconUrl}
                            alt={ch.name}
                          />
                        )}
                      </div>
                      <span className="unit-sel-name">{ch?.name ?? uid}</span>
                    </button>
                  )
                })}
              </div>

              {activeChamp && (
                <div className="unit-builds-box">
                  <div className="unit-builds-header">
                    <span>
                      <b>{activeChamp.name}</b> 推荐三件套（{displayBuilds.length} 套）
                    </span>
                    {buildFilter === 'standard' &&
                      filteredBuilds.length === 0 &&
                      allUnitBuilds.length > 0 && (
                        <span className="hint-inline">仅找到含特殊装组合</span>
                      )}
                  </div>

                  {displayBuilds.length > 0 ? (
                    <div className="builds-list">
                      {displayBuilds.map((b, idx) => {
                        const gain = -b.placeChange
                        return (
                          <div key={idx} className="build-row">
                            <span className={`tier-mini tier-${b.tier}`}>{b.tier}</span>
                            <div className="build-items">
                              {b.items.map((itemId, ii) => {
                                const it = snapshot.items[itemId]
                                return (
                                  <img
                                    key={`${itemId}-${ii}`}
                                    className="item-icon-md"
                                    src={it?.iconUrl}
                                    alt={it?.name ?? itemId}
                                    title={it?.name ?? itemId}
                                  />
                                )
                              })}
                              {b.hasSpecialItem && <span className="special-tag">特</span>}
                            </div>
                            <div className="build-stat-col mono">
                              <span className="build-avg">{b.avgPlacement.toFixed(2)}</span>
                              <span className={gain >= 0 ? 'delta-pos-sm' : 'delta-neg-sm'}>
                                {gain >= 0 ? `▲${gain.toFixed(2)}` : `▼${Math.abs(gain).toFixed(2)}`}
                              </span>
                              <span className="build-cnt">{b.count.toLocaleString()}场</span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    /* Fallback to core summary builds if detail hasn't loaded */
                    <div className="builds-list">
                      {coreBuilds
                        .filter((b) => !activeUnitId || b.unitId === activeUnitId)
                        .map((b, idx) => (
                          <div key={idx} className="build-row">
                            <span className="tier-mini tier-S">S</span>
                            <div className="build-items">
                              {b.items.map((itemId, ii) => {
                                const it = snapshot.items[itemId]
                                return (
                                  <img
                                    key={`${itemId}-${ii}`}
                                    className="item-icon-md"
                                    src={it?.iconUrl}
                                    alt={it?.name ?? itemId}
                                    title={it?.name ?? itemId}
                                  />
                                )
                              })}
                            </div>
                            <span className="build-avg mono">{b.avgPlacement.toFixed(2)}</span>
                          </div>
                        ))}
                      {coreBuilds.every((b) => b.unitId !== activeUnitId) && (
                        <p className="hint-line">
                          {loadingDetail ? '正在加载多套出装...' : '该弈子通常为挂件，暂无高样本三件套'}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Top single items / artifact alternatives for this unit */}
                  {singleItems.length > 0 && (
                    <div className="single-items-block">
                      <span className="sub-label">单件/神器替代：</span>
                      <div className="single-items-row">
                        {singleItems.slice(0, 7).map((si) => {
                          const it = snapshot.items[si.itemId]
                          const gain = -si.placeChange
                          return (
                            <div
                              key={si.itemId}
                              className="single-item-chip"
                              title={`${it?.name ?? si.itemId} · 均名 ${si.avgPlacement.toFixed(2)} · 登场 ${(si.unitPickRate * 100).toFixed(1)}% · ${si.count.toLocaleString()}场`}
                            >
                              {it && <img className="item-icon-sm" src={it.iconUrl} alt={it.name} />}
                              <span className={`mono ${gain > 0.05 ? 'delta-pos-sm' : gain < -0.05 ? 'delta-neg-sm' : 'sub-label'}`}>
                                {gain >= 0 ? `▲${gain.toFixed(1)}` : `▼${Math.abs(gain).toFixed(1)}`}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </>
          )
        })()}
      </section>

      {/* Board Variations */}
      {detail && (earlyLevels.length > 0 || lateLevels.length > 0) && (
        <section className="card">
          <div className="card-title">
            <span>各等级常见变阵</span>
            <div className="seg-group">
              <button
                className={`seg-btn ${varTab === 'early' ? 'active' : ''}`}
                onClick={() => setVarTab('early')}
              >
                前期过渡
              </button>
              <button
                className={`seg-btn ${varTab === 'late' ? 'active' : ''}`}
                onClick={() => setVarTab('late')}
              >
                后期变阵
              </button>
            </div>
          </div>

          <div className="level-pills">
            {activeLevels.map((lvl) => (
              <button
                key={lvl}
                className={`level-pill ${activeLevelKey === lvl ? 'active' : ''}`}
                onClick={() => setSelectedLevel(lvl)}
              >
                {lvl}级
              </button>
            ))}
          </div>

          <div className="variations-list">
            {activeVariations.map((v, idx) => (
              <div key={idx} className="variation-row">
                <div className="variation-units">
                  {v.unitIds.map((uid) => {
                    const ch = snapshot.champions[uid]
                    return (
                      <img
                        key={uid}
                        className={`unit-icon-xs ${COST_CLASS(ch?.cost ?? 1)}`}
                        src={ch?.iconUrl}
                        alt={ch?.name ?? uid}
                        title={ch?.name ?? uid}
                      />
                    )
                  })}
                </div>
                <div className="variation-right">
                  <div className="variation-stat mono">
                    {typeof v.winRate === 'number'
                      ? `${(v.winRate * 100).toFixed(0)}%胜`
                      : `${v.avgPlacement.toFixed(2)}名`}
                  </div>
                  <button
                    className="btn-copy-code"
                    onClick={() =>
                      void handleCopyCode(
                        `var-${varTab}-${activeLevelKey}-${idx}`,
                        v.unitIds,
                        `${comp.name} ${activeLevelKey}级变阵`
                      )
                    }
                    title="复制该变阵的官方小队代码"
                  >
                    {copiedKey === `var-${varTab}-${activeLevelKey}-${idx}` ? '已复制✓' : '复制'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recommended Augments for this Comp */}
      {comp.recommendedAugments.length > 0 && (
        <section className="card">
          <div className="card-title">
            <span>本阵容优选海克斯</span>
          </div>
          <div className="rec-aug-grid">
            {comp.recommendedAugments.map((ra) => {
              const aug = snapshot.augments[ra.augmentId]
              return (
                <div key={ra.augmentId} className="rec-aug-chip" title={aug?.desc}>
                  <span className={`tier-mini tier-${ra.tier}`}>{ra.tier}</span>
                  {aug && (
                    <AugmentIcon src={aug.iconUrl} alt={aug.name} rarity={aug.rarity} size="xs" />
                  )}
                  <span className="rec-aug-name">{aug?.name ?? ra.augmentId}</span>
                </div>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
