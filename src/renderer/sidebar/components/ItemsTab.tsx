import { useMemo, useState } from 'react'
import type { DataSnapshot, ItemCategory, RankedItem, TierGrade } from '../../../shared/data-types'

interface ItemsTabProps {
  snapshot: DataSnapshot | null
  targetCompId: string | null
}

const CAT_TABS: Array<{ key: ItemCategory; label: string }> = [
  { key: 'completed', label: '成装' },
  { key: 'artifact', label: '神器' },
  { key: 'radiant', label: '光明' },
  { key: 'emblem', label: '纹章' },
  { key: 'component', label: '散件' }
]

const TIER_ORDER: Record<TierGrade, number> = {
  S: 0,
  A: 1,
  B: 2,
  C: 3,
  D: 4,
  LOW_SAMPLE: 5,
  UNRANKED: 6
}

const COST_CLASS = (cost: number) => `cost-${Math.min(5, Math.max(1, cost || 1))}`

export function ItemsTab({ snapshot, targetCompId }: ItemsTabProps) {
  const [cat, setCat] = useState<ItemCategory>('completed')
  const [query, setQuery] = useState('')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const targetComp = useMemo(() => {
    if (!snapshot || !targetCompId) return null
    return snapshot.comps.find((c) => c.clusterId === targetCompId) ?? null
  }, [snapshot, targetCompId])

  const targetItemIds = useMemo(() => {
    const set = new Set<string>()
    for (const b of targetComp?.builds.slice(0, 6) ?? []) {
      for (const iid of b.items) set.add(iid)
    }
    return set
  }, [targetComp])

  const targetUnitSet = useMemo(() => new Set(targetComp?.unitIds ?? []), [targetComp])

  // Fallback carriers inferred from comp builds & compDetails if topUnitIds isn't present in an older snapshot
  const fallbackCarriersByItem = useMemo(() => {
    const map = new Map<string, string[]>()
    if (!snapshot) return map
    const counts = new Map<string, Map<string, number>>()

    for (const comp of snapshot.comps) {
      for (const b of comp.builds) {
        for (const iid of b.items) {
          let unitMap = counts.get(iid)
          if (!unitMap) {
            unitMap = new Map()
            counts.set(iid, unitMap)
          }
          unitMap.set(b.unitId, (unitMap.get(b.unitId) ?? 0) + b.count)
        }
      }
    }
    for (const det of Object.values(snapshot.compDetails)) {
      for (const [iid, st] of Object.entries(det.itemStats ?? {})) {
        if (!st.bestUnitId) continue
        let unitMap = counts.get(iid)
        if (!unitMap) {
          unitMap = new Map()
          counts.set(iid, unitMap)
        }
        unitMap.set(st.bestUnitId, (unitMap.get(st.bestUnitId) ?? 0) + st.count)
      }
    }

    for (const [iid, unitMap] of counts.entries()) {
      const top = [...unitMap.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([uid]) => uid)
        .filter((uid) => Boolean(snapshot.champions[uid]))
        .slice(0, 6)
      map.set(iid, top)
    }
    return map
  }, [snapshot])

  // Map componentId -> craftable completed/emblem items
  const craftsFromComponent = useMemo(() => {
    const map = new Map<string, RankedItem[]>()
    if (!snapshot) return map
    for (const it of Object.values(snapshot.items)) {
      if (it.composition.length !== 2) continue
      for (const compId of new Set(it.composition)) {
        const arr = map.get(compId) ?? []
        arr.push(it)
        map.set(compId, arr)
      }
    }
    for (const arr of map.values()) {
      arr.sort((a, b) => a.avgPlacement - b.avgPlacement)
    }
    return map
  }, [snapshot])

  const list = useMemo(() => {
    if (!snapshot) return []
    const q = query.trim().toLowerCase()
    return Object.values(snapshot.items)
      .filter((it) => {
        if (it.category !== cat) return false
        if (it.sampleCount === 0 && cat !== 'component') return false
        if (q) {
          const carriers = it.topUnitIds?.length
            ? it.topUnitIds
            : (fallbackCarriersByItem.get(it.id) ?? [])
          const carrierHit = carriers.some((uid) =>
            (snapshot.champions[uid]?.name ?? '').toLowerCase().includes(q)
          )
          if (
            !it.name.toLowerCase().includes(q) &&
            !it.id.toLowerCase().includes(q) &&
            !carrierHit
          ) {
            return false
          }
        }
        return true
      })
      .sort((a, b) => {
        const oa = TIER_ORDER[a.tier] ?? 9
        const ob = TIER_ORDER[b.tier] ?? 9
        if (oa !== ob) return oa - ob
        return a.avgPlacement - b.avgPlacement
      })
  }, [snapshot, cat, query, fallbackCarriersByItem])

  if (!snapshot) {
    return <div className="empty-box">暂无快照数据，请先在「热门阵容」页拉取。</div>
  }

  return (
    <div className="tab-stack">
      <div className="toolbar-row">
        <input
          className="text-input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索装备名或适配弈子名（如 无尽、锤石、烬）..."
        />
      </div>

      <div className="seg-group seg-full">
        {CAT_TABS.map((t) => (
          <button
            key={t.key}
            className={`seg-btn ${cat === t.key ? 'active' : ''}`}
            onClick={() => setCat(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="meta-bar">
        <span>点击任意装备展开适配弈子与配方（低样本 &lt;500 标灰）</span>
        <span>{list.length} 件</span>
      </div>

      <div className="rank-list">
        {list.map((it) => {
          const isLow = it.tier === 'LOW_SAMPLE' || it.tier === 'UNRANKED'
          const inTarget = targetItemIds.has(it.id)
          const isOpen = expandedId === it.id
          const carriers =
            it.topUnitIds && it.topUnitIds.length > 0
              ? it.topUnitIds
              : (fallbackCarriersByItem.get(it.id) ?? [])

          const targetCompStat =
            targetCompId ? snapshot.compDetails[targetCompId]?.itemStats?.[it.id] : undefined

          const matchingComps = isOpen
            ? snapshot.comps
                .filter(
                  (c) =>
                    c.topItemIds.includes(it.id) ||
                    c.builds.slice(0, 6).some((b) => b.items.includes(it.id)) ||
                    (snapshot.compDetails[c.clusterId]?.itemStats?.[it.id]?.count ?? 0) >= 300
                )
                .slice(0, 4)
            : []

          return (
            <div
              key={it.id}
              className={`rank-row ${isLow ? 'rank-dim' : ''} ${isOpen ? 'rank-row-open' : ''}`}
              onClick={() => setExpandedId(isOpen ? null : it.id)}
            >
              <div className="rank-row-main">
                <span className={`tier-badge tier-${it.tier}`}>
                  {it.tier === 'LOW_SAMPLE' ? '低' : it.tier === 'UNRANKED' ? '—' : it.tier}
                </span>
                <img className="item-icon-md" src={it.iconUrl} alt={it.name} loading="lazy" />
                <div className="rank-info">
                  <div className="rank-name-line">
                    <span className="rank-name">{it.name}</span>
                    {inTarget && <span className="star-tag">⭐ 目标装</span>}
                  </div>
                  <div className="rank-sub mono">
                    {it.sampleCount > 0 ? (
                      <>
                        前4 {(it.top4Rate * 100).toFixed(1)}% · 吃鸡 {(it.winRate * 100).toFixed(1)}% ·{' '}
                        {it.sampleCount.toLocaleString()}场
                      </>
                    ) : (
                      '基础散件 · 点击查看可合成装备'
                    )}
                  </div>
                </div>
                {/* Compact top-3 carrier mini avatars right on the row */}
                {!isOpen && carriers.length > 0 && (
                  <div className="item-mini-carriers" title="点击展开完整适配弈子">
                    {carriers.slice(0, 3).map((uid) => {
                      const ch = snapshot.champions[uid]
                      return ch ? (
                        <img
                          key={uid}
                          className={`unit-icon-tiny ${COST_CLASS(ch.cost)}`}
                          src={ch.iconUrl}
                          alt={ch.name}
                          loading="lazy"
                        />
                      ) : null
                    })}
                  </div>
                )}
                {it.sampleCount > 0 && (
                  <span className="item-avg mono">{it.avgPlacement.toFixed(2)}</span>
                )}
              </div>

              {/* Expanded detail drawer */}
              {isOpen && (
                <div className="item-detail-drawer" onClick={(e) => e.stopPropagation()}>
                  {/* Target comp synergy callout */}
                  {targetComp && targetCompStat && targetCompStat.count >= 30 && (
                    <div className="item-target-callout">
                      <span>
                        目标阵容 <b>{targetComp.name}</b>：均名{' '}
                        <b>{targetCompStat.avgPlacement.toFixed(2)}</b>
                        {targetCompStat.bestUnitId && snapshot.champions[targetCompStat.bestUnitId] && (
                          <> · 优选给 <b>{snapshot.champions[targetCompStat.bestUnitId].name}</b></>
                        )}
                      </span>
                      {targetCompStat.placeChange !== null && (
                        <span
                          className={
                            -targetCompStat.placeChange >= 0 ? 'delta-pos-sm' : 'delta-neg-sm'
                          }
                        >
                          {-targetCompStat.placeChange >= 0
                            ? `▲${(-targetCompStat.placeChange).toFixed(2)}`
                            : `▼${targetCompStat.placeChange.toFixed(2)}`}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Top carrier champions */}
                  {carriers.length > 0 && (
                    <div className="item-detail-section">
                      <span className="sub-label">主要适配弈子：</span>
                      <div className="item-carriers-row">
                        {carriers.map((uid) => {
                          const ch = snapshot.champions[uid]
                          if (!ch) return null
                          const inTargetUnit = targetUnitSet.has(uid)
                          return (
                            <div
                              key={uid}
                              className={`carrier-tile ${inTargetUnit ? 'carrier-target' : ''}`}
                              title={`${ch.name} (${ch.cost}费 · ${ch.traits.join('/')})`}
                            >
                              <img
                                className={`unit-icon-sm ${COST_CLASS(ch.cost)}`}
                                src={ch.iconUrl}
                                alt={ch.name}
                              />
                              <span className="carrier-name">{ch.name}</span>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  )}

                  {/* Crafting recipe (for completed/emblem) */}
                  {it.composition.length === 2 && (
                    <div className="item-detail-section-inline">
                      <span className="sub-label">合成配方：</span>
                      {it.composition.map((cid, idx) => {
                        const compItem = snapshot.items[cid]
                        return (
                          <span key={`${cid}-${idx}`} className="recipe-chip">
                            {idx > 0 && <span className="recipe-plus">+</span>}
                            {compItem && (
                              <img
                                className="item-icon-sm"
                                src={compItem.iconUrl}
                                alt={compItem.name}
                              />
                            )}
                            <span>{compItem?.name ?? cid}</span>
                          </span>
                        )
                      })}
                    </div>
                  )}

                  {/* Craftable targets (for base component) */}
                  {it.category === 'component' && (craftsFromComponent.get(it.id)?.length ?? 0) > 0 && (
                    <div className="item-detail-section">
                      <span className="sub-label">可合成高强度装备：</span>
                      <div className="item-crafts-grid">
                        {(craftsFromComponent.get(it.id) ?? []).slice(0, 8).map((targetIt) => (
                          <span
                            key={targetIt.id}
                            className="craft-chip"
                            title={`${targetIt.name} · 均名 ${targetIt.avgPlacement.toFixed(2)}`}
                          >
                            <img
                              className="item-icon-sm"
                              src={targetIt.iconUrl}
                              alt={targetIt.name}
                            />
                            <span>{targetIt.name}</span>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Matching meta comps */}
                  {matchingComps.length > 0 && (
                    <div className="item-detail-section">
                      <span className="sub-label">常见适配阵容：</span>
                      <div className="trait-pills">
                        {matchingComps.map((c) => (
                          <span key={c.clusterId} className="trait-pill">
                            [{c.tier}] {c.name} ({c.stats.avgPlacement.toFixed(2)})
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Item Chinese effect description */}
                  {it.desc && <div className="aug-desc">{it.desc}</div>}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
