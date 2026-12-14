import type { AnchorMode, NormRect, PixelRect, RoiConfig } from './types'

const REF_ASPECT = 16 / 9

export interface ReferenceCanvas {
  refW: number
  refH: number
  offsetX: number
  offsetY: number
}

/**
 * Computes the virtual 16:9 UI canvas inside any screen/window resolution:
 * - 16:9 (1920x1080, 2560x1440, 3840x2160): refW = W, refH = H, offsets = 0
 * - Ultrawide >16:9 (e.g. 3440x1440 21:9): fits height -> refH = H, refW = H*16/9, centered horizontally
 * - Taller <16:9 (e.g. 2560x1600 16:10): fits width -> refW = W, refH = W*9/16, centered vertically
 */
export function computeReferenceCanvas(
  containerWidth: number,
  containerHeight: number
): ReferenceCanvas {
  if (containerWidth <= 0 || containerHeight <= 0) {
    return { refW: 0, refH: 0, offsetX: 0, offsetY: 0 }
  }
  const aspect = containerWidth / containerHeight
  if (Math.abs(aspect - REF_ASPECT) < 0.01) {
    return { refW: containerWidth, refH: containerHeight, offsetX: 0, offsetY: 0 }
  }
  if (aspect > REF_ASPECT) {
    const refH = containerHeight
    const refW = refH * REF_ASPECT
    return {
      refW,
      refH,
      offsetX: (containerWidth - refW) / 2,
      offsetY: 0
    }
  }
  const refW = containerWidth
  const refH = refW / REF_ASPECT
  return {
    refW,
    refH,
    offsetX: 0,
    offsetY: (containerHeight - refH) / 2
  }
}

/**
 * Resolves a 16:9-calibrated normalized rectangle to container pixel coordinates,
 * respecting anchor alignment across 16:9, 16:10, and 21:9 screens.
 */
export function normToPixel(
  rect: NormRect,
  containerWidth: number,
  containerHeight: number
): PixelRect {
  const anchor: AnchorMode = rect.anchor ?? 'center'
  if (anchor === 'stretch') {
    return {
      x: Math.round(rect.x * containerWidth),
      y: Math.round(rect.y * containerHeight),
      width: Math.max(1, Math.round(rect.w * containerWidth)),
      height: Math.max(1, Math.round(rect.h * containerHeight))
    }
  }

  const { refW, refH, offsetX, offsetY } = computeReferenceCanvas(containerWidth, containerHeight)
  const width = Math.max(1, Math.round(rect.w * refW))
  const height = Math.max(1, Math.round(rect.h * refH))

  let x: number
  if (anchor === 'left-center') {
    x = Math.round(rect.x * refW)
  } else if (anchor === 'right-center') {
    x = Math.round(containerWidth - (1 - rect.x) * refW)
  } else {
    x = Math.round(offsetX + rect.x * refW)
  }

  let y: number
  if (anchor === 'top-center') {
    y = Math.round(rect.y * refH)
  } else if (anchor === 'bottom-center') {
    y = Math.round(containerHeight - (1 - rect.y) * refH)
  } else {
    y = Math.round(offsetY + rect.y * refH)
  }

  return { x, y, width, height }
}

/**
 * Converts a 16:9-calibrated NormRect to CSS percentage coordinates [0..100]
 * for OverlayWindow rendering on any aspect ratio.
 */
export function normToOverlayPct(
  rect: NormRect,
  containerWidth: number,
  containerHeight: number
): { leftPct: number; topPct: number; widthPct: number; heightPct: number } {
  if (containerWidth <= 0 || containerHeight <= 0) {
    return {
      leftPct: rect.x * 100,
      topPct: rect.y * 100,
      widthPct: rect.w * 100,
      heightPct: rect.h * 100
    }
  }
  const px = normToPixel(rect, containerWidth, containerHeight)
  return {
    leftPct: (px.x / containerWidth) * 100,
    topPct: (px.y / containerHeight) * 100,
    widthPct: (px.width / containerWidth) * 100,
    heightPct: (px.height / containerHeight) * 100
  }
}

export function pixelToNorm(
  rect: PixelRect,
  containerWidth: number,
  containerHeight: number
): NormRect {
  if (containerWidth <= 0 || containerHeight <= 0) {
    throw new Error('Container dimensions must be positive')
  }
  return {
    x: Number((rect.x / containerWidth).toFixed(5)),
    y: Number((rect.y / containerHeight).toFixed(5)),
    w: Number((rect.width / containerWidth).toFixed(5)),
    h: Number((rect.height / containerHeight).toFixed(5))
  }
}

export function clampCropRect(
  crop: PixelRect,
  imageWidth: number,
  imageHeight: number
): PixelRect | null {
  const x1 = Math.max(0, Math.min(imageWidth, Math.round(crop.x)))
  const y1 = Math.max(0, Math.min(imageHeight, Math.round(crop.y)))
  const x2 = Math.max(0, Math.min(imageWidth, Math.round(crop.x + crop.width)))
  const y2 = Math.max(0, Math.min(imageHeight, Math.round(crop.y + crop.height)))
  const width = x2 - x1
  const height = y2 - y1
  if (width <= 0 || height <= 0) return null
  return { x: x1, y: y1, width, height }
}

export function validateRoiConfig(cfg: RoiConfig): string[] {
  const errors: string[] = []
  if (cfg.baseResolution.width <= 0 || cfg.baseResolution.height <= 0) {
    errors.push('baseResolution must have positive width and height')
  }
  for (const [key, r] of Object.entries(cfg.regions)) {
    if (r.x < 0 || r.x > 1 || r.y < 0 || r.y > 1) {
      errors.push(`Region "${key}" origin out of [0, 1]`)
    }
    if (r.w <= 0 || r.w > 1 || r.h <= 0 || r.h > 1) {
      errors.push(`Region "${key}" size out of (0, 1]`)
    }
    if (r.x + r.w > 1.001 || r.y + r.h > 1.001) {
      errors.push(`Region "${key}" exceeds normalized bounds`)
    }
  }
  return errors
}
