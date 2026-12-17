import { join } from 'node:path'
import { BrowserWindow, screen } from 'electron'
import type { Rectangle } from 'electron'
import { IPC_CHANNELS } from '../shared/types'
import type { OverlayState, RoiConfig, SidebarState, TargetWindowState } from '../shared/types'
import type { ActiveChoiceOverlay } from '../shared/vision-types'

const COLLAPSED_WIDTH = 26
const COLLAPSED_HEIGHT = 128
const EXPANDED_WIDTH = 468

function loadRendererPage(win: BrowserWindow, page: 'overlay' | 'sidebar'): void {
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void win.loadURL(`${devUrl}/${page}/index.html`)
  } else {
    void win.loadFile(join(__dirname, `../renderer/${page}/index.html`))
  }
}

export class WindowManager {
  private overlayWin: BrowserWindow | null = null
  private sidebarWin: BrowserWindow | null = null
  private roiConfig: RoiConfig

  private expanded = true
  private keepOverlayInStandby = true
  private showStatusPill = false
  private showDemoBadges = false
  private showRoiDebug = false
  private allowExternalScreenshot = false
  private targetCompName = ''
  private activeChoice: ActiveChoiceOverlay | null = null
  private lastToast = ''
  private toastTimer: NodeJS.Timeout | null = null

  private targetState: TargetWindowState
  private onStateBroadcast: () => void

  constructor(
    roiConfig: RoiConfig,
    initialTarget: TargetWindowState,
    onStateBroadcast: () => void
  ) {
    this.roiConfig = roiConfig
    this.targetState = initialTarget
    this.onStateBroadcast = onStateBroadcast
  }

  createWindows(): void {
    const preloadPath = join(__dirname, '../preload/index.js')
    const anchor = this.getAnchorDipBounds()

    // 1. Full-screen transparent click-through overlay
    this.overlayWin = new BrowserWindow({
      x: anchor.x,
      y: anchor.y,
      width: anchor.width,
      height: anchor.height,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    this.overlayWin.setAlwaysOnTop(true, 'screen-saver')
    this.overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    this.overlayWin.setIgnoreMouseEvents(true, { forward: true })
    // Exclude overlay from WGC/DXGI capture so badges never pollute OCR
    this.overlayWin.setContentProtection(true)
    loadRendererPage(this.overlayWin, 'overlay')
    this.overlayWin.once('ready-to-show', () => {
      this.syncLayoutAndVisibility()
      this.pushOverlayState()
    })

    // 2. Right-edge collapsible interactive sidebar
    const sidebarBounds = this.computeSidebarBounds(anchor)
    this.sidebarWin = new BrowserWindow({
      x: sidebarBounds.x,
      y: sidebarBounds.y,
      width: sidebarBounds.width,
      height: sidebarBounds.height,
      transparent: true,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      skipTaskbar: true,
      hasShadow: false,
      show: false,
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false
      }
    })
    this.sidebarWin.setAlwaysOnTop(true, 'screen-saver')
    this.sidebarWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    this.sidebarWin.setContentProtection(true)
    loadRendererPage(this.sidebarWin, 'sidebar')
    this.sidebarWin.once('ready-to-show', () => {
      this.syncLayoutAndVisibility()
      this.onStateBroadcast()
    })
  }

  destroy(): void {
    if (this.toastTimer) clearTimeout(this.toastTimer)
    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      this.overlayWin.close()
    }
    if (this.sidebarWin && !this.sidebarWin.isDestroyed()) {
      this.sidebarWin.close()
    }
  }

  updateTargetState(next: TargetWindowState): void {
    this.targetState = next
    this.syncLayoutAndVisibility()
    this.pushOverlayState()
  }

  isExpanded(): boolean {
    return this.expanded
  }

  getKeepOverlayInStandby(): boolean {
    return this.keepOverlayInStandby
  }

  getShowStatusPill(): boolean {
    return this.showStatusPill
  }

  getShowDemoBadges(): boolean {
    return this.showDemoBadges
  }

  getShowRoiDebug(): boolean {
    return this.showRoiDebug
  }

  getAllowExternalScreenshot(): boolean {
    return this.allowExternalScreenshot
  }

