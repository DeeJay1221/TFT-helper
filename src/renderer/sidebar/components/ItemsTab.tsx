import { useMemo, useState } from 'react'
import type { DataSnapshot, ItemCategory, TierGrade } from '../../../shared/data-types'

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

export function ItemsTab({ snapshot, targetCompId }: ItemsTabProps) {
  const [cat, setCat] = useState<ItemCategory>('completed')
  const [query, setQuery] = useState('')

  const targetItemIds = useMemo(() => {
    const set = new Set<string>()
    if (!snapshot || !targetCompId) return set
    const comp = snapshot.comps.find((c) => c.clusterId === targetCompId)
    for (const b of comp?.builds.slice(0, 6) ?? []) {
      for (const iid of b.items) set.add(iid)
    }
    return set
  }, [snapshot, targetCompId])

  const list = useMemo(() => {
    if (!snapshot) return []
    const q = query.trim().toLowerCase()
    return Object.values(snapshot.items)
      .filter((it) => {
        if (it.category !== cat) return false
        if (it.sampleCount === 0 && cat !== 'component') return false
        if (q && !it.name.toLowerCase().includes(q) && !it.id.toLowerCase().includes(q)) {
          return false
        }
        return true
      })
      .sort((a, b) => {
        const oa = TIER_ORDER[a.tier] ?? 9
        const ob = TIER_ORDER[b.tier] ?? 9
        if (oa !== ob) return oa - ob
        return a.avgPlacement - b.avgPlacement
      })
  }, [snapshot, cat, query])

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
          placeholder="搜索装备名称..."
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
        <span>按分位数定级（S 前10% · A 10~30% · 低样本 &lt;500 标灰）</span>
        <span>{list.length} 件</span>
      </div>

      <div className="rank-list">
        {list.map((it) => {
          const isLow = it.tier === 'LOW_SAMPLE' || it.tier === 'UNRANKED'
          const inTarget = targetItemIds.has(it.id)
          return (
            <div key={it.id} className={`rank-row ${isLow ? 'rank-dim' : ''}`}>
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
                      '基础散件'
                    )}
                  </div>
                </div>
                {it.sampleCount > 0 && (
                  <span className="item-avg mono">{it.avgPlacement.toFixed(2)}</span>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
