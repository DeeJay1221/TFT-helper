import type { FrameDiagnostics } from './types'

export type PixelFormat = 'rgba' | 'bgra'

/**
 * Samples raw 4-channel RGBA/BGRA pixel buffer to detect black screens
 * (common failure mode under anti-cheat or exclusive D3D12 fullscreen).
 */
export function analyzePixelBuffer(
  buffer: Uint8Array,
  width: number,
  height: number,
  format: PixelFormat,
  latencyMs: number,
  stride = 8
): FrameDiagnostics {
  const expectedLength = width * height * 4
  if (width <= 0 || height <= 0 || buffer.length < expectedLength) {
    return {
      width,
      height,
      meanLuminance: 0,
      nonBlackRatio: 0,
      isLikelyBlack: true,
      latencyMs
    }
  }

  const step = Math.max(1, stride)
  let sampled = 0
  let lumSum = 0
  let nonBlack = 0

  const rOff = format === 'rgba' ? 0 : 2
  const gOff = 1
  const bOff = format === 'rgba' ? 2 : 0

  for (let y = 0; y < height; y += step) {
    const rowOffset = y * width * 4
    for (let x = 0; x < width; x += step) {
      const idx = rowOffset + x * 4
      const r = buffer[idx + rOff]
      const g = buffer[idx + gOff]
      const b = buffer[idx + bOff]
      // Rec. 709 luma approximation
      const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
      lumSum += lum
      if (lum > 8) {
        nonBlack++
      }
      sampled++
    }
  }

  const meanLuminance = sampled > 0 ? Number((lumSum / sampled).toFixed(2)) : 0
  const nonBlackRatio = sampled > 0 ? Number((nonBlack / sampled).toFixed(4)) : 0
  const isLikelyBlack = meanLuminance < 2.5 || nonBlackRatio < 0.01

  return {
    width,
    height,
    meanLuminance,
    nonBlackRatio,
    isLikelyBlack,
    latencyMs: Math.round(latencyMs)
  }
}
