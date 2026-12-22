/**
 * Step 3: frozen DINOv2-small embeddings + prototype retrieval evaluation.
 *
 * Tasks:
 *  A. Video target 3D crop -> official 2D champion icons (cross-modal, no video prototypes needed)
 *  B. Video hex icon crop -> official 2D champion icons (validates label/icon extraction)
 *  C. Video target crop -> video target prototypes (even frames as queries, odd frames as gallery)
 *  D. Official 2D icon -> video target crops (reverse cross-modal)
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import sharp from 'sharp'
import ort from '../node_modules/.pnpm/onnxruntime-node@1.31.1/node_modules/onnxruntime-node/dist/index.js'

const BASE = 'vision-prototype'
const MODEL = process.env.MODEL || join(BASE, 'models', 'dinov2-small-quantized.onnx')
const BATCH = 8
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]

const snap = JSON.parse(readFileSync('cache/snapshot-v1.json', 'utf8'))
const champions = Object.values(snap.champions).filter((c) => !c.id.includes('BaronNashor'))
const idToName = new Map(champions.map((c) => [c.id, c.name]))

const UNIT_DIR = process.env.UNIT_DIR || join(BASE, 'unit-crops')
const cropsMeta = JSON.parse(readFileSync(join(UNIT_DIR, 'crops.json'), 'utf8'))
const cropItems = cropsMeta.crops.map((c) => ({
  file: join(UNIT_DIR, c.file),
  label: c.name,
  segment: c.segment,
  time: c.time,
  score: c.score
}))

const videoIcons = cropsMeta.icons.map((ic) => ({
  file: join(BASE, 'icon-crops', ic.file),
  label: ic.name,
  segment: ic.segment
}))

const officialIcons = readdirSync(join(BASE, 'champion-icons'))
  .filter((f) => f.endsWith('.png'))
  .map((f) => ({
    file: join(BASE, 'champion-icons', f),
    id: basename(f, '.png'),
    label: idToName.get(basename(f, '.png')) ?? basename(f, '.png')
  }))
  .filter((x) => idToName.has(x.id))

async function embedAll(items) {
  const session = await ort.InferenceSession.create(MODEL, {
    executionProviders: ['cpu'],
    intraOpNumThreads: 4,
    interOpNumThreads: 1
  })
  const out = []
  for (let start = 0; start < items.length; start += BATCH) {
    const batch = items.slice(start, start + BATCH)
    const n = batch.length
    const arr = new Float32Array(n * 3 * 224 * 224)
    for (let b = 0; b < n; b++) {
      const { data } = await sharp(batch[b].file)
        .resize(224, 224, { fit: 'cover' })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true })
      const base = b * 3 * 224 * 224
      for (let i = 0; i < 224 * 224; i++) {
        arr[base + i] = (data[i * 3] / 255 - MEAN[0]) / STD[0]
        arr[base + 224 * 224 + i] = (data[i * 3 + 1] / 255 - MEAN[1]) / STD[1]
        arr[base + 2 * 224 * 224 + i] = (data[i * 3 + 2] / 255 - MEAN[2]) / STD[2]
      }
    }
    const res = await session.run({
      pixel_values: new ort.Tensor('float32', arr, [n, 3, 224, 224])
    })
    const tensor = res[session.outputNames[0]]
    const [, tokens, dim] = tensor.dims
    for (let b = 0; b < n; b++) {
      const startIdx = b * tokens * dim
      const cls = tensor.data.subarray(startIdx, startIdx + dim)
      let norm = 0
      for (let d = 0; d < dim; d++) norm += cls[d] * cls[d]
      norm = Math.sqrt(norm) || 1
      const vec = new Float32Array(dim)
      for (let d = 0; d < dim; d++) vec[d] = cls[d] / norm
      out.push(vec)
    }
    if (start % (BATCH * 8) === 0) {
      console.log(`[embed] ${Math.min(start + BATCH, items.length)}/${items.length}`)
    }
  }
  return out
}

function dot(a, b) {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

function retrieve(vecs, galleryVecs, k = 5) {
  return vecs.map((qv) => {
    const scores = galleryVecs.map((gv, i) => ({ i, s: dot(qv, gv) }))
    scores.sort((a, b) => b.s - a.s)
    return scores.slice(0, k)
  })
}

function evalRetrieval(queries, qVecs, gallery, galleryVecs, k = 5) {
  const res = retrieve(qVecs, galleryVecs, k)
  let top1 = 0
  let top5 = 0
  const misses = []
  for (let qi = 0; qi < queries.length; qi++) {
    const label = queries[qi].label
    const hits = res[qi].map((r) => ({ label: gallery[r.i].label, score: r.s }))
    if (hits[0]?.label === label) top1++
    else {
      misses.push({
        query: basename(queries[qi].file),
        label,
        segment: queries[qi].segment,
        score: queries[qi].score,
        pred: hits.slice(0, 3)
      })
    }
    if (hits.slice(0, k).some((h) => h.label === label)) top5++
  }
  return { n: queries.length, top1: top1 / queries.length, top5: top5 / queries.length, misses }
}

console.log('embedding official icons...')
const officialVecs = await embedAll(officialIcons)
console.log('embedding video unit crops...')
const unitVecs = await embedAll(cropItems)
console.log('embedding video hex icons...')
const iconVecs = await embedAll(videoIcons)

// A. 3D crop -> official 2D icons
const officialGallery = officialIcons.map((x, i) => ({ label: x.label, id: x.id, vec: officialVecs[i] }))
const resA = evalRetrieval(
  cropItems,
  unitVecs,
  officialGallery,
  officialGallery.map((g) => g.vec)
)

// B. video hex icon -> official 2D icons
const resB = evalRetrieval(
  videoIcons,
  iconVecs,
  officialGallery,
  officialGallery.map((g) => g.vec)
)

// C. even unit crops -> odd unit crops prototypes (same clip, held-out frames)
const bySegment = new Map()
for (let i = 0; i < cropItems.length; i++) {
  const seg = cropItems[i].segment
  if (!bySegment.has(seg)) bySegment.set(seg, [])
  bySegment.get(seg).push(i)
}
const protoIdx = []
const queryIdx = []
for (const idxs of bySegment.values()) {
  idxs.sort((a, b) => cropItems[a].time - cropItems[b].time)
  idxs.forEach((idx, order) => {
    if (idxs.length < 2) return
    if (order % 2 === 0) protoIdx.push(idx)
    else queryIdx.push(idx)
  })
}
const protoItems = protoIdx.map((i) => cropItems[i])
const protoVecs = protoIdx.map((i) => unitVecs[i])
const queryItems = queryIdx.map((i) => cropItems[i])
const queryVecs = queryIdx.map((i) => unitVecs[i])
const resC = evalRetrieval(queryItems, queryVecs, protoItems, protoVecs)

// E/F: segment-level aggregation (multiple frames per board / champion segment).
function meanUnit(vecs) {
  const dim = vecs[0].length
  const sum = new Float32Array(dim)
  for (const v of vecs) for (let d = 0; d < dim; d++) sum[d] += v[d]
  let norm = 0
  for (let d = 0; d < dim; d++) norm += sum[d] * sum[d]
  norm = Math.sqrt(norm) || 1
  for (let d = 0; d < dim; d++) sum[d] /= norm
  return sum
}
const segProto = new Map()
const segQuery = new Map()
for (let i = 0; i < protoIdx.length; i++) {
  const seg = protoItems[i].segment
  if (!segProto.has(seg)) segProto.set(seg, [])
  segProto.get(seg).push(protoVecs[i])
}
for (let i = 0; i < queryIdx.length; i++) {
  const seg = queryItems[i].segment
  if (!segQuery.has(seg)) segQuery.set(seg, [])
  segQuery.get(seg).push(queryVecs[i])
}
const commonSegs = [...segProto.keys()].filter((s) => segQuery.has(s))
const segName = new Map(protoItems.map((p) => [p.segment, p.label]))
const meanGallery = commonSegs.map((s) => ({ seg: s, label: segName.get(s), file: `seg_${s}.avg`, vec: meanUnit(segProto.get(s)) }))
const meanQueries = commonSegs.map((s) => ({ seg: s, label: segName.get(s), file: `seg_${s}.avg`, vec: meanUnit(segQuery.get(s)) }))
const resE = evalRetrieval(
  meanQueries,
  meanQueries.map((q) => q.vec),
  meanGallery,
  meanGallery.map((g) => g.vec)
)
// F: classify a segment by averaging per-query-crop max similarity to each prototype segment.
let fHit1 = 0
let fHit5 = 0
for (const qs of commonSegs) {
  const qVecs = segQuery.get(qs)
  const scores = commonSegs.map((ps) => {
    let sum = 0
    for (const qv of qVecs) {
      let best = -Infinity
      for (const pv of segProto.get(ps)) best = Math.max(best, dot(qv, pv))
      sum += best
    }
    return { seg: ps, label: segName.get(ps), score: sum / qVecs.length }
  })
  scores.sort((a, b) => b.score - a.score)
  if (scores[0].label === segName.get(qs)) fHit1++
  if (scores.slice(0, 5).some((x) => x.label === segName.get(qs))) fHit5++
}
const resF = { n: commonSegs.length, top1: fHit1 / commonSegs.length, top5: fHit5 / commonSegs.length }

// D. official 2D icons -> nearest video unit crop
const unitGallery = cropItems.map((c, i) => ({ label: c.label, vec: unitVecs[i] }))
const resD = evalRetrieval(
  officialIcons,
  officialVecs,
  unitGallery,
  unitGallery.map((g) => g.vec)
)

const summary = {
  generatedAt: new Date().toISOString(),
  model: 'DINOv2-small (onnx-community, int8 ONNX)',
  counts: {
    segments: cropsMeta.segments.length,
    segmentsWithCrops: cropsMeta.coverage.filter((c) => c.crops > 0).length,
    unitCrops: cropItems.length,
    videoHexIcons: videoIcons.length,
    officialChampionIcons: officialIcons.length
  },
  A_3dCrop_to_official2dIcon: { top1: resA.top1, top5: resA.top5, n: resA.n, misses: resA.misses.slice(0, 25) },
  B_videoHexIcon_to_official2dIcon: { top1: resB.top1, top5: resB.top5, n: resB.n, misses: resB.misses.slice(0, 15) },
  C_unitCrop_to_unitPrototypes_sameClip: {
    top1: resC.top1,
    top5: resC.top5,
    n: resC.n,
    prototypes: protoItems.length,
    misses: resC.misses.slice(0, 25)
  },
  E_segmentMeanVector_to_segmentPrototypes: { top1: resE.top1, top5: resE.top5, n: resE.n },
  F_multiCropVote_to_segmentPrototypes: { top1: resF.top1, top5: resF.top5, n: resF.n },
  D_official2dIcon_to_unitCrops: { top1: resD.top1, top5: resD.top5, n: resD.n, misses: resD.misses.slice(0, 15) }
}
mkdirSync(join(BASE, 'results'), { recursive: true })
const outputName = process.env.RESULT_NAME || 'eval-summary'
writeFileSync(join(BASE, 'results', `${outputName}.json`), JSON.stringify(summary, null, 2))
console.log(JSON.stringify(summary, null, 2))
