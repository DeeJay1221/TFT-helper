import type { DataSnapshot } from '../../shared/data-types'
import type { FuzzyMatchResult, LexiconEntry } from '../../shared/vision-types'

export function normalizeOcrText(raw: string): string {
  return raw
    .trim()
    .replace(/＋/g, '+')
    .replace(/Ⅰ/g, 'i')
    .replace(/Ⅱ/g, 'ii')
    .replace(/Ⅲ/g, 'iii')
    .replace(/[\s【】[\]()（）·•.,，。：:；;“”"'—\-_]/g, '')
    .toLowerCase()
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length
  const n = b.length
  if (m === 0) return n
  if (n === 0) return m

  let prev = new Int32Array(n + 1)
  let curr = new Int32Array(n + 1)
  for (let j = 0; j <= n; j++) prev[j] = j

  for (let i = 1; i <= m; i++) {
    curr[0] = i
    const ca = a.charCodeAt(i - 1)
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
    }
    const tmp = prev
    prev = curr
    curr = tmp
  }
  return prev[n]
}

function bigramDice(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) {
    return a === b ? 1 : 0
  }
  const bigramsA = new Map<string, number>()
  for (let i = 0; i < a.length - 1; i++) {
    const bg = a.slice(i, i + 2)
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1)
  }
  let overlap = 0
  for (let i = 0; i < b.length - 1; i++) {
    const bg = b.slice(i, i + 2)
    const cnt = bigramsA.get(bg) ?? 0
    if (cnt > 0) {
      overlap++
      bigramsA.set(bg, cnt - 1)
    }
  }
  return (2 * overlap) / (a.length - 1 + (b.length - 1))
}

export function computeTextSimilarity(rawA: string, rawB: string): number {
  const a = normalizeOcrText(rawA)
  const b = normalizeOcrText(rawB)
  if (!a || !b) return 0
  if (a === b) return 1

  // Distinguish trailing '+' variants (e.g. 高级贷款 vs 高级贷款+)
  const aPlus = a.endsWith('+')
  const bPlus = b.endsWith('+')
  const plusPenalty = aPlus !== bPlus ? 0.08 : 0

  const maxLen = Math.max(a.length, b.length)
  const levSim = 1 - levenshteinDistance(a, b) / maxLen
  const dice = bigramDice(a, b)
  let score = 0.68 * levSim + 0.32 * dice - plusPenalty

  // Small boost if one cleanly contains the other (handles noisy OCR prefix/suffix)
  if (a.length >= 2 && b.length >= 2 && (a.includes(b) || b.includes(a))) {
    score = Math.max(score, Math.min(0.92, (Math.min(a.length, b.length) / maxLen) + 0.15) - plusPenalty)
  }

  return Number(Math.max(0, Math.min(1, score)).toFixed(4))
}

export function matchAgainstLexicon(
  rawText: string,
  lexicon: LexiconEntry[],
  minConfidence = 0.52
): FuzzyMatchResult | null {
  const norm = normalizeOcrText(rawText)
  if (!norm) return null

  let best: FuzzyMatchResult | null = null

  for (const entry of lexicon) {
    let sim = computeTextSimilarity(norm, entry.name)
    if (entry.aliases) {
      for (const alias of entry.aliases) {
        const aliasSim = computeTextSimilarity(norm, alias)
        if (aliasSim > sim) sim = aliasSim
      }
    }
    if (sim >= minConfidence && (!best || sim > best.confidence)) {
      best = {
        id: entry.id,
        name: entry.name,
        confidence: sim
      }
      if (sim === 1) break
    }
  }

  return best
}

export function buildAugmentLexicon(snapshot: DataSnapshot): LexiconEntry[] {
  return Object.values(snapshot.augments).map((a) => ({
    id: a.id,
    name: a.name,
    aliases: a.enName && a.enName !== a.name ? [a.enName] : undefined
  }))
}

export function buildArmoryItemLexicon(snapshot: DataSnapshot): LexiconEntry[] {
  return Object.values(snapshot.items)
    .filter((it) => it.category !== 'other')
    .map((it) => ({
      id: it.id,
      name: it.name,
      // Radiant items often appear without "光明版" prefix in short titles; allow both
      aliases: it.name.startsWith('光明版') ? [it.name.replace(/^光明版/, '')] : undefined
    }))
}

export function buildChampionLexicon(snapshot: DataSnapshot): LexiconEntry[] {
  return Object.values(snapshot.champions)
    .filter((c) => c.id.startsWith('DA_') && c.cost > 0 && c.traitIds.length > 0)
    .map((c) => ({
      id: c.id,
      name: c.name
    }))
}
