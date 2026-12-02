// 詳細項目・詳細の読み込み・APIの範囲（public/internal）のテスト（偽の媒体で。実際の媒体には接続しない）
import test from 'node:test'
import assert from 'node:assert/strict'
import { openDb } from '../lib/db.js'
import { SyncSession } from '../lib/engine.js'
import { extractDetails, DETAIL_FIELDS } from '../lib/details.js'
import { fetchDetails, rebuildDetails, selectTargets, loadDetail } from '../lib/detailsync.js'
import { handleApiV1 } from '../lib/api.js'

const cfg = { closeAfterMisses: 2, maxCloseRatio: 0.05, completeRatio: 0.98, requestTimeoutMs: 10000,
  details: { enabled: true, concurrency: 2, delayMs: 0, refreshDays: 30, maxConsecutiveFail: 5, maxFailPerJob: 3, maxPerRun: 0 } }

function setup() {
  const db = openDb(':memory:')
  const s = new SyncSession(db, { source: 'jobins', runId: 1, cfg })
  s.ingest(Array.from({ length: 6 }, (_, i) => ({
    mapped: { sourceJobId: 'u' + i, title: '営業' + i, company: 'A社', url: 'https://jobins.jp/x/' + i, reward: { type: 'rate', rate: 35, text: '35%' } },
    raw: { id: 100 + i, relocation: 'N' },
  })))
  s.finalize({ complete: true, remoteTotal: 6 })
  return db
}
const detailOf = (id) => ({ job_info: { min_month_salary: 25, max_month_salary: 40 }, job_detail: { holidays: '土日祝 年間休日125日', working_hours: '9:00〜18:00', relocation: 'N' },
  company_profile: { industry: 'IT', number_of_employee: '120', capital: '1億円' }, keep_list: ['個人'], agent_fee: { x: 1 }, id })

test('jobins の詳細から共通項目を作る（エージェント向けの情報は入れない）', () => {
  const d = extractDetails('jobins', { relocation: 'N' }, detailOf(1))
  assert.equal(d.annual_holidays, 125); assert.equal(d.monthly_salary_min, 25); assert.equal(d.relocation, 'なし')
  assert.equal(d.industry, 'IT'); assert.equal(d.company_employees, '120名')
  assert.deepEqual(Object.keys(d), DETAIL_FIELDS.map(([k]) => k))
})

test('詳細の読み込み: 新しい求人を読む・失敗が続けば止める・2回目は読まない・APIで返す', async () => {
  const db = setup()
  let calls = 0
  const fetcher = async (job) => { calls++; if (job.raw.id === 103) throw new Error('一時エラー'); return detailOf(job.raw.id) }
  const r = await fetchDetails(db, { source: 'jobins', cfg, fetcher })
  assert.equal(r.fetched, 5); assert.equal(r.failed, 1); assert.equal(calls, 6)
  // 保存した元データから個人の情報（keep_list）は除く
  const row = db.prepare(`SELECT d.detail_gz FROM job_details d JOIN jobs j ON j.id=d.job_id WHERE j.source_job_id='u0'`).get()
  assert.equal(loadDetail('jobins', row.detail_gz, {}).keep_list, undefined)
  // 2回目: 失敗した1件だけが対象
  assert.equal(selectTargets(db, 'jobins', cfg).list.length, 1)
  // 3回失敗したら、一覧の内容が変わるまで読まない
  await fetchDetails(db, { source: 'jobins', cfg, fetcher }); await fetchDetails(db, { source: 'jobins', cfg, fetcher })
  assert.equal(selectTargets(db, 'jobins', cfg).list.length, 0)

  const internal = handleApiV1(db, '/api/v1/jobs/jobins:u0', new URLSearchParams('include=raw'), { scope: 'internal' }).body.data
  assert.equal(internal.details.annual_holidays, 125); assert.equal(internal.industry, 'IT')
  assert.ok(internal.reward && internal.url && internal.raw)
  const pub = handleApiV1(db, '/api/v1/jobs/jobins:u0', new URLSearchParams('include=raw'), { scope: 'public' }).body.data
  assert.equal(pub.details.annual_holidays, 125)
  assert.equal(pub.reward, undefined); assert.equal(pub.url, undefined); assert.equal(pub.raw, undefined)
  const ex = handleApiV1(db, '/api/v1/export', new URLSearchParams('fields=full'), { scope: 'public' }).body.data
  assert.ok(ex.every((j) => j.reward === undefined && j.url === undefined && 'details' in j))
  assert.equal(handleApiV1(db, '/api/v1/jobs', new URLSearchParams('reward_type=rate'), { scope: 'public' }).status, 400)
  const csv = handleApiV1(db, '/api/v1/jobs.csv', new URLSearchParams(''), { scope: 'public' }).csv
  assert.ok(!csv.includes('成果報酬') && !csv.includes('媒体URL') && csv.includes('詳細:年間休日'))
})

test('続けて失敗したら、その夜はやめる', async () => {
  const db = setup()
  const r = await fetchDetails(db, { source: 'jobins', cfg: { ...cfg, details: { ...cfg.details, concurrency: 1, maxConsecutiveFail: 3 } }, fetcher: async () => { throw new Error('403') } })
  assert.equal(r.failed, 3); assert.match(r.reason, /続けて3件失敗/)
})

test('元データからの作り直し（媒体へのアクセスなし）', () => {
  const db = setup()
  const r = rebuildDetails(db)
  assert.equal(r.rebuilt, 6)
  assert.equal(rebuildDetails(db).rebuilt, 0) // 元データが変わらなければ作り直さない
  const d = handleApiV1(db, '/api/v1/jobs/jobins:u1', new URLSearchParams(''), {}).body.data.details
  assert.equal(d.relocation, 'なし')
})
