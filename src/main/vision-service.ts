import { Monitor } from 'node-screenshots'
import { ShopPurchaseTracker } from '../core/state/shop-tracker'
import { evaluateChoiceTexts } from '../core/vision/choice-evaluator'
import { buildChampionLexicon, matchAgainstLexicon } from '../core/vision/fuzzy-matcher'
import {
  isChoiceScreenHeader,
  parseArmoryOptionLabels,
  parseEnsembleChampions,
  parsePlayerGold,
  parsePlayerLevel,
  parseStageRound,
  parseTraitRowsWithBoxes
} from '../core/vision/ocr-parsers'
import type { DataSnapshot } from '../shared/data-types'
import { clampCropRect, computeReferenceCanvas } from '../shared/geometry'
import type { NormRect, RoiConfig, TargetWindowState } from '../shared/types'
import type {
  ActiveChoiceOverlay,
  ChoiceKind,
  DetectedTraitStatus
} from '../shared/vision-types'
import {
  computeRawRgbaFingerprint,
  isFingerprintSimilar,
  NativeImageFrame,
  passesHeaderPreGate,
  SharpImageFrame,
  type FrameAccessor
} from './frame-accessor'
import { ITEM_BENCH_STRIP_NORM, ItemIconMatcher } from './item-icon-matcher'
import { OcrService } from './ocr-service'

export interface PrepScanUpdate {
  stage?: number
  stageLabel?: string
  level?: number
  gold?: number | null
  benchItemIds?: string[]
  detectedTraits?: DetectedTraitStatus[]
  shopUnitIds?: Array<string | null>
  purchasedUnitIds?: string[]
}

export interface VisionServiceDeps {
  ocr: OcrService
  itemMatcher: ItemIconMatcher
  roiConfig: RoiConfig
  getTargetState: () => TargetWindowState
  getSnapshot: () => DataSnapshot | null
  getTargetCompId: () => string | null
  onChoiceOverlay: (overlay: ActiveChoiceOverlay | null) => void
  onEnsembleDetected: (unitIds: string[], names: string[]) => void
  onPrepScanUpdate: (update: PrepScanUpdate) => void
  onToast: (msg: string) => void
  logger?: (msg: string) => void
}

const POLL_INTERVAL_MS = 950

const TRAIT_HEX_STRIP_NORM: NormRect = {
  x: 0.036,
  y: 0.24,
  w: 0.017,
  h: 0.4456, // 8 * 0.0512 pitch + 0.036 icon height
  anchor: 'left-center'
}

const TRAIT_PANEL_NORM: NormRect = {
  x: 0.033,
  y: 0.232,
  w: 0.088,
  h: 0.49,
  anchor: 'left-center'
}

const SHOP_STRIP_NORM: NormRect = {
  x: 0.281,
  y: 0.958,
  w: 0.531,
  h: 0.034,
  anchor: 'bottom-center'
}

/**
 * Zero-PNG hex-icon brightness/chroma detector on raw RGBA strip (<0.5ms!).
 */
export async function detectTraitRowIconActiveFlagsFromFrame(
  frame: FrameAccessor
): Promise<boolean[]> {
  const raw = await frame.cropRawRgba(TRAIT_HEX_STRIP_NORM)
  if (!raw) return new Array(9).fill(false)

  const { refH } = computeReferenceCanvas(frame.width, frame.height)
  const iconH = Math.max(8, Math.round(0.036 * refH))
  const pitchH = Math.round(0.0512 * refH)
  const flags: boolean[] = []

  for (let i = 0; i < 9; i++) {
    const top = i * pitchH
    if (top + iconH > raw.height) {
      flags.push(false)
      continue
    }
    let sumR = 0
    let sumG = 0
    let sumB = 0
    let cnt = 0
    for (let y = top; y < top + iconH; y += 2) {
      const rowOff = y * raw.width * 4
      for (let x = 0; x < raw.width; x += 2) {
        const idx = rowOff + x * 4
        sumR += raw.data[idx]
        sumG += raw.data[idx + 1]
        sumB += raw.data[idx + 2]
        cnt++
      }
    }
    if (cnt === 0) {
      flags.push(false)
      continue
    }
    const r = sumR / cnt
    const g = sumG / cnt
    const b = sumB / cnt
    const lum = (r + g + b) / 3
    const chroma = Math.max(r, g, b) - Math.min(r, g, b)
    flags.push(lum >= 55 && chroma >= 20)
  }

  return flags
}

