import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import type { DataSnapshot, ItemMeta } from '../shared/data-types'
import { computeReferenceCanvas } from '../shared/geometry'
import type { NormRect } from '../shared/types'
import { SharpImageFrame, type FrameAccessor } from './frame-accessor'

const TEMPLATE_SIZE = 24
const INNER_CROP_RATIO = 0.14 // trim outer 14% frame/border/stack-badge edges

export interface ItemIconTemplate {
  id: string
  name: string
  category: ItemMeta['category']
  vec: Float32Array // zero-mean unit-norm 24x24x3 RGB vector
}

export interface ItemSlotMatch {
  slotIndex: number
  itemId: string
  name: string
  category: ItemMeta['category']
  score: number
}

export type FetchBinaryLike = (
  url: string
) => Promise<{ ok: boolean; arrayBuffer(): Promise<ArrayBuffer> }>

export const ITEM_BENCH_STRIP_NORM: NormRect = {
  x: 0.00703,
  y: 0.2451,
  w: 0.01953,
  h: 0.48472, // 9 * 0.05 pitch + 0.03472 slot height
  anchor: 'left-center'
}

/**
 * Converts a raw 24x24 RGB buffer into a zero-mean unit-norm Float32Array
 * for fast ZNCC (Zero-mean Normalized Cross-Correlation) matching.
 */
export function buildCenteredRgbVector(rgb: Uint8Array): Float32Array {
  const n = rgb.length
  const out = new Float32Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) sum += rgb[i]
  const mean = sum / Math.max(1, n)

  let sqSum = 0
  for (let i = 0; i < n; i++) {
    const d = rgb[i] - mean
    out[i] = d
    sqSum += d * d
  }

  const norm = Math.sqrt(sqSum)
  if (norm > 1e-6) {
    const inv = 1 / norm
    for (let i = 0; i < n; i++) out[i] *= inv
  }
  return out
}

export function dotProduct(a: Float32Array, b: Float32Array): number {
  const n = Math.min(a.length, b.length)
  let s = 0
  for (let i = 0; i < n; i++) s += a[i] * b[i]
  return s
}

