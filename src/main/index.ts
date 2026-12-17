import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  app,
  clipboard,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  shell,
  Tray
} from 'electron'
import { MetaTftAdapter } from '../core/data/metatft-adapter'
import { SnapshotStore } from '../core/data/snapshot-store'
import { buildTeamPlannerCode } from '../core/data/team-code'
import { recommendComps } from '../core/recommender/comp-recommender'
import { solveSmeechBoards } from '../core/solver/smeech-solver'
import { buildBoardConsistencyReport } from '../core/state/board-validator'
import { evaluateChoiceTexts } from '../core/vision/choice-evaluator'
import type { TraitOverridesConfig } from '../shared/data-types'
import type { MatchPlannerState } from '../shared/solver-types'
import type {
  ChoiceKind,
  DetectedTraitStatus,
  LivePerceptionState
} from '../shared/vision-types'
import {
  IPC_CHANNELS,
  type CaptureEngine,
  type CaptureResult,
  type CaptureTag,
  type RankPreset,
  type SidebarState
} from '../shared/types'
import { CaptureService } from './capture-service'
import {
  loadRoiConfig,
  loadTierRulesConfig,
  loadTraitOverridesConfig,
  loadUnlocksConfig,
  resolveCacheDir,
  resolveCapturesDir,
  resolveItemIconsDir,
  resolveLogFile,
  resolveOcrTempDir,
  resolvePortableRoot
} from './config-loader'
import { ItemIconMatcher } from './item-icon-matcher'
import { OcrService } from './ocr-service'
import { SnapshotManager } from './snapshot-manager'
import { VisionService } from './vision-service'
import { WindowManager } from './window-manager'
import { WindowTracker } from './window-tracker'

// Ensure standalone double-clicked EXE works cleanly under custom NTFS ACLs on non-C drives
app.commandLine.appendSwitch('no-sandbox')
if (app.isPackaged) {
  const portableUserData = resolve(resolvePortableRoot(), 'data', 'user-data')
  try {
    mkdirSync(portableUserData, { recursive: true })
    app.setPath('userData', portableUserData)
  } catch {
    // fallback to default userData
  }
}

const ALL_ENGINES: CaptureEngine[] = [
  'wgc-window',
  'wgc-screen',
  'native-window',
  'native-monitor'
]

let logFilePath = ''

function initLog(): void {
  try {
    logFilePath = resolveLogFile()
    writeFileSync(
      logFilePath,
      `[${new Date().toISOString()}] TFT Helper starting (pid=${process.pid}, packaged=${app.isPackaged})\n`
    )
  } catch {
    // ignore log errors
  }
}

function logInfo(msg: string): void {
  try {
    if (!logFilePath) logFilePath = resolveLogFile()
    appendFileSync(logFilePath, `[${new Date().toISOString()}] ${msg}\n`)
  } catch {
    // ignore
  }
}

function createTrayIcon(): Electron.NativeImage {
  const size = 16
  const buf = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const isBorder = x === 0 || y === 0 || x === size - 1 || y === size - 1
      const isTBar = y >= 3 && y <= 5 && x >= 3 && x <= 12
      const isTStem = y >= 6 && y <= 12 && x >= 7 && x <= 8
      if (isTBar || isTStem) {
        buf[idx] = 0x6e
        buf[idx + 1] = 0xaa
        buf[idx + 2] = 0xc8
        buf[idx + 3] = 0xff
      } else if (isBorder) {
        buf[idx] = 0x58
        buf[idx + 1] = 0x86
        buf[idx + 2] = 0xa0
        buf[idx + 3] = 0xff
      } else {
        buf[idx] = 0x1d
        buf[idx + 1] = 0x11
        buf[idx + 2] = 0x0b
        buf[idx + 3] = 0xff
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size })
}

let tracker: WindowTracker
let captureService: CaptureService
let windowManager: WindowManager
let snapshotManager: SnapshotManager
let ocrService: OcrService
let itemMatcher: ItemIconMatcher
let visionService: VisionService
let tray: Tray | null = null

