import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Monitor, Window } from 'node-screenshots'
import { describe, expect, it } from 'vitest'
import { resolveProcessImage } from '../src/main/win32-process'
import { analyzePixelBuffer } from '../src/shared/frame-analysis'
import { clampCropRect, normToOverlayPct, normToPixel, pixelToNorm, validateRoiConfig } from '../src/shared/geometry'
import type { RoiConfig, UnlocksConfig } from '../src/shared/types'

const CONFIG_DIR = resolve(__dirname, '../config')

describe('M0 Config Validation', () => {
  it('validates roi-2560x1440.json coordinates', () => {
    const cfg = JSON.parse(
      readFileSync(resolve(CONFIG_DIR, 'roi-2560x1440.json'), 'utf-8')
    ) as RoiConfig
    expect(cfg.baseResolution).toEqual({ width: 2560, height: 1440 })
    expect(validateRoiConfig(cfg)).toEqual([])
    expect(Object.keys(cfg.regions)).toContain('augmentSlot1')
    expect(Object.keys(cfg.regions)).toContain('ensemblePlannerGrid')
  })

  it('validates unlocks-s19.json contains all 32 champions and Smeech solver rule', () => {
    const unlocks = JSON.parse(
      readFileSync(resolve(CONFIG_DIR, 'unlocks-s19.json'), 'utf-8')
    ) as UnlocksConfig
    expect(unlocks.champions).toHaveLength(32)
    const smeech = unlocks.champions.find((c) => c.name === '史密奇')
    expect(smeech).toBeDefined()
    expect(smeech?.solverEnabled).toBe(true)
    expect(smeech?.solverRule).toEqual({
      type: 'min_active_non_unique_traits',
      minLevel: 9,
      minTraits: 9,
      boardSizes: [7, 8, 9]
    })
  })

  it('validates tier-rules.json defaults to Platinum+ and percentile cutoffs', () => {
    const rules = JSON.parse(readFileSync(resolve(CONFIG_DIR, 'tier-rules.json'), 'utf-8'))
    expect(rules.dataFilter.ranks).toContain('PLATINUM')
    expect(rules.dataFilter.days).toBe(3)
    expect(rules.tiering.method).toBe('percentile')
    expect(rules.tiering.minSampleSize).toBe(500)
  })
})

describe('Geometry & Frame Diagnostics', () => {
  it('converts normalized and pixel coordinates accurately across 16:9, 21:9, and 16:10', () => {
    // 16:9 (2560x1440 & 1920x1080)
    const px = normToPixel({ x: 0.5, y: 0.25, w: 0.25, h: 0.5 }, 2560, 1440)
    expect(px).toEqual({ x: 1280, y: 360, width: 640, height: 720 })
    const norm = pixelToNorm(px, 2560, 1440)
    expect(norm).toEqual({ x: 0.5, y: 0.25, w: 0.25, h: 0.5 })

    const px1080 = normToPixel({ x: 0.5, y: 0.25, w: 0.25, h: 0.5, anchor: 'center' }, 1920, 1080)
    expect(px1080).toEqual({ x: 960, y: 270, width: 480, height: 540 })

    // 21:9 ultrawide (3440x1440): refW=2560, refH=1440, offsetX=440
    const center21 = normToPixel({ x: 0.5, y: 0.5, w: 0.1, h: 0.1, anchor: 'center' }, 3440, 1440)
    expect(center21).toEqual({ x: 1720, y: 720, width: 256, height: 144 })
    const left21 = normToPixel({ x: 0.01, y: 0.25, w: 0.02, h: 0.5, anchor: 'left-center' }, 3440, 1440)
    expect(left21).toEqual({ x: 26, y: 360, width: 51, height: 720 })

    // 16:10 laptop (2560x1600): refW=2560, refH=1440, offsetY=80
    const top1610 = normToPixel({ x: 0.4, y: 0.01, w: 0.05, h: 0.03, anchor: 'top-center' }, 2560, 1600)
    expect(top1610.y).toBe(14) // pinned to top edge
    const bottom1610 = normToPixel({ x: 0.5, y: 0.9, w: 0.2, h: 0.05, anchor: 'bottom-center' }, 2560, 1600)
    expect(bottom1610.y).toBe(1456) // 1600 - 0.1 * 1440 = 1456, pinned to bottom edge
    const center1610 = normToPixel({ x: 0.5, y: 0.5, w: 0.1, h: 0.1, anchor: 'center' }, 2560, 1600)
    expect(center1610.y).toBe(800) // centered vertically

    const pct = normToOverlayPct({ x: 0.5, y: 0.5, w: 0.1, h: 0.1, anchor: 'center' }, 3440, 1440)
    expect(pct.leftPct).toBeCloseTo(50, 1)
  })

  it('clamps crop rect within image dimensions', () => {
    expect(clampCropRect({ x: -10, y: 20, width: 100, height: 50 }, 80, 60)).toEqual({
      x: 0,
      y: 20,
      width: 80,
      height: 40
    })
    expect(clampCropRect({ x: 100, y: 100, width: 20, height: 20 }, 80, 60)).toBeNull()
  })

  it('detects pure-black frame vs valid bright frame', () => {
    const w = 64
    const h = 64
    const black = new Uint8Array(w * h * 4)
    const diagBlack = analyzePixelBuffer(black, w, h, 'rgba', 12, 4)
    expect(diagBlack.isLikelyBlack).toBe(true)
    expect(diagBlack.meanLuminance).toBe(0)

    const bright = new Uint8Array(w * h * 4)
    for (let i = 0; i < bright.length; i += 4) {
      bright[i] = 120 // R or B
      bright[i + 1] = 180 // G
      bright[i + 2] = 60 // B or R
      bright[i + 3] = 255
    }
    const diagBright = analyzePixelBuffer(bright, w, h, 'bgra', 9, 4)
    expect(diagBright.isLikelyBlack).toBe(false)
    expect(diagBright.nonBlackRatio).toBe(1)
    expect(diagBright.meanLuminance).toBeGreaterThan(100)
  })
})

describe('Windows Native Integrations', () => {
  it('resolves current process executable path via koffi Win32 API', () => {
    const info = resolveProcessImage(process.pid)
    expect(info.processName.toLowerCase()).toMatch(/node\.exe|electron\.exe/)
    expect(info.exePath.length).toBeGreaterThan(5)
  })

  it('enumerates monitors and windows via node-screenshots', () => {
    const monitors = Monitor.all()
    expect(monitors.length).toBeGreaterThan(0)
    const primary = monitors.find((m) => m.isPrimary()) ?? monitors[0]
    expect(primary.width()).toBeGreaterThan(0)
    expect(primary.height()).toBeGreaterThan(0)
    expect(Array.isArray(Window.all())).toBe(true)
  })
})
