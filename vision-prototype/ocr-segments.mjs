/**
 * Step 1: auto-label champion intro segments from the S19 intro video.
 * - Samples frames every 2 s (frames2s/f_0001.jpg ...).
 * - Filters single-champion panels via a cheap left-panel gradient-density gate
 *   (trait pages show a grid of champion icons; champion pages show one large icon).
 * - OCRs the small champion name/cost hex icon and matches against the S19 snapshot.
 * - Groups consecutive labelled frames into champion segments.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import mod from '@gutenye/ocr-node'

const Ocr = mod.default ?? mod
const BASE = 'vision-prototype'
const FRAME_DIR = join(BASE, 'frames2s')
const TMP_DIR = join(BASE, 'tmp-crops')
const STEP_SECONDS = 2
const EDGE_THRESHOLD = 0.24

mkdirSync(TMP_DIR, { recursive: true })

const snap = JSON.parse(readFileSync('cache/snapshot-v1.json', 'utf8'))
const champs = Object.values(snap.champions).filter((c) => !c.id.includes('BaronNashor'))
const names = [...new Set(champs.map((c) => c.name))].sort((a, b) => b.length - a.length)
const byName = new Map()
for (const c of champs) {
  if (!byName.has(c.name)) byName.set(c.name, [])
  byName.get(c.name).push(c)
}

function matchChampion(texts) {
  const cleaned = texts
    .map((t) => t.text.replace(/\s+/g, ''))
    .filter((t) => t && !/^\d+$/.test(t))
  // Prefer exact matches, then substring matches (OCR may glue text around the name)
  for (const name of names) {
    if (cleaned.includes(name)) return { name, ids: byName.get(name).map((c) => c.id) }
  }
  for (const name of names) {
    if (name.length < 2) continue
    const hit = cleaned.find((t) => t.includes(name) && t.length <= name.length + 2)
    if (hit) return { name, ids: byName.get(name).map((c) => c.id) }
  }
  return null
}

async function edgeRatio(file) {
  const { data, info } = await sharp(file)
    .extract({ left: 180, top: 155, width: 320, height: 145 })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true })
  const w = info.width
  const h = info.height
  let strong = 0
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x
      const gx = Math.abs(data[i + 1] - data[i - 1])
      const gy = Math.abs(data[i + w] - data[i - w])
      if (gx + gy > 40) strong++
    }
  }
  return strong / (w * h)
}

const ocr = await Ocr.create({ onnxOptions: { intraOpNumThreads: 2, interOpNumThreads: 1 } })
const files = readdirSync(FRAME_DIR).filter((f) => f.endsWith('.jpg')).sort()
const records = []
let ocrCount = 0

for (let idx = 0; idx < files.length; idx++) {
  const file = join(FRAME_DIR, files[idx])
  const time = idx * STEP_SECONDS
  const edge = await edgeRatio(file)
  const rec = { frame: idx, file: files[idx], time, edge, label: null, ocrTexts: [] }

  if (edge < EDGE_THRESHOLD) {
    const cropFile = join(TMP_DIR, `icon_${String(idx).padStart(4, '0')}.png`)
    await sharp(file)
      .extract({ left: 20, top: 150, width: 140, height: 140 })
      .resize(560, 560, { kernel: 'lanczos3' })
      .png()
      .toFile(cropFile)
    const raw = await ocr.detect(cropFile)
    rec.ocrTexts = (raw.texts ?? raw).map((t) => `${t.text}(${(t.mean ?? 0).toFixed(2)})`)
    ocrCount++
    const texts = (raw.texts ?? raw)
    const hit = matchChampion(texts)
    const costText = texts.map((t) => t.text.trim()).find((t) => /^[1-5]$/.test(t))
    if (hit) {
      rec.label = { name: hit.name, cost: costText ? Number(costText) : null, ids: hit.ids }
    }
  }
  records.push(rec)
  if (idx % 25 === 0) {
    console.log(
      `[segments] ${idx + 1}/${files.length} t=${time}s ocrRuns=${ocrCount} last=${rec.label?.name ?? '-'}`
    )
  }
}

// Group labelled frames into segments. Merge a single missing frame (OCR hiccup) of the same label.
const segments = []
let current = null
for (const rec of records) {
  if (!rec.label) continue
  const key = `${rec.label.name}|${rec.label.cost ?? ''}`
  if (current && current.key === key && rec.frame - current.lastFrame <= 2) {
    current.lastFrame = rec.frame
    current.endTime = rec.time
    current.frameCount++
    continue
  }
  if (current) segments.push(current)
  current = {
    key,
    name: rec.label.name,
    cost: rec.label.cost,
    ids: rec.label.ids,
    startFrame: rec.frame,
    lastFrame: rec.frame,
    startTime: rec.time,
    endTime: rec.time,
    frameCount: 1
  }
}
if (current) segments.push(current)

const out = { generatedAt: new Date().toISOString(), stepSeconds: STEP_SECONDS, records, segments }
writeFileSync(join(BASE, 'segments_raw.json'), JSON.stringify(out, null, 1))
console.log(`DONE records=${records.length} ocrRuns=${ocrCount} segments=${segments.length}`)
for (const s of segments) {
  console.log(
    `${String(s.startTime).padStart(4)}-${String(s.endTime).padEnd(4)}s  ${s.name}${s.cost ? `(${s.cost}费)` : ''}  frames=${s.frameCount} ids=${s.ids.join(',')}`
  )
}
