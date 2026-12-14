import type {
  AugmentRarity,
  ChampionMeta,
  HexPosition,
  ItemCategory,
  TraitMeta,
  TraitOverridesConfig
} from '../../shared/data-types'

const CDN_BASE = 'https://cdn.metatft.com/file/metatft'

export function buildChampionIconUrl(apiName: string): string {
  return `${CDN_BASE}/champions/${apiName.toLowerCase()}.png`
}

export function buildTraitIconUrl(apiName: string): string {
  return `${CDN_BASE}/traits/${apiName.toLowerCase()}.png`
}

export function buildItemIconUrl(apiName: string): string {
  return `${CDN_BASE}/items/${apiName.toLowerCase()}.png`
}

export function buildAugmentIconUrl(apiName: string): string {
  return `${CDN_BASE}/augments/${apiName.toLowerCase()}.png`
}

export function classifyItemCategory(
  apiName: string,
  composition: string[]
): ItemCategory {
  if (/Component_/i.test(apiName)) return 'component'
  if (/Artifact_/i.test(apiName)) return 'artifact'
  if (/Radiant/i.test(apiName)) return 'radiant'
  if (/_Emblem$/i.test(apiName) || /Emblem/i.test(apiName)) return 'emblem'
  if (composition.length === 2) return 'completed'
  return 'other'
}

export function normalizeAugmentRarity(raw?: string | null): AugmentRarity {
  if (!raw) return 'Unknown'
  const lower = raw.toLowerCase()
  if (lower === 'silver') return 'Silver'
  if (lower === 'gold') return 'Gold'
  if (lower === 'prismatic') return 'Prismatic'
  return 'Unknown'
}

export function isUniqueTrait(
  apiName: string,
  traitName: string,
  championCount: number,
  overrides: TraitOverridesConfig
): boolean {
  if (overrides.forceNonUnique.includes(traitName) || overrides.forceNonUnique.includes(apiName)) {
    return false
  }
  if (overrides.forceUnique.includes(traitName) || overrides.forceUnique.includes(apiName)) {
    return true
  }
  if (/_UniqueTrait$/i.test(apiName)) return true
  return championCount <= 1
}

/**
 * Converts MetaTFT cell_1..cell_28 to visual 4x7 hex coordinates.
 * row 0 = frontline (top of player half, cells 22..28)
 * row 3 = backline (bottom of player half, cells 1..7)
 * col 0..6 = left to right
 */
export function cellToHexCoords(cellInput: string | number): {
  cell: number
  row: number
  col: number
} | null {
  const num =
    typeof cellInput === 'number'
      ? cellInput
      : Number(String(cellInput).replace(/^cell_/i, ''))
  if (!Number.isInteger(num) || num < 1 || num > 28) return null
  const rawRow = Math.floor((num - 1) / 7)
  const col = (num - 1) % 7
  return {
    cell: num,
    row: 3 - rawRow,
    col
  }
}

export interface RawUnitPositionPref {
  unit: string
  positions: Array<{ cell: string; count: number }>
}

/**
 * Assigns each unit in unitIds its best unoccupied hex cell on the 4x7 board.
 */
export function assignUniquePositions(
  unitIds: string[],
  positioningUnits: Record<string, RawUnitPositionPref> | undefined
): HexPosition[] {
  if (!positioningUnits) return []

  // Sort units by strongest peak placement count so key units claim their preferred cell first
  const rankedUnits = [...unitIds].sort((a, b) => {
    const ca = positioningUnits[a]?.positions?.[0]?.count ?? 0
    const cb = positioningUnits[b]?.positions?.[0]?.count ?? 0
    return cb - ca
  })

  const occupied = new Set<number>()
  const assigned: HexPosition[] = []

  for (const unitId of rankedUnits) {
    const prefs = positioningUnits[unitId]?.positions ?? []
    let chosen: { cell: number; row: number; col: number } | null = null

    for (const p of prefs) {
      const coords = cellToHexCoords(p.cell)
      if (coords && !occupied.has(coords.cell)) {
        chosen = coords
        break
      }
    }

    if (!chosen) {
      // Fallback: pick first free cell
      for (let c = 1; c <= 28; c++) {
        if (!occupied.has(c)) {
          chosen = cellToHexCoords(c)
          break
        }
      }
    }

    if (chosen) {
      occupied.add(chosen.cell)
      assigned.push({ unitId, ...chosen })
    }
  }

  return assigned
}

export function formatCompDisplayName(
  nameParts: Array<{ name: string; type: string }> | undefined,
  traits: Record<string, TraitMeta>,
  champions: Record<string, ChampionMeta>,
  fallback: string
): string {
  if (!nameParts || nameParts.length === 0) return fallback
  const translated = nameParts
    .map((part) => {
      if (part.type === 'trait') return traits[part.name]?.name ?? part.name
      if (part.type === 'unit') return champions[part.name]?.name ?? part.name
      return champions[part.name]?.name ?? traits[part.name]?.name ?? part.name
    })
    .filter(Boolean)
  return translated.length > 0 ? translated.join(' ') : fallback
}

export function translateLevellingLabel(raw?: string | null): string {
  if (!raw) return '常规'
  const lower = raw.toLowerCase()
  if (lower.includes('fast 8')) return '速8'
  if (lower.includes('fast 9')) return '速9'
  if (lower.includes('slow roll 5') || lower.includes('lvl 5')) return '5级D'
  if (lower.includes('slow roll 6') || lower.includes('lvl 6')) return '6级D'
  if (lower.includes('slow roll 7') || lower.includes('lvl 7')) return '7级D'
  if (lower.includes('standard')) return '标准'
  return raw
}

export function stripHtmlTags(raw?: string | null): string {
  if (!raw) return ''
  return raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}
