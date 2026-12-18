import type {
  BoardVariation,
  ChampionMeta,
  CompAugmentRec,
  CompDetail,
  CompItemStat,
  CompSummary,
  CompTraitTag,
  DataFilterConfig,
  DataSnapshot,
  ItemMeta,
  LevelTiming,
  RankedAugment,
  RankedItem,
  TierGrade,
  TraitMeta,
  UnitBuildOption,
  UnitBuildRecommendation,
  UnitSingleItemStat
} from '../../shared/data-types'
import type { FetchSnapshotContext, TftDataAdapter } from './adapter'
import {
  assignUniquePositions,
  buildAugmentIconUrl,
  buildChampionIconUrl,
  buildItemIconUrl,
  buildTraitIconUrl,
  classifyItemCategory,
  formatCompDisplayName,
  isUniqueTrait,
  normalizeAugmentRarity,
  stripHtmlTags,
  translateLevellingLabel,
  type RawUnitPositionPref
} from './normalizer'
import {
  assignPercentileTiers,
  computeCarouselPriority,
  computePlacementMetrics
} from './tier-calculator'

const METATFT_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  Origin: 'https://www.metatft.com',
  Referer: 'https://www.metatft.com/'
}

const API_BASE = 'https://api-hc.metatft.com'
const DATA_BASE = 'https://data.metatft.com'

export type FetchLike = (
  input: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal }
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

