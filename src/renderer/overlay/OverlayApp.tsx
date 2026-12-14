import { useEffect, useState } from 'react'
import { normToOverlayPct } from '../../shared/geometry'
import type { OverlayState, RoiRegion } from '../../shared/types'
import type { ChoiceKind } from '../../shared/vision-types'

interface DemoBadge {
  slotKey: string
  tier: 'S' | 'A' | 'C'
  avgPlace: string
  delta: string
  deltaPositive: boolean
}

const DEMO_BADGES: DemoBadge[] = [
  { slotKey: 'augmentBadgeAnchor1', tier: 'S', avgPlace: '3.85', delta: '▲0.32', deltaPositive: true },
  { slotKey: 'augmentBadgeAnchor2', tier: 'A', avgPlace: '4.12', delta: '▲0.08', deltaPositive: true },
  { slotKey: 'augmentBadgeAnchor3', tier: 'C', avgPlace: '4.68', delta: '▼0.24', deltaPositive: false }
]

function computeSlotPosition(
  kind: ChoiceKind,
  slotIndex: number,
  totalSlots: number,
  regions: Record<string, RoiRegion>,
  vw: number,
  vh: number
): { leftPct: number; topPct: number } {
  // Bottom Armory (Artifact / Radiant / Emblem / Component 2..5 choices) anchored bottom-center
  if (kind === 'armory') {
    const pitch = totalSlots >= 5 ? 0.116 : 0.126
    const centerNormX = 0.5 + (slotIndex - (totalSlots - 1) / 2) * pitch
    const armoryBand = regions.armoryBadgeRow
    const pct = normToOverlayPct(
      {
        x: centerNormX,
        y: armoryBand ? armoryBand.y : 0.805,
        w: 0.01,
        h: 0.01,
        anchor: 'bottom-center'
      },
      vw,
      vh
    )
    return { leftPct: pct.leftPct, topPct: pct.topPct }
  }

  // Augment 3-choice center cards
  if (totalSlots === 3) {
    const anchor = regions[`augmentBadgeAnchor${slotIndex + 1}`]
    if (anchor) {
      const pct = normToOverlayPct(anchor, vw, vh)
      return {
        leftPct: pct.leftPct + pct.widthPct / 2,
        topPct: pct.topPct
      }
    }
    const r = regions[`augmentSlot${slotIndex + 1}`]
    if (r) {
      const pct = normToOverlayPct({ ...r, y: Math.max(0.03, r.y - 0.045) }, vw, vh)
      return {
        leftPct: pct.leftPct + pct.widthPct / 2,
        topPct: pct.topPct
      }
    }
  }

  const box = regions.augmentCards ?? {
    x: 0.18,
    y: 0.245,
    w: 0.64,
    h: 0.515,
    anchor: 'center' as const
  }
  const step = box.w / Math.max(1, totalSlots)
  const pct = normToOverlayPct(
    {
      x: box.x + step * (slotIndex + 0.5),
      y: Math.max(0.03, box.y - 0.035),
      w: 0.01,
      h: 0.01,
      anchor: box.anchor ?? 'center'
    },
    vw,
    vh
  )
  return { leftPct: pct.leftPct, topPct: pct.topPct }
}

export function OverlayApp() {
  const [state, setState] = useState<OverlayState | null>(null)

  useEffect(() => {
    let active = true
    window.tftApi.getOverlayState().then((initial) => {
      if (active) setState(initial)
    })
    const off = window.tftApi.onOverlayStateChanged((next) => {
      setState(next)
    })
    return () => {
      active = false
      off()
    }
  }, [])

  if (!state || !state.visible) {
    return null
  }

  const vw = state.viewportSize?.width || window.innerWidth || 2560
  const vh = state.viewportSize?.height || window.innerHeight || 1440
  const activeChoice = state.activeChoice

  return (
    <div className="overlay-root">
      {/* Top-left subtle status pill (hidden by default; toggleable in Diagnostics) */}
      {state.showStatusPill && (
        <div className="status-pill">
          <span className={`dot ${state.targetAttached ? 'dot-ok' : 'dot-wait'}`} />
          <span>
            TFT Helper · {state.targetAttached ? `已附着 ${state.targetProcessName}` : '待机'}
            {state.targetCompName ? ` · 目标: ${state.targetCompName}` : ''} · Alt+Q 开关面板
          </span>
        </div>
      )}

      {/* Toast notification */}
      {state.lastToast && <div className="toast-pill">{state.lastToast}</div>}

      {/* Real M2 Choice Rating Badges (Augment / Artifact / Radiant / Emblem) */}
      {activeChoice &&
        activeChoice.badges.map((b) => {
          const pos = computeSlotPosition(
            activeChoice.kind,
            b.slotIndex,
            activeChoice.badges.length,
            state.regions,
            vw,
            vh
          )
          const tierLabel =
            b.tier === 'LOW_SAMPLE' ? '低' : b.tier === 'UNRANKED' ? '?' : b.tier
          const isCompact = activeChoice.kind === 'armory'
          const deltaNegative = typeof b.targetDelta === 'number' && b.targetDelta < -0.05

          return (
            <div
              key={`${activeChoice.updatedAt}-${b.slotIndex}`}
              className={`augment-badge ${isCompact ? 'badge-armory' : ''} ${
                b.isLowSample ? 'badge-low' : ''
              } ${b.isBestPick ? 'badge-best-pick' : b.targetBadge ? 'badge-target-hit' : ''}`}
              style={{
                left: `${pos.leftPct}%`,
                top: `${pos.topPct}%`
              }}
            >
              {b.isBestPick && <span className="best-crown">推荐</span>}
              <span className={`tier-chip tier-${b.tier}`}>{tierLabel}</span>
              {!isCompact && <span className="badge-name">{b.name}</span>}
              {b.avgPlacement !== null && (
                <span className="avg-place">{b.avgPlacement.toFixed(2)}</span>
              )}
              {b.targetBadge && (
                <span className={`target-bonus ${deltaNegative ? 'target-bonus-neg' : ''}`}>
                  {b.targetBadge}
                </span>
              )}
            </div>
          )
        })}

      {/* Demo M0 Augment Rating Badges (only when no real choice is active) */}
      {!activeChoice &&
        state.showDemoBadges &&
        DEMO_BADGES.map((badge) => {
          const region = state.regions[badge.slotKey]
          if (!region) return null
          const pct = normToOverlayPct(region, vw, vh)
          return (
            <div
              key={badge.slotKey}
              className="augment-badge"
              style={{
                left: `${pct.leftPct + pct.widthPct / 2}%`,
                top: `${pct.topPct}%`
              }}
            >
              <span className={`tier-chip tier-${badge.tier}`}>{badge.tier}</span>
              <span className="avg-place">{badge.avgPlace}</span>
              <span className={badge.deltaPositive ? 'delta-pos' : 'delta-neg'}>
                {badge.delta}
              </span>
              <span className="demo-tag">M0</span>
            </div>
          )
        })}

      {/* ROI Debug Bounding Boxes */}
      {state.showRoiDebug &&
        Object.entries(state.regions).map(([key, r]) => {
          const pct = normToOverlayPct(r, vw, vh)
          return (
            <div
              key={key}
              className="roi-box"
              style={{
                left: `${pct.leftPct}%`,
                top: `${pct.topPct}%`,
                width: `${pct.widthPct}%`,
                height: `${pct.heightPct}%`
              }}
            >
              <span className="roi-label">
                {r.label} ({key})
              </span>
            </div>
          )
        })}
    </div>
  )
}
