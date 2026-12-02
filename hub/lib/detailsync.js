// ============================================================
// 求人の詳細を読む（毎晩、一覧の同期のあと・締め切り時刻まで）
//
//   対象: ヒトリンク・ジョビンズ・circus（kintone は一覧に全項目があるので読まない）
//   読む順番:
//     1) まだ詳細を読んでいない求人・一覧の内容が変わった求人（新しく掲載された順）
//     2) 前に読んでから HUB_DETAIL_REFRESH_DAYS 日（既定30日）たった求人（古い順）
//   媒体への負荷を抑えるため、1媒体あたり同時に2件まで・1件ごとに少し待つ。
//   続けて20件失敗したら、その媒体はその夜はやめる（止められた可能性があるため）。
//   1求人で3回失敗したら、一覧の内容が変わるまで読まない。
//
//   保存するもの（job_details）
//     detail_gz    … 詳細の元データ（gzip。担当者の氏名など個人の情報を除き、一覧と同じ値の項目は省く）
//     details_json … 4媒体共通の詳細項目（lib/details.js）。APIで返す
//   エージェント向けの情報（手数料・返金規定・見送り理由など）は details_json には入れない。
// ============================================================
import zlib from 'node:zlib'
import { nowIso } from './db.js'
import { hashOf } from './normalize.js'
import { extractDetails, stripPersonal, dropSameAsList } from './details.js'

export const DETAIL_SOURCES = ['hitolink', 'jobins', 'circus']
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const parse = (s) => { try { return s ? JSON.parse(s) : null } catch { return null } }

// 詳細の元データ（保存形）→ 元の形（一覧と同じ値で省いた項目を一覧から戻す）
export function loadDetail(source, gz, listRaw) {
  if (!gz) return null
  let d = null
  try { d = JSON.parse(zlib.gunzipSync(Buffer.from(gz)).toString('utf8')) } catch { return null }
  if (['circus', 'hitolink'].includes(source) && listRaw && d && typeof d === 'object') return { ...listRaw, ...d }
  return d
}
export function packDetail(source, detail, listRaw) {
  return zlib.gzipSync(JSON.stringify(dropSameAsList(source, stripPersonal(source, detail), listRaw)))
}

// 失敗の種類
class NotFound extends Error {}   // 求人が無い（掲載終了など）→ 一覧の内容が変わるまで読まない
class AuthError extends Error {}  // ログインが切れた → 入り直す（circus は入り直さずにやめる）

// ------------------------------------------------------------
// 媒体ごとの「1件の詳細を読む」処理  fetch(job) → 詳細の元データ
//   job = { source_job_id, raw }（raw = 一覧の元データ）
// ------------------------------------------------------------
export function makeDetailFetcher(source, { a, page, getToken, timeoutMs = 30000 }) {
  if (source === 'hitolink') {
    return async (job) => {
      const r = job.raw || {}
      if (!r.recTenantId || r.recMatterId == null) throw new NotFound('詳細の番号が一覧にありません')
      const res = await a._actionCall(page, getToken(), [`/matter/${r.recTenantId}-${String(r.recMatterId).padStart(6, '0')}`, { method: 'GET' }])
      if (res.status === 401 || res.status === 403) throw new AuthError(`hitolink status=${res.status}`)
      if (res.status !== 200) throw new Error(`hitolink status=${res.status}`)
      const obj = a._parseFlight(res.text)
      if (!obj) throw new Error('hitolink 応答を読めません')
      if (obj.ok !== true) {
        if (obj.status === 404) throw new NotFound('hitolink 求人が見つかりません')
        if (obj.status === 401 || obj.status === 403) throw new AuthError(`hitolink status=${obj.status}`)
        throw new Error(`hitolink ok=false status=${obj.status}`)
      }
      if (!obj.data || typeof obj.data !== 'object') throw new NotFound('hitolink 詳細が空です')
      return obj.data
    }
  }
  if (source === 'jobins') {
    return async (job) => {
      const id = job.raw?.id
      if (id == null) throw new NotFound('詳細の番号が一覧にありません')
      const { status, json } = await page.evaluate(async ({ id, xsrf, timeoutMs }) => {
        try {
          const res = await fetch(`https://api.jobins.jp/api/agent/job/detail/${id}`, {
            signal: AbortSignal.timeout(timeoutMs), credentials: 'include',
            headers: { accept: 'application/json', 'x-requested-with': 'XMLHttpRequest', 'x-xsrf-token': xsrf },
          })
          let json = null
          try { json = await res.json() } catch {}
          return { status: res.status, json }
        } catch (e) { return { status: 0, json: null } }
      }, { id, xsrf: getToken()?.xsrf || '', timeoutMs })
      if (status === 404) throw new NotFound('jobins 求人が見つかりません')
      if (status === 401 || status === 419) throw new AuthError(`jobins status=${status}`)
      if (status !== 200 || !json?.success || !json.data) throw new Error(`jobins status=${status}`)
      return json.data
    }
  }
  if (source === 'circus') {
    return async (job) => {
      const { status, json } = await page.evaluate(async ({ id, token, timeoutMs }) => {
        try {
          const res = await fetch(`https://circus-job.com/api/jobSearch?id=${encodeURIComponent(id)}`, {
            signal: AbortSignal.timeout(timeoutMs), credentials: 'include',
            headers: { accept: 'application/json, text/plain, */*', 'x-circus-authentication-token': token },
          })
          let json = null
          try { json = await res.json() } catch {}
          return { status: res.status, json }
        } catch (e) { return { status: 0, json: null } }
      }, { id: job.source_job_id, token: getToken(), timeoutMs })
      if (status === 404) throw new NotFound('circus 求人が見つかりません')
      if (status === 401 || status === 403) throw new AuthError(`circus status=${status}`)
      if (status !== 200 || !json || typeof json !== 'object') throw new Error(`circus status=${status}`)
      if (json.id == null || String(json.id) !== String(job.source_job_id)) throw new NotFound('circus 詳細が空です')
      return json
    }
  }
  throw new Error(`詳細を読めない媒体です: ${source}`)
}

