import { useMemo, useState } from 'react'
import type { AugmentRarity, DataSnapshot, TierGrade } from '../../../shared/data-types'
import { AugmentIcon } from './AugmentIcon'

interface AugmentsTabProps {
  snapshot: DataSnapshot | null
  targetCompId: string | null
}

const TIER_ORDER: Record<TierGrade, number> = {
  S: 0,
  A: 1,
  B: 2,
  C: 3,
  D: 4,
  LOW_SAMPLE: 5,
  UNRANKED: 6
}

const RARITY_LABELS: Record<'ALL' | AugmentRarity, string> = {
  ALL: '全部品质',
  Silver: '银色',
  Gold: '金色',
  Prismatic: '棱彩',
  Unknown: '其他'
}

export function AugmentsTab({ snapshot, targetCompId }: AugmentsTabProps) {
  const [query, setQuery] = useState('')
  const [rarity, setRarity] = useState<'ALL' | AugmentRarity>('ALL')
  const [roundFilter, setRoundFilter] = useState<'ALL' | '2-1' | '3-2' | '4-2'>('ALL')
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const targetAugMap = useMemo(() => {
    const map = new Map<string, string>()
    if (!snapshot || !targetCompId) return map
    const comp = snapshot.comps.find((c) => c.clusterId === targetCompId)
    for (const ra of comp?.recommendedAugments ?? []) {
      map.set(ra.augmentId, ra.tier)
    }
    return map
  }, [snapshot, targetCompId])

  const list = useMemo(() => {
    if (!snapshot) return []
    const q = query.trim().toLowerCase()
    return Object.values(snapshot.augments)
      .filter((a) => {
        if (rarity !== 'ALL' && a.rarity !== rarity) return false
        if (roundFilter !== 'ALL' && a.rounds.length > 0 && !a.rounds.includes(roundFilter)) {
          return false
        }
        if (q) {
          return (
            a.name.toLowerCase().includes(q) ||
            a.enName.toLowerCase().includes(q) ||
            a.desc.toLowerCase().includes(q)
          )
        }
        return true
      })
      .sort((a, b) => {
        const ta = targetAugMap.has(a.id) ? 0 : 1
        const tb = targetAugMap.has(b.id) ? 0 : 1
        if (ta !== tb) return ta - tb
        const oa = TIER_ORDER[a.tier] ?? 9
        const ob = TIER_ORDER[b.tier] ?? 9
        if (oa !== ob) return oa - ob
        return a.name.localeCompare(b.name, 'zh-CN')
      })
  }, [snapshot, query, rarity, roundFilter, targetAugMap])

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
          placeholder="搜索海克斯名称或效果..."
        />
      </div>

      <div className="filter-bar">
        <div className="seg-group">
          {(['ALL', 'Silver', 'Gold', 'Prismatic'] as const).map((r) => (
            <button
              key={r}
              className={`seg-btn ${rarity === r ? 'active' : ''}`}
              onClick={() => setRarity(r)}
            >
              {RARITY_LABELS[r]}
            </button>
          ))}
        </div>
        <div className="seg-group">
          {(['ALL', '2-1', '3-2', '4-2'] as const).map((rd) => (
            <button
              key={rd}
              className={`seg-btn ${roundFilter === rd ? 'active' : ''}`}
              onClick={() => setRoundFilter(rd)}
            >
              {rd === 'ALL' ? '全阶段' : rd}
            </button>
          ))}
        </div>
      </div>

      <div className="meta-bar">
        <span>共 {list.length} 个强化符文（MetaTFT S19 评级）</span>
        {targetCompId && <span className="target-note">⭐ 置顶目标阵容优选</span>}
      </div>

      <div className="rank-list">
        {list.slice(0, 120).map((aug) => {
          const targetTier = targetAugMap.get(aug.id)
          const isOpen = expandedId === aug.id
          return (
            <div
              key={aug.id}
              className={`rank-row ${aug.tier === 'UNRANKED' ? 'rank-dim' : ''}`}
              onClick={() => setExpandedId(isOpen ? null : aug.id)}
            >
              <div className="rank-row-main">
                <span className={`tier-badge tier-${aug.tier}`}>
                  {aug.tier === 'UNRANKED' ? '—' : aug.tier}
                </span>
                <AugmentIcon src={aug.iconUrl} alt={aug.name} rarity={aug.rarity} size="sm" />
                <div className="rank-info">
                  <div className="rank-name-line">
                    <span className="rank-name">{aug.name}</span>
                    {targetTier && (
                      <span className="star-tag">⭐ 目标{targetTier}</span>
                    )}
                  </div>
                  <div className="rank-sub">
                    <span className={`rarity-dot rarity-${aug.rarity}`}>{RARITY_LABELS[aug.rarity]}</span>
                    {aug.rounds.length > 0 && <span> · {aug.rounds.join('/')}</span>}
                  </div>
                </div>
              </div>
              {isOpen && aug.desc && <div className="aug-desc">{aug.desc}</div>}
            </div>
          )
        })}
      </div>
    </div>
  )
}