let selectedTag: CaptureTag = 'augment'
let preferredEngine: CaptureEngine = 'native-monitor'
let lastCapture: CaptureResult | null = null
let benchmarkResults: CaptureResult[] = []
let unlocksCount = 0
let smeechRuleText = ''
let targetCompId: string | null = null
let cachedTraitOverrides: TraitOverridesConfig | null = null
let wasAttached = false
let recommendRefreshNonce = 0

function createDefaultPlannerState(): MatchPlannerState {
  return {
    ensembleUnitIds: [],
    ownedUnitIds: [],
    ownedItemIds: [],
    emblemTraitIds: [],
    playerLevel: 9,
    currentStage: 2,
    alpha: 0.5,
    includeAllUnlockables: false
  }
}

let plannerState: MatchPlannerState = createDefaultPlannerState()
let lastDetectedTraits: DetectedTraitStatus[] = []
let lastAutoBenchItems: string[] = []

function createDefaultLivePerception(): LivePerceptionState {
  return {
    stageLabel: null,
    playerLevel: null,
    playerGold: null,
    benchItemIds: [],
    shopUnitIds: [null, null, null, null, null],
    boardReport: null,
    itemTemplatesReady: false,
    lastPrepScanAt: null
  }
}

let livePerception: LivePerceptionState = createDefaultLivePerception()

function recomputeBoardReport(): void {
  const snap = snapshotManager?.getSnapshot()
  if (!snap || lastDetectedTraits.length === 0) {
    livePerception = {
      ...livePerception,
      boardReport: null,
      itemTemplatesReady: itemMatcher ? itemMatcher.isReady() : false
    }
    return
  }
  const report = buildBoardConsistencyReport(
    lastDetectedTraits,
    plannerState.ownedUnitIds,
    plannerState.ensembleUnitIds,
    plannerState.emblemTraitIds,
    snap
  )
  livePerception = {
    ...livePerception,
    boardReport: report,
    itemTemplatesReady: itemMatcher ? itemMatcher.isReady() : false
  }
}

function buildSidebarState(): SidebarState {
  return {
    expanded: windowManager.isExpanded(),
    keepOverlayInStandby: windowManager.getKeepOverlayInStandby(),
    showStatusPill: windowManager.getShowStatusPill(),
    showDemoBadges: windowManager.getShowDemoBadges(),
    showRoiDebug: windowManager.getShowRoiDebug(),
    allowExternalScreenshot: windowManager.getAllowExternalScreenshot(),
    targetProcessFilter: tracker.getProcessFilter(),
    selectedTag,
    preferredEngine,
    targetWindow: tracker.getState(),
    availableWindows: tracker.listVisibleWindows(),
    lastCapture,
    benchmarkResults,
    capturesDir: captureService.getCapturesDir(),
    unlocksCount,
    smeechRuleText,
    snapshotStatus: snapshotManager.getStatus(),
    rankPreset: snapshotManager.getRankPreset(),
    targetCompId,
    plannerState,
    activeChoice: windowManager.getActiveChoice(),
    recommendRefreshNonce,
    autoVisionEnabled: visionService ? visionService.isEnabled() : true,
    ocrReady: ocrService ? ocrService.isReady() : false,
    livePerception: {
      ...livePerception,
      itemTemplatesReady: itemMatcher ? itemMatcher.isReady() : false
    }
  }
}

function broadcastSidebarState(): void {
  windowManager.pushSidebarState(buildSidebarState())
}

async function runSingleCapture(
  engine: CaptureEngine,
  tag: CaptureTag,
  saveToDisk = true
): Promise<CaptureResult> {
  const target = tracker.pollNow()
  const result = await captureService.capture(engine, target, tag, saveToDisk)
  lastCapture = result
  if (result.ok && result.diagnostics) {
    const verdict = result.diagnostics.isLikelyBlack ? '疑似黑屏!' : '正常'
    logInfo(
      `capture ok engine=${engine} tag=${tag} ${result.diagnostics.width}x${result.diagnostics.height} ${result.diagnostics.latencyMs}ms lum=${result.diagnostics.meanLuminance} black=${result.diagnostics.isLikelyBlack}`
    )
    windowManager.showToast(
      `截图完成 [${engine}/${tag}] ${result.diagnostics.width}×${result.diagnostics.height} · ${result.diagnostics.latencyMs}ms · ${verdict}`
    )
  } else {
    logInfo(`capture fail engine=${engine} tag=${tag} err=${result.error ?? 'unknown'}`)
    windowManager.showToast(`截图失败 [${engine}]: ${result.error ?? '未知错误'}`)
  }
  broadcastSidebarState()
  return result
}