async function imageFileToTemplateVec(filePath: string): Promise<Float32Array> {
  const meta = await sharp(filePath).metadata()
  const w = meta.width ?? 64
  const h = meta.height ?? 64
  const padX = Math.max(1, Math.round(w * INNER_CROP_RATIO))
  const padY = Math.max(1, Math.round(h * INNER_CROP_RATIO))
  const cw = Math.max(4, w - padX * 2)
  const ch = Math.max(4, h - padY * 2)

  const { data } = await sharp(filePath)
    .extract({ left: padX, top: padY, width: cw, height: ch })
    .resize(TEMPLATE_SIZE, TEMPLATE_SIZE, { fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  return buildCenteredRgbVector(data)
}

/**
 * Pure-memory bilinear downsample of an RGBA sub-rect into a centered 24x24 RGB ZNCC vector.
 * Zero sharp/libvips overhead per slot (<0.2ms per occupied slot!).
 */
function rawRgbaSlotToTemplateVec(
  stripRgba: Uint8Array,
  stripW: number,
  slotTop: number,
  slotW: number,
  slotH: number
): Float32Array {
  const padX = Math.max(1, Math.round(slotW * INNER_CROP_RATIO))
  const padY = Math.max(1, Math.round(slotH * INNER_CROP_RATIO))
  const cw = Math.max(4, slotW - padX * 2)
  const ch = Math.max(4, slotH - padY * 2)

  const rgb = new Uint8Array(TEMPLATE_SIZE * TEMPLATE_SIZE * 3)
  let outIdx = 0

  for (let ty = 0; ty < TEMPLATE_SIZE; ty++) {
    const sy = slotTop + padY + ((ty + 0.5) * ch) / TEMPLATE_SIZE - 0.5
    const y0 = Math.max(slotTop, Math.floor(sy))
    const y1 = Math.min(slotTop + slotH - 1, y0 + 1)
    const fy = Math.max(0, Math.min(1, sy - y0))

    for (let tx = 0; tx < TEMPLATE_SIZE; tx++) {
      const sx = padX + ((tx + 0.5) * cw) / TEMPLATE_SIZE - 0.5
      const x0 = Math.max(0, Math.floor(sx))
      const x1 = Math.min(slotW - 1, x0 + 1)
      const fx = Math.max(0, Math.min(1, sx - x0))

      const i00 = (y0 * stripW + x0) * 4
      const i10 = (y0 * stripW + x1) * 4
      const i01 = (y1 * stripW + x0) * 4
      const i11 = (y1 * stripW + x1) * 4

      const w00 = (1 - fx) * (1 - fy)
      const w10 = fx * (1 - fy)
      const w01 = (1 - fx) * fy
      const w11 = fx * fy

      rgb[outIdx++] = Math.round(
        stripRgba[i00] * w00 + stripRgba[i10] * w10 + stripRgba[i01] * w01 + stripRgba[i11] * w11
      )
      rgb[outIdx++] = Math.round(
        stripRgba[i00 + 1] * w00 +
          stripRgba[i10 + 1] * w10 +
          stripRgba[i01 + 1] * w01 +
          stripRgba[i11 + 1] * w11
      )
      rgb[outIdx++] = Math.round(
        stripRgba[i00 + 2] * w00 +
          stripRgba[i10 + 2] * w10 +
          stripRgba[i01 + 2] * w01 +
          stripRgba[i11 + 2] * w11
      )
    }
  }

  return buildCenteredRgbVector(rgb)
}

function computeSlotRgbaStats(
  stripRgba: Uint8Array,
  stripW: number,
  slotTop: number,
  slotW: number,
  slotH: number
): { mean: number; stdev: number } {
  let sum = 0
  let sqSum = 0
  let cnt = 0
  for (let y = slotTop; y < slotTop + slotH; y += 2) {
    const rowOff = y * stripW * 4
    for (let x = 0; x < slotW; x += 2) {
      const i = rowOff + x * 4
      const avg = (stripRgba[i] + stripRgba[i + 1] + stripRgba[i + 2]) / 3
      sum += avg
      sqSum += avg * avg
      cnt++
    }
  }
  if (cnt === 0) return { mean: 0, stdev: 0 }
  const mean = sum / cnt
  const variance = Math.max(0, sqSum / cnt - mean * mean)
  return { mean, stdev: Math.sqrt(variance) }
}

export class ItemIconMatcher {
  private iconsDir: string
  private templates: ItemIconTemplate[] = []
  private loadingPromise: Promise<void> | null = null
  private fetcher: FetchBinaryLike
  private logger?: (msg: string) => void

  constructor(
    iconsDir: string,
    fetcher: FetchBinaryLike = globalThis.fetch.bind(globalThis),
    logger?: (msg: string) => void
  ) {
    this.iconsDir = iconsDir
    this.fetcher = fetcher
    this.logger = logger
  }

  isReady(): boolean {
    return this.templates.length > 0
  }

  getTemplateCount(): number {
    return this.templates.length
  }

  async ensureTemplates(snapshot: DataSnapshot, allowNetwork: boolean): Promise<number> {
    if (this.templates.length > 0) return this.templates.length
    if (this.loadingPromise) {
      await this.loadingPromise
      return this.templates.length
    }

    this.loadingPromise = (async () => {
      mkdirSync(this.iconsDir, { recursive: true })

      const targetItems = Object.values(snapshot.items).filter(
        (it) =>
          it.category === 'component' ||
          it.category === 'completed' ||
          it.category === 'artifact' ||
          it.category === 'radiant' ||
          it.category === 'emblem'
      )

      if (allowNetwork) {
        const missing = targetItems.filter(
          (it) => it.iconUrl && !existsSync(join(this.iconsDir, `${it.id}.png`))
        )
        if (missing.length > 0) {
          this.logger?.(`downloading ${missing.length} item icon templates for offline M4 matcher...`)
          const batchSize = 8
          for (let i = 0; i < missing.length; i += batchSize) {
            const batch = missing.slice(i, i + batchSize)
            await Promise.all(
              batch.map(async (it) => {
                try {
                  const res = await this.fetcher(it.iconUrl)
                  if (!res.ok) return
                  const buf = Buffer.from(await res.arrayBuffer())
                  writeFileSync(join(this.iconsDir, `${it.id}.png`), buf)
                } catch {
                  // Skip unreachable icon
                }
              })
            )
          }
        }
      }

      const built: ItemIconTemplate[] = []
      for (const it of targetItems) {
        const fp = join(this.iconsDir, `${it.id}.png`)
        if (!existsSync(fp)) continue
        try {
          const vec = await imageFileToTemplateVec(fp)
          built.push({
            id: it.id,
            name: it.name,
            category: it.category,
            vec
          })
        } catch {
          // Skip corrupt icon
        }
      }
      this.templates = built
      this.logger?.(`ItemIconMatcher ready: ${built.length} offline templates`)
    })().finally(() => {
      this.loadingPromise = null
    })

    await this.loadingPromise
    return this.templates.length
  }

  /**
   * Zero-PNG-overhead bench scanner operating directly on raw RGBA strip (<3ms total!).
   */
  scanItemBenchFromRawStrip(
    stripRgba: Uint8Array,
    stripW: number,
    stripH: number,
    imgHeight: number,
    minScore = 0.78
  ): ItemSlotMatch[] {
    if (this.templates.length === 0) return []

    const slotH = Math.max(8, Math.round(0.03472 * imgHeight))
    const pitchH = Math.round(0.05 * imgHeight)
    const matches: ItemSlotMatch[] = []

    for (let slotIndex = 0; slotIndex < 10; slotIndex++) {
      const localTop = slotIndex * pitchH
      if (localTop + slotH > stripH) break

      const { mean, stdev } = computeSlotRgbaStats(stripRgba, stripW, localTop, stripW, slotH)
      if (mean < 20 || stdev < 18) continue

      const vec = rawRgbaSlotToTemplateVec(stripRgba, stripW, localTop, stripW, slotH)
      let best: ItemIconTemplate | null = null
      let bestScore = -1
      for (const tmpl of this.templates) {
        const s = dotProduct(vec, tmpl.vec)
        if (s > bestScore) {
          bestScore = s
          best = tmpl
        }
      }

      if (best && bestScore >= minScore) {
        matches.push({
          slotIndex,
          itemId: best.id,
          name: best.name,
          category: best.category,
          score: Number(bestScore.toFixed(3))
        })
      }
    }

    return matches
  }

  async scanItemBenchFromFrame(
    frame: FrameAccessor,
    minScore = 0.78
  ): Promise<ItemSlotMatch[]> {
    if (this.templates.length === 0) return []
    const raw = await frame.cropRawRgba(ITEM_BENCH_STRIP_NORM)
    if (!raw) return []
    const { refH } = computeReferenceCanvas(frame.width, frame.height)
    return this.scanItemBenchFromRawStrip(raw.data, raw.width, raw.height, refH, minScore)
  }

  async scanItemBench(
    source: string | Buffer,
    imgWidth: number,
    imgHeight: number,
    minScore = 0.78
  ): Promise<ItemSlotMatch[]> {
    return this.scanItemBenchFromFrame(new SharpImageFrame(source, imgWidth, imgHeight), minScore)
  }
}