// ------------------------------------------------------------
// 読む求人を選ぶ（優先順）
// ------------------------------------------------------------
export function selectTargets(db, source, cfg, now = Date.now()) {
  const d = cfg.details
  const stale = new Date(now - d.refreshDays * 86400000).toISOString()
  const skipFailed = `NOT (COALESCE(d.fail_count,0) >= ${Number(d.maxFailPerJob) || 3} AND d.fail_hash = j.content_hash)`
  const first = db.prepare(`SELECT j.id, j.source_job_id FROM jobs j LEFT JOIN job_details d ON d.job_id=j.id
     WHERE j.source=? AND j.status='open' AND (d.detail_fetched_at IS NULL OR d.detail_for_hash IS NOT j.content_hash) AND ${skipFailed}
     ORDER BY COALESCE(j.source_published_at, j.first_seen_at) DESC, j.id DESC`).all(source)
  const second = db.prepare(`SELECT j.id, j.source_job_id FROM jobs j JOIN job_details d ON d.job_id=j.id
     WHERE j.source=? AND j.status='open' AND d.detail_fetched_at IS NOT NULL AND d.detail_for_hash = j.content_hash
       AND d.detail_fetched_at < ? AND ${skipFailed}
     ORDER BY d.detail_fetched_at ASC`).all(source, stale)
  const all = first.concat(second)
  return { list: d.maxPerRun > 0 ? all.slice(0, d.maxPerRun) : all, fresh: first.length, stale: second.length }
}

// 書き込み用の文
function statements(db) {
  return {
    job: db.prepare(`SELECT j.id, j.source, j.source_job_id, j.status, j.content_hash, r.raw_json, r.raw_hash
                     FROM jobs j LEFT JOIN job_raw r ON r.job_id=j.id WHERE j.id=?`),
    cur: db.prepare(`SELECT details_hash, fail_count FROM job_details WHERE job_id=?`),
    ok: db.prepare(`INSERT INTO job_details(job_id, details_json, details_hash, detail_gz, detail_fetched_at, detail_for_hash, raw_hash_used, fail_count, fail_hash, last_error, updated_at)
                    VALUES (?,?,?,?,?,?,?,0,NULL,NULL,?)
                    ON CONFLICT(job_id) DO UPDATE SET details_json=excluded.details_json, details_hash=excluded.details_hash,
                      detail_gz=excluded.detail_gz, detail_fetched_at=excluded.detail_fetched_at, detail_for_hash=excluded.detail_for_hash,
                      raw_hash_used=excluded.raw_hash_used, fail_count=0, fail_hash=NULL, last_error=NULL,
                      updated_at=CASE WHEN job_details.details_hash IS excluded.details_hash THEN job_details.updated_at ELSE excluded.updated_at END`),
    fail: db.prepare(`INSERT INTO job_details(job_id, fail_count, fail_hash, last_error) VALUES (?,?,?,?)
                      ON CONFLICT(job_id) DO UPDATE SET fail_count=CASE WHEN job_details.fail_hash IS excluded.fail_hash THEN job_details.fail_count + 1 ELSE 1 END,
                        fail_hash=excluded.fail_hash, last_error=excluded.last_error`),
    gone: db.prepare(`INSERT INTO job_details(job_id, fail_count, fail_hash, last_error) VALUES (?,?,?,?)
                      ON CONFLICT(job_id) DO UPDATE SET fail_count=excluded.fail_count, fail_hash=excluded.fail_hash, last_error=excluded.last_error`),
  }
}