async function runShowcaseCapture(): Promise<CaptureResult> {
  const target = tracker.pollNow()
  windowManager.setContentProtectionEnabled(false)
  let result: CaptureResult
  try {
    // Allow Windows DWM ~160ms to composite Overlay + Sidebar into the screen buffer
    await new Promise((r) => setTimeout(r, 160))
    result = await captureService.capture('native-monitor', target, 'showcase', true)
  } finally {
    windowManager.setContentProtectionEnabled(!windowManager.getAllowExternalScreenshot())
  }
  lastCapture = result
  if (result.ok && result.diagnostics) {
    logInfo(
      `showcase capture ok ${result.diagnostics.width}x${result.diagnostics.height} saved=${result.savedPath}`
    )
    windowManager.showToast(
      `已保存演示截图（含插件界面与评级标签）· ${result.diagnostics.width}×${result.diagnostics.height}`
    )
  } else {
    windowManager.showToast(`演示截图失败：${result.error ?? '未知错误'}`)
  }
  broadcastSidebarState()
  return result
}

async function runBenchmarkAll(tag: CaptureTag): Promise<CaptureResult[]> {
  const results: CaptureResult[] = []
  for (const engine of ALL_ENGINES) {
    const target = tracker.pollNow()
    const res = await captureService.capture(engine, target, tag, true)
    results.push(res)
    lastCapture = res
  }
  benchmarkResults = results
  const okCount = results.filter((r) => r.ok && !r.diagnostics?.isLikelyBlack).length
  logInfo(`benchmark complete ok=${okCount}/4`)
  windowManager.showToast(`4 引擎全测完成：${okCount}/4 画面正常`)
  broadcastSidebarState()
  return results
}

function registerHotkeys(): void {
  const okAltQ = globalShortcut.register('Alt+Q', () => {
    windowManager.toggleSidebar()
  })
  const okDebug = globalShortcut.register('CommandOrControl+Shift+D', () => {
    windowManager.toggleRoiDebug()
  })
  const okSave = globalShortcut.register('CommandOrControl+Shift+S', () => {
    void runSingleCapture(preferredEngine, selectedTag, true)
  })
  const okEns = globalShortcut.register('CommandOrControl+Shift+E', () => {
    void visionService.scanEnsembleFromScreen()
  })
  const okRec = globalShortcut.register('CommandOrControl+Shift+R', () => {
    recommendRefreshNonce++
    windowManager.showToast('已刷新阵容推荐')
    broadcastSidebarState()
  })
  const okPromo = globalShortcut.register('CommandOrControl+Shift+P', () => {
    void runShowcaseCapture()
  })
  logInfo(
    `hotkeys registered: Alt+Q=${okAltQ} Ctrl+Shift+D=${okDebug} Ctrl+Shift+S=${okSave} Ctrl+Shift+E=${okEns} Ctrl+Shift+R=${okRec} Ctrl+Shift+P=${okPromo}`
  )
}

function setupTray(): void {
  tray = new Tray(createTrayIcon())
  tray.setToolTip('TFT Helper (Alt+Q 展开/收起侧边栏)')
  const menu = Menu.buildFromTemplate([
    {
      label: '展开 / 收起侧边栏 (Alt+Q)',
      click: () => windowManager.toggleSidebar()
    },
    {
      label: '刷新 MetaTFT 数据快照',
      click: () => void snapshotManager.refresh(true)
    },
    {
      label: '切换 ROI 调试框 (Ctrl+Shift+D)',
      click: () => windowManager.toggleRoiDebug()
    },
    {
      label: '演示截图（含插件与评级） (Ctrl+Shift+P)',
      click: () => void runShowcaseCapture()
    },
    {
      label: '打开截图目录',
      click: () => void shell.openPath(captureService.getCapturesDir())
    },
    { type: 'separator' },
    {
      label: '退出 TFT Helper',
      click: () => app.quit()
    }
  ])
  tray.setContextMenu(menu)
  tray.on('click', () => {
    windowManager.toggleSidebar()
  })
}

