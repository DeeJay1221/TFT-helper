import type { TftPreloadApi } from '../preload/index'

declare global {
  interface Window {
    tftApi: TftPreloadApi
  }
}

export {}