async function fetchJson<T>(
  fetcher: FetchLike,
  url: string,
  timeoutMs = 25_000
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetcher(url, {
      headers: METATFT_HEADERS,
      signal: controller.signal
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} fetching ${url}`)
    }
    return (await res.json()) as T
  } finally {
    clearTimeout(timer)
  }
}

interface RawLookupFile {
  units?: Array<{
    apiName: string
    name: string
    cost?: number
    code?: string
    traits?: string[]
    traitApiNames?: string[]
    unlock?: {
      manual_conditions?: string
      conditions?: Array<{ text?: string }>
    }
  }>
  traits?: Array<{
    apiName: string
    name: string
    effects?: Array<{ minUnits?: number }>
  }>
  items?: Array<{
    apiName: string
    name: string
    composition?: string[]
    desc?: string
  }>
  augments?: Array<{
    apiName: string
    name: string
    en_name?: string
    rarity?: string
    rounds?: string[]
    desc?: string
    associatedTraits?: string[]
  }>
}

interface RawCompsDataResponse {
  results: {
    data: {
      cluster_id: number
      tft_set: string
      cluster_details: Record<
        string,
        {
          Cluster: number
          units_string?: string
          traits_string?: string
          name?: Array<{ name: string; type: string; score?: number }>
          name_string?: string
          overall?: { count?: number; avg?: number }
          stars?: string[]
          stars_4?: string[]
          builds?: Array<{
            unit: string
            buildName?: string[]
            count?: number
            avg?: number
            place_change?: number
          }>
          top_itemNames?: Array<{ itemNames: string; count?: number }>
          levelling?: string
        }
      >
    }
  }
}

interface RawCompsStatsResponse {
  results: Array<{
    cluster: string
    places: number[]
    count?: number
  }>
}

interface RawItemsStatsResponse {
  results: Array<{
    itemName: string
    places: number[]
  }>
}

interface RawUnitItemsProcessedResponse {
  itemNames?: Record<
    string,
    {
      itemName?: string
      units?: Array<{ unit?: string }>
    }
  >
}

interface RawAugmentsTiersResponse {
  content?: {
    content?: {
      tierList?: Array<{
        label?: string
        content?: Array<{ id: string; type?: string }>
      }>
    }
  }
}

interface RawCompAugmentTiersResponse {
  results?: Record<
    string,
    {
      augments?: Array<{ id: string; tier: string }>
    }
  >
}

interface RawCompDetailsResponse {
  results: {
    cluster: string
    levels?: Array<{ stage?: string; round?: string; count?: number; level?: number }>
    positioning?: {
      units?: Record<string, RawUnitPositionPref>
    }
    builds?: Array<{
      unit?: string
      buildName?: string[]
      count?: number
      avg?: number
      place_change?: number
      score?: number
    }>
    itemNames?: Array<{
      itemNames?: string
      count?: number
      avg?: number
      units?: Array<{
        units?: string
        count?: number
        avg?: number
        place_change?: number
        unit_pick?: number
      }>
    }>
    early_options?: Record<
      string,
      Array<{
        level?: number
        unit_list?: string
        count?: number
        avg?: number
        win?: number
      }>
    >
    options?: Record<
      string,
      Array<{
        units_list?: string
        count?: number
        avg?: number
      }>
    >
  }
}

function parseTraitTag(raw: string): CompTraitTag | null {
  const m = raw.trim().match(/^(.+)_(\d+)$/)
  if (!m) return null
  return { traitId: m[1], level: Number(m[2]) }
}

function toCuratedTierGrade(label?: string): TierGrade {
  const u = (label ?? '').trim().toUpperCase()
  if (u === 'S' || u === 'A' || u === 'B' || u === 'C' || u === 'D') return u
  return 'UNRANKED'
}

export class MetaTftAdapter implements TftDataAdapter {
  readonly name = 'metatft'
  private fetcher: FetchLike

  constructor(fetcher: FetchLike = globalThis.fetch.bind(globalThis)) {
    this.fetcher = fetcher
  }

  async fetchSnapshot(ctx: FetchSnapshotContext): Promise<DataSnapshot> {
    const filter: DataFilterConfig = {
      ...ctx.tierRules.dataFilter,
      ...ctx.filterOverride
    }
    const rankParam = filter.ranks.join(',')

    // 1. Fetch comps_data first to discover active set & clusterGroupId
    const compsDataResp = await fetchJson<RawCompsDataResponse>(
      this.fetcher,
      `${API_BASE}/tft-comps-api/comps_data?queue=${filter.queue}`
    )
    const setName = compsDataResp.results.data.tft_set || 'TFTSet19'
    const clusterGroupId = compsDataResp.results.data.cluster_id

    // 2. Fetch zh_cn lookup, stats, items, augments in parallel
    const statsUrl = (patch: string, days: number) =>
      `${API_BASE}/tft-comps-api/comps_stats?queue=${filter.queue}&patch=${encodeURIComponent(patch)}&days=${days}&rank=${encodeURIComponent(rankParam)}&permit_filter_adjustment=true`
    const itemsUrl = (patch: string, days: number) =>
      `${API_BASE}/tft-stat-api/items?queue=${filter.queue}&patch=${encodeURIComponent(patch)}&days=${days}&rank=${encodeURIComponent(rankParam)}`

    const [
      lookup,
      compsStatsInitial,
      itemsStatsInitial,
      augmentTiersResp,
      compAugTiersResp,
      unitItemsProcResp
    ] = await Promise.all([
      fetchJson<RawLookupFile>(
        this.fetcher,
        `${DATA_BASE}/lookups/${setName}_latest_zh_cn.json`
      ),
      fetchJson<RawCompsStatsResponse>(this.fetcher, statsUrl(filter.patch, filter.days)),
      fetchJson<RawItemsStatsResponse>(this.fetcher, itemsUrl(filter.patch, filter.days)),
      fetchJson<RawAugmentsTiersResponse>(
        this.fetcher,
        `${API_BASE}/tft-stat-api/augments_tiers`
      ).catch(() => ({}) as RawAugmentsTiersResponse),
      fetchJson<RawCompAugmentTiersResponse>(
        this.fetcher,
        `${API_BASE}/tft-comps-api/comp_augment_tiers?cluster_id=${clusterGroupId}`
      ).catch(() => ({}) as RawCompAugmentTiersResponse),
      fetchJson<RawUnitItemsProcessedResponse>(
        this.fetcher,
        `${API_BASE}/tft-comps-api/unit_items_processed?queue=${filter.queue}`
      ).catch(() => ({}) as RawUnitItemsProcessedResponse)
    ])

    // 3. Automatic low-sample patch fallback
    let compsStatsResp = compsStatsInitial
    let itemsStatsResp = itemsStatsInitial
    let totalGames =
      compsStatsResp.results.find((r) => r.cluster === '')?.places?.[0] ?? 0
    let isFallbackPatch = false
    let effectiveDays = filter.days
    let patchLabel = filter.patch

    if (
      totalGames < filter.fallbackToPreviousPatchMinGames &&
      filter.patch === 'current'
    ) {
      try {
        const [fbStats, fbItems] = await Promise.all([
          fetchJson<RawCompsStatsResponse>(
            this.fetcher,
            statsUrl('all', Math.max(filter.days, 7))
          ),
          fetchJson<RawItemsStatsResponse>(
            this.fetcher,
            itemsUrl('all', Math.max(filter.days, 7))
          )
        ])
        const fbTotal = fbStats.results.find((r) => r.cluster === '')?.places?.[0] ?? 0
        if (fbTotal > totalGames) {
          compsStatsResp = fbStats
          itemsStatsResp = fbItems
          totalGames = fbTotal
          isFallbackPatch = true
          effectiveDays = Math.max(filter.days, 7)
          patchLabel = 'current+previous'
        }
      } catch {
        // Keep initial response if fallback fails
      }
    }

    // 4. Build Champions & Traits static maps
    const unlockByName = new Map(
      ctx.unlocks.champions.map((c) => [c.name, c])
    )

    const champions: Record<string, ChampionMeta> = {}
    const traitChampCounts = new Map<string, number>()

    for (const u of lookup.units ?? []) {
      const traitIds = u.traitApiNames ?? []
      const traitNames = u.traits ?? []
      if (!u.apiName) continue
      const cfgUnlock = unlockByName.get(u.name)
      const apiUnlockText =
        u.unlock?.manual_conditions || u.unlock?.conditions?.[0]?.text || ''
      const unlockCondition = cfgUnlock?.conditionText || apiUnlockText || undefined
      const isUnlockable = Boolean(unlockCondition)

      champions[u.apiName] = {
        id: u.apiName,
        name: u.name || u.apiName,
        cost: u.cost ?? 0,
        traits: traitNames,
        traitIds,
        iconUrl: buildChampionIconUrl(u.apiName),
        plannerCode: u.code || undefined,
        isUnlockable,
        unlockCondition,
        unlockMinLevel: cfgUnlock?.minLevel ?? null
      }

      if (traitIds.length > 0 && (u.cost ?? 0) > 0) {
        for (const tid of traitIds) {
          traitChampCounts.set(tid, (traitChampCounts.get(tid) ?? 0) + 1)
        }
      }
    }

    const traits: Record<string, TraitMeta> = {}
    for (const t of lookup.traits ?? []) {
      if (!t.apiName) continue
      const breakpoints = (t.effects ?? [])
        .map((e) => e.minUnits ?? 0)
        .filter((n) => n > 0)
        .sort((a, b) => a - b)
      const champCount = traitChampCounts.get(t.apiName) ?? 0
      const minUnitsOverride = ctx.traitOverrides.minUnitsOverrides?.[t.apiName]
      const minUnits = minUnitsOverride ?? breakpoints[0] ?? 1
      traits[t.apiName] = {
        id: t.apiName,
        name: t.name || t.apiName,
        iconUrl: buildTraitIconUrl(t.apiName),
        minUnits,
        breakpoints: breakpoints.length > 0 ? breakpoints : [minUnits],
        isUnique: isUniqueTrait(t.apiName, t.name || '', champCount, ctx.traitOverrides),
        isEnsemble: t.name === ctx.traitOverrides.ensembleTraitName
      }
    }

    // 5. Build Items metadata & compute per-category percentile tiers
    const itemMetas: Record<string, ItemMeta> = {}
    for (const it of lookup.items ?? []) {
      if (!it.apiName) continue
      const composition = it.composition ?? []
      itemMetas[it.apiName] = {
        id: it.apiName,
        name: it.name || it.apiName,
        category: classifyItemCategory(it.apiName, composition),
        composition,
        iconUrl: buildItemIconUrl(it.apiName),
        desc: stripHtmlTags(it.desc) || undefined
      }
    }

    const unmappedItems = new Set<string>()
    const itemStatsMap = new Map<string, ReturnType<typeof computePlacementMetrics>>()
    for (const row of itemsStatsResp.results ?? []) {
      if (!row.itemName) continue
      if (!itemMetas[row.itemName]) {
        unmappedItems.add(row.itemName)
        itemMetas[row.itemName] = {
          id: row.itemName,
          name: row.itemName,
          category: classifyItemCategory(row.itemName, []),
          composition: [],
          iconUrl: buildItemIconUrl(row.itemName)
        }
      }
      itemStatsMap.set(row.itemName, computePlacementMetrics(row.places ?? [], totalGames))
    }

    const itemsByCategory = new Map<string, Array<{ id: string; sampleCount: number; avgPlacement: number }>>()
    for (const [id, meta] of Object.entries(itemMetas)) {
      const st = itemStatsMap.get(id)
      if (!st || st.sampleCount === 0) continue
      const list = itemsByCategory.get(meta.category) ?? []
      list.push({ id, sampleCount: st.sampleCount, avgPlacement: st.avgPlacement })
      itemsByCategory.set(meta.category, list)
    }

    const itemTierAssignments = new Map<string, { tier: TierGrade; percentile?: number }>()
    for (const [, list] of itemsByCategory.entries()) {
      const assigned = assignPercentileTiers(
        list,
        ctx.tierRules.tiering.minSampleSize,
        ctx.tierRules.tiering.cutoffs
      )
      for (const [id, t] of assigned.entries()) {
        itemTierAssignments.set(id, t)
      }
    }

    const items: Record<string, RankedItem> = {}
    for (const [id, meta] of Object.entries(itemMetas)) {
      const st = itemStatsMap.get(id) ?? {
        sampleCount: 0,
        avgPlacement: 4.5,
        top4Rate: 0,
        winRate: 0
      }
      const tierInfo = itemTierAssignments.get(id)
      const rawCarriers = unitItemsProcResp.itemNames?.[id]?.units ?? []
      const topUnitIds = rawCarriers
        .map((u) => u.unit)
        .filter((uid): uid is string => Boolean(uid && champions[uid]))
        .slice(0, 6)

      items[id] = {
        ...meta,
        ...st,
        tier: tierInfo?.tier ?? 'UNRANKED',
        percentile: tierInfo?.percentile,
        topUnitIds
      }
    }

    // 6. Build Augments map (curated tier list from MetaTFT + zh_cn metadata)
    const curatedAugTier = new Map<string, TierGrade>()
    const unmappedAugments = new Set<string>()
    for (const group of augmentTiersResp.content?.content?.tierList ?? []) {
      const grade = toCuratedTierGrade(group.label)
      for (const entry of group.content ?? []) {
        if (entry.id) curatedAugTier.set(entry.id, grade)
      }
    }

    const augments: Record<string, RankedAugment> = {}
    for (const a of lookup.augments ?? []) {
      if (!a.apiName) continue
      augments[a.apiName] = {
        id: a.apiName,
        name: a.name || a.apiName,
        enName: a.en_name || a.apiName,
        rarity: normalizeAugmentRarity(a.rarity),
        rounds: a.rounds ?? [],
        desc: stripHtmlTags(a.desc),
        iconUrl: buildAugmentIconUrl(a.apiName),
        associatedTraits: a.associatedTraits ?? [],
        tier: curatedAugTier.get(a.apiName) ?? 'UNRANKED',
        avgPlacement: null,
        sampleCount: null,
        source: 'curated'
      }
    }
    for (const augId of curatedAugTier.keys()) {
      if (!augments[augId]) unmappedAugments.add(augId)
    }

    // 7. Build Comps list with percentile tiers
    const compStatsByCluster = new Map<string, ReturnType<typeof computePlacementMetrics>>()
    for (const row of compsStatsResp.results ?? []) {
      if (!row.cluster) continue
      compStatsByCluster.set(row.cluster, computePlacementMetrics(row.places ?? [], totalGames))
    }

    const unmappedUnits = new Set<string>()
    const rawComps: Omit<CompSummary, 'tier'>[] = []

    for (const [clusterId, detail] of Object.entries(
      compsDataResp.results.data.cluster_details ?? {}
    )) {
      const unitIds = (detail.units_string ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)

      for (const uid of unitIds) {
        if (!champions[uid]) unmappedUnits.add(uid)
      }

      const traitTags = (detail.traits_string ?? '')
        .split(',')
        .map(parseTraitTag)
        .filter((x): x is CompTraitTag => x !== null)
        .sort((a, b) => b.level - a.level)

      const stats = compStatsByCluster.get(clusterId) ?? {
        sampleCount: detail.overall?.count ?? 0,
        avgPlacement: Number((detail.overall?.avg ?? 4.5).toFixed(2)),
        top4Rate: 0,
        winRate: 0
      }

      const builds: UnitBuildRecommendation[] = (detail.builds ?? [])
        .filter((b) => b.unit && Array.isArray(b.buildName) && b.buildName.length > 0)
        .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
        .map((b) => ({
          unitId: b.unit,
          items: b.buildName ?? [],
          avgPlacement: Number((b.avg ?? 4.5).toFixed(2)),
          count: b.count ?? 0,
          placeChange: Number((b.place_change ?? 0).toFixed(2))
        }))

      // Core units = units with recommended 3-item builds (up to 3), fallback to highest cost units
      const coreSet = new Set<string>()
      for (const b of builds) {
        if (b.items.length >= 3 && unitIds.includes(b.unitId)) {
          coreSet.add(b.unitId)
          if (coreSet.size >= 3) break
        }
      }
      if (coreSet.size === 0) {
        for (const uid of [...unitIds].sort(
          (a, b) => (champions[b]?.cost ?? 0) - (champions[a]?.cost ?? 0)
        )) {
          coreSet.add(uid)
          if (coreSet.size >= 2) break
        }
      }

      const topItemIds = (detail.top_itemNames ?? [])
        .map((x) => x.itemNames)
        .filter(Boolean)
        .slice(0, 8)

      const carouselPriority = computeCarouselPriority(builds, itemMetas, topItemIds)
      const unlockableUnitIds = unitIds.filter((uid) => champions[uid]?.isUnlockable)
      const unitSet = new Set(unitIds)
      const star4UnitIds = (Array.isArray(detail.stars_4) ? detail.stars_4 : []).filter((uid) =>
        unitSet.has(uid)
      )
      const star4Set = new Set(star4UnitIds)
      const star3UnitIds = (Array.isArray(detail.stars) ? detail.stars : []).filter(
        (uid) => unitSet.has(uid) && !star4Set.has(uid)
      )

      const compAugs: CompAugmentRec[] = (
        compAugTiersResp.results?.[clusterId]?.augments ?? []
      )
        .filter((a) => a.id)
        .map((a) => ({
          augmentId: a.id,
          tier: a.tier === 'S' ? 'S' : a.tier === 'A' ? 'A' : 'B'
        }))

      rawComps.push({
        clusterId,
        name: formatCompDisplayName(detail.name, traits, champions, detail.name_string || clusterId),
        levelling: translateLevellingLabel(detail.levelling),
        unitIds,
        coreUnitIds: [...coreSet],
        star3UnitIds,
        star4UnitIds,
        traitTags,
        stats,
        builds: builds.slice(0, 12),
        topItemIds,
        carouselPriority,
        unlockableUnitIds,
        recommendedAugments: compAugs
      })
    }

    const compTiers = assignPercentileTiers(
      rawComps.map((c) => ({
        id: c.clusterId,
        sampleCount: c.stats.sampleCount,
        avgPlacement: c.stats.avgPlacement
      })),
      ctx.tierRules.tiering.minSampleSize,
      ctx.tierRules.tiering.cutoffs
    )

    const comps: CompSummary[] = rawComps
      .map((c) => ({
        ...c,
        tier: compTiers.get(c.clusterId)?.tier ?? 'UNRANKED'
      }))
      .filter((c) => c.stats.sampleCount > 0)
      .sort((a, b) => {
        if (a.tier === 'LOW_SAMPLE' && b.tier !== 'LOW_SAMPLE') return 1
        if (b.tier === 'LOW_SAMPLE' && a.tier !== 'LOW_SAMPLE') return -1
        return a.stats.avgPlacement - b.stats.avgPlacement
      })

    // 8. Pre-fetch Top N comp details in parallel batches so they are cached offline for matches
    const prefetchCount = ctx.prefetchTopDetails ?? 12
    const compDetails: Record<string, CompDetail> = {}
    const toPrefetch = comps.slice(0, prefetchCount)
    const batchSize = 4
    for (let i = 0; i < toPrefetch.length; i += batchSize) {
      const batch = toPrefetch.slice(i, i + batchSize)
      const fetched = await Promise.all(
        batch.map((c) =>
          this.fetchCompDetail(clusterGroupId, c.clusterId, c.unitIds, filter.queue).catch(
            () => null
          )
        )
      )
      for (const det of fetched) {
        if (det) compDetails[det.clusterId] = det
      }
    }

    return {
      schemaVersion: 1,
      fetchedAt: new Date().toISOString(),
      set: setName,
      clusterGroupId,
      patchLabel,
      days: effectiveDays,
      ranks: filter.ranks,
      totalGames,
      isFallbackPatch,
      champions,
      traits,
      items,
      augments,
      comps,
      compDetails,
      unmappedIds: {
        units: [...unmappedUnits],
        items: [...unmappedItems],
        augments: [...unmappedAugments]
      }
    }
  }

  async fetchCompDetail(
    clusterGroupId: number,
    compClusterId: string,
    unitIds: string[],
    queue = 1100
  ): Promise<CompDetail> {
    const url = `${API_BASE}/tft-comps-api/comp_details?comp=${encodeURIComponent(compClusterId)}&cluster_id=${clusterGroupId}&queue=${queue}`
    const resp = await fetchJson<RawCompDetailsResponse>(this.fetcher, url)
    const res = resp.results

    const positioning = assignUniquePositions(unitIds, res.positioning?.units)

    const earlyOptions: Record<string, BoardVariation[]> = {}
    for (const [lvl, list] of Object.entries(res.early_options ?? {})) {
      earlyOptions[lvl] = (list ?? [])
        .filter((x) => x.unit_list)
        .sort((a, b) => (b.win ?? 0) - (a.win ?? 0))
        .slice(0, 3)
        .map((x) => ({
          level: Number(x.level ?? lvl),
          unitIds: (x.unit_list ?? '').split('&').filter(Boolean),
          avgPlacement: Number((x.avg ?? 4.5).toFixed(2)),
          count: x.count ?? 0,
          winRate: typeof x.win === 'number' ? Number(x.win.toFixed(4)) : undefined
        }))
    }

    const lateOptions: Record<string, BoardVariation[]> = {}
    for (const [lvl, list] of Object.entries(res.options ?? {})) {
      lateOptions[lvl] = (list ?? [])
        .filter((x) => x.units_list)
        .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))
        .slice(0, 3)
        .map((x) => ({
          level: Number(lvl),
          unitIds: (x.units_list ?? '').split('&').filter(Boolean),
          avgPlacement: Number((x.avg ?? 4.5).toFixed(2)),
          count: x.count ?? 0
        }))
    }

    const levelTimings: LevelTiming[] = (res.levels ?? [])
      .filter((l) => typeof l.level === 'number' && l.level >= 4 && l.level <= 10)
      .sort((a, b) => (a.level ?? 0) - (b.level ?? 0))
      .map((l) => ({
        level: l.level ?? 0,
        stageRound: l.stage && l.round ? `${l.stage}-${l.round}` : '—',
        count: l.count ?? 0
      }))

    // Extract per-comp item performance (Artifacts, Radiants, Emblems, Completed) + per-unit single items
    const compUnitSet = new Set(unitIds)
    const itemStats: Record<string, CompItemStat> = {}
    const unitSingleItemsRaw = new Map<string, UnitSingleItemStat[]>()

    for (const row of res.itemNames ?? []) {
      const iid = row.itemNames
      if (!iid || !row.count) continue
      const unitRows = (row.units ?? []).filter((u) => u.units && (u.count ?? 0) > 0)
      const preferredUnit =
        unitRows
          .filter((u) => compUnitSet.has(u.units!))
          .sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0] ??
        unitRows.sort((a, b) => (b.count ?? 0) - (a.count ?? 0))[0]

      itemStats[iid] = {
        itemId: iid,
        avgPlacement: Number((row.avg ?? 4.5).toFixed(2)),
        count: row.count,
        bestUnitId: preferredUnit?.units ?? null,
        bestUnitAvg:
          typeof preferredUnit?.avg === 'number'
            ? Number(preferredUnit.avg.toFixed(2))
            : null,
        placeChange:
          typeof preferredUnit?.place_change === 'number'
            ? Number(preferredUnit.place_change.toFixed(2))
            : null
      }

      for (const u of unitRows) {
        const uid = u.units!
        if (!compUnitSet.has(uid)) continue
        const list = unitSingleItemsRaw.get(uid) ?? []
        list.push({
          itemId: iid,
          count: u.count ?? 0,
          avgPlacement: Number((u.avg ?? 4.5).toFixed(2)),
          placeChange: Number((u.place_change ?? 0).toFixed(2)),
          unitPickRate: Number((u.unit_pick ?? 0).toFixed(3))
        })
        unitSingleItemsRaw.set(uid, list)
      }
    }

    const unitSingleItems: Record<string, UnitSingleItemStat[]> = {}
    for (const [uid, list] of unitSingleItemsRaw.entries()) {
      unitSingleItems[uid] = list
        .sort((a, b) => b.count - a.count)
        .slice(0, 10)
    }

    // Extract multi-build S/A/B/C recommendations per champion
    const buildsByUnitRaw = new Map<string, Map<string, Omit<UnitBuildOption, 'tier'>>>()
    const isSpecialItemId = (id: string) => /Artifact_|Radiant|_Emblem$|Emblem/i.test(id)

    for (const b of res.builds ?? []) {
      const uid = b.unit
      const items = (b.buildName ?? []).filter(Boolean)
      if (!uid || items.length === 0 || (b.count ?? 0) < 20) continue
      const key = [...items].sort().join('|')
      let unitMap = buildsByUnitRaw.get(uid)
      if (!unitMap) {
        unitMap = new Map()
        buildsByUnitRaw.set(uid, unitMap)
      }
      if (unitMap.has(key)) continue
      unitMap.set(key, {
        items,
        avgPlacement: Number((b.avg ?? 4.5).toFixed(2)),
        placeChange: Number((b.place_change ?? 0).toFixed(2)),
        count: b.count ?? 0,
        score: Number((b.score ?? 0).toFixed(4)),
        hasSpecialItem: items.some(isSpecialItemId)
      })
    }

    const unitBuilds: Record<string, UnitBuildOption[]> = {}
    for (const [uid, buildMap] of buildsByUnitRaw.entries()) {
      const all = [...buildMap.values()]
      // Sort by MetaTFT build score descending (ties broken by lower avgPlacement)
      const rankFn = (a: Omit<UnitBuildOption, 'tier'>, b: Omit<UnitBuildOption, 'tier'>) => {
        if (b.score !== a.score) return b.score - a.score
        return a.avgPlacement - b.avgPlacement
      }

      // Preserve up to 8 standard craftable builds + up to 6 special (emblem/artifact/radiant) builds
      const standard = all.filter((x) => !x.hasSpecialItem).sort(rankFn).slice(0, 8)
      const special = all.filter((x) => x.hasSpecialItem).sort(rankFn).slice(0, 6)
      const merged = [...standard, ...special].sort(rankFn)

      // Assign S / A / B / C tiers within each pool (standard & special graded cleanly by rank/avg)
      const assignBuildTier = (
        list: Array<Omit<UnitBuildOption, 'tier'>>,
        item: Omit<UnitBuildOption, 'tier'>
      ): TierGrade => {
        const n = list.length
        if (n === 0) return 'B'
        const idx = list.indexOf(item)
        const pct = (idx + 1) / n
        if (idx === 0 || pct <= 0.2) return 'S'
        if (pct <= 0.5) return 'A'
        if (pct <= 0.8) return 'B'
        return 'C'
      }

      unitBuilds[uid] = merged.map((item) => ({
        ...item,
        tier: assignBuildTier(item.hasSpecialItem ? special : standard, item)
      }))
    }

    return {
      clusterId: compClusterId,
      fetchedAt: new Date().toISOString(),
      positioning,
      earlyOptions,
      lateOptions,
      levelTimings,
      itemStats,
      unitBuilds,
      unitSingleItems
    }
  }
}
