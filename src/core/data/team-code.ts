import type { ChampionMeta } from '../../shared/data-types'

const MAX_PLANNER_SLOTS = 10

/**
 * Generates the official Riot/Tencent TFT Team Planner import code:
 * "02" + 10 slots of 3-char hex unit code (padded with "000") + setKey (e.g. "TFTSet19").
 */
export function buildTeamPlannerCode(
  unitIds: string[],
  champions: Record<string, ChampionMeta>,
  setKey = 'TFTSet19'
): { code: string; includedUnitIds: string[] } | null {
  const seen = new Set<string>()
  const includedUnitIds: string[] = []
  const codes: string[] = []

  for (const uid of unitIds) {
    if (seen.has(uid)) continue
    const plannerCode = champions[uid]?.plannerCode?.trim()
    if (!plannerCode) continue
    seen.add(uid)
    includedUnitIds.push(uid)
    codes.push(plannerCode)
    if (codes.length >= MAX_PLANNER_SLOTS) break
  }

  if (codes.length === 0) return null

  const versionPrefix = setKey === 'TFTSet13' || setKey === 'TFTSet4_Act2' ? '01' : '02'
  const emptySlot = versionPrefix === '02' ? '000' : '00'

  let encoded = versionPrefix
  for (let i = 0; i < MAX_PLANNER_SLOTS; i++) {
    encoded += codes[i] ?? emptySlot
  }
  encoded += setKey

  return { code: encoded, includedUnitIds }
}
