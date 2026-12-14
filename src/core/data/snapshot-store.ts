import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { CompDetail, DataSnapshot, SnapshotStatus } from '../../shared/data-types'

const SNAPSHOT_SCHEMA_VERSION = 1
const SNAPSHOT_FILENAME = 'snapshot-v1.json'

export class SnapshotStore {
  private filePath: string
  private snapshot: DataSnapshot | null = null

  constructor(cacheDir: string) {
    this.filePath = join(cacheDir, SNAPSHOT_FILENAME)
  }

  getFilePath(): string {
    return this.filePath
  }

  loadFromDisk(): DataSnapshot | null {
    if (!existsSync(this.filePath)) return null
    try {
      const raw = readFileSync(this.filePath, 'utf-8')
      const parsed = JSON.parse(raw) as DataSnapshot
      if (parsed.schemaVersion !== SNAPSHOT_SCHEMA_VERSION) {
        return null
      }
      this.snapshot = parsed
      return parsed
    } catch {
      return null
    }
  }

  getSnapshot(): DataSnapshot | null {
    return this.snapshot
  }

  saveSnapshot(next: DataSnapshot): void {
    this.snapshot = next
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tmpPath = `${this.filePath}.tmp`
    writeFileSync(tmpPath, JSON.stringify(next), 'utf-8')
    renameSync(tmpPath, this.filePath)
  }

  mergeCompDetail(detail: CompDetail): void {
    if (!this.snapshot) return
    this.snapshot.compDetails[detail.clusterId] = detail
    this.saveSnapshot(this.snapshot)
  }

  isStale(refreshIntervalHours: number): boolean {
    if (!this.snapshot?.fetchedAt) return true
    const fetchedMs = Date.parse(this.snapshot.fetchedAt)
    if (Number.isNaN(fetchedMs)) return true
    const ageMs = Date.now() - fetchedMs
    return ageMs >= refreshIntervalHours * 3600 * 1000
  }

  getStatus(loading: boolean, lastError: string | null): SnapshotStatus {
    const s = this.snapshot
    if (!s) {
      return {
        loading,
        hasSnapshot: false,
        fetchedAt: null,
        set: null,
        patchLabel: null,
        days: null,
        ranks: [],
        totalGames: 0,
        isFallbackPatch: false,
        compsCount: 0,
        itemsCount: 0,
        augmentsCount: 0,
        lastError
      }
    }
    return {
      loading,
      hasSnapshot: true,
      fetchedAt: s.fetchedAt,
      set: s.set,
      patchLabel: s.patchLabel,
      days: s.days,
      ranks: s.ranks,
      totalGames: s.totalGames,
      isFallbackPatch: s.isFallbackPatch,
      compsCount: s.comps.length,
      itemsCount: Object.keys(s.items).length,
      augmentsCount: Object.keys(s.augments).length,
      lastError
    }
  }
}
