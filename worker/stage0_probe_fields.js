// ============================================================
// 項目の調査（読み取りのみ）: 各媒体に実際にログインして、
//   (1) 一覧API の元データに入っている項目（全項目・入っている割合・値の例）
//   (2) 求人の詳細ページを開いたときに読み込まれるデータ（一覧には無い項目があるか）
// を調べる。データの変更・応募などの操作は一切しない。
//
//   node stage0_probe_fields.js hitolink jobins kintone circus
//   結果: /tmp/probe_fields/<媒体>_list.json, <媒体>_detail.json, <媒体>_summary.txt
//
//   ※ circus は同時ログインが1人まで。「現在使用中」と出たら、使っている人を追い出さないよう中止する
// ============================================================
import dotenv from 'dotenv'
dotenv.config({ override: true, quiet: true })
import fs from 'fs'
import { chromium } from 'playwright'
import { ADAPTERS } from './adapters.js'

const OUT = '/tmp/probe_fields'
fs.mkdirSync(OUT, { recursive: true })
const env = process.env
const N = parseInt(env.PROBE_N || '100', 10)
const log = (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a)

// 入れ子の項目を「a.b[].c」の形に平らにして、入っている数と値の例を集める
function collect(objs) {
  const stat = new Map()
  const empty = (v) => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length)
  const walk = (v, p, seen) => {
    if (Array.isArray(v)) {
      if (v.length && v.every((x) => x && typeof x === 'object')) { for (const x of v.slice(0, 5)) walk(x, p + '[]', seen); return }
    } else if (v && typeof v === 'object') {
      // kintone のフィールドは {type, value}
      if ('value' in v && 'type' in v && Object.keys(v).length <= 3) { walk(v.value, p, seen); return }
      for (const [k, x] of Object.entries(v)) walk(x, p ? `${p}.${k}` : k, seen)
      return
    }
    if (seen.has(p)) return
    seen.add(p)
    let s = stat.get(p)
    if (!s) { s = { n: 0, filled: 0, samples: [] }; stat.set(p, s) }
    s.n++
    if (!empty(v)) {
      s.filled++
      const t = (Array.isArray(v) ? JSON.stringify(v) : String(v)).replace(/\s+/g, ' ').slice(0, 90)
      if (s.samples.length < 3 && !s.samples.includes(t)) s.samples.push(t)
    }
  }
  for (const o of objs) walk(o, '', new Set())
  return [...stat.entries()].map(([k, s]) => ({ key: k, filled: s.filled, pct: Math.round((s.filled / objs.length) * 100), samples: s.samples }))
}

async function newContext(browser, source) {
  const opts = { viewport: { width: 1400, height: 1000 } }
  if (source === 'jobins') {
    opts.userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    opts.locale = 'ja-JP'; opts.viewport = { width: 1366, height: 768 }
    opts.extraHTTPHeaders = { 'Accept-Language': 'ja-JP,ja;q=0.9,en;q=0.8' }
  }
  const ctx = await browser.newContext(opts)
  if (source === 'jobins') await ctx.addInitScript(() => { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }) })
  return ctx
}

// circus: 使用中なら追い出さずに中止するログイン
async function circusLoginSafe(page) {
  const a = ADAPTERS.circus
  await page.goto(env.CIRCUS_LOGIN_URL || 'https://circus-job.com/login', { waitUntil: 'networkidle', timeout: 45000 })
  await page.waitForTimeout(1500)
  if (!(await page.$('input[name="email"]'))) { await a.logout(page); await page.goto('https://circus-job.com/login', { waitUntil: 'networkidle' }); await page.waitForTimeout(1500) }
  await page.waitForSelector('input[name="email"]', { timeout: 20000 })
  await page.fill('input[name="email"]', env.CIRCUS_ID)
  await page.fill('input[name="password"]', env.CIRCUS_PW)
  await page.click('button[type="submit"]')
  await page.waitForTimeout(3000)
  const body = await page.innerText('body').catch(() => '')
  if (body.includes('現在使用中') || body.includes('本当にログイン')) throw new Error('circus は現在ほかの人が使用中のため中止しました（追い出さないため）')
  if (page.url().includes('/login') && (await page.$('input[name="password"]'))) throw new Error('circus ログイン失敗')
}

