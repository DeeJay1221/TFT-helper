import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createServer } from 'vite'

const ROOT = process.cwd()

async function run() {
  mkdirSync(resolve(ROOT, 'cache/icons/items'), { recursive: true })

  const srv = await createServer({
    root: ROOT,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error'
  })

  try {
    const { MetaTftAdapter } = await srv.ssrLoadModule('/src/core/data/metatft-adapter.ts')
    const { SnapshotStore } = await srv.ssrLoadModule('/src/core/data/snapshot-store.ts')
    const { ItemIconMatcher } = await srv.ssrLoadModule('/src/main/item-icon-matcher.ts')

    const tierRules = JSON.parse(readFileSync(resolve(ROOT, 'config/tier-rules.json'), 'utf-8'))
    const traitOverrides = JSON.parse(
      readFileSync(resolve(ROOT, 'config/trait-overrides.json'), 'utf-8')
    )
    const unlocks = JSON.parse(readFileSync(resolve(ROOT, 'config/unlocks-s19.json'), 'utf-8'))

    console.log('[seed-cache] Fetching live MetaTFT S19 snapshot...')
    const adapter = new MetaTftAdapter()
    const snapshot = await adapter.fetchSnapshot({
      tierRules,
      traitOverrides,
      unlocks,
      prefetchTopDetails: 15
    })

    const store = new SnapshotStore(resolve(ROOT, 'cache'))
    store.saveSnapshot(snapshot)
    console.log(
      `[seed-cache] Snapshot saved: set=${snapshot.set}, comps=${snapshot.comps.length}, items=${Object.keys(snapshot.items).length}, augments=${Object.keys(snapshot.augments).length}, games=${snapshot.totalGames}`
    )

    console.log('[seed-cache] Downloading offline item icon templates...')
    const matcher = new ItemIconMatcher(
      resolve(ROOT, 'cache/icons/items'),
      globalThis.fetch.bind(globalThis),
      (msg) => console.log(`[seed-cache] ${msg}`)
    )
    const count = await matcher.ensureTemplates(snapshot, true)
    console.log(`[seed-cache] Ready: ${count} item icon templates cached.`)
  } finally {
    await srv.close()
  }
}

run().catch((err) => {
  console.error('[seed-cache] Failed:', err)
  process.exit(1)
})