// 1件分の詳細を保存する。戻り値: 共通項目が変わったら true
export function saveDetail(db, st, row, detail) {
  const listRaw = parse(row.raw_json) || {}
  const details = extractDetails(row.source, listRaw, detail)
  const h = hashOf(details)
  const prev = st.cur.get(row.id)
  const now = nowIso()
  st.ok.run(row.id, JSON.stringify(details), h, packDetail(row.source, detail, listRaw), now, row.content_hash, row.raw_hash ?? null, now)
  return !prev || prev.details_hash !== h
}

// ------------------------------------------------------------
// 詳細を読む（1媒体）。ログイン済みのページを使う
//   h = { a, page, getToken, relogin }
//   戻り値: { fetched, failed, changed, notFound, targets, stopped, reason }
// ------------------------------------------------------------
export async function fetchDetails(db, { source, cfg, h, shouldStop = () => false, log = () => {}, runId = null, fetcher = null }) {
  const dc = cfg.details
  const res = { fetched: 0, failed: 0, changed: 0, notFound: 0, targets: 0, stopped: false, reason: null }
  const { list, fresh, stale } = selectTargets(db, source, cfg)
  res.targets = list.length
  if (!list.length) { log('詳細: 読む求人はありません'); return res }
  log(`詳細: ${list.length.toLocaleString()} 件を読みます（新規・変更 ${fresh.toLocaleString()} 件 / 読み直し ${stale.toLocaleString()} 件・同時${dc.concurrency}件）`)
  const fetchOne = fetcher || makeDetailFetcher(source, { ...h, timeoutMs: Math.max(5000, (cfg.requestTimeoutMs || 60000) / 2) })
  const st = statements(db)
  const upRun = runId ? db.prepare(`UPDATE sync_runs SET details_fetched=?, details_failed=?, details_changed=? WHERE id=?`) : null
  const t0 = Date.now()
  const every = Math.max(200, Math.round(list.length / 20))
  let next = 0, consecutive = 0, relogins = 0, abort = null, done = 0, reloginP = null

  const relogin = async () => {
    if (source === 'circus' || !h?.relogin) throw new Error('ログインが切れました')
    if (relogins >= 3) throw new Error('再ログインを3回しても読めません')
    if (!reloginP) { relogins++; reloginP = h.relogin().finally(() => { reloginP = null }) }
    await reloginP
  }

  const worker = async () => {
    while (!abort) {
      if (shouldStop()) { res.stopped = true; abort = abort || '時間切れ'; break }
      const i = next++
      if (i >= list.length) break
      const row = st.job.get(list[i].id)
      if (!row || row.status !== 'open') continue
      const job = { source_job_id: row.source_job_id, raw: parse(row.raw_json) }
      try {
        let detail
        try {
          detail = await fetchOne(job)
        } catch (e) {
          if (!(e instanceof AuthError)) throw e
          log(`詳細: ログインが切れたため入り直します（${e.message}）`)
          await relogin()
          detail = await fetchOne(job)
        }
        if (saveDetail(db, st, row, detail)) res.changed++
        res.fetched++
        consecutive = 0
      } catch (e) {
        if (e instanceof NotFound) {
          res.notFound++
          st.gone.run(row.id, dc.maxFailPerJob, row.content_hash, String(e.message).slice(0, 300))
        } else {
          res.failed++
          st.fail.run(row.id, 1, row.content_hash, String(e.message).slice(0, 300))
          if (++consecutive >= dc.maxConsecutiveFail) abort = `続けて${consecutive}件失敗したため、今夜はここまで（最後のエラー: ${e.message}）`
          else if (/ログインが切れました|再ログイン/.test(e.message)) abort = e.message
        }
      }
      done++
      if (done % every === 0) {
        const min = (Date.now() - t0) / 60000
        log(`詳細: ${done.toLocaleString()}/${list.length.toLocaleString()} 件（成功${res.fetched} 失敗${res.failed} 無し${res.notFound}・${min.toFixed(0)}分経過・残り約${Math.ceil(min / done * (list.length - done))}分）`)
        upRun?.run(res.fetched, res.failed, res.changed, runId)
      }
      if (dc.delayMs) await sleep(dc.delayMs)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, dc.concurrency) }, worker))
  res.reason = abort
  upRun?.run(res.fetched, res.failed, res.changed, runId)
  const sec = Math.max(1, (Date.now() - t0) / 1000)
  log(`詳細: 成功 ${res.fetched.toLocaleString()} 件・失敗 ${res.failed} 件・求人なし ${res.notFound} 件・共通項目の変化 ${res.changed} 件・残り ${(list.length - done).toLocaleString()} 件（${(done / sec).toFixed(1)}件/秒）${abort ? ' / ' + abort : ''}`)
  return res
}

