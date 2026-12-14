import type { NormRect, PixelRect, RoiConfig } from './types'

export function normToPixel(
  rect: NormRect,
  containerWidth: number,
  containerHeight: number
): PixelRect {
  const x = Math.round(rect.x * containerWidth)
  const y = Math.round(rect.y * containerHeight)
  const width = Math.max(1, Math.round(rect.w * containerWidth))
  const height = Math.max(1, Math.round(rect.h * containerHeight))
  return { x, y, width, height }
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