export async function scanTraitPanelFromFrame(
  ocr: OcrService,
  frame: FrameAccessor,
  snapshot: DataSnapshot
): Promise<DetectedTraitStatus[]> {
  const [iconFlags, boxes] = await Promise.all([
    detectTraitRowIconActiveFlagsFromFrame(frame),
    ocr.detectFrameRegionWithBoxes(frame, TRAIT_PANEL_NORM)
  ])
  return parseTraitRowsWithBoxes(boxes, iconFlags, snapshot)
}

export async function scanTraitPanelFromImage(
  ocr: OcrService,
  source: string | Buffer,
  imgWidth: number,
  imgHeight: number,
  snapshot: DataSnapshot
): Promise<DetectedTraitStatus[]> {
  return scanTraitPanelFromFrame(ocr, new SharpImageFrame(source, imgWidth, imgHeight), snapshot)
}

export async function scanShopSlotsFromFrame(
  ocr: OcrService,
  frame: FrameAccessor,
  snapshot: DataSnapshot
): Promise<Array<string | null>> {
  const lexicon = buildChampionLexicon(snapshot)
  const slots: Array<string | null> = [null, null, null, null, null]

  for (let i = 0; i < 5; i++) {
    const slotRegion: NormRect = {
      x: 0.281 + 0.004 + i * 0.1062,
      y: 0.958,
      w: 0.072,
      h: 0.034,
      anchor: 'bottom-center'
    }
    const raw = await frame.cropRawRgba(slotRegion)
    if (!raw) continue

    // Fast 0.1ms empty/bought slot skip on raw RGBA
    let sum = 0
    let sqSum = 0
    let cnt = 0
    for (let p = 0; p < raw.width * raw.height; p += 4) {
      const idx = p * 4
      const avg = (raw.data[idx] + raw.data[idx + 1] + raw.data[idx + 2]) / 3
      sum += avg
      sqSum += avg * avg
      cnt++
    }
    const mean = cnt > 0 ? sum / cnt : 0
    const stdev = cnt > 0 ? Math.sqrt(Math.max(0, sqSum / cnt - mean * mean)) : 0
    if (mean < 16 || stdev < 16) {
      slots[i] = null
      continue
    }

    const texts = await ocr.detectFrameRegion(frame, slotRegion)
    const rawName = texts.join('').trim()
    if (!rawName) continue
    const match = matchAgainstLexicon(rawName, lexicon, 0.72)
    if (match) slots[i] = match.id
  }

  return slots
}

export async function scanShopSlotsFromImage(
  ocr: OcrService,
  source: string | Buffer,
  imgWidth: number,
  imgHeight: number,
  snapshot: DataSnapshot
): Promise<Array<string | null>> {
  return scanShopSlotsFromFrame(ocr, new SharpImageFrame(source, imgWidth, imgHeight), snapshot)
}

export class VisionService {
  private deps: VisionServiceDeps
  private shopTracker = new ShopPurchaseTracker()
  private enabled = true
  private timer: NodeJS.Timeout | null = null
  private busy = false
  private tickCount = 0

  private autoShowingKind: ChoiceKind | null = null
  private lastChoiceFp: Uint8Array | null = null
  private lastTargetCompUsed: string | null = null
  private missedArmoryHeaderTicks = 0
  private lastStageLabel = '2-1'

  // 1ms pixel-fingerprint gates (skip redundant OCR/matching when pixels haven't changed!)
  private lastNegAugHdrFp: Uint8Array | null = null
  private lastNegArmoryHdrFp: Uint8Array | null = null
  private lastShopStripFp: Uint8Array | null = null
  private lastItemBenchFp: Uint8Array | null = null
  private lastTraitPanelFp: Uint8Array | null = null
  private lastStageHudFp: Uint8Array | null = null
  private lastLevelHudFp: Uint8Array | null = null