function registerIpcHandlers(): void {
  ipcMain.handle(IPC_CHANNELS.GET_SIDEBAR_STATE, () => buildSidebarState())
  ipcMain.handle(IPC_CHANNELS.GET_OVERLAY_STATE, () => windowManager.getOverlayState())

  ipcMain.handle(IPC_CHANNELS.TOGGLE_SIDEBAR, (_evt, force?: boolean) => {
    return windowManager.toggleSidebar(force)
  })

  ipcMain.handle(
    IPC_CHANNELS.SET_OVERLAY_OPTIONS,
    (
      _evt,
      opts: {
        showStatusPill?: boolean
        showDemoBadges?: boolean
        showRoiDebug?: boolean
        keepOverlayInStandby?: boolean
        allowExternalScreenshot?: boolean
      }
    ) => {
      windowManager.setOverlayOptions(opts)
      return windowManager.getOverlayState()
    }
  )

  ipcMain.handle(IPC_CHANNELS.SET_TARGET_FILTER, (_evt, filter: string) => {
    tracker.setProcessFilter(filter)
    windowManager.updateTargetState(tracker.getState())
    broadcastSidebarState()
    return tracker.getState()
  })

  ipcMain.handle(
    IPC_CHANNELS.SET_CAPTURE_PREFS,
    (_evt, prefs: { selectedTag?: CaptureTag; preferredEngine?: CaptureEngine }) => {
      if (prefs.selectedTag) selectedTag = prefs.selectedTag
      if (prefs.preferredEngine) preferredEngine = prefs.preferredEngine
      broadcastSidebarState()
      return { selectedTag, preferredEngine }
    }
  )

  ipcMain.handle(IPC_CHANNELS.REFRESH_WINDOWS, () => {
    tracker.pollNow()
    const state = buildSidebarState()
    broadcastSidebarState()
    return state
  })

  ipcMain.handle(
    IPC_CHANNELS.RUN_CAPTURE,
    async (_evt, args: { engine: CaptureEngine; tag?: CaptureTag; saveToDisk?: boolean }) => {
      return await runSingleCapture(
        args.engine,
        args.tag ?? selectedTag,
        args.saveToDisk ?? true
      )
    }
  )

  ipcMain.handle(IPC_CHANNELS.RUN_BENCHMARK, async (_evt, tag?: CaptureTag) => {
    return await runBenchmarkAll(tag ?? selectedTag)
  })

  ipcMain.handle(IPC_CHANNELS.OPEN_CAPTURES_DIR, async () => {
    const dir = captureService.getCapturesDir()
    await shell.openPath(dir)
    return dir
  })

  ipcMain.handle(IPC_CHANNELS.QUIT_APP, () => {
    app.quit()
  })

  // M1 Data & Snapshot IPC
  ipcMain.handle(IPC_CHANNELS.GET_DATA_SNAPSHOT, () => snapshotManager.getSnapshot())

  ipcMain.handle(IPC_CHANNELS.REFRESH_SNAPSHOT, async () => {
    await snapshotManager.refresh(true)
    return snapshotManager.getStatus()
  })

  ipcMain.handle(IPC_CHANNELS.GET_COMP_DETAIL, async (_evt, clusterId: string) => {
    return await snapshotManager.getCompDetail(clusterId)
  })

  const copyTeamCodeToClipboard = (
    unitIds: string[],
    label?: string,
    silentToast = false
  ): { ok: boolean; code?: string; count?: number; error?: string } => {
    const snap = snapshotManager.getSnapshot()
    if (!snap) {
      return { ok: false, error: '数据快照尚未加载' }
    }
    const built = buildTeamPlannerCode(unitIds, snap.champions, snap.set || 'TFTSet19')
    if (!built) {
      if (!silentToast) {
        windowManager.showToast('当前阵容缺少官方棋子编码，请先刷新一次数据快照')
      }
      return { ok: false, error: '缺少官方棋子编码，请先刷新数据快照' }
    }
    clipboard.writeText(built.code)
    logInfo(`copied team code (${label ?? 'custom'}, ${built.includedUnitIds.length} units): ${built.code}`)
    if (!silentToast) {
      windowManager.showToast(
        `已复制小队代码${label ? `（${label}）` : ''} · ${built.includedUnitIds.length}弈子，小队规划器直接粘贴即可`
      )
    }
    return { ok: true, code: built.code, count: built.includedUnitIds.length }
  }

  ipcMain.handle(
    IPC_CHANNELS.COPY_TEAM_CODE,
    (_evt, args: { unitIds: string[]; label?: string }) => {
      return copyTeamCodeToClipboard(args.unitIds, args.label)
    }
  )

  ipcMain.handle(IPC_CHANNELS.SET_TARGET_COMP, (_evt, clusterId: string | null) => {
    targetCompId = clusterId
    const snap = snapshotManager.getSnapshot()
    const comp = clusterId ? snap?.comps.find((c) => c.clusterId === clusterId) : null
    windowManager.setTargetCompName(comp?.name ?? '')
    if (comp) {
      const copied = copyTeamCodeToClipboard(comp.unitIds, comp.name, true)
      if (copied.ok) {
        windowManager.showToast(
          `已锁定目标并复制小队代码：${comp.name}（${copied.count}弈子，游戏内小队规划器可直接粘贴）`
        )
      } else {
        windowManager.showToast(`已锁定目标阵容：${comp.name}`)
      }
      // Ensure comp detail (including per-comp Artifact/Radiant itemStats) is cached offline
      void snapshotManager.getCompDetail(comp.clusterId).then(() => {
        broadcastSidebarState()
      })
    }
    broadcastSidebarState()
    return targetCompId
  })

  ipcMain.handle(IPC_CHANNELS.SET_RANK_PRESET, async (_evt, preset: RankPreset) => {
    const status = await snapshotManager.setRankPreset(preset)
    broadcastSidebarState()
    return status
  })

  // M3 Smeech 9-Trait Planner IPC
  ipcMain.handle(
    IPC_CHANNELS.UPDATE_PLANNER_STATE,
    (_evt, patch: Partial<MatchPlannerState>) => {
      plannerState = {
        ...plannerState,
        ...patch
      }
      recomputeBoardReport()
      broadcastSidebarState()
      return plannerState
    }
  )

  ipcMain.handle(IPC_CHANNELS.RESET_PLANNER_STATE, () => {
    plannerState = createDefaultPlannerState()
    lastAutoBenchItems = []
    recomputeBoardReport()
    broadcastSidebarState()
    return plannerState
  })

  ipcMain.handle(IPC_CHANNELS.SOLVE_SMEECH, () => {
    const snap = snapshotManager.getSnapshot()
    if (!snap) return null
    const targetComp = targetCompId
      ? snap.comps.find((c) => c.clusterId === targetCompId) ?? null
      : null
    return solveSmeechBoards(
      snap,
      {
        ensembleUnitIds: plannerState.ensembleUnitIds,
        ownedUnitIds: plannerState.ownedUnitIds,
        emblemTraitIds: plannerState.emblemTraitIds,
        playerLevel: plannerState.playerLevel,
        targetUnitIds: targetComp?.unitIds ?? [],
        targetCoreUnitIds: targetComp?.coreUnitIds ?? [],
        alpha: plannerState.alpha,
        boardSizes: [7, 8, 9],
        minActiveTraits: 9,
        includeAllUnlockables: plannerState.includeAllUnlockables,
        topPerSize: 3
      },
      cachedTraitOverrides?.minUnitsOverrides
    )
  })

  // M4 Comp Recommender IPC
  ipcMain.handle(IPC_CHANNELS.RECOMMEND_COMPS, () => {
    const snap = snapshotManager.getSnapshot()
    if (!snap) return null
    return recommendComps(snap, {
      ownedUnitIds: plannerState.ownedUnitIds,
      ownedItemIds: plannerState.ownedItemIds,
      emblemTraitIds: plannerState.emblemTraitIds,
      stage: plannerState.currentStage,
      topN: 5
    })
  })

  // M2 Choice Overlay Evaluator IPC (shared by live OCR and simulator)
  ipcMain.handle(
    IPC_CHANNELS.EVALUATE_CHOICE_OVERLAY,
    (
      _evt,
      args: { kind: ChoiceKind; rawTexts: string[]; stageLabel?: string }
    ) => {
      const snap = snapshotManager.getSnapshot()
      if (!snap) return null
      const stageLabel = args.stageLabel ?? `${plannerState.currentStage}-1`
      const evaluated = evaluateChoiceTexts(
        snap,
        args.kind,
        args.rawTexts,
        stageLabel,
        targetCompId
      )
      windowManager.setActiveChoice(evaluated)
      broadcastSidebarState()
      return evaluated
    }
  )

  ipcMain.handle(IPC_CHANNELS.CLEAR_CHOICE_OVERLAY, () => {
    windowManager.setActiveChoice(null)
    broadcastSidebarState()
  })

  ipcMain.handle(IPC_CHANNELS.SET_AUTO_VISION, (_evt, enabled: boolean) => {
    visionService.setEnabled(enabled)
    broadcastSidebarState()
    return visionService.isEnabled()
  })

  ipcMain.handle(IPC_CHANNELS.SCAN_ENSEMBLE_NOW, async () => {
    return await visionService.scanEnsembleFromScreen()
  })

  ipcMain.handle(IPC_CHANNELS.SCAN_PREP_NOW, async () => {
    return await visionService.scanPrepNow()
  })

  ipcMain.handle(IPC_CHANNELS.CAPTURE_SHOWCASE, async () => {
    return await runShowcaseCapture()
  })
}

