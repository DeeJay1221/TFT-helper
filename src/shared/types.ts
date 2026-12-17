import type { SnapshotStatus } from './data-types'
import type { MatchPlannerState } from './solver-types'
import type { ActiveChoiceOverlay, LivePerceptionState } from './vision-types'

export type RankPreset =
  | 'ALL'
  | 'PLATINUM_PLUS'
  | 'EMERALD_PLUS'
  | 'DIAMOND_PLUS'
  | 'MASTER_PLUS'

export type AnchorMode =
  | 'center'
  | 'top-center'
  | 'bottom-center'
  | 'left-center'
  | 'right-center'
  | 'stretch'

export interface NormRect {
  x: number
  y: number
  w: number
  h: number
  /** Layout anchor for non-16:9 aspect ratios (21:9 ultrawide, 16:10 laptops). Defaults to 'center'. */
  anchor?: AnchorMode
}

export interface PixelRect {
  x: number
  y: number
  width: number
  height: number
}

export interface RoiRegion extends NormRect {
  label: string
}

export interface RoiConfig {
  version: string
  baseResolution: {
    width: number
    height: number
  }
  calibrated: boolean
  note?: string
  regions: Record<string, RoiRegion>
}

export interface UnlockChampionConfig {
  name: string
  minLevel: number | null
  conditionText: string
  solverEnabled: boolean
  solverRule?: {
    type: string
    minLevel: number
    minTraits: number
    boardSizes: number[]
  }
}

export interface UnlocksConfig {
  version: string
  set: string
  champions: UnlockChampionConfig[]
}

export interface WindowSummary {
  hwnd: number
  pid: number
  processName: string
  appName: string
  title: string
  bounds: PixelRect
  isFocused: boolean
  isMinimized: boolean
}

export interface TargetWindowState {
  attached: boolean
  processFilter: string
  processName: string
  exePath: string
  appName: string
  title: string
  pid: number
  hwnd: number
  physicalBounds: PixelRect
  isFocused: boolean
  isMinimized: boolean
}

export type CaptureEngine =
  | 'wgc-window'
  | 'wgc-screen'
  | 'native-window'
  | 'native-monitor'

export type CaptureTag = 'verify' | 'prep' | 'augment' | 'armory' | 'ensemble' | 'showcase'

export interface FrameDiagnostics {
  width: number
  height: number
  meanLuminance: number
  nonBlackRatio: number
  isLikelyBlack: boolean
  latencyMs: number
}

export interface CaptureResult {
  ok: boolean
  engine: CaptureEngine
  tag: CaptureTag
  timestamp: string
  savedPath?: string
  previewDataUrl?: string
  diagnostics?: FrameDiagnostics
  error?: string
}

export interface OverlayState {
  visible: boolean
  showStatusPill: boolean
  showDemoBadges: boolean
  showRoiDebug: boolean
  targetAttached: boolean
  targetProcessName: string
  targetCompName?: string
  viewportSize: { width: number; height: number }
  activeChoice: ActiveChoiceOverlay | null
  regions: Record<string, RoiRegion>
  lastToast?: string
}

export interface SidebarState {
  expanded: boolean
  keepOverlayInStandby: boolean
  showStatusPill: boolean
  showDemoBadges: boolean
  showRoiDebug: boolean
  allowExternalScreenshot: boolean
  targetProcessFilter: string
  selectedTag: CaptureTag
  preferredEngine: CaptureEngine
  targetWindow: TargetWindowState
  availableWindows: WindowSummary[]
  lastCapture: CaptureResult | null
  benchmarkResults: CaptureResult[]
  capturesDir: string
  unlocksCount: number
  smeechRuleText: string
  snapshotStatus: SnapshotStatus
  rankPreset: RankPreset
  targetCompId: string | null
  plannerState: MatchPlannerState
  activeChoice: ActiveChoiceOverlay | null
  recommendRefreshNonce: number
  autoVisionEnabled: boolean
  ocrReady: boolean
  livePerception: LivePerceptionState
}

export const IPC_CHANNELS = {
  GET_SIDEBAR_STATE: 'tft:get-sidebar-state',
  SIDEBAR_STATE_CHANGED: 'tft:sidebar-state-changed',
  GET_OVERLAY_STATE: 'tft:get-overlay-state',
  OVERLAY_STATE_CHANGED: 'tft:overlay-state-changed',
  TOGGLE_SIDEBAR: 'tft:toggle-sidebar',
  SET_OVERLAY_OPTIONS: 'tft:set-overlay-options',
  SET_TARGET_FILTER: 'tft:set-target-filter',
  SET_CAPTURE_PREFS: 'tft:set-capture-prefs',
  REFRESH_WINDOWS: 'tft:refresh-windows',
  RUN_CAPTURE: 'tft:run-capture',
  RUN_BENCHMARK: 'tft:run-benchmark',
  OPEN_CAPTURES_DIR: 'tft:open-captures-dir',
  QUIT_APP: 'tft:quit-app',
  GET_DATA_SNAPSHOT: 'tft:get-data-snapshot',
  REFRESH_SNAPSHOT: 'tft:refresh-snapshot',
  GET_COMP_DETAIL: 'tft:get-comp-detail',
  SET_TARGET_COMP: 'tft:set-target-comp',
  SET_RANK_PRESET: 'tft:set-rank-preset',
  UPDATE_PLANNER_STATE: 'tft:update-planner-state',
  RESET_PLANNER_STATE: 'tft:reset-planner-state',
  SOLVE_SMEECH: 'tft:solve-smeech',
  RECOMMEND_COMPS: 'tft:recommend-comps',
  EVALUATE_CHOICE_OVERLAY: 'tft:evaluate-choice-overlay',
  CLEAR_CHOICE_OVERLAY: 'tft:clear-choice-overlay',
  SET_AUTO_VISION: 'tft:set-auto-vision',
  COPY_TEAM_CODE: 'tft:copy-team-code',
  SCAN_ENSEMBLE_NOW: 'tft:scan-ensemble-now',
  SCAN_PREP_NOW: 'tft:scan-prep-now',
  CAPTURE_SHOWCASE: 'tft:capture-showcase'
} as const
