import type { DataSnapshot } from '../../shared/data-types'
import type { DetectedTraitStatus } from '../../shared/vision-types'
import { buildChampionLexicon, matchAgainstLexicon } from './fuzzy-matcher'

export interface OcrBoxLine {
  text: string
  mean: number
  /** Normalized center X within the cropped ROI [0..1] */
  relX: number
  /** Normalized center Y within the cropped ROI [0..1] */
  relY: number
}

export function isChoiceScreenHeader(texts: string[]): boolean {
  const joined = texts.join('').replace(/\s+/g, '')
  if (!joined) return false
  return /选择[一1]?[个件项]?|强化符文|武器库/.test(joined)
}

export function parseStageRound(
  texts: string[]
): { stage: number; round: number; label: string } | null {
  const joined = texts.join(' ')
  const m = joined.match(/([1-7])\s*[-－—]\s*([1-7])/)
  if (!m) return null
  const stage = Number(m[1])
  const round = Number(m[2])
  return { stage, round, label: `${stage}-${round}` }
}

export function parsePlayerLevel(texts: string[]): number | null {
  const joined = texts.join(' ')
  const m = joined.match(/(\d{1,2})\s*级/) ?? joined.match(/\b(10|[1-9])\b/)
  if (!m) return null
  const lvl = Number(m[1])
  if (lvl < 1 || lvl > 10) return null
  return lvl
}

export function parsePlayerGold(texts: string[]): number | null {
  const joined = texts.join(' ')
  const m = joined.match(/\b(\d{1,3})\b/)
  if (!m) return null
  return Number(m[1])
}

/**
 * Extracts all champion IDs from OCR text lines inside the in-game Team Planner
 * filtered by "合奏" (e.g. ["合奏", "凯南 瑟提 卡尔萨斯 伊芙琳", "巴德 崔斯特 娑娜"]).
 */
export function parseEnsembleChampions(
  texts: string[],
  snapshot: DataSnapshot
): string[] {
  const lexicon = buildChampionLexicon(snapshot)
  const found: string[] = []
  const seen = new Set<string>()

  const skipWords = new Set(['合奏', '筛选', '小队规划器', '清除', '快照', '撤销'])

  for (const line of texts) {
    const tokens = line
      .split(/[\s,，|/]+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0 && !/^\d+$/.test(t) && !skipWords.has(t))

    for (const token of tokens) {
      // Skip 1-char ASCII noise like "D", "O"
      if (/^[A-Za-z0-9]$/.test(token)) continue
      const match = matchAgainstLexicon(token, lexicon, 0.72)
      if (match && !seen.has(match.id)) {
        seen.add(match.id)
        found.push(match.id)
      }
    }
  }

  return found
}

export function parseTraitPanelNames(
  texts: string[],
  snapshot: DataSnapshot
): string[] {
  const traitLexicon = Object.values(snapshot.traits).map((t) => ({
    id: t.id,
    name: t.name
  }))
  const found: string[] = []
  const seen = new Set<string>()

  for (const line of texts) {
    // Strip leading/trailing digits & separators like "2 主宰" -> "主宰"
    const cleaned = line.replace(/[0-9>/>/·\s]+/g, '').trim()
    if (cleaned.length < 2) continue
    const m = matchAgainstLexicon(cleaned, traitLexicon, 0.75)
    if (m && !seen.has(m.id)) {
      seen.add(m.id)
      found.push(m.id)
    }
  }
  return found
}

/**
 * Splits armory OCR lines (e.g. ["虚空护手 黎明核心 斯塔缇克电刃 智慧末刃"])
 * into individual option labels (supports 2..5 card armories).
 */
export function parseArmoryOptionLabels(texts: string[]): string[] {
  const labels: string[] = []
  for (const line of texts) {
    const parts = line
      .split(/[\s,，|/]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2 && !/^\d+$/.test(s))
    for (const p of parts) {
      labels.push(p)
    }
  }
  return labels.slice(0, 5)
}

/**
 * Parses the 9 fixed rows of the left Trait Panel using OCR bounding-box Y positions
 * combined with per-row hex-icon activation flags (bright colored hex = active).
 */
export function parseTraitRowsWithBoxes(
  boxes: OcrBoxLine[],
  rowIconActive: boolean[],
  snapshot: DataSnapshot
): DetectedTraitStatus[] {
  const traitLexicon = Object.values(snapshot.traits).map((t) => ({
    id: t.id,
    name: t.name
  }))

  // 9 fixed rows in traitPanel (y: 0.232..0.722 -> height 0.49 of 1440 = 706px; row pitch ~73.8px = 0.1045)
  const ROW_COUNT = 9
  const rowTexts: string[][] = Array.from({ length: ROW_COUNT }, () => [])

  for (const b of boxes) {
    // Each row spans ~0.1045 in relY; title sits around 0.05 + i*0.1045, sub-line at +0.038
    const idx = Math.max(0, Math.min(ROW_COUNT - 1, Math.floor((b.relY - 0.01) / 0.1045)))
    rowTexts[idx].push(b.text)
  }

  const results: DetectedTraitStatus[] = []
  const seen = new Set<string>()

  for (let i = 0; i < ROW_COUNT; i++) {
    const lines = rowTexts[i]
    if (lines.length === 0) continue

    let matchedTraitId: string | null = null
    let parsedCount: number | null = null
    let subLineHasArrow = false
    let subLineHasSlash = false

    for (const raw of lines) {
      if (raw.includes('>')) subLineHasArrow = true
      if (raw.includes('/')) subLineHasSlash = true

      // Check leading count on title line, e.g. "4 主宰" or "2 主宰"
      const leadNum = raw.match(/^\s*(\d{1,2})\s+[\u4e00-\u9fa5A-Za-z]/)
      if (leadNum) {
        parsedCount = Number(leadNum[1])
      }

      // Check inactive fraction like "1/2" or "2/3"
      const frac = raw.match(/(\d)\s*\/\s*(\d)/)
      if (frac && parsedCount === null) {
        parsedCount = Number(frac[1])
      }

      // Match trait name
      const cleaned = raw.replace(/[0-9>/>/·\s]+/g, '').trim()
      if (!matchedTraitId && cleaned.length >= 2) {
        const m = matchAgainstLexicon(cleaned, traitLexicon, 0.72)
        if (m) matchedTraitId = m.id
      }
    }

    if (!matchedTraitId || seen.has(matchedTraitId)) continue
    seen.add(matchedTraitId)

    const meta = snapshot.traits[matchedTraitId]
    if (!meta) continue

    // Active if hex icon is bright colored OR sub-line shows breakpoint ladder ">", unless sub-line explicitly shows "/"
    const iconActive = Boolean(rowIconActive[i])
    const active = subLineHasArrow || (iconActive && !subLineHasSlash)
    const finalCount = parsedCount ?? (active ? meta.minUnits : 1)

    results.push({
      traitId: matchedTraitId,
      name: meta.name,
      active,
      count: finalCount,
      minUnits: meta.minUnits,
      isUnique: meta.isUnique
    })
  }

  return results
}
