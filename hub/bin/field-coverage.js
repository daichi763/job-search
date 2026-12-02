#!/usr/bin/env node
// ============================================================
// 項目ごとの「入っている割合」を媒体別に数える（API_FIELDS.md の ○△× を実データで確かめる用）
//
//   node --no-warnings hub/bin/field-coverage.js           # 掲載中の求人だけ
//   node --no-warnings hub/bin/field-coverage.js --all     # 掲載終了も含める
//   node --no-warnings hub/bin/field-coverage.js --md      # Markdown の表で出す
//
//   DBは読み取り専用で開く（同期中でも実行できる。38万件で数十秒）
// ============================================================
import { openDb } from '../lib/db.js'
import { config } from '../lib/env.js'

const args = process.argv.slice(2)
const all = args.includes('--all'), md = args.includes('--md')
const db = openDb(config().dbPath, { readonly: true })
const SOURCES = ['circus', 'hitolink', 'jobins', 'kintone']
const LABEL = { circus: 'circus', hitolink: 'ヒトリンク', jobins: 'ジョビンズ', kintone: 'kintone' }

// [API の項目名, 入っているかを判定する SQL（j=jobs, t=job_texts）]
const filled = (c) => `(${c} IS NOT NULL AND TRIM(${c}) <> '')`
const arr = (c) => `(${c} IS NOT NULL AND ${c} NOT IN ('', '[]', 'null'))`
const FIELDS = [
  ['title', filled('j.title')], ['company', filled('j.company')], ['company_url', filled('j.company_url')],
  ['job_category', filled('j.job_category')], ['industry', filled('j.industry')], ['employment', filled('j.employment')],
  ['locations', filled('j.locations_text')],
  ['prefectures', 'EXISTS (SELECT 1 FROM job_prefectures p WHERE p.job_id=j.id)'],
  ['salary_min', 'j.salary_min IS NOT NULL'], ['salary_max', 'j.salary_max IS NOT NULL'],
  ['age_min', 'j.age_min IS NOT NULL'], ['age_max', 'j.age_max IS NOT NULL'],
  ['gender', filled('j.gender')], ['education', filled('j.education')],
  ['experience', arr('j.experience_json')], ['positions', arr('j.positions_json')], ['career_stage', filled('j.career_stage')],
  ['overtime', filled('j.overtime')], ['holiday', filled('j.holiday')],
  ['features', 'EXISTS (SELECT 1 FROM job_features f WHERE f.job_id=j.id)'],
  ['reward（rate か amount）', `(j.reward_rate IS NOT NULL OR j.reward_amount IS NOT NULL)`],
  ['reward.text', filled('j.reward_text')],
  ['description', filled('t.description')], ['requirements', filled('t.requirements')], ['benefits', filled('t.benefits')],
  ['url', filled('j.url')], ['source_published_at', filled('j.source_published_at')], ['source_updated_at', filled('j.source_updated_at')],
]

const t0 = Date.now()
const where = all ? '' : `WHERE j.status='open'`
const sql = `SELECT j.source AS source, COUNT(*) AS n, ${FIELDS.map(([, c], i) => `SUM(CASE WHEN ${c} THEN 1 ELSE 0 END) AS f${i}`).join(', ')}
             FROM jobs j LEFT JOIN job_texts t ON t.job_id=j.id ${where} GROUP BY j.source`
const rows = Object.fromEntries(db.prepare(sql).all().map((r) => [r.source, r]))
const pct = (s, i) => { const r = rows[s]; return r && r.n ? Math.round((r[`f${i}`] / r.n) * 1000) / 10 : null }
const mark = (p) => (p == null ? '—' : p >= 90 ? '○' : p >= 5 ? '△' : '×')

const head = ['項目', ...SOURCES.map((s) => `${LABEL[s]}（${(rows[s]?.n ?? 0).toLocaleString()}件）`)]
const body = FIELDS.map(([name], i) => [name, ...SOURCES.map((s) => { const p = pct(s, i); return p == null ? '—' : `${mark(p)} ${p}%` })])
if (md) {
  console.log(`| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|`)
  for (const r of body) console.log(`| ${r.join(' | ')} |`)
} else {
  const w = head.map((_, c) => Math.max(...[head, ...body].map((r) => [...String(r[c])].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 2 : 1), 0))))
  const pad = (s, n) => s + ' '.repeat(Math.max(0, n - [...String(s)].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? 2 : 1), 0)))
  for (const r of [head, ...body]) console.log(r.map((v, c) => pad(String(v), w[c])).join('  '))
}
console.log(`\n○＝90%以上 / △＝5〜90% / ×＝5%未満　対象: ${all ? 'すべて' : '掲載中'}　${((Date.now() - t0) / 1000).toFixed(1)}秒`)
db.close()
