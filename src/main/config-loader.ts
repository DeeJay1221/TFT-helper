import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, cpSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { app } from 'electron'
import type { TierRulesConfig, TraitOverridesConfig } from '../shared/data-types'
import type { RoiConfig, UnlocksConfig } from '../shared/types'

export function resolvePortableRoot(): string {
  if (!app.isPackaged) return process.cwd()
  // electron-builder portable target extracts the app to a temp dir on each run;
  // PORTABLE_EXECUTABLE_DIR points to the folder containing the user's portable .exe.
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR
  if (portableDir) return portableDir
  return dirname(app.getPath('exe'))
}

function resolveConfigDir(): string {
  const candidates = [
    join(process.resourcesPath ?? '', 'config'),
    resolve(process.cwd(), 'config'),
    resolve(app.getAppPath(), 'config'),
    resolve(app.getAppPath(), '..', 'config')
  ]
  for (const dir of candidates) {
    if (dir && existsSync(join(dir, 'roi-2560x1440.json'))) {
      return dir
    }
  }
  throw new Error(`Could not locate config directory. Checked: ${candidates.join(', ')}`)
}

export function loadRoiConfig(): RoiConfig {
  const dir = resolveConfigDir()
  return JSON.parse(readFileSync(join(dir, 'roi-2560x1440.json'), 'utf-8')) as RoiConfig
}

export function loadUnlocksConfig(): UnlocksConfig {
  const dir = resolveConfigDir()
  return JSON.parse(readFileSync(join(dir, 'unlocks-s19.json'), 'utf-8')) as UnlocksConfig
}

export function loadTierRulesConfig(): TierRulesConfig {
  const dir = resolveConfigDir()
  return JSON.parse(readFileSync(join(dir, 'tier-rules.json'), 'utf-8')) as TierRulesConfig
}

export function loadTraitOverridesConfig(): TraitOverridesConfig {
  const dir = resolveConfigDir()
  return JSON.parse(
    readFileSync(join(dir, 'trait-overrides.json'), 'utf-8')
  ) as TraitOverridesConfig
}

export function resolveCapturesDir(): string {
  return resolve(resolvePortableRoot(), 'captures')
}

export function resolveCacheDir(): string {
  const root = resolvePortableRoot()
  const cacheDir = app.isPackaged ? resolve(root, 'data', 'cache') : resolve(root, 'cache')

  // Seed initial snapshot from bundled resources on first packaged launch
  const targetSnap = join(cacheDir, 'snapshot-v1.json')
  if (app.isPackaged && !existsSync(targetSnap)) {
    const seedSnap = join(process.resourcesPath ?? '', 'seed-cache', 'snapshot-v1.json')
    if (existsSync(seedSnap)) {
      try {
        mkdirSync(cacheDir, { recursive: true })
        copyFileSync(seedSnap, targetSnap)
      } catch {
        // Ignore seed copy failure; SnapshotManager will fetch fresh
      }
    }
  }

  return cacheDir
}

export function resolveLogFile(): string {
  const root = resolvePortableRoot()
  if (app.isPackaged) {
    const dataDir = resolve(root, 'data')
    mkdirSync(dataDir, { recursive: true })
    return join(dataDir, 'runtime.log')
  }
  return resolve(root, 'm0-runtime.log')
}

export function resolveOcrTempDir(): string {
  const root = resolvePortableRoot()
  const dir = app.isPackaged ? resolve(root, 'data', 'tmp') : resolve(root, '.tmp-ocr')
  mkdirSync(dir, { recursive: true })
  return dir
}

export function resolveItemIconsDir(): string {
  const root = resolvePortableRoot()
  const dir = app.isPackaged
    ? resolve(root, 'data', 'cache', 'icons', 'items')
    : resolve(root, 'cache', 'icons', 'items')
  mkdirSync(dir, { recursive: true })

  // Seed bundled offline item icon templates on first packaged launch
  if (app.isPackaged) {
    try {
      if (readdirSync(dir).length === 0) {
        const seedDir = join(process.resourcesPath ?? '', 'seed-icons', 'items')
        if (existsSync(seedDir)) {
          cpSync(seedDir, dir, { recursive: true })
        }
      }
    } catch {
      // Ignore seed copy failure; icons can still be downloaded outside a match
    }
  }

  return dir
}
