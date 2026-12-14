import type { ChampionMeta } from '../../shared/data-types'

export interface ShopDiffResult {
  purchasedUnitIds: string[]
  refreshed: boolean
}

/**
 * Infers champion purchases by tracking slot transitions (unitId -> empty)
 * combined with gold decrease and stability of the other shop slots.
 */
export class ShopPurchaseTracker {
  private prevSlots: Array<string | null> | null = null
  private prevGold: number | null = null

  reset(): void {
    this.prevSlots = null
    this.prevGold = null
  }

  getLastSlots(): Array<string | null> {
    return this.prevSlots ? [...this.prevSlots] : [null, null, null, null, null]
  }

  update(
    nextSlots: Array<string | null>,
    nextGold: number | null,
    champions: Record<string, ChampionMeta>
  ): ShopDiffResult {
    const normalized: Array<string | null> = [0, 1, 2, 3, 4].map((i) => nextSlots[i] ?? null)

    if (!this.prevSlots) {
      this.prevSlots = normalized
      this.prevGold = nextGold
      return { purchasedUnitIds: [], refreshed: false }
    }

    let replacedDifferent = 0
    let unchangedNonNull = 0
    const disappeared: string[] = []

    for (let i = 0; i < 5; i++) {
      const prev = this.prevSlots[i]
      const curr = normalized[i]
      if (prev && curr) {
        if (prev === curr) unchangedNonNull++
        else replacedDifferent++
      } else if (prev && !curr) {
        disappeared.push(prev)
      }
    }

    // If >= 2 slots swapped to different champions (or a new card appeared in an empty slot),
    // the shop was refreshed (D roll or new round) — do not infer purchases.
    let appearedNew = 0
    for (let i = 0; i < 5; i++) {
      if (!this.prevSlots[i] && normalized[i]) appearedNew++
    }
    const refreshed = replacedDifferent >= 2 || appearedNew >= 1

    const purchasedUnitIds: string[] = []
    if (!refreshed && disappeared.length > 0) {
      const goldSpent =
        this.prevGold !== null && nextGold !== null ? this.prevGold - nextGold : null
      const expectedCost = disappeared.reduce(
        (sum, uid) => sum + (champions[uid]?.cost ?? 1),
        0
      )

      const goldConsistent =
        goldSpent === null
          ? unchangedNonNull >= 1
          : goldSpent >= Math.max(1, expectedCost - 1) && goldSpent <= expectedCost + 8

      if (unchangedNonNull >= 1 || goldConsistent) {
        purchasedUnitIds.push(...disappeared)
      }
    }

    this.prevSlots = normalized
    this.prevGold = nextGold
    return { purchasedUnitIds, refreshed }
  }
}
