import koffi from 'koffi'
import type { PixelRect } from '../shared/types'

const TH32CS_SNAPPROCESS = 0x00000002

interface ProcessEntry32W {
  dwSize: number
  cntUsage: number
  th32ProcessID: number
  th32DefaultHeapID: number
  th32ModuleID: number
  cntThreads: number
  th32ParentProcessID: number
  pcPriClassBase: number
  dwFlags: number
  szExeFile: number[]
}

interface Win32ToolhelpBindings {
  structSize: number
  CreateToolhelp32Snapshot: (flags: number, pid: number) => unknown
  Process32FirstW: (snapshot: unknown, entry: ProcessEntry32W) => number
  Process32NextW: (snapshot: unknown, entry: ProcessEntry32W) => number
  CloseHandle: (handle: unknown) => number
}

let bindings: Win32ToolhelpBindings | null = null
let bindingsInitFailed = false

function getToolhelpBindings(): Win32ToolhelpBindings | null {
  if (bindings) return bindings
  if (bindingsInitFailed || process.platform !== 'win32') return null
  try {
    const kernel32 = koffi.load('kernel32.dll')
    const PROCESSENTRY32W = koffi.struct('PROCESSENTRY32W', {
      dwSize: 'uint32',
      cntUsage: 'uint32',
      th32ProcessID: 'uint32',
      th32DefaultHeapID: 'uintptr_t',
      th32ModuleID: 'uint32',
      cntThreads: 'uint32',
      th32ParentProcessID: 'uint32',
      pcPriClassBase: 'int32',
      dwFlags: 'uint32',
      szExeFile: koffi.array('uint16', 260)
    })
    bindings = {
      structSize: koffi.sizeof(PROCESSENTRY32W),
      CreateToolhelp32Snapshot: kernel32.func(
        'void* __stdcall CreateToolhelp32Snapshot(uint32 dwFlags, uint32 th32ProcessID)'
      ),
      Process32FirstW: kernel32.func(
        'int __stdcall Process32FirstW(void* hSnapshot, _Inout_ PROCESSENTRY32W* lppe)'
      ),
      Process32NextW: kernel32.func(
        'int __stdcall Process32NextW(void* hSnapshot, _Inout_ PROCESSENTRY32W* lppe)'
      ),
      CloseHandle: kernel32.func('int __stdcall CloseHandle(void* hObject)')
    }
    return bindings
  } catch {
    bindingsInitFailed = true
    return null
  }
}

let snapshotMap = new Map<number, string>()
let snapshotExpiresAt = 0
const SNAPSHOT_TTL_MS = 2_000

function refreshProcessSnapshot(): void {
  const api = getToolhelpBindings()
  if (!api) return

  const next = new Map<number, string>()
  try {
    const handle = api.CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
    if (!handle) return
    try {
      const entry: ProcessEntry32W = {
        dwSize: api.structSize,
        cntUsage: 0,
        th32ProcessID: 0,
        th32DefaultHeapID: 0,
        th32ModuleID: 0,
        cntThreads: 0,
        th32ParentProcessID: 0,
        pcPriClassBase: 0,
        dwFlags: 0,
        szExeFile: new Array(260).fill(0)
      }
      if (api.Process32FirstW(handle, entry)) {
        do {
          const nullIdx = entry.szExeFile.indexOf(0)
          const chars = nullIdx >= 0 ? entry.szExeFile.slice(0, nullIdx) : entry.szExeFile
          const exeName = String.fromCharCode(...chars)
          if (exeName) {
            next.set(entry.th32ProcessID, exeName)
          }
        } while (api.Process32NextW(handle, entry))
      }
    } finally {
      api.CloseHandle(handle)
    }
  } catch {
    return
  }

  snapshotMap = next
  snapshotExpiresAt = Date.now() + SNAPSHOT_TTL_MS
}

/**
 * Resolves executable basename for any PID using CreateToolhelp32Snapshot.
 * Never calls OpenProcess, so ACE-protected processes (TFTTencentClient-Win64-Shipping.exe)
 * are resolved cleanly without touching protected handles.
 */
export function resolveProcessImage(pid: number): { exePath: string; processName: string } {
  if (pid <= 0) {
    return { exePath: '', processName: '' }
  }

  const now = Date.now()
  if (now >= snapshotExpiresAt || !snapshotMap.has(pid)) {
    refreshProcessSnapshot()
  }

  const processName = snapshotMap.get(pid) ?? ''
  return { exePath: processName, processName }
}

interface Win32Rect {
  left: number
  top: number
  right: number
  bottom: number
}

interface Win32Point {
  x: number
  y: number
}

interface Win32UserBindings {
  GetClientRect: (hwnd: number, rect: Win32Rect) => number
  ClientToScreen: (hwnd: number, point: Win32Point) => number
}

let userBindings: Win32UserBindings | null = null
let userBindingsFailed = false

function getUserBindings(): Win32UserBindings | null {
  if (userBindings) return userBindings
  if (userBindingsFailed || process.platform !== 'win32') return null
  try {
    const user32 = koffi.load('user32.dll')
    const RECT = koffi.struct('WIN32_RECT', {
      left: 'int32',
      top: 'int32',
      right: 'int32',
      bottom: 'int32'
    })
    const POINT = koffi.struct('WIN32_POINT', {
      x: 'int32',
      y: 'int32'
    })
    userBindings = {
      GetClientRect: user32.func('int __stdcall GetClientRect(uintptr_t hWnd, _Out_ WIN32_RECT* lpRect)'),
      ClientToScreen: user32.func('int __stdcall ClientToScreen(uintptr_t hWnd, _Inout_ WIN32_POINT* lpPoint)')
    }
    void RECT
    void POINT
    return userBindings
  } catch {
    userBindingsFailed = true
    return null
  }
}

/**
 * Resolves the pure client-area bounds of a window in physical screen coordinates,
 * excluding Windows title bar & frame borders (so windowed mode aligns cleanly too).
 */
export function resolveWindowClientBounds(hwnd: number): PixelRect | null {
  if (!hwnd || hwnd <= 0) return null
  const api = getUserBindings()
  if (!api) return null

  try {
    const rect: Win32Rect = { left: 0, top: 0, right: 0, bottom: 0 }
    if (!api.GetClientRect(hwnd, rect)) return null
    const width = rect.right - rect.left
    const height = rect.bottom - rect.top
    if (width <= 0 || height <= 0) return null

    const origin: Win32Point = { x: rect.left, y: rect.top }
    if (!api.ClientToScreen(hwnd, origin)) return null

    return {
      x: origin.x,
      y: origin.y,
      width,
      height
    }
  } catch {
    return null
  }
}
