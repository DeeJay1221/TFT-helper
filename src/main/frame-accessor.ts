import type { Image as NativeImage } from 'node-screenshots'
import sharp from 'sharp'
import { clampCropRect, normToPixel } from '../shared/geometry'
import type { NormRect } from '../shared/types'

export interface RawRgbaCrop {
  data: Buffer
  width: number
  height: number
}

export interface PngCrop {
  png: Buffer
  width: number
  height: number
}

export interface FrameAccessor {
  readonly width: number
  readonly height: number
  cropRawRgba(region: NormRect): Promise<RawRgbaCrop | null>
  cropPng(region: NormRect): Promise<PngCrop | null>
}

/**
 * Zero-full-PNG wrapper around node-screenshots native Rust Image.
 * Crops tiny ROIs directly in native memory (<0.5ms), eliminating 2560x1440 PNG encode/decode.
 */
export class NativeImageFrame implements FrameAccessor {
  private image: NativeImage
  readonly width: number
  readonly height: number

  constructor(image: NativeImage) {
    this.image = image
    this.width = image.width
    this.height = image.height
  }

  async cropRawRgba(region: NormRect): Promise<RawRgbaCrop | null> {
    const px = clampCropRect(normToPixel(region, this.width, this.height), this.width, this.height)
    if (!px) return null
    const cropped = this.image.cropSync(px.x, px.y, px.width, px.height)
    const data = cropped.toRawSync()
    return { data, width: cropped.width, height: cropped.height }
  }

  async cropPng(region: NormRect): Promise<PngCrop | null> {
    const px = clampCropRect(normToPixel(region, this.width, this.height), this.width, this.height)
    if (!px) return null
    const cropped = this.image.cropSync(px.x, px.y, px.width, px.height)
    const png = cropped.toPngSync()
    return { png, width: cropped.width, height: cropped.height }
  }
}

/**
 * Sharp-backed FrameAccessor for file paths / PNG buffers (used in unit & regression tests).
 */
export class SharpImageFrame implements FrameAccessor {
  private source: string | Buffer
  readonly width: number
  readonly height: number

  constructor(source: string | Buffer, width: number, height: number) {
    this.source = source
    this.width = width
    this.height = height
  }

  async cropRawRgba(region: NormRect): Promise<RawRgbaCrop | null> {
    const px = clampCropRect(normToPixel(region, this.width, this.height), this.width, this.height)
    if (!px) return null
    const { data, info } = await sharp(this.source)
      .extract({ left: px.x, top: px.y, width: px.width, height: px.height })
      .ensureAlpha(1)
      .raw()
      .toBuffer({ resolveWithObject: true })
    return { data, width: info.width, height: info.height }
  }

  async cropPng(region: NormRect): Promise<PngCrop | null> {
    const px = clampCropRect(normToPixel(region, this.width, this.height), this.width, this.height)
    if (!px) return null
    const png = await sharp(this.source)
      .extract({ left: px.x, top: px.y, width: px.width, height: px.height })
      .png({ compressionLevel: 1 })
      .toBuffer()
    return { png, width: px.width, height: px.height }
  }
}

export interface HeaderContrastStats {
  whiteRatio: number
  darkRatio: number
  meanLum: number
}

/**
 * Pure <0.1ms pixel contrast check on raw RGBA header crops.
 */
export function analyzeHeaderContrast(
  rgba: Uint8Array,
  width: number,
  height: number
): HeaderContrastStats {
  const total = width * height
  if (total <= 0 || rgba.length < total * 4) {
    return { whiteRatio: 0, darkRatio: 0, meanLum: 0 }
  }

  let white = 0
  let dark = 0
  let lumSum = 0
  let sampled = 0
  const step = total > 8000 ? 2 : 1

  for (let p = 0; p < total; p += step) {
    const i = p * 4
    const r = rgba[i]
    const g = rgba[i + 1]
    const b = rgba[i + 2]
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
    lumSum += lum
    if (r >= 200 && g >= 200 && b >= 200) white++
    if (lum <= 75) dark++
    sampled++
  }

  return {
    whiteRatio: sampled > 0 ? white / sampled : 0,
    darkRatio: sampled > 0 ? dark / sampled : 0,
    meanLum: sampled > 0 ? lumSum / sampled : 0
  }
}

/**
 * Fast 0.1ms pre-gate before invoking ONNX OCR on Augment or Armory header regions.
 * Eliminates >99% of idle OCR calls when no choice popup is on screen.
 */
export function passesHeaderPreGate(
  rgba: Uint8Array,
  width: number,
  height: number,
  kind: 'augment' | 'armory'
): boolean {
  const st = analyzeHeaderContrast(rgba, width, height)
  if (kind === 'augment') {
    return st.whiteRatio >= 0.022 && st.darkRatio >= 0.22
  }
  return st.whiteRatio >= 0.015 && st.darkRatio >= 0.28
}

/**
 * Pure <0.1ms coarse grayscale fingerprint directly from raw RGBA bytes.
 * Returns a Uint8Array of quantized [0..15] cell brightness values.
 */
export function computeRawRgbaFingerprint(
  rgba: Uint8Array,
  width: number,
  height: number,
  gridW = 16,
  gridH = 4
): Uint8Array {
  const out = new Uint8Array(gridW * gridH)
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return out

  const cellW = width / gridW
  const cellH = height / gridH

  for (let gy = 0; gy < gridH; gy++) {
    const y0 = Math.floor(gy * cellH)
    const y1 = Math.max(y0 + 1, Math.min(height, Math.floor((gy + 1) * cellH)))
    const yStep = Math.max(1, Math.floor((y1 - y0) / 3))

    for (let gx = 0; gx < gridW; gx++) {
      const x0 = Math.floor(gx * cellW)
      const x1 = Math.max(x0 + 1, Math.min(width, Math.floor((gx + 1) * cellW)))
      const xStep = Math.max(1, Math.floor((x1 - x0) / 3))

      let sum = 0
      let cnt = 0
      for (let y = y0; y < y1; y += yStep) {
        const rowOff = y * width * 4
        for (let x = x0; x < x1; x += xStep) {
          const idx = rowOff + x * 4
          sum += 0.2126 * rgba[idx] + 0.7152 * rgba[idx + 1] + 0.0722 * rgba[idx + 2]
          cnt++
        }
      }
      out[gy * gridW + gx] = cnt > 0 ? Math.min(15, Math.floor(sum / cnt / 16)) : 0
    }
  }

  return out
}

/**
 * Returns true if two fingerprints are visually identical (tolerating <= 1 quantization jitter
 * on up to maxDiffRatio of cells to ignore subtle animated UI glow).
 */
export function isFingerprintSimilar(
  a: Uint8Array | null,
  b: Uint8Array | null,
  maxDiffRatio = 0.04
): boolean {
  if (!a || !b || a.length !== b.length || a.length === 0) return false
  let diffCells = 0
  for (let i = 0; i < a.length; i++) {
    if (Math.abs(a[i] - b[i]) > 1) diffCells++
  }
  return diffCells / a.length <= maxDiffRatio
}
