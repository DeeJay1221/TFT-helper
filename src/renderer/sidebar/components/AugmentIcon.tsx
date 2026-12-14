import { useState } from 'react'
import type { AugmentRarity } from '../../../shared/data-types'

interface Rgb {
  r: number
  g: number
  b: number
}

interface RarityFilterSpec {
  id: string
  mid: Rgb
  glow: Rgb
  hi: Rgb
  fallbackUrl: string
}

const FALLBACK_BASE = 'https://cdn.metatft.com/file/metatft/augments'

const RARITY_SPECS: Record<AugmentRarity, RarityFilterSpec> = {
  Silver: {
    id: 'tft-aug-filter-silver',
    mid: { r: 0.67, g: 0.76, b: 0.85 }, // #ABC2D9
    glow: { r: 0.28, g: 0.49, b: 0.8 }, // #477DCB
    hi: { r: 0.35, g: 0.35, b: 0.38 },
    fallbackUrl: `${FALLBACK_BASE}/missing-t1.png`
  },
  Gold: {
    id: 'tft-aug-filter-gold',
    mid: { r: 0.93, g: 0.74, b: 0.14 }, // #EDBD24
    glow: { r: 0.66, g: 0.52, b: 0.11 }, // #A8851C
    hi: { r: 0.38, g: 0.34, b: 0.24 },
    fallbackUrl: `${FALLBACK_BASE}/missing-t2.png`
  },
  Prismatic: {
    id: 'tft-aug-filter-prismatic',
    mid: { r: 0.95, g: 0.92, b: 1.0 }, // #F2EBFF
    glow: { r: 0.46, g: 0.28, b: 0.96 }, // #7547F5
    hi: { r: 0.3, g: 0.38, b: 0.35 },
    fallbackUrl: `${FALLBACK_BASE}/missing-t3.png`
  },
  Unknown: {
    id: 'tft-aug-filter-silver',
    mid: { r: 0.67, g: 0.76, b: 0.85 },
    glow: { r: 0.28, g: 0.49, b: 0.8 },
    hi: { r: 0.35, g: 0.35, b: 0.38 },
    fallbackUrl: `${FALLBACK_BASE}/missing-t1.png`
  }
}

/**
 * MetaTFT S19 augment PNGs are channel-packed shader masks:
 *   R = core fill, G = highlight edge, B = outer glow (which renders raw as magenta/blue).
 * Mapping out = (mid - glow)*R + hi*G + glow*B recovers the exact Silver/Gold/Prismatic colors
 * and turns the black background transparent via alpha = 0.55*R + 0.35*G + 0.65*B.
 */
function buildColorMatrixValues(spec: RarityFilterSpec): string {
  const { mid, glow, hi } = spec
  const rR = (mid.r - glow.r).toFixed(4)
  const rG = hi.r.toFixed(4)
  const rB = glow.r.toFixed(4)

  const gR = (mid.g - glow.g).toFixed(4)
  const gG = hi.g.toFixed(4)
  const gB = glow.g.toFixed(4)

  const bR = (mid.b - glow.b).toFixed(4)
  const bG = hi.b.toFixed(4)
  const bB = glow.b.toFixed(4)

  return [
    `${rR} ${rG} ${rB} 0 0`,
    `${gR} ${gG} ${gB} 0 0`,
    `${bR} ${bG} ${bB} 0 0`,
    `0.55 0.35 0.65 0 0`
  ].join(' ')
}

/** Mount once inside SidebarApp so all AugmentIcon instances share the same SVG filter defs. */
export function AugmentSvgFilters() {
  const uniqueSpecs = [RARITY_SPECS.Silver, RARITY_SPECS.Gold, RARITY_SPECS.Prismatic]
  return (
    <svg
      aria-hidden="true"
      width="0"
      height="0"
      style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}
    >
      <defs>
        {uniqueSpecs.map((spec) => (
          <filter
            key={spec.id}
            id={spec.id}
            colorInterpolationFilters="sRGB"
            x="-10%"
            y="-10%"
            width="120%"
            height="120%"
          >
            <feColorMatrix type="matrix" values={buildColorMatrixValues(spec)} />
          </filter>
        ))}
      </defs>
    </svg>
  )
}

interface AugmentIconProps {
  src?: string
  alt: string
  rarity?: AugmentRarity
  size?: 'xs' | 'sm' | 'md'
}

export function AugmentIcon({ src, alt, rarity = 'Gold', size = 'sm' }: AugmentIconProps) {
  const spec = RARITY_SPECS[rarity] ?? RARITY_SPECS.Gold
  const [failed, setFailed] = useState(false)
  const imgSrc = !src || failed ? spec.fallbackUrl : src

  return (
    <span className={`aug-frame aug-frame-${size} aug-frame-${rarity}`}>
      <img
        className="aug-frame-img"
        src={imgSrc}
        alt={alt}
        loading="lazy"
        style={{ filter: failed ? undefined : `url(#${spec.id})` }}
        onError={() => {
          if (!failed) setFailed(true)
        }}
      />
    </span>
  )
}