  constructor(deps: VisionServiceDeps) {
    this.deps = deps
  }

  isEnabled(): boolean {
    return this.enabled
  }

  resetMatchState(): void {
    this.shopTracker.reset()
    this.autoShowingKind = null
    this.lastChoiceFp = null
    this.missedArmoryHeaderTicks = 0
    this.lastNegAugHdrFp = null
    this.lastNegArmoryHdrFp = null
    this.lastShopStripFp = null
    this.lastItemBenchFp = null
    this.lastTraitPanelFp = null
    this.lastStageHudFp = null
    this.lastLevelHudFp = null
  }

  setEnabled(next: boolean): void {
    this.enabled = next
    if (!next && this.autoShowingKind) {
      this.autoShowingKind = null
      this.lastChoiceFp = null
      this.missedArmoryHeaderTicks = 0
      this.deps.onChoiceOverlay(null)
    }
  }

  start(): void {
    if (this.timer) return
    void this.deps.ocr.ensureInitialized().catch((err) => {
      this.deps.logger?.(`OCR warmup failed: ${err instanceof Error ? err.message : String(err)}`)
    })
    this.timer = setInterval(() => {
      void this.tick()
    }, POLL_INTERVAL_MS)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  /**
   * Captures monitor directly into native Rust Image (ZERO 2560x1440 PNG encode!).
   */
  private async captureCurrentFrame(): Promise<FrameAccessor | null> {
    const target = this.deps.getTargetState()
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
    if (!monitor) return null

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
        image = image.cropSync(crop.x, crop.y, crop.width, crop.height)
      }
    }

