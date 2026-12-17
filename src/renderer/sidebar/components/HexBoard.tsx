import type {
  ChampionMeta,
  HexPosition,
  ItemMeta,
  UnitBuildOption,
  UnitBuildRecommendation
} from '../../../shared/data-types'

interface HexBoardProps {
  positions: HexPosition[]
  champions: Record<string, ChampionMeta>
  items: Record<string, ItemMeta>
  builds: UnitBuildRecommendation[]
  unitBuilds?: Record<string, UnitBuildOption[]>
  star3UnitIds?: string[]
  star4UnitIds?: string[]
  selectedUnitId?: string | null
  onSelectUnit?: (unitId: string) => void
}

const COST_COLORS: Record<number, string> = {
  1: '#94a3b8',
  2: '#22c55e',
  3: '#3b82f6',
  4: '#c084fc',
  5: '#f59e0b',
  7: '#f59e0b'
}

export function HexBoard({
  positions,
  champions,
  items,
  builds,
  unitBuilds,
  star3UnitIds = [],
  star4UnitIds = [],
  selectedUnitId,
  onSelectUnit
}: HexBoardProps) {
  const posByKey = new Map<string, HexPosition>()
  for (const p of positions) {
    posByKey.set(`${p.row}-${p.col}`, p)
  }

  // Resolve top recommended 3-item build for each core unit on the board
  const unitRecItems = new Map<string, string[]>()
  for (const b of builds.slice(0, 4)) {
    if (unitRecItems.has(b.unitId)) continue
    const detailedList = unitBuilds?.[b.unitId]
    const bestStandard = detailedList?.find((x) => !x.hasSpecialItem)
    const chosen = bestStandard?.items ?? detailedList?.[0]?.items ?? b.items
    if (chosen && chosen.length > 0) {
      unitRecItems.set(b.unitId, chosen.slice(0, 3))
    }
  }

  const coreUnitSet = new Set(builds.slice(0, 3).map((b) => b.unitId))
  const star3Set = new Set(star3UnitIds)
  const star4Set = new Set(star4UnitIds)

  return (
    <div className="hex-board">
      {[0, 1, 2, 3].map((row) => (
        <div key={row} className={`hex-row ${row % 2 === 1 ? 'hex-row-offset' : ''}`}>
          {[0, 1, 2, 3, 4, 5, 6].map((col) => {
            const pos = posByKey.get(`${row}-${col}`)
            const champ = pos ? champions[pos.unitId] : undefined
            const borderColor = champ ? (COST_COLORS[champ.cost] ?? '#64748b') : undefined
            const isCore = pos ? coreUnitSet.has(pos.unitId) : false
            const isSelected = Boolean(pos && selectedUnitId && pos.unitId === selectedUnitId)
            const isStar4 = pos ? star4Set.has(pos.unitId) : false
            const isStar3 = pos ? star3Set.has(pos.unitId) : false
            const recItems = pos ? (unitRecItems.get(pos.unitId) ?? []) : []

            return (
              <div key={col} className="hex-slot">
                <div
                  className={`hex-cell ${champ ? 'hex-occupied hex-clickable' : ''} ${
                    isCore ? 'hex-core' : ''
                  } ${isSelected ? 'hex-selected' : ''}`}
                  style={borderColor ? { borderColor } : undefined}
                  title={
                    champ
                      ? `${champ.name} (${champ.cost}费${isStar4 ? ' · 追4星' : isStar3 ? ' · 追3星' : ''}) · 点击查看多套推荐出装`
                      : `第${row + 1}排 第${col + 1}列`
                  }
                  onClick={() => {
                    if (pos && onSelectUnit) onSelectUnit(pos.unitId)
                  }}
                >
                  {champ ? (
                    <>
                      {(isStar4 || isStar3) && (
                        <span className={`hex-stars ${isStar4 ? 'star-4' : 'star-3'}`}>
                          {isStar4 ? '★★★★' : '★★★'}
                        </span>
                      )}
                      <img
                        className="hex-img"
                        src={champ.iconUrl}
                        alt={champ.name}
                        loading="lazy"
                      />
                      <span className="hex-name">{champ.name}</span>
                    </>
                  ) : null}
                </div>

                {recItems.length > 0 && (
                  <div className="hex-items">
                    {recItems.map((iid, idx) => {
                      const it = items[iid]
                      return (
                        <img
                          key={`${iid}-${idx}`}
                          className="hex-item-icon"
                          src={it?.iconUrl}
                          alt={it?.name ?? iid}
                          title={it?.name ?? iid}
                          loading="lazy"
                        />
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
