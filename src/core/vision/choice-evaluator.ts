import type { DataSnapshot, TierGrade } from '../../shared/data-types'
import type {
  ActiveChoiceOverlay,
  ChoiceKind,
  OverlayChoiceBadge
} from '../../shared/vision-types'
import {
  buildArmoryItemLexicon,
  buildAugmentLexicon,
  matchAgainstLexicon
} from './fuzzy-matcher'

const TIER_BASE_SCORE: Record<TierGrade, number> = {
  S: 1.0,
  A: 0.78,
  B: 0.52,
  C: 0.3,
  D: 0.12,
  LOW_SAMPLE: 0.2,
  UNRANKED: 0.0
}

export function evaluateChoiceTexts(
  snapshot: DataSnapshot,
  kind: ChoiceKind,
  rawTexts: string[],
  stageLabel: string,
  targetCompId: string | null
): ActiveChoiceOverlay {
  const targetComp = targetCompId
    ? snapshot.comps.find((c) => c.clusterId === targetCompId) ?? null
    : null
  const targetDetail = targetCompId ? snapshot.compDetails[targetCompId] ?? null : null
  const targetItemStats = targetDetail?.itemStats ?? null

  const lexicon =
    kind === 'augment'
      ? buildAugmentLexicon(snapshot)
      : buildArmoryItemLexicon(snapshot)

  const targetItemIds = new Set<string>()
  const targetTraitIds = new Set<string>(targetComp?.traitTags.map((t) => t.traitId) ?? [])
  for (const b of targetComp?.builds.slice(0, 6) ?? []) {
    for (const iid of b.items) targetItemIds.add(iid)
  }

  const targetAugMap = new Map<string, string>()
  for (const ra of targetComp?.recommendedAugments ?? []) {
    targetAugMap.set(ra.augmentId, ra.tier)
  }

  const pickScores: number[] = []

  const badges: OverlayChoiceBadge[] = rawTexts.map((raw, slotIndex) => {
    const match = matchAgainstLexicon(raw, lexicon)
    if (!match) {
      pickScores.push(-999)
      return {
        slotIndex,
        kind,
        entityId: null,
        rawText: raw,
        name: raw || '未识别',
        tier: 'UNRANKED',
        avgPlacement: null,
        top4Rate: null,
        sampleCount: null,
        isLowSample: true,
        targetBadge: null,
        confidence: 0
      }
    }

    if (kind === 'augment') {
      const aug = snapshot.augments[match.id]
      const tier = aug?.tier ?? 'UNRANKED'
      const targetTier = targetAugMap.get(match.id)
      const isTraitMatch =
        !targetTier &&
        (aug?.associatedTraits ?? []).some((tid) => targetTraitIds.has(tid))

      let score = TIER_BASE_SCORE[tier]
      if (targetTier === 'S') score += 0.55
      else if (targetTier === 'A') score += 0.35
      else if (targetTier === 'B') score += 0.15
      else if (isTraitMatch) score += 0.18
      pickScores.push(score)

      return {
        slotIndex,
        kind,
        entityId: match.id,
        rawText: raw,
        name: aug?.name ?? match.name,
        tier,
        avgPlacement: aug?.avgPlacement ?? null,
        top4Rate: null,
        sampleCount: aug?.sampleCount ?? null,
        isLowSample: tier === 'LOW_SAMPLE' || tier === 'UNRANKED',
        targetBadge: targetTier
          ? `★目标${targetTier}`
          : isTraitMatch
            ? '★羁绊契合'
            : null,
        confidence: match.confidence,
        desc: aug?.desc,
        iconUrl: aug?.iconUrl,
        rarity: aug?.rarity
      }
    }

    // Armory item (Artifact / Radiant / Emblem / Completed / Component)
    const it = snapshot.items[match.id]
    const globalTier = it?.tier ?? 'UNRANKED'
    const globalAvg = it && it.sampleCount > 0 ? it.avgPlacement : null

    const isExactTargetItem = targetItemIds.has(match.id)
    const isTargetEmblem =
      it?.category === 'emblem' &&
      [...targetTraitIds].some(
        (tid) => tid.toLowerCase() === match.id.replace(/_Emblem$/i, '').toLowerCase()
      )

    // Look up per-comp item performance (Artifacts, Radiants, Emblems, Completed)
    const compStat = targetItemStats?.[match.id]
    const hasCompStat = Boolean(compStat && compStat.count >= 30)
    const recommendedUnitName =
      hasCompStat && compStat?.bestUnitId
        ? (snapshot.champions[compStat.bestUnitId]?.name ?? null)
        : null
    const targetDelta =
      hasCompStat && compStat?.placeChange !== null && compStat?.placeChange !== undefined
        ? Number((-compStat.placeChange).toFixed(2))
        : null
    const compAvgPlacement = hasCompStat && compStat ? compStat.avgPlacement : null

    // Build concise target synergy label
    let targetBadge: string | null = null
    if (hasCompStat && recommendedUnitName) {
      if (targetDelta !== null && Math.abs(targetDelta) >= 0.05) {
        const arrow = targetDelta > 0 ? '▲' : '▼'
        targetBadge = `${targetDelta > 0 ? '★' : ''}给${recommendedUnitName} ${arrow}${Math.abs(targetDelta).toFixed(2)}`
      } else {
        targetBadge = `★给${recommendedUnitName}`
      }
    } else if (isExactTargetItem) {
      targetBadge = '⭐目标核心装'
    } else if (isTargetEmblem) {
      targetBadge = '⭐目标羁绊纹章'
    }

    // Composite priority score: prioritize Target Comp performance when a target comp is pinned
    let score = globalAvg !== null ? 5.0 - globalAvg : TIER_BASE_SCORE[globalTier] - 0.5
    if (globalTier === 'LOW_SAMPLE') score -= 0.25

    if (targetComp) {
      if (hasCompStat && compAvgPlacement !== null) {
        const compPart = 5.0 - compAvgPlacement
        const globalPart = globalAvg !== null ? 5.0 - globalAvg : compPart
        const deltaBonus = targetDelta !== null ? targetDelta * 0.45 : 0
        score = compPart * 0.7 + globalPart * 0.3 + deltaBonus
        if (isExactTargetItem || isTargetEmblem) score += 0.35
      } else if (isExactTargetItem || isTargetEmblem) {
        score += 0.65
      } else if (targetItemStats) {
        // Target comp detail is loaded, yet this artifact/item is rarely or never played in this comp -> slight penalty
        score -= 0.35
      }
    }
    pickScores.push(score)

    return {
      slotIndex,
      kind,
      entityId: match.id,
      rawText: raw,
      name: it?.name ?? match.name,
      tier: globalTier,
      avgPlacement: globalAvg,
      top4Rate: it && it.sampleCount > 0 ? it.top4Rate : null,
      sampleCount: it?.sampleCount ?? 0,
      isLowSample: globalTier === 'LOW_SAMPLE' || globalTier === 'UNRANKED',
      targetBadge,
      recommendedUnitName,
      targetDelta,
      compAvgPlacement,
      confidence: match.confidence,
      iconUrl: it?.iconUrl
    }
  })

  // Flag the #1 recommended option when >= 2 valid choices exist
  let bestIdx = -1
  let bestScore = -900
  for (let i = 0; i < pickScores.length; i++) {
    if (badges[i].entityId && pickScores[i] > bestScore) {
      bestScore = pickScores[i]
      bestIdx = i
    }
  }
  if (bestIdx >= 0 && badges.filter((b) => b.entityId).length >= 2) {
    badges[bestIdx].isBestPick = true
  }

  return {
    kind,
    stageLabel,
    badges,
    updatedAt: new Date().toISOString()
  }
}
