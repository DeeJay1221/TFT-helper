import { EventEmitter } from 'node:events'
import { Window } from 'node-screenshots'
import type { TargetWindowState, WindowSummary } from '../shared/types'
import { resolveProcessImage, resolveWindowClientBounds } from './win32-process'

const DEFAULT_PROCESS_FILTER = 'TFTTencentClient-Win64-Shipping.exe'
const POLL_INTERVAL_MS = 500
const MIN_GAME_WINDOW_DIM = 200

function createDetachedState(processFilter: string): TargetWindowState {
  return {
    attached: false,
    processFilter,
    processName: '',
    exePath: '',
    appName: '',
    title: '',
    pid: 0,
    hwnd: 0,
    physicalBounds: { x: 0, y: 0, width: 0, height: 0 },
    isFocused: false,
    isMinimized: false
  }
}

function statesEqual(a: TargetWindowState, b: TargetWindowState): boolean {
  return (
    a.attached === b.attached &&
    a.processFilter === b.processFilter &&
    a.pid === b.pid &&
    a.hwnd === b.hwnd &&
    a.isFocused === b.isFocused &&
    a.isMinimized === b.isMinimized &&
    a.title === b.title &&
    a.physicalBounds.x === b.physicalBounds.x &&
    a.physicalBounds.y === b.physicalBounds.y &&
    a.physicalBounds.width === b.physicalBounds.width &&
    a.physicalBounds.height === b.physicalBounds.height
  )
}

export class WindowTracker extends EventEmitter {
  private processFilter: string
  private timer: NodeJS.Timeout | null = null
  private currentState: TargetWindowState
  private ownPid: number

  constructor(processFilter = DEFAULT_PROCESS_FILTER) {
    super()
    this.processFilter = processFilter
    this.ownPid = process.pid
    this.currentState = createDetachedState(processFilter)
  }

  getState(): TargetWindowState {
    return this.currentState
  }

  getProcessFilter(): string {
    return this.processFilter
  }

  setProcessFilter(filter: string): void {
    const trimmed = filter.trim() || DEFAULT_PROCESS_FILTER
    if (trimmed === this.processFilter) return
    this.processFilter = trimmed
    this.pollNow()
  }

  start(): void {
    if (this.timer) return
    this.pollNow()
    this.timer = setInterval(() => this.pollNow(), POLL_INTERVAL_MS)
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  listVisibleWindows(): WindowSummary[] {
    const out: WindowSummary[] = []
    let all: Window[] = []
    try {
      all = Window.all()
    } catch {
      return out
    }

    for (const win of all) {
      try {
        const pid = win.pid()
        if (pid === this.ownPid) continue
        const width = win.width()
        const height = win.height()
        if (width < MIN_GAME_WINDOW_DIM || height < MIN_GAME_WINDOW_DIM) continue

        const title = win.title() || ''
        const appName = win.appName() || ''
        const { processName } = resolveProcessImage(pid)
        if (!title && !processName && !appName) continue

        out.push({
          hwnd: win.id(),
          pid,
          processName: processName || appName,
          appName,
          title,
          bounds: {
            x: win.x(),
            y: win.y(),
            width,
            height
          },
          isFocused: win.isFocused(),
          isMinimized: win.isMinimized()
        })
      } catch {
        // Window may close between enumeration and property read
      }
    }
    return out
  }

  pollNow(): TargetWindowState {
    const needle = this.processFilter.toLowerCase()
    let bestMatch: TargetWindowState | null = null
    let bestArea = -1

    try {
      const windows = Window.all()
      for (const win of windows) {
        try {
          const pid = win.pid()
          if (pid === this.ownPid) continue

          const width = win.width()
          const height = win.height()
          const isMinimized = win.isMinimized()
          if (!isMinimized && (width < MIN_GAME_WINDOW_DIM || height < MIN_GAME_WINDOW_DIM)) {
            continue
          }

          const title = win.title() || ''
          const appName = win.appName() || ''
          const { exePath, processName } = resolveProcessImage(pid)

          // Never attach to our own helper windows
          if (title.includes('TFT Helper')) continue

          const isDefaultTftFilter = needle.includes('tfttencentclient')
          const exactTftWindow =
            isDefaultTftFilter &&
            (appName.trim().toLowerCase() === 'tft' || title.trim().toLowerCase() === 'tft') &&
            (isMinimized || (width >= 800 && height >= 600))

          const matches =
            exactTftWindow ||
            (processName && processName.toLowerCase().includes(needle)) ||
            (exePath && exePath.toLowerCase().includes(needle)) ||
            (appName && appName.toLowerCase().includes(needle)) ||
            (title && title.toLowerCase().includes(needle))

          if (!matches) continue

          const area = Math.max(0, width) * Math.max(0, height)
          if (area > bestArea) {
            bestArea = area
            const hwnd = win.id()
            const clientBounds = !isMinimized ? resolveWindowClientBounds(hwnd) : null
            bestMatch = {
              attached: true,
              processFilter: this.processFilter,
              processName:
                processName ||
                (exactTftWindow ? 'TFTTencentClient-Win64-Shipping.exe' : appName || this.processFilter),
              exePath,
              appName,
              title: title.trim(),
              pid,
              hwnd,
              physicalBounds: clientBounds ?? {
                x: win.x(),
                y: win.y(),
                width,
                height
              },
              isFocused: win.isFocused(),
              isMinimized
            }
          }
        } catch {
          // Ignore transient window handle failures
        }
      }
    } catch {
      // Enumeration failed
    }

    const nextState = bestMatch ?? createDetachedState(this.processFilter)
    if (!statesEqual(this.currentState, nextState)) {
      this.currentState = nextState
      this.emit('update', nextState)
    }
    return this.currentState
  }
}