  setContentProtectionEnabled(enabled: boolean): void {
    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      this.overlayWin.setContentProtection(enabled)
    }
    if (this.sidebarWin && !this.sidebarWin.isDestroyed()) {
      this.sidebarWin.setContentProtection(enabled)
    }
  }

  toggleSidebar(force?: boolean): boolean {
    this.expanded = typeof force === 'boolean' ? force : !this.expanded
    this.syncLayoutAndVisibility()
    this.onStateBroadcast()
    return this.expanded
  }

  setOverlayOptions(opts: {
    showStatusPill?: boolean
    showDemoBadges?: boolean
    showRoiDebug?: boolean
    keepOverlayInStandby?: boolean
    allowExternalScreenshot?: boolean
  }): void {
    if (typeof opts.showStatusPill === 'boolean') {
      this.showStatusPill = opts.showStatusPill
    }
    if (typeof opts.showDemoBadges === 'boolean') {
      this.showDemoBadges = opts.showDemoBadges
    }
    if (typeof opts.showRoiDebug === 'boolean') {
      this.showRoiDebug = opts.showRoiDebug
    }
    if (typeof opts.keepOverlayInStandby === 'boolean') {
      this.keepOverlayInStandby = opts.keepOverlayInStandby
    }
    if (typeof opts.allowExternalScreenshot === 'boolean') {
      this.allowExternalScreenshot = opts.allowExternalScreenshot
      this.setContentProtectionEnabled(!this.allowExternalScreenshot)
    }
    this.syncLayoutAndVisibility()
    this.pushOverlayState()
    this.onStateBroadcast()
  }

  toggleRoiDebug(): boolean {
    this.showRoiDebug = !this.showRoiDebug
    this.showToast(this.showRoiDebug ? 'ROI 调试框已开启' : 'ROI 调试框已关闭')
    this.pushOverlayState()
    this.onStateBroadcast()
    return this.showRoiDebug
  }

  showToast(message: string): void {
    this.lastToast = message
    if (this.toastTimer) clearTimeout(this.toastTimer)
    this.pushOverlayState()
    this.toastTimer = setTimeout(() => {
      this.lastToast = ''
      this.pushOverlayState()
    }, 3000)
  }

  setTargetCompName(name: string): void {
    this.targetCompName = name
    this.pushOverlayState()
  }

  setActiveChoice(choice: ActiveChoiceOverlay | null): void {
    this.activeChoice = choice
    this.pushOverlayState()
  }

  getActiveChoice(): ActiveChoiceOverlay | null {
    return this.activeChoice
  }

  getOverlayState(): OverlayState {
    const anchor = this.getAnchorDipBounds()
    return {
      visible: this.shouldShowOverlay(),
      showStatusPill: this.showStatusPill,
      showDemoBadges: this.showDemoBadges,
      showRoiDebug: this.showRoiDebug,
      targetAttached: this.targetState.attached,
      targetProcessName: this.targetState.processName || this.targetState.processFilter,
      targetCompName: this.targetCompName || undefined,
      viewportSize: { width: anchor.width, height: anchor.height },
      activeChoice: this.activeChoice,
      regions: this.roiConfig.regions,
      lastToast: this.lastToast || undefined
    }
  }

  pushOverlayState(): void {
    if (!this.overlayWin || this.overlayWin.isDestroyed()) return
    this.overlayWin.webContents.send(
      IPC_CHANNELS.OVERLAY_STATE_CHANGED,
      this.getOverlayState()
    )
  }

  pushSidebarState(state: SidebarState): void {
    if (!this.sidebarWin || this.sidebarWin.isDestroyed()) return
    this.sidebarWin.webContents.send(IPC_CHANNELS.SIDEBAR_STATE_CHANGED, state)
  }

  private getAnchorDipBounds(): Rectangle {
    if (
      this.targetState.attached &&
      !this.targetState.isMinimized &&
      this.targetState.physicalBounds.width > 0 &&
      this.targetState.physicalBounds.height > 0
    ) {
      return screen.screenToDipRect(null, this.targetState.physicalBounds)
    }
    return screen.getPrimaryDisplay().bounds
  }

  private computeSidebarBounds(anchor: Rectangle): Rectangle {
    if (this.expanded) {
      const marginY = 24
      const height = Math.max(480, anchor.height - marginY * 2)
      return {
        x: anchor.x + anchor.width - EXPANDED_WIDTH - 8,
        y: anchor.y + marginY,
        width: EXPANDED_WIDTH,
        height
      }
    }
    return {
      x: anchor.x + anchor.width - COLLAPSED_WIDTH,
      y: anchor.y + Math.round((anchor.height - COLLAPSED_HEIGHT) / 2),
      width: COLLAPSED_WIDTH,
      height: COLLAPSED_HEIGHT
    }
  }

  private shouldShowOverlay(): boolean {
    if (this.targetState.attached) {
      if (this.targetState.isMinimized) return false
      if (this.keepOverlayInStandby) return true
      const sidebarFocused =
        this.sidebarWin && !this.sidebarWin.isDestroyed() && this.sidebarWin.isFocused()
      return this.targetState.isFocused || Boolean(sidebarFocused)
    }
    return this.keepOverlayInStandby
  }

  private syncLayoutAndVisibility(): void {
    const anchor = this.getAnchorDipBounds()

    // Sync Overlay
    if (this.overlayWin && !this.overlayWin.isDestroyed()) {
      this.overlayWin.setBounds(anchor)
      this.overlayWin.setAlwaysOnTop(true, 'screen-saver')
      this.overlayWin.setIgnoreMouseEvents(true, { forward: true })
      if (this.shouldShowOverlay()) {
        if (!this.overlayWin.isVisible()) {
          this.overlayWin.showInactive()
        }
      } else if (this.overlayWin.isVisible()) {
        this.overlayWin.hide()
      }
    }

    // Sync Sidebar
    if (this.sidebarWin && !this.sidebarWin.isDestroyed()) {
      const bounds = this.computeSidebarBounds(anchor)
      this.sidebarWin.setBounds(bounds)
      this.sidebarWin.setAlwaysOnTop(true, 'screen-saver')
      if (this.expanded) {
        this.sidebarWin.setFocusable(true)
        this.sidebarWin.setIgnoreMouseEvents(false)
        if (!this.sidebarWin.isVisible()) {
          this.sidebarWin.show()
        }
      } else {
        this.sidebarWin.setIgnoreMouseEvents(true, { forward: true })
        this.sidebarWin.setFocusable(false)
        if (this.sidebarWin.isFocused()) {
          this.sidebarWin.blur()
        }
        if (this.shouldShowOverlay() || !this.targetState.attached) {
          if (!this.sidebarWin.isVisible()) {
            this.sidebarWin.showInactive()
          }
        } else if (this.sidebarWin.isVisible()) {
          this.sidebarWin.hide()
        }
      }
    }
  }
}
