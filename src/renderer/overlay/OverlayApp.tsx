import { useEffect, useState } from 'react'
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
  { slotKey: 'augmentSlot1', tier: 'S', avgPlace: '3.85', delta: '▲0.32', deltaPositive: true },
  { slotKey: 'augmentSlot2', tier: 'A', avgPlace: '4.12', delta: '▲0.08', deltaPositive: true },
  { slotKey: 'augmentSlot3', tier: 'C', avgPlace: '4.68', delta: '▼0.24', deltaPositive: false }
]

function computeSlotPosition(
  kind: ChoiceKind,
  slotIndex: number,
  totalSlots: number,
  regions: Record<string, RoiRegion>
): { leftPct: number; topPct: number } {
  // Bottom Armory (Artifact / Radiant / Emblem / Component 2..5 choices)
  if (kind === 'armory') {
    // Calibrated from 2560x1440 UE armory: symmetric around 50% with 12.6% pitch; top bar sits cleanly at 80.5%
    const pitch = totalSlots >= 5 ? 11.6 : 12.6
    const centerPct = 50 + (slotIndex - (totalSlots - 1) / 2) * pitch
    const armoryBand = regions.armoryBadgeRow
    return {
      leftPct: centerPct,
      topPct: armoryBand ? armoryBand.y * 100 : 80.5
    }
  }

  // Augment 3-choice center cards
  if (totalSlots === 3) {
    const anchor = regions[`augmentBadgeAnchor${slotIndex + 1}`]
    if (anchor) {
      return {
        leftPct: (anchor.x + anchor.w / 2) * 100,
        topPct: anchor.y * 100
      }
    }
    const r = regions[`augmentSlot${slotIndex + 1}`]
    if (r) {
      return {
        leftPct: (r.x + r.w / 2) * 100,
        topPct: Math.max(0.03, r.y - 0.045) * 100
      }
    }
  }

  const box = regions.augmentCards ?? { x: 0.18, y: 0.245, w: 0.64, h: 0.515 }
  const step = box.w / Math.max(1, totalSlots)
  return {
    leftPct: (box.x + step * (slotIndex + 0.5)) * 100,
    topPct: Math.max(0.03, box.y - 0.035) * 100
  }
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
            state.regions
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
          const centerX = (region.x + region.w / 2) * 100
          const topY = Math.max(0.03, region.y - 0.042) * 100
          return (
            <div
              key={badge.slotKey}
              className="augment-badge"
              style={{
                left: `${centerX}%`,
                top: `${topY}%`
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
        Object.entries(state.regions).map(([key, r]) => (
          <div
            key={key}
            className="roi-box"
            style={{
              left: `${r.x * 100}%`,
              top: `${r.y * 100}%`,
              width: `${r.w * 100}%`,
              height: `${r.h * 100}%`
            }}
          >
            <span className="roi-label">
              {r.label} ({key})
            </span>
          </div>
        ))}
    </div>
  )
}
