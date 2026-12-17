import { contextBridge, ipcRenderer } from 'electron'
import type { CompDetail, DataSnapshot, SnapshotStatus } from '../shared/data-types'
import type { RecommendResult } from '../shared/recommender-types'
import type { MatchPlannerState, SmeechSolverResult } from '../shared/solver-types'
import type { ActiveChoiceOverlay, ChoiceKind } from '../shared/vision-types'
import {
  IPC_CHANNELS,
  type CaptureEngine,
  type CaptureResult,
  type CaptureTag,
  type OverlayState,
  type RankPreset,
  type SidebarState,
  type TargetWindowState
} from '../shared/types'

export interface TftPreloadApi {
  getSidebarState(): Promise<SidebarState>
  onSidebarStateChanged(cb: (state: SidebarState) => void): () => void
  getOverlayState(): Promise<OverlayState>
  onOverlayStateChanged(cb: (state: OverlayState) => void): () => void
  toggleSidebar(force?: boolean): Promise<boolean>
  setOverlayOptions(opts: {
    showStatusPill?: boolean
    showDemoBadges?: boolean
    showRoiDebug?: boolean
    keepOverlayInStandby?: boolean
    allowExternalScreenshot?: boolean
  }): Promise<OverlayState>
  setTargetFilter(filter: string): Promise<TargetWindowState>
  setCapturePrefs(prefs: {
    selectedTag?: CaptureTag
    preferredEngine?: CaptureEngine
  }): Promise<{ selectedTag: CaptureTag; preferredEngine: CaptureEngine }>
  refreshWindows(): Promise<SidebarState>
  runCapture(args: {
    engine: CaptureEngine
    tag?: CaptureTag
    saveToDisk?: boolean
  }): Promise<CaptureResult>
  runBenchmark(tag?: CaptureTag): Promise<CaptureResult[]>
  openCapturesDir(): Promise<string>
  quitApp(): Promise<void>
  getDataSnapshot(): Promise<DataSnapshot | null>
  refreshSnapshot(): Promise<SnapshotStatus>
  getCompDetail(clusterId: string): Promise<CompDetail | null>
  setTargetComp(clusterId: string | null): Promise<string | null>
  setRankPreset(preset: RankPreset): Promise<SnapshotStatus>
  updatePlannerState(patch: Partial<MatchPlannerState>): Promise<MatchPlannerState>
  resetPlannerState(): Promise<MatchPlannerState>
  solveSmeech(): Promise<SmeechSolverResult | null>
  recommendComps(): Promise<RecommendResult | null>
  evaluateChoiceOverlay(args: {
    kind: ChoiceKind
    rawTexts: string[]
    stageLabel?: string
  }): Promise<ActiveChoiceOverlay | null>
  clearChoiceOverlay(): Promise<void>
  setAutoVision(enabled: boolean): Promise<boolean>
  copyTeamCode(
    unitIds: string[],
    label?: string
  ): Promise<{ ok: boolean; code?: string; count?: number; error?: string }>
  scanEnsembleNow(): Promise<{ ok: boolean; unitIds: string[]; names: string[]; error?: string }>
  scanPrepNow(): Promise<{ ok: boolean; items: number; traits: number; error?: string }>
  captureShowcase(): Promise<CaptureResult>
}

const api: TftPreloadApi = {
  getSidebarState: () => ipcRenderer.invoke(IPC_CHANNELS.GET_SIDEBAR_STATE),
  onSidebarStateChanged: (cb) => {
    const listener = (_evt: Electron.IpcRendererEvent, state: SidebarState) => cb(state)
    ipcRenderer.on(IPC_CHANNELS.SIDEBAR_STATE_CHANGED, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.SIDEBAR_STATE_CHANGED, listener)
  },
  getOverlayState: () => ipcRenderer.invoke(IPC_CHANNELS.GET_OVERLAY_STATE),
  onOverlayStateChanged: (cb) => {
    const listener = (_evt: Electron.IpcRendererEvent, state: OverlayState) => cb(state)
    ipcRenderer.on(IPC_CHANNELS.OVERLAY_STATE_CHANGED, listener)
    return () => ipcRenderer.removeListener(IPC_CHANNELS.OVERLAY_STATE_CHANGED, listener)
  },
  toggleSidebar: (force) => ipcRenderer.invoke(IPC_CHANNELS.TOGGLE_SIDEBAR, force),
  setOverlayOptions: (opts) => ipcRenderer.invoke(IPC_CHANNELS.SET_OVERLAY_OPTIONS, opts),
  setTargetFilter: (filter) => ipcRenderer.invoke(IPC_CHANNELS.SET_TARGET_FILTER, filter),
  setCapturePrefs: (prefs) => ipcRenderer.invoke(IPC_CHANNELS.SET_CAPTURE_PREFS, prefs),
  refreshWindows: () => ipcRenderer.invoke(IPC_CHANNELS.REFRESH_WINDOWS),
  runCapture: (args) => ipcRenderer.invoke(IPC_CHANNELS.RUN_CAPTURE, args),
  runBenchmark: (tag) => ipcRenderer.invoke(IPC_CHANNELS.RUN_BENCHMARK, tag),
  openCapturesDir: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_CAPTURES_DIR),
  quitApp: () => ipcRenderer.invoke(IPC_CHANNELS.QUIT_APP),
  getDataSnapshot: () => ipcRenderer.invoke(IPC_CHANNELS.GET_DATA_SNAPSHOT),
  refreshSnapshot: () => ipcRenderer.invoke(IPC_CHANNELS.REFRESH_SNAPSHOT),
  getCompDetail: (clusterId) => ipcRenderer.invoke(IPC_CHANNELS.GET_COMP_DETAIL, clusterId),
  setTargetComp: (clusterId) => ipcRenderer.invoke(IPC_CHANNELS.SET_TARGET_COMP, clusterId),
  setRankPreset: (preset) => ipcRenderer.invoke(IPC_CHANNELS.SET_RANK_PRESET, preset),
  updatePlannerState: (patch) => ipcRenderer.invoke(IPC_CHANNELS.UPDATE_PLANNER_STATE, patch),
  resetPlannerState: () => ipcRenderer.invoke(IPC_CHANNELS.RESET_PLANNER_STATE),
  solveSmeech: () => ipcRenderer.invoke(IPC_CHANNELS.SOLVE_SMEECH),
  recommendComps: () => ipcRenderer.invoke(IPC_CHANNELS.RECOMMEND_COMPS),
  evaluateChoiceOverlay: (args) =>
    ipcRenderer.invoke(IPC_CHANNELS.EVALUATE_CHOICE_OVERLAY, args),
  clearChoiceOverlay: () => ipcRenderer.invoke(IPC_CHANNELS.CLEAR_CHOICE_OVERLAY),
  setAutoVision: (enabled) => ipcRenderer.invoke(IPC_CHANNELS.SET_AUTO_VISION, enabled),
  copyTeamCode: (unitIds, label) =>
    ipcRenderer.invoke(IPC_CHANNELS.COPY_TEAM_CODE, { unitIds, label }),
  scanEnsembleNow: () => ipcRenderer.invoke(IPC_CHANNELS.SCAN_ENSEMBLE_NOW),
  scanPrepNow: () => ipcRenderer.invoke(IPC_CHANNELS.SCAN_PREP_NOW),
  captureShowcase: () => ipcRenderer.invoke(IPC_CHANNELS.CAPTURE_SHOWCASE)
}

contextBridge.exposeInMainWorld('tftApi', api)
