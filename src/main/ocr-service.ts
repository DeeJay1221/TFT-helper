import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import type { OcrBoxLine } from '../core/vision/ocr-parsers'
import { clampCropRect, normToPixel } from '../shared/geometry'
import type { NormRect } from '../shared/types'
import { SharpImageFrame, type FrameAccessor } from './frame-accessor'

interface OcrLineResult {
  text?: string
  mean?: number
  box?: Array<[number, number]>
}

interface OcrInstance {
  detect(imagePath: string): Promise<OcrLineResult[] | { texts?: OcrLineResult[] }>
}

export class OcrService {
  private instance: OcrInstance | null = null
  private initPromise: Promise<OcrInstance> | null = null
  private seq = 0
  private tempDir: string
  private logger?: (msg: string) => void

  constructor(logger?: (msg: string) => void, tempDir?: string) {
    this.logger = logger
    this.tempDir = tempDir || tmpdir()
  }

  isReady(): boolean {
    return this.instance !== null
  }

  async ensureInitialized(): Promise<OcrInstance> {
    if (this.instance) return this.instance
    if (!this.initPromise) {
      const t0 = Date.now()
      this.initPromise = (async () => {
        const mod = await import('@gutenye/ocr-node')
        const OcrCtor = mod.default
        // Cap ONNX thread pool to 2 threads so it never starves the game's UE D3D12 render thread
        const created = (await OcrCtor.create({
          onnxOptions: {
            intraOpNumThreads: 2,
            interOpNumThreads: 1
          }
        })) as unknown as OcrInstance
        this.instance = created
        this.logger?.(`ONNX Chinese OCR initialized in ${Date.now() - t0}ms (threads=2)`)
        return created
      })().catch((err) => {
        this.initPromise = null
        throw err
      })
    }
    return this.initPromise
  }

  /**
   * Runs OCR directly on an already-cropped small PNG buffer (zero full-frame decode).
   * Automatically upscales tiny crops (height < 42px, e.g. on 1080p screens) by 1.5x for higher OCR accuracy.
   */
  async detectPngBufferWithBoxes(
    pngBuffer: Buffer,
    cropWidth: number,
    cropHeight: number
  ): Promise<OcrBoxLine[]> {
    const ocr = await this.ensureInitialized()
    mkdirSync(this.tempDir, { recursive: true })
    const tmpPath = join(this.tempDir, `tft_ocr_${process.pid}_${++this.seq}.png`)
    try {
      let effectiveW = cropWidth
      let effectiveH = cropHeight
      if (cropHeight > 0 && cropHeight < 42) {
        effectiveW = Math.round(cropWidth * 1.5)
        effectiveH = Math.round(cropHeight * 1.5)
        await sharp(pngBuffer)
          .resize(effectiveW, effectiveH, { kernel: sharp.kernel.lanczos3 })
          .png({ compressionLevel: 1 })
          .toFile(tmpPath)
      } else {
        writeFileSync(tmpPath, pngBuffer)
      }
      const raw = await ocr.detect(tmpPath)
      const list = Array.isArray(raw) ? raw : (raw?.texts ?? [])
      const out: OcrBoxLine[] = []
      for (const item of list) {
        const text = (typeof item === 'string' ? item : (item?.text ?? '')).trim()
        if (!text) continue
        const pts = typeof item === 'string' ? undefined : item?.box
        let relX = 0.5
        let relY = 0.5
        if (pts && pts.length > 0) {
          const xs = pts.map((p) => p[0])
          const ys = pts.map((p) => p[1])
          relX = (Math.min(...xs) + Math.max(...xs)) / 2 / Math.max(1, effectiveW)
          relY = (Math.min(...ys) + Math.max(...ys)) / 2 / Math.max(1, effectiveH)
        }
        out.push({
          text,
          mean: typeof item === 'string' ? 1 : Number(item?.mean ?? 1),
          relX,
          relY
        })
      }
      return out
    } finally {
      try {
        unlinkSync(tmpPath)
      } catch {
        // ignore cleanup error
      }
    }
  }

  async detectFrameRegionWithBoxes(
    frame: FrameAccessor,
    region: NormRect
  ): Promise<OcrBoxLine[]> {
    const cropped = await frame.cropPng(region)
    if (!cropped) return []
    return this.detectPngBufferWithBoxes(cropped.png, cropped.width, cropped.height)
  }

  async detectFrameRegion(frame: FrameAccessor, region: NormRect): Promise<string[]> {
    const boxed = await this.detectFrameRegionWithBoxes(frame, region)
    return boxed.map((b) => b.text)
  }

  /**
   * Backward-compatible helper for file paths / buffers (used in tests).
   */
  async detectRegion(
    source: string | Buffer,
    imgWidth: number,
    imgHeight: number,
    region: NormRect
  ): Promise<string[]> {
    return this.detectFrameRegion(new SharpImageFrame(source, imgWidth, imgHeight), region)
  }

  async detectRegionWithBoxes(
    source: string | Buffer,
    imgWidth: number,
    imgHeight: number,
    region: NormRect
  ): Promise<OcrBoxLine[]> {
    return this.detectFrameRegionWithBoxes(new SharpImageFrame(source, imgWidth, imgHeight), region)
  }

  async regionFingerprint(
    source: Buffer,
    imgWidth: number,
    imgHeight: number,
    region: NormRect
  ): Promise<string> {
    const px = clampCropRect(normToPixel(region, imgWidth, imgHeight), imgWidth, imgHeight)
    if (!px) return ''
    const { data } = await sharp(source)
      .extract({ left: px.x, top: px.y, width: px.width, height: px.height })
      .resize(16, 4, { fit: 'fill' })
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true })
    let sig = ''
    for (let i = 0; i < data.length; i++) {
      sig += (data[i] >> 4).toString(16)
    }
    return sig
  }
}
