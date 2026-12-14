import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { desktopCapturer, nativeImage, screen } from 'electron'
import { Monitor, Window } from 'node-screenshots'
import { analyzePixelBuffer } from '../shared/frame-analysis'
import { clampCropRect } from '../shared/geometry'
import type {
  CaptureEngine,
  CaptureResult,
  CaptureTag,
  TargetWindowState
} from '../shared/types'

function formatTimestamp(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_` +
    `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  )
}

function makePreviewDataUrl(pngBuffer: Buffer): string {
  try {
    const img = nativeImage.createFromBuffer(pngBuffer)
    const resized = img.resize({ width: 340, quality: 'good' })
    return resized.toDataURL()
  } catch {
    return ''
  }
}

export class CaptureService {
  private capturesDir: string

  constructor(capturesDir: string) {
    this.capturesDir = capturesDir
  }

  getCapturesDir(): string {
    return this.capturesDir
  }

  private savePng(pngBuffer: Buffer, engine: CaptureEngine, tag: CaptureTag, ts: string): string {
    mkdirSync(this.capturesDir, { recursive: true })
    const filePath = join(this.capturesDir, `${ts}_${tag}_${engine}.png`)
    writeFileSync(filePath, pngBuffer)
    return filePath
  }

  async capture(
    engine: CaptureEngine,
    target: TargetWindowState,
    tag: CaptureTag = 'verify',
    saveToDisk = true
  ): Promise<CaptureResult> {
    const ts = formatTimestamp()
    const t0 = performance.now()

    try {
      switch (engine) {
        case 'wgc-window':
          return await this.captureWgcWindow(target, tag, ts, t0, saveToDisk)
        case 'wgc-screen':
          return await this.captureWgcScreen(target, tag, ts, t0, saveToDisk)
        case 'native-window':
          return await this.captureNativeWindow(target, tag, ts, t0, saveToDisk)
        case 'native-monitor':
          return await this.captureNativeMonitor(target, tag, ts, t0, saveToDisk)
      }
    } catch (err) {
      return {
        ok: false,
        engine,
        tag,
        timestamp: ts,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }

  private async captureWgcWindow(
    target: TargetWindowState,
    tag: CaptureTag,
    ts: string,
    t0: number,
    saveToDisk: boolean
  ): Promise<CaptureResult> {
    if (!target.attached || !target.hwnd) {
      return {
        ok: false,
        engine: 'wgc-window',
        tag,
        timestamp: ts,
        error: `未检测到目标窗口 (${target.processFilter})`
      }
    }

    const reqW = Math.max(1280, target.physicalBounds.width || 2560)
    const reqH = Math.max(720, target.physicalBounds.height || 1440)
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: reqW, height: reqH },
      fetchWindowIcons: false
    })

    const hwndToken = `window:${target.hwnd}:`
    const source =
      sources.find((s) => s.id.startsWith(hwndToken)) ??
      sources.find(
        (s) =>
          target.title &&
          s.name.toLowerCase().includes(target.title.toLowerCase())
      )

    if (!source) {
      return {
        ok: false,
        engine: 'wgc-window',
        tag,
        timestamp: ts,
        error: `desktopCapturer 未找到窗口源 (hwnd=${target.hwnd}, title=${target.title})`
      }
    }

    const img = source.thumbnail
    const size = img.getSize()
    if (size.width === 0 || size.height === 0) {
      return {
        ok: false,
        engine: 'wgc-window',
        tag,
        timestamp: ts,
        error: 'WGC 返回空缩略图 (0x0)，窗口可能被最小化或拒绝捕获'
      }
    }

    const bitmap = img.toBitmap()
    const latencyMs = performance.now() - t0
    const diagnostics = analyzePixelBuffer(
      bitmap,
      size.width,
      size.height,
      'bgra',
      latencyMs
    )