// ------------------------------------------------------------
// 共通の詳細項目を、保存済みの元データから作り直す（媒体へのアクセスなし）
//   ・一覧の元データが変わった求人（raw_hash_used が違う）と、まだ作っていない求人だけ
//   ・all=true なら全件（項目の作り方を変えたとき）
//   kintone は一覧に全項目があるので、これだけで揃う
// ------------------------------------------------------------
export function rebuildDetails(db, { source = null, all = false, log = () => {} } = {}) {
  const where = [`j.status='open'`]
  const args = []
  if (source) { where.push('j.source=?'); args.push(source) }
  if (!all) where.push(`(d.job_id IS NULL OR d.details_json IS NULL OR d.raw_hash_used IS NOT r.raw_hash)`)
  const ids = db.prepare(`SELECT j.id FROM jobs j JOIN job_raw r ON r.job_id=j.id LEFT JOIN job_details d ON d.job_id=j.id
                          WHERE ${where.join(' AND ')}`).all(...args).map((x) => x.id)
  if (!ids.length) return { rebuilt: 0, changed: 0 }
  const get = db.prepare(`SELECT j.id, j.source, r.raw_json, r.raw_hash, d.detail_gz, d.details_hash
                          FROM jobs j JOIN job_raw r ON r.job_id=j.id LEFT JOIN job_details d ON d.job_id=j.id WHERE j.id=?`)
  const up = db.prepare(`INSERT INTO job_details(job_id, details_json, details_hash, raw_hash_used, updated_at) VALUES (?,?,?,?,?)
                         ON CONFLICT(job_id) DO UPDATE SET details_json=excluded.details_json, details_hash=excluded.details_hash,
                           raw_hash_used=excluded.raw_hash_used,
                           updated_at=CASE WHEN job_details.details_hash IS excluded.details_hash THEN job_details.updated_at ELSE excluded.updated_at END`)
  let rebuilt = 0, changed = 0
  const t0 = Date.now()
  const BATCH = 2000
  for (let i = 0; i < ids.length; i += BATCH) {
    db.exec('BEGIN')
    try {
      for (const id of ids.slice(i, i + BATCH)) {
        const r = get.get(id)
        if (!r) continue
        const listRaw = parse(r.raw_json) || {}
        const det = extractDetails(r.source, listRaw, loadDetail(r.source, r.detail_gz, listRaw))
        const h = hashOf(det)
        if (h !== r.details_hash) changed++
        up.run(r.id, JSON.stringify(det), h, r.raw_hash ?? null, nowIso())
        rebuilt++
      }
      db.exec('COMMIT')
    } catch (e) { db.exec('ROLLBACK'); throw e }
  }
  log(`詳細項目を作り直しました: ${rebuilt.toLocaleString()} 件（変化 ${changed.toLocaleString()} 件・${Math.round((Date.now() - t0) / 1000)}秒）`)
  return { rebuilt, changed }
}

// 進み具合（媒体ごと）
export function detailProgress(db) {
  return db.prepare(`SELECT j.source,
      COUNT(*) AS open,
      SUM(d.details_json IS NOT NULL) AS with_details,
      SUM(d.detail_fetched_at IS NOT NULL) AS fetched,
      SUM(d.detail_fetched_at IS NOT NULL AND d.detail_for_hash = j.content_hash) AS fetched_current,
      SUM(COALESCE(d.fail_count,0) > 0) AS failing
    FROM jobs j LEFT JOIN job_details d ON d.job_id=j.id WHERE j.status='open' GROUP BY j.source ORDER BY j.source`).all()
}