// 詳細ページを開き、読み込まれた JSON をすべて記録する
async function captureDetail(page, url, waitMs = 6000) {
  const got = []
  const h = async (resp) => {
    try {
      const ct = resp.headers()['content-type'] || ''
      const u = resp.url()
      if (!/json|x-component/.test(ct) || /analytics|sentry|google|datadog|intercom|hotjar|clarity/.test(u)) return
      const text = await resp.text()
      if (text.length < 50) return
      got.push({ url: u.slice(0, 200), method: resp.request().method(), status: resp.status(), contentType: ct, size: text.length, body: text.slice(0, 300000) })
    } catch {}
  }
  page.on('response', h)
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {})
    await page.waitForTimeout(waitMs)
  } finally { page.off('response', h) }
  const text = (await page.innerText('body').catch(() => '')).slice(0, 20000)
  return { url: page.url(), responses: got, pageText: text }
}

function summarize(source, list, detail) {
  const lines = [`===== ${source}: 一覧API の元データ（${list.length}件を調査） =====`]
  for (const f of collect(list).sort((a, b) => a.key.localeCompare(b.key))) {
    lines.push(`${String(f.pct).padStart(3)}%  ${f.key}  ${f.samples.length ? '例: ' + f.samples.join(' | ') : ''}`)
  }
  if (detail) {
    lines.push('', `===== ${source}: 詳細ページで読み込まれたデータ =====`, `ページ: ${detail.url}`)
    for (const r of detail.responses) lines.push(`${r.method} ${r.status} ${r.size}B ${r.url}`)
    lines.push('', '--- 詳細ページの文字（先頭3000字） ---', detail.pageText.slice(0, 3000))
  }
  return lines.join('\n')
}

async function probe(browser, source) {
  const a = ADAPTERS[source]
  log(`--- ${source}`)
  if (source === 'kintone') {
    const r = await a.apiSearch(null, await a.getAuthToken(null), { qJson: a.buildQJson({}), limit: N, offset: 0 })
    // フォーム（項目の定義）も取る
    const res = await fetch(`${a.base}/k/v1/app/form/fields.json?app=${a.appId}`, { headers: { 'X-Cybozu-API-Token': a.apiToken } })
    const form = await res.json().catch(() => null)
    fs.writeFileSync(`${OUT}/kintone_list.json`, JSON.stringify(r.jobs, null, 1))
    fs.writeFileSync(`${OUT}/kintone_form.json`, JSON.stringify(form, null, 1))
    const s = summarize(source, r.jobs, null) + '\n\n===== kintone: アプリの全項目（フォーム定義） =====\n' +
      Object.values(form?.properties || {}).map((p) => `${p.type}\t${p.code}\t${p.label}`).join('\n')
    fs.writeFileSync(`${OUT}/kintone_summary.txt`, s)
    log(`kintone: ${r.jobs.length}件 / 全${r.total}件`)
    return
  }
  const ctx = await newContext(browser, source)
  try {
    const page = await ctx.newPage()
    if (source === 'circus') await circusLoginSafe(page); else await a.login(page, env)
    log('ログインOK')
    const token = await a.getAuthToken(page)
    let r
    if (source === 'circus') r = await a.apiSearch(page, token, { qJson: a.buildQJson({}), limit: N, offset: 0, pageNo: 1 })
    else r = await a.apiSearch(page, token, { qJson: a.buildQJson({}, {}), limit: N, pageNo: 1 })
    log(`一覧: ${r.jobs.length}件 / 全${r.total}件`)
    fs.writeFileSync(`${OUT}/${source}_list.json`, JSON.stringify(r.jobs, null, 1))
    // 詳細ページ（先頭の求人）
    const first = r.jobs[0]
    const m = a.mapApiJob(first)
    log(`詳細ページを開く: ${m.url}`)
    const detail = await captureDetail(page, m.url)
    fs.writeFileSync(`${OUT}/${source}_detail.json`, JSON.stringify({ job: m.sourceJobId, ...detail }, null, 1))
    fs.writeFileSync(`${OUT}/${source}_summary.txt`, summarize(source, r.jobs, detail))
    log(`詳細ページで読み込まれたデータ: ${detail.responses.length}件`)
    if (source === 'circus') await a.logout(page) // 使い終わったらすぐ出る（ほかの人が使えるように）
  } finally {
    await ctx.close().catch(() => {})
  }
}

const sources = process.argv.slice(2).length ? process.argv.slice(2) : ['kintone', 'hitolink', 'jobins']
const browser = await chromium.launch({ headless: true })
for (const s of sources) {
  try { await probe(browser, s) } catch (e) { log(`${s}: エラー ${e.message}`) }
}
await browser.close()
log(`結果: ${OUT}`)