    const png = img.toPNG()
    const savedPath = saveToDisk ? this.savePng(png, 'wgc-window', tag, ts) : undefined
    return {
      ok: true,
      engine: 'wgc-window',
      tag,
      timestamp: ts,
      savedPath,
      previewDataUrl: makePreviewDataUrl(png),
      diagnostics
    }
  }

  private async captureWgcScreen(
    target: TargetWindowState,
    tag: CaptureTag,
    ts: string,
    t0: number,
    saveToDisk: boolean
  ): Promise<CaptureResult> {
    const display = target.attached
      ? screen.getDisplayMatching(
          screen.screenToDipRect(null, target.physicalBounds)
        )
      : screen.getPrimaryDisplay()

    const physW = Math.round(display.size.width * display.scaleFactor)
    const physH = Math.round(display.size.height * display.scaleFactor)

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: physW, height: physH },
      fetchWindowIcons: false
    })

    const source =
      sources.find((s) => s.display_id === String(display.id)) ?? sources[0]

    if (!source) {
      return {
        ok: false,
        engine: 'wgc-screen',
        tag,
        timestamp: ts,
        error: 'desktopCapturer 未找到屏幕源'
      }
    }

    let img = source.thumbnail
    const size = img.getSize()
    if (size.width === 0 || size.height === 0) {
      return {
        ok: false,
        engine: 'wgc-screen',
        tag,
        timestamp: ts,
        error: 'WGC 屏幕捕获返回空图 (0x0)'
      }
    }

    // Crop to target window if attached and smaller than full screen
    if (target.attached && !target.isMinimized) {
      const dispPhysX = Math.round(display.bounds.x * display.scaleFactor)
      const dispPhysY = Math.round(display.bounds.y * display.scaleFactor)
      const crop = clampCropRect(
        {
          x: target.physicalBounds.x - dispPhysX,
          y: target.physicalBounds.y - dispPhysY,
          width: target.physicalBounds.width,
          height: target.physicalBounds.height
        },
        size.width,
        size.height
      )
      if (crop && (crop.width < size.width || crop.height < size.height)) {
        img = img.crop(crop)
      }
    }

    const finalSize = img.getSize()
    const bitmap = img.toBitmap()
    const latencyMs = performance.now() - t0
    const diagnostics = analyzePixelBuffer(
      bitmap,
      finalSize.width,
      finalSize.height,
      'bgra',
      latencyMs
    )

    const png = img.toPNG()
    const savedPath = saveToDisk ? this.savePng(png, 'wgc-screen', tag, ts) : undefined
    return {
      ok: true,
      engine: 'wgc-screen',
      tag,
      timestamp: ts,
      savedPath,
      previewDataUrl: makePreviewDataUrl(png),
      diagnostics
    }
  }

  private async captureNativeWindow(
    target: TargetWindowState,
    tag: CaptureTag,
    ts: string,
    t0: number,
    saveToDisk: boolean
  ): Promise<CaptureResult> {
    if (!target.attached || !target.hwnd) {
      return {
        ok: false,
        engine: 'native-window',
        tag,
        timestamp: ts,
        error: `未检测到目标窗口 (${target.processFilter})`
      }
    }

    const win = Window.all().find((w) => w.id() === target.hwnd)
    if (!win) {
      return {
        ok: false,
        engine: 'native-window',
        tag,
        timestamp: ts,
        error: `node-screenshots 未找到句柄 hwnd=${target.hwnd}`
      }
    }

    const image = await win.captureImage()
    const raw = await image.toRaw()
    const latencyMs = performance.now() - t0
    const diagnostics = analyzePixelBuffer(
      raw,
      image.width,
      image.height,
      'rgba',
      latencyMs
    )

    const png = await image.toPng()
    const savedPath = saveToDisk ? this.savePng(png, 'native-window', tag, ts) : undefined
    return {
      ok: true,
      engine: 'native-window',
      tag,
      timestamp: ts,
      savedPath,
      previewDataUrl: makePreviewDataUrl(png),
      diagnostics
    }
  }

  private async captureNativeMonitor(
    target: TargetWindowState,
    tag: CaptureTag,
    ts: string,
    t0: number,
    saveToDisk: boolean
  ): Promise<CaptureResult> {
    let monitor: Monitor | null = null
    if (target.attached && !target.isMinimized) {
      const cx = target.physicalBounds.x + Math.round(target.physicalBounds.width / 2)
      const cy = target.physicalBounds.y + Math.round(target.physicalBounds.height / 2)
      monitor = Monitor.fromPoint(cx, cy)
    }
    if (!monitor) {
      const all = Monitor.all()
      monitor = all.find((m) => m.isPrimary()) ?? all[0] ?? null
    }
    if (!monitor) {
      return {
        ok: false,
        engine: 'native-monitor',
        tag,
        timestamp: ts,
        error: '未找到可用显示器'
      }
    }

    let image = await monitor.captureImage()
    if (target.attached && !target.isMinimized) {
      const crop = clampCropRect(
        {
          x: target.physicalBounds.x - monitor.x(),
          y: target.physicalBounds.y - monitor.y(),
          width: target.physicalBounds.width,
          height: target.physicalBounds.height
        },
        image.width,
        image.height
      )
      if (crop && (crop.width < image.width || crop.height < image.height)) {
        image = await image.crop(crop.x, crop.y, crop.width, crop.height)
      }
    }

    const raw = await image.toRaw()
    const latencyMs = performance.now() - t0
    const diagnostics = analyzePixelBuffer(
      raw,
      image.width,
      image.height,
      'rgba',
      latencyMs
    )

    const png = await image.toPng()
    const savedPath = saveToDisk
      ? this.savePng(png, 'native-monitor', tag, ts)
      : undefined
    return {
      ok: true,
      engine: 'native-monitor',
      tag,
      timestamp: ts,
      savedPath,
      previewDataUrl: makePreviewDataUrl(png),
      diagnostics
    }
  }
}