    return new NativeImageFrame(image)
  }

  private async checkHeaderWithPreGate(
    frame: FrameAccessor,
    kind: 'augment' | 'armory'
  ): Promise<boolean> {
    const region =
      kind === 'augment'
        ? this.deps.roiConfig.regions.choiceHeader
        : this.deps.roiConfig.regions.armoryHeader
    if (!region) return false

    const raw = await frame.cropRawRgba(region)
    if (!raw) return false

    // Fast 0.1ms pixel contrast gate — skips >99% of non-choice frames with ZERO OCR!
    if (!passesHeaderPreGate(raw.data, raw.width, raw.height, kind)) {
      if (kind === 'augment') this.lastNegAugHdrFp = null
      else this.lastNegArmoryHdrFp = null
      return false
    }

    // If a bright non-header region triggered pre-gate previously and hasn't changed, skip OCR
    const fp = computeRawRgbaFingerprint(raw.data, raw.width, raw.height, 16, 4)
    const lastNeg = kind === 'augment' ? this.lastNegAugHdrFp : this.lastNegArmoryHdrFp
    if (isFingerprintSimilar(fp, lastNeg, 0.03)) {
      return false
    }

    // If we are already displaying this exact choice kind, avoid re-OCRing the static "选择一个" header!
    if (this.autoShowingKind === kind) {
      return true
    }

    const texts = await this.deps.ocr.detectFrameRegion(frame, region)
    if (isChoiceScreenHeader(texts)) {
      if (kind === 'augment') this.lastNegAugHdrFp = null
      else this.lastNegArmoryHdrFp = null
      return true
    }

    if (kind === 'augment') this.lastNegAugHdrFp = fp
    else this.lastNegArmoryHdrFp = fp
    return false
  }

  private async tick(): Promise<void> {
    if (!this.enabled || this.busy || !this.deps.ocr.isReady()) return
    const target = this.deps.getTargetState()
    if (!target.attached || target.isMinimized || !target.isFocused) {
      return
    }
    const snap = this.deps.getSnapshot()
    if (!snap) return

    this.busy = true
    this.tickCount++
    try {
      const frame = await this.captureCurrentFrame()
      if (!frame) return

      // 1. Check Augment 3-choice popup (0.2ms pre-gated!)
      if (await this.checkHeaderWithPreGate(frame, 'augment')) {
        this.missedArmoryHeaderTicks = 0
        await this.handleAugmentScreenFrame(frame, snap)
        return
      }

      // 2. Check Armory bottom popup (0.2ms pre-gated!)
      if (await this.checkHeaderWithPreGate(frame, 'armory')) {
        this.missedArmoryHeaderTicks = 0
        await this.handleArmoryScreenFrame(frame, snap)
        return
      }

      // Tooltip hover resilience for active armory (pure raw RGBA fingerprint, 0 OCR)
      if (this.autoShowingKind === 'armory' && this.deps.roiConfig.regions.armoryTextBand) {
        const bandRaw = await frame.cropRawRgba(this.deps.roiConfig.regions.armoryTextBand)
        if (bandRaw) {
          const bandFp = computeRawRgbaFingerprint(bandRaw.data, bandRaw.width, bandRaw.height, 24, 4)
          if (isFingerprintSimilar(bandFp, this.lastChoiceFp, 0.04) && this.missedArmoryHeaderTicks < 4) {
            this.missedArmoryHeaderTicks++
            return
          }
        }
      }

      if (this.autoShowingKind !== null) {
        const prevKind = this.autoShowingKind
        this.autoShowingKind = null
        this.lastChoiceFp = null
        this.missedArmoryHeaderTicks = 0
        this.deps.onChoiceOverlay(null)
        this.deps.logger?.(`${prevKind} screen closed -> overlay badges hidden`)
      }

      // 3. M4 Prep Phase Perception — ALL fingerprint-gated (0ms/0 OCR when screen is unchanged!)
      if (this.tickCount % 2 === 0) {
        await this.syncShopAndGoldGated(frame, snap)
      }
      if (this.tickCount % 4 === 0) {
        await this.syncItemsAndTraitsGated(frame, snap)
      }
      if (this.tickCount % 6 === 0) {
        await this.syncStageAndLevelGated(frame)
      }
    } catch (err) {
      this.deps.logger?.(
        `vision tick err: ${err instanceof Error ? err.message : String(err)}`
      )
    } finally {
      this.busy = false
    }
  }

  private async handleAugmentScreenFrame(
    frame: FrameAccessor,
    snap: DataSnapshot
  ): Promise<void> {
    const regions = this.deps.roiConfig.regions
    const s1 = regions.augmentSlot1
    const s2 = regions.augmentSlot2
    const s3 = regions.augmentSlot3
    if (!s1 || !s2 || !s3) return

    const currentTarget = this.deps.getTargetCompId()
    const [r1, r2, r3] = await Promise.all([
      frame.cropRawRgba(s1),
      frame.cropRawRgba(s2),
      frame.cropRawRgba(s3)
    ])
    if (!r1 || !r2 || !r3) return

    const fp1 = computeRawRgbaFingerprint(r1.data, r1.width, r1.height, 16, 4)
    const fp2 = computeRawRgbaFingerprint(r2.data, r2.width, r2.height, 16, 4)
    const fp3 = computeRawRgbaFingerprint(r3.data, r3.width, r3.height, 16, 4)
    const combinedFp = new Uint8Array(fp1.length + fp2.length + fp3.length)
    combinedFp.set(fp1, 0)
    combinedFp.set(fp2, fp1.length)
    combinedFp.set(fp3, fp1.length + fp2.length)

    if (
      this.autoShowingKind === 'augment' &&
      isFingerprintSimilar(combinedFp, this.lastChoiceFp, 0.03) &&
      currentTarget === this.lastTargetCompUsed
    ) {
      return
    }

    const [stageTexts, t1, t2, t3] = await Promise.all([
      regions.stageRound ? this.deps.ocr.detectFrameRegion(frame, regions.stageRound) : Promise.resolve([]),
      this.deps.ocr.detectFrameRegion(frame, s1),
      this.deps.ocr.detectFrameRegion(frame, s2),
      this.deps.ocr.detectFrameRegion(frame, s3)
    ])

    const parsedStage = parseStageRound(stageTexts)
    if (parsedStage) {
      this.lastStageLabel = parsedStage.label
      this.deps.onPrepScanUpdate({ stage: parsedStage.stage, stageLabel: parsedStage.label })
    }

    const rawNames = [t1.join(''), t2.join(''), t3.join('')]
    if (rawNames.every((x) => !x)) return

    const evaluated = evaluateChoiceTexts(snap, 'augment', rawNames, this.lastStageLabel, currentTarget)
    this.autoShowingKind = 'augment'
    this.lastChoiceFp = combinedFp
    this.lastTargetCompUsed = currentTarget
    this.deps.onChoiceOverlay(evaluated)
    this.deps.logger?.(
      `auto-detected augments (${this.lastStageLabel}): ${evaluated.badges.map((b) => `${b.name}[${b.tier}]`).join(' | ')}`
    )
  }

  private async handleArmoryScreenFrame(
    frame: FrameAccessor,
    snap: DataSnapshot
  ): Promise<void> {
    const regions = this.deps.roiConfig.regions
    const band = regions.armoryTextBand
    if (!band) return

    const currentTarget = this.deps.getTargetCompId()
    const bandRaw = await frame.cropRawRgba(band)
    if (!bandRaw) return

    const bandFp = computeRawRgbaFingerprint(bandRaw.data, bandRaw.width, bandRaw.height, 24, 4)
    if (
      this.autoShowingKind === 'armory' &&
      isFingerprintSimilar(bandFp, this.lastChoiceFp, 0.03) &&
      currentTarget === this.lastTargetCompUsed
    ) {
      return
    }

    const [stageTexts, bandTexts] = await Promise.all([
      regions.stageRound ? this.deps.ocr.detectFrameRegion(frame, regions.stageRound) : Promise.resolve([]),
      this.deps.ocr.detectFrameRegion(frame, band)
    ])

    const parsedStage = parseStageRound(stageTexts)
    if (parsedStage) {
      this.lastStageLabel = parsedStage.label
      this.deps.onPrepScanUpdate({ stage: parsedStage.stage, stageLabel: parsedStage.label })
    }

    const labels = parseArmoryOptionLabels(bandTexts)
    if (labels.length < 2) return

    const evaluated = evaluateChoiceTexts(snap, 'armory', labels, this.lastStageLabel, currentTarget)
    if (evaluated.badges.filter((b) => b.entityId !== null).length < 2) return

    this.autoShowingKind = 'armory'
    this.lastChoiceFp = bandFp
    this.lastTargetCompUsed = currentTarget
    this.deps.onChoiceOverlay(evaluated)
    this.deps.logger?.(
      `auto-detected armory (${this.lastStageLabel}): ${evaluated.badges
        .map(
          (b) =>
            `${b.isBestPick ? '★' : ''}${b.name}[${b.tier}${b.avgPlacement ? '/' + b.avgPlacement : ''}${b.targetBadge ? ' ' + b.targetBadge : ''}]`
        )
        .join(' | ')}`
    )
  }

  private async syncShopAndGoldGated(frame: FrameAccessor, snap: DataSnapshot): Promise<void> {
    const rawShop = await frame.cropRawRgba(SHOP_STRIP_NORM)
    if (!rawShop) return
    const shopFp = computeRawRgbaFingerprint(rawShop.data, rawShop.width, rawShop.height, 32, 4)
    if (isFingerprintSimilar(shopFp, this.lastShopStripFp, 0.025)) {
      return
    }
    this.lastShopStripFp = shopFp

    const regions = this.deps.roiConfig.regions
    const [goldTexts, shopUnitIds] = await Promise.all([
      regions.playerGold ? this.deps.ocr.detectFrameRegion(frame, regions.playerGold) : Promise.resolve([]),
      scanShopSlotsFromFrame(this.deps.ocr, frame, snap)
    ])

    const gold = parsePlayerGold(goldTexts)
    if (gold === null && shopUnitIds.every((s) => s === null)) return

    const diff = this.shopTracker.update(shopUnitIds, gold, snap.champions)
    if (diff.purchasedUnitIds.length > 0) {
      const names = diff.purchasedUnitIds.map((id) => snap.champions[id]?.name ?? id)
      this.deps.logger?.(`shop purchase inferred: ${names.join(', ')} (gold=${gold})`)
    }
    this.deps.onPrepScanUpdate({
      gold,
      shopUnitIds,
      purchasedUnitIds: diff.purchasedUnitIds
    })
  }

  private async syncItemsAndTraitsGated(frame: FrameAccessor, snap: DataSnapshot): Promise<void> {
    const update: PrepScanUpdate = {}
    let hasUpdate = false

    // 1. Item Bench 10 slots (fingerprint gated -> <0.3ms when unchanged, <3ms when changed!)
    if (this.deps.itemMatcher.isReady()) {
      const rawBench = await frame.cropRawRgba(ITEM_BENCH_STRIP_NORM)
      if (rawBench) {
        const benchFp = computeRawRgbaFingerprint(rawBench.data, rawBench.width, rawBench.height, 6, 30)
        if (!isFingerprintSimilar(benchFp, this.lastItemBenchFp, 0.02)) {
          this.lastItemBenchFp = benchFp
          const { refH } = computeReferenceCanvas(frame.width, frame.height)
          const matches = this.deps.itemMatcher.scanItemBenchFromRawStrip(
            rawBench.data,
            rawBench.width,
            rawBench.height,
            refH
          )
          update.benchItemIds = matches.map((m) => m.itemId)
          hasUpdate = true
        }
      }
    }

    // 2. Left Trait Panel (fingerprint gated -> <0.3ms when unchanged!)
    const rawTraits = await frame.cropRawRgba(TRAIT_PANEL_NORM)
    if (rawTraits) {
      const traitFp = computeRawRgbaFingerprint(rawTraits.data, rawTraits.width, rawTraits.height, 10, 27)
      if (!isFingerprintSimilar(traitFp, this.lastTraitPanelFp, 0.03)) {
        this.lastTraitPanelFp = traitFp
        const detectedTraits = await scanTraitPanelFromFrame(this.deps.ocr, frame, snap)
        if (detectedTraits.length > 0) {
          update.detectedTraits = detectedTraits
          hasUpdate = true
        }
      }
    }

    if (hasUpdate) {
      this.deps.onPrepScanUpdate(update)
    }
  }

  private async syncStageAndLevelGated(frame: FrameAccessor): Promise<void> {
    const regions = this.deps.roiConfig.regions
    const update: PrepScanUpdate = {}
    let hasUpdate = false

    if (regions.stageRound) {
      const rawStage = await frame.cropRawRgba(regions.stageRound)
      if (rawStage) {
        const fp = computeRawRgbaFingerprint(rawStage.data, rawStage.width, rawStage.height, 10, 4)
        if (!isFingerprintSimilar(fp, this.lastStageHudFp, 0.04)) {
          this.lastStageHudFp = fp
          const parsed = parseStageRound(await this.deps.ocr.detectFrameRegion(frame, regions.stageRound))
          if (parsed) {
            this.lastStageLabel = parsed.label
            update.stage = parsed.stage
            update.stageLabel = parsed.label
            hasUpdate = true
          }
        }
      }
    }

    if (regions.playerLevel) {
      const rawLvl = await frame.cropRawRgba(regions.playerLevel)
      if (rawLvl) {
        const fp = computeRawRgbaFingerprint(rawLvl.data, rawLvl.width, rawLvl.height, 8, 4)
        if (!isFingerprintSimilar(fp, this.lastLevelHudFp, 0.04)) {
          this.lastLevelHudFp = fp
          const lvl = parsePlayerLevel(await this.deps.ocr.detectFrameRegion(frame, regions.playerLevel))
          if (lvl !== null) {
            update.level = lvl
            hasUpdate = true
          }
        }
      }
    }

    if (hasUpdate) {
      this.deps.onPrepScanUpdate(update)
    }
  }

  async scanPrepNow(): Promise<{ ok: boolean; items: number; traits: number; error?: string }> {
    const snap = this.deps.getSnapshot()
    if (!snap) return { ok: false, items: 0, traits: 0, error: '数据快照尚未加载' }

    try {
      await this.deps.ocr.ensureInitialized()
      const frame = await this.captureCurrentFrame()
      if (!frame) return { ok: false, items: 0, traits: 0, error: '截屏失败' }

      const regions = this.deps.roiConfig.regions
      const [stageTexts, levelTexts, goldTexts, itemMatches, detectedTraits, shopUnitIds] =
        await Promise.all([
          regions.stageRound ? this.deps.ocr.detectFrameRegion(frame, regions.stageRound) : Promise.resolve([]),
          regions.playerLevel ? this.deps.ocr.detectFrameRegion(frame, regions.playerLevel) : Promise.resolve([]),
          regions.playerGold ? this.deps.ocr.detectFrameRegion(frame, regions.playerGold) : Promise.resolve([]),
          this.deps.itemMatcher.isReady()
            ? this.deps.itemMatcher.scanItemBenchFromFrame(frame)
            : Promise.resolve([]),
          scanTraitPanelFromFrame(this.deps.ocr, frame, snap),
          scanShopSlotsFromFrame(this.deps.ocr, frame, snap)
        ])

      const parsedStage = parseStageRound(stageTexts)
      const parsedLevel = parsePlayerLevel(levelTexts)
      const gold = parsePlayerGold(goldTexts)
      const benchItemIds = itemMatches.map((m) => m.itemId)
      const activeNonUnique = detectedTraits.filter((t) => t.active && !t.isUnique).length

      this.deps.onPrepScanUpdate({
        stage: parsedStage?.stage,
        stageLabel: parsedStage?.label,
        level: parsedLevel ?? undefined,
        gold,
        benchItemIds,
        detectedTraits,
        shopUnitIds
      })
      this.deps.onToast(
        `扫描完成：装备栏 ${benchItemIds.length} 件 · 激活非单人羁绊 ${activeNonUnique}/9`
      )
      return { ok: true, items: benchItemIds.length, traits: detectedTraits.length }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.deps.onToast(`扫描失败：${msg}`)
      return { ok: false, items: 0, traits: 0, error: msg }
    }
  }

  async scanEnsembleFromScreen(): Promise<{
    ok: boolean
    unitIds: string[]
    names: string[]
    error?: string
  }> {
    const snap = this.deps.getSnapshot()
    if (!snap) {
      return { ok: false, unitIds: [], names: [], error: '数据快照尚未加载' }
    }
    const region = this.deps.roiConfig.regions.ensemblePlannerGrid
    if (!region) {
      return { ok: false, unitIds: [], names: [], error: '未配置合奏区域 ROI' }
    }

    try {
      this.deps.onToast('正在识别小队规划器「合奏」名单...')
      const frame = await this.captureCurrentFrame()
      if (!frame) {
        return { ok: false, unitIds: [], names: [], error: '截屏失败' }
      }
      const texts = await this.deps.ocr.detectFrameRegion(frame, region)
      const unitIds = parseEnsembleChampions(texts, snap)
      const names = unitIds.map((id) => snap.champions[id]?.name ?? id)

      if (unitIds.length === 0) {
        const msg = '未识别到合奏弈子（请先打开游戏内小队规划器并筛选「合奏」）'
        this.deps.onToast(msg)
        return { ok: false, unitIds: [], names: [], error: msg }
      }

      this.deps.onEnsembleDetected(unitIds, names)
      this.deps.onToast(`已自动识别本局合奏 (${unitIds.length}人)：${names.join('、')}`)
      this.deps.logger?.(`ensemble OCR ok (${unitIds.length}): ${names.join(', ')}`)
      return { ok: true, unitIds, names }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      this.deps.onToast(`合奏识别失败：${msg}`)
      return { ok: false, unitIds: [], names: [], error: msg }
    }
  }
}