process.on('uncaughtException', (err) => {
  logInfo(`uncaughtException: ${err.stack ?? err.message}`)
})

process.on('unhandledRejection', (reason) => {
  logInfo(`unhandledRejection: ${String(reason)}`)
})

initLog()

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  logInfo('another instance is already running, quitting')
  app.quit()
} else {
  app.on('second-instance', () => {
    windowManager?.toggleSidebar(true)
  })

  app.whenReady().then(() => {
    logInfo('app ready')
    const roiConfig = loadRoiConfig()
    const unlocks = loadUnlocksConfig()
    const tierRules = loadTierRulesConfig()
    const traitOverrides = loadTraitOverridesConfig()
    cachedTraitOverrides = traitOverrides
    unlocksCount = unlocks.champions.length
    const smeech = unlocks.champions.find((c) => c.solverEnabled)
    smeechRuleText = smeech ? `${smeech.name}：${smeech.conditionText}` : ''

    tracker = new WindowTracker('TFTTencentClient-Win64-Shipping.exe')
    captureService = new CaptureService(resolveCapturesDir())
    snapshotManager = new SnapshotManager({
      adapter: new MetaTftAdapter((url, init) => net.fetch(url, init)),
      store: new SnapshotStore(resolveCacheDir()),
      tierRules,
      traitOverrides,
      unlocks,
      isInMatch: () => tracker.getState().attached,
      logger: logInfo
    })

    windowManager = new WindowManager(roiConfig, tracker.getState(), () => {
      broadcastSidebarState()
    })

    ocrService = new OcrService((msg) => {
      logInfo(msg)
      broadcastSidebarState()
    }, resolveOcrTempDir())

    itemMatcher = new ItemIconMatcher(
      resolveItemIconsDir(),
      (url) => net.fetch(url),
      (msg) => {
        logInfo(msg)
        broadcastSidebarState()
      }
    )

    const warmItemTemplates = () => {
      const snap = snapshotManager.getSnapshot()
      if (!snap || itemMatcher.isReady()) return
      void itemMatcher
        .ensureTemplates(snap, !tracker.getState().attached)
        .then(() => broadcastSidebarState())
        .catch(() => {})
    }

    visionService = new VisionService({
      ocr: ocrService,
      itemMatcher,
      roiConfig,
      getTargetState: () => tracker.getState(),
      getSnapshot: () => snapshotManager.getSnapshot(),
      getTargetCompId: () => targetCompId,
      onChoiceOverlay: (overlay) => {
        windowManager.setActiveChoice(overlay)
        broadcastSidebarState()
      },
      onEnsembleDetected: (unitIds) => {
        plannerState = { ...plannerState, ensembleUnitIds: unitIds }
        recomputeBoardReport()
        broadcastSidebarState()
      },
      onPrepScanUpdate: (upd) => {
        let changed = false
        const nextLive = { ...livePerception, lastPrepScanAt: new Date().toISOString() }

        if (upd.stageLabel && upd.stageLabel !== nextLive.stageLabel) {
          nextLive.stageLabel = upd.stageLabel
          changed = true
          // Trigger auto recommendation refresh at x-1 round transitions
          if (upd.stageLabel.endsWith('-1')) {
            recommendRefreshNonce++
          }
        }
        if (upd.stage && upd.stage !== plannerState.currentStage) {
          plannerState = { ...plannerState, currentStage: upd.stage }
          changed = true
        }
        if (upd.level !== undefined && upd.level !== nextLive.playerLevel) {
          nextLive.playerLevel = upd.level
          if (upd.level >= 7 && upd.level <= 9 && upd.level !== plannerState.playerLevel) {
            plannerState = { ...plannerState, playerLevel: upd.level }
          }
          changed = true
        }
        if (upd.gold !== undefined && upd.gold !== nextLive.playerGold) {
          nextLive.playerGold = upd.gold
          changed = true
        }
        if (upd.shopUnitIds) {
          nextLive.shopUnitIds = upd.shopUnitIds
        }
        if (upd.purchasedUnitIds && upd.purchasedUnitIds.length > 0) {
          const merged = [...plannerState.ownedUnitIds]
          let addedAny = false
          for (const uid of upd.purchasedUnitIds) {
            if (!merged.includes(uid)) {
              merged.push(uid)
              addedAny = true
            }
          }
          if (addedAny) {
            plannerState = { ...plannerState, ownedUnitIds: merged }
            changed = true
          }
        }
        if (upd.benchItemIds) {
          const prevKey = [...lastAutoBenchItems].sort().join(',')
          const nextKey = [...upd.benchItemIds].sort().join(',')
          nextLive.benchItemIds = upd.benchItemIds
          if (prevKey !== nextKey) {
            // Merge detected bench items cleanly into plannerState.ownedItemIds (preserving any extra manual items)
            const manualExtra = [...plannerState.ownedItemIds]
            for (const oldId of lastAutoBenchItems) {
              const i = manualExtra.indexOf(oldId)
              if (i >= 0) manualExtra.splice(i, 1)
            }
            lastAutoBenchItems = [...upd.benchItemIds]
            plannerState = {
              ...plannerState,
              ownedItemIds: [...upd.benchItemIds, ...manualExtra]
            }
            changed = true
          }
        }
        if (upd.detectedTraits && upd.detectedTraits.length > 0) {
          lastDetectedTraits = upd.detectedTraits
          changed = true
        }

        livePerception = nextLive
        recomputeBoardReport()
        if (changed) broadcastSidebarState()
      },
      onToast: (msg) => windowManager.showToast(msg),
      logger: logInfo
    })

    tracker.on('update', (nextState) => {
      if (wasAttached && !nextState.attached) {
        plannerState = createDefaultPlannerState()
        lastDetectedTraits = []
        lastAutoBenchItems = []
        livePerception = createDefaultLivePerception()
        visionService.resetMatchState()
        windowManager.setActiveChoice(null)
        logInfo('match ended: plannerState, livePerception & activeChoice reset')
      }
      wasAttached = nextState.attached
      windowManager.updateTargetState(nextState)
      broadcastSidebarState()
    })

    snapshotManager.on('updated', () => {
      warmItemTemplates()
      broadcastSidebarState()
    })

    registerIpcHandlers()
    setupTray()
    windowManager.createWindows()
    registerHotkeys()
    tracker.start()
    snapshotManager.init()
    warmItemTemplates()
    visionService.start()
    logInfo('all components initialized')
  })

  app.on('will-quit', () => {
    globalShortcut.unregisterAll()
    tracker?.stop()
    snapshotManager?.stop()
    visionService?.stop()
    tray?.destroy()
    logInfo('app quitting cleanly')
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
