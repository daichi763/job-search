# 求人検索API v1 仕様書

4媒体（circus・ヒトリンク・ジョビンズ・自社kintone）の求人約38万件を検索するAPI。
データは毎晩 2:00〜4:00 に更新される（追加・更新・掲載終了・削除）。

取得できる項目の一覧（媒体ごとの有無つき）は `API_FIELDS.md`（Excel版 `API_FIELDS.xlsx`）を参照。

## 基本

| 項目 | 内容 |
|---|---|
| URL | `http://133.167.66.111:3000/api/v1/...`（または `https://job-search.dissectera.com/api/v1/...`） |
| 方法 | `GET` のみ。データの変更はできない |
| 形式 | JSON（UTF-8） |
| 認証 | **APIキーが必須**。`X-API-Key: <キー>` または `Authorization: Bearer <キー>`。キーは利用するサービスごとに管理者が発行する |
| 回数制限 | APIキーごとに1分あたり300回（超えると `429`。`Retry-After` 秒待つ） |
| 日本語の条件 | URLエンコードして送る（例: `q=%E5%96%B6%E6%A5%AD`。`URLSearchParams` などを使えば自動） |
| 年収・成果報酬額 | **万円**（例: `salary_min=400` → 400万円以上） |
| 日時 | ISO 8601・UTC（例: `2026-10-15T17:21:00.000Z`） |
| 求人のID | `媒体:媒体の求人ID`（例: `circus:12345`）。毎晩の更新後も変わらない |

### レスポンスの形
```json
// 成功
{ "data": ..., "meta": { ... } }
// 失敗
{ "error": { "code": "bad_request", "message": "per_page は 1〜100 の範囲で指定してください" } }
```

| HTTPコード | code | 意味 |
|---|---|---|
| 200 | | 成功 |
| 400 | `bad_request` | 条件の指定が誤っている（message に理由） |
| 401 | `unauthorized` | APIキーが無い・誤っている |
| 404 | `not_found` | 求人が無い（削除済みなど）／APIが無い |
| 429 | `rate_limited` | 回数制限を超えた |
| 500 | `internal_error` | サーバー側のエラー |
| 502 | `hub_unavailable` | 検索サーバーが停止している |

---

## GET /api/v1/jobs — 求人を検索

| パラメータ | 例 | 内容 |
|---|---|---|
| `q` | `法人営業 未経験` | キーワード。タイトル・会社・職種・仕事内容・応募条件などから探す。空白区切りは「すべて含む」。2文字の語（営業・経理など）も可 |
| `source` | `circus,jobins` | 媒体（`circus` / `hitolink` / `jobins` / `kintone`、カンマで複数） |
| `prefecture` | `東京都,神奈川県` | 都道府県（正式名。カンマで複数＝いずれか）。全国対応の求人は `全国` |
| `salary_min` | `400` | 想定年収の上限がこの金額（万円）以上の求人。年収不明の求人も含む |
| `salary_max` | `800` | 想定年収の下限がこの金額（万円）以下の求人。年収不明の求人も含む |
| `age` | `35` | この年齢で応募できる求人。年齢条件が無い求人も含む |
| `employment` | `正社員,契約社員` | 雇用形態（部分一致。カンマで複数＝いずれか） |
| `category` | `営業,マーケティング` | 職種（部分一致。カンマで複数＝いずれか） |
| `features` | `remote,flex` | 働き方（カンマで複数＝**すべて**満たす）。値は下の「働き方タグ」 |
| `exclude` | `circus:123,jobins:456` | 結果から外す求人ID（紹介済みを外すときなど。最大1000件） |
| `company` | `株式会社` | 会社名（部分一致） |
| `reward_type` | `rate` | 成果報酬の種類（`rate`＝料率 / `fixed`＝固定額） |
| `changed_since` | `2026-10-14T00:00:00+09:00` | この日時以降に内容が変わった（または追加された）求人だけ |
| `status` | `open` | `open`＝掲載中（既定）/ `closed`＝掲載終了（削除待ち）/ `all` |
| `sort` | `updated` | `updated`＝最近変わった順（既定）/ `new`＝新しく取り込んだ順 / `salary_desc`＝年収が高い順 / `salary_asc`＝年収が低い順 |
| `page` | `1` | ページ番号（1から） |
| `per_page` | `20` | 1ページの件数（1〜100、既定20） |
| `fields` | `full` | `full` を指定すると、一覧にも仕事内容など長い項目を含める（遅くなる） |

※ 1万件目より後のページは取得できない。条件を絞って検索する。

### レスポンス例
```json
{
  "data": [
    {
      "id": "circus:12345",
      "source": "circus",
      "source_job_id": "12345",
      "status": "open",
      "title": "法人営業（未経験歓迎）",
      "company": "株式会社サンプル",
      "job_category": "営業・法人営業",
      "job_categories": ["営業", "法人営業"],
      "industry": "IT・通信",
      "employment": "正社員",
      "locations": "東京都港区",
      "salary_min": 400,
      "salary_max": 600,
      "age_min": 20,
      "age_max": 35,
      "gender": null,
      "education": "大卒以上",
      "experience": ["職種未経験OK"],
      "reward": { "type": "rate", "rate": 30, "amount": null, "text": "理論年収の30%" },
      "features": ["remote", "flex"],
      "url": "https://circus-job.com/search/12345",
      "source_published_at": "2026-06-25T05:08:13.000Z",
      "source_updated_at": "2026-10-14T10:21:36.000Z",
      "first_seen_at": "2026-10-14T12:21:30.000Z",
      "last_changed_at": "2026-10-14T12:21:30.000Z",
      "closed_at": null
    }
  ],
  "meta": { "total": 9600, "page": 1, "per_page": 20, "total_pages": 480, "data_updated_at": "2026-10-15T18:35:00.000Z", "took_ms": 120 }
}
```
- `null` は「媒体にその情報が無い」
- `data_updated_at` は最後に同期が終わった日時

### 働き方タグ（`features`）

| 値 | 意味 |
|---|---|
| `remote` | リモート可 |
| `flex` | フレックス |
| `side_job` | 副業可 |
| `no_transfer` | 転勤なし |
| `holidays_120` | 年間休日120日以上 |
| `weekend_off` | 土日祝休み |
| `inexperienced_ok` | 未経験可 |
| `short_time` | 時短勤務可 |

媒体の項目（ヒトリンク・circus の働き方フラグなど）を優先し、無い場合は本文の記述から判定する。
本文からの判定は推定のため、漏れや誤りがありうる。

## GET /api/v1/jobs.csv — 検索結果をCSVで取得

`/api/v1/jobs` と同じパラメータで検索し、CSV（UTF-8・BOM付き。Excelでそのまま開ける）を返す。

| パラメータ | 内容 |
|---|---|
| `limit` | 最大件数（既定1000、最大5000） |
| `ids` | `circus:1,jobins:2` のようにIDを指定すると、その求人だけを出力（検索条件は無視） |

列（24列）：ID・媒体・求人タイトル・会社名・職種・業種・雇用形態・勤務地・年収下限/上限・年齢下限/上限・性別条件・学歴条件・経験・働き方・成果報酬・残業・休日・仕事内容・応募条件・媒体URL・媒体での最終更新・取り込み日時。
ファイル名は `jobs_YYYYMMDDHHMM.csv`。

## GET /api/v1/facets — 検索画面の選択肢

職種の語（件数の多い順に300件）、雇用形態（30件）、働き方タグごとの掲載中件数を返す。

```json
{ "data": { "categories": [ { "value": "営業", "count": 52000 } ],
  "employments": [ { "value": "正社員", "count": 300000 } ],
  "features": [ { "value": "remote", "label": "リモート可", "count": 41000 } ] } }
```

## GET /api/v1/jobs/{id} — 求人の詳細

`{id}` は検索結果の `id`（例: `/api/v1/jobs/circus:12345`）。

一覧の項目に加えて、次の項目を返す。

| 項目 | 内容 |
|---|---|
| `description` | 仕事内容 |
| `requirements` | 応募条件 |
| `benefits` | 福利厚生など |
| `prefectures` | 都道府県（配列） |
| `industries` | 業種（配列） |
| `positions` | 役職・ポジション（配列） |
| `career_stage` | キャリア段階 |
| `company_url` | 会社のWebサイト |
| `overtime` | 残業 |
| `holiday` | 休日 |
| `version` | 内容が変わった回数＋1 |

`?include=raw` を付けると、媒体から取得した元データ（全項目）を `raw` に含める。
元データの項目名は媒体ごとに異なり、媒体側の都合で変わることがある。

## GET /api/v1/sources — 媒体ごとの件数と最終同期

```json
{ "data": [ { "source": "circus", "label": "circus", "open": 157090, "closed": 12,
  "last_sync": { "status": "done", "started_at": "...", "finished_at": "...", "remote_total": 157103, "fetched": 157102,
                 "complete": true, "added": 210, "updated": 1530, "closed": 95, "deleted": 80, "note": null } } ] }
```

## GET /api/v1/prefectures — 都道府県ごとの掲載中件数

`?source=circus` で媒体を絞れる。検索画面の選択肢づくりに使う。

## GET /api/v1/changes — 変更履歴

前回確認したあとに追加・更新・掲載終了・削除された求人を知るためのもの（90日分を保存）。

| パラメータ | 例 | 内容 |
|---|---|---|
| `since` | `2026-10-15T00:00:00+09:00` | この日時以降の変更（既定: 24時間前） |
| `type` | `added,closed` | `added` / `updated` / `closed` / `reopened` / `deleted` |
| `source` | `jobins` | 媒体 |
| `limit` | `100` | 最大件数（1〜1000） |
| `after_id` | `120345` | 続きを取るとき、前回の `meta.next_after_id` を渡す |

```json
{ "data": [ { "change_id": 120346, "id": "jobins:abc", "source": "jobins", "type": "updated",
              "changed_fields": ["salary_max", "description"], "changed_at": "..." } ],
  "meta": { "has_more": true, "next_after_id": 120445 } }
```

## GET /api/v1/jobs/bulk — IDを指定して詳細をまとめて取得

`/api/v1/jobs/{id}` と同じ詳細を、最大100件まとめて返す。変更履歴で知った求人の最新内容を取るときに使う。

| パラメータ | 例 | 内容 |
|---|---|---|
| `ids` | `circus:1,jobins:abc` | 求人ID（カンマ区切り・最大100件） |
| `include` | `raw` | 媒体の元データも含める |

```json
{ "data": [ { "id": "circus:1", "title": "...", "description": "...", ... } ],
  "meta": { "requested": 3, "found": 2, "not_found": ["jobins:abc"], "data_updated_at": "..." } }
```
`not_found` は削除済みなどで見つからなかったID。

## GET /api/v1/export — 全件の取り込み

自社の別サービスにデータを丸ごとコピーするためのもの。検索（`/api/v1/jobs`）は1万件目までしか取れないが、こちらは**全件**を順番に読める。

| パラメータ | 例 | 内容 |
|---|---|---|
| `cursor` | （前回の `meta.next_cursor`） | 続きから読む。最初は付けない |
| `limit` | `500` | 1回の件数。既定500。上限は項目の量で変わる（下の表） |
| `fields` | `full` | 仕事内容・応募条件など長い項目も含める（`/api/v1/jobs/{id}` と同じ項目） |
| `include` | `raw` | 媒体の元データも含める（`fields=full` の内容＋`raw`） |
| `status` | `open` | `open`＝掲載中（既定）/ `closed` / `all` |
| `source` | `circus,jobins` | 媒体で絞る |
| `changed_since` | `2026-12-01T00:00:00+09:00` | この日時以降に追加・変更された求人だけ |

| 項目の量 | 1回の上限 |
|---|---|
| 一覧の項目（既定） | 1000件 |
| `fields=full` | 500件 |
| `include=raw` | 200件 |

```json
{ "data": [ ... ],
  "meta": { "count": 500, "has_more": true, "next_cursor": "djE6MTIzNDU", "total": 384563, "data_updated_at": "..." } }
```
- `has_more` が `false`（`next_cursor` が `null`）になるまで、`cursor` を付けて呼び続ける
- `total`（対象の総件数）は最初の1回目だけ返す（進み具合の表示用）
- 読んでいる途中で求人が追加・削除されても、漏れや重複は起きない（内部の連番の順に読むため）
- 毎晩の更新（2:00〜5:00）と重ならない時間に実行するのがおすすめ

---

## 他サービスにデータを取り込む手順（おすすめ）

1. **初回**: `/api/v1/export?fields=full` を最後まで読んで、自社のDBに保存する（求人の `id` を主キーにする）
2. **毎日**（朝6時以降）: `/api/v1/changes?since=<前回確認した日時>` で変更を取る
   - `added` / `updated` / `reopened` → `/api/v1/jobs/bulk?ids=...` で最新の内容を取り、上書き保存
   - `closed` → 掲載終了にする（または消す）
   - `deleted` → 自社のDBから消す
   - `has_more` が `true` なら `after_id=<meta.next_after_id>` を付けて続きを取る
3. 変更履歴は90日分しか残らない。90日以上あいたときや、ずれが心配なときは、1 の全件取り込みをやり直す

### Node.js の例
```javascript
const BASE = 'https://job-search.dissectera.com/api/v1'
const H = { 'X-API-Key': process.env.JOB_API_KEY }
const get = async (path, params = {}) => {
  for (let i = 0; i < 5; i++) {
    const r = await fetch(`${BASE}${path}?${new URLSearchParams(params)}`, { headers: H })
    if (r.status === 429 || r.status >= 500) { await new Promise((x) => setTimeout(x, 5000 * (i + 1))); continue }
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`)
    return r.json()
  }
  throw new Error('リトライしても取得できませんでした')
}

// 初回: 全件
let cursor = null
do {
  const { data, meta } = await get('/export', { fields: 'full', limit: 500, ...(cursor && { cursor }) })
  await saveJobs(data)              // 自社DBに保存（id で上書き）
  cursor = meta.next_cursor
} while (cursor)

// 毎日: 変更分だけ
const since = await loadLastChecked()  // 前回の確認日時
const checkedAt = new Date().toISOString()
let afterId = 0, more = true
while (more) {
  const { data, meta } = await get('/changes', { since, limit: 1000, after_id: afterId })
  const upd = data.filter((c) => ['added', 'updated', 'reopened'].includes(c.type)).map((c) => c.id)
  for (let i = 0; i < upd.length; i += 100) await saveJobs((await get('/jobs/bulk', { ids: upd.slice(i, i + 100).join(',') })).data)
  await removeJobs(data.filter((c) => ['closed', 'deleted'].includes(c.type)).map((c) => c.id))
  more = meta.has_more; afterId = meta.next_after_id
}
await saveLastChecked(checkedAt)
```

---

## 呼び出し例

```bash
curl -H "X-API-Key: <キー>" "http://133.167.66.111:3000/api/v1/jobs?q=法人営業&prefecture=東京都&salary_min=500&age=35"
```

```javascript
const res = await fetch('http://133.167.66.111:3000/api/v1/jobs?' + new URLSearchParams({
  q: '法人営業', prefecture: '東京都', salary_min: '500', per_page: '50',
}), { headers: { 'X-API-Key': process.env.JOB_API_KEY } })
const { data, meta } = await res.json()
```

## 注意
- 毎晩 2:00〜4:00 の更新中も検索できる（結果は更新の途中経過を含む）
- 掲載終了した求人は約1〜2日後に `status=closed`、さらに24時間後に削除される。削除された求人の詳細は `404`
- 媒体側の情報量の差：ヒトリンク・ジョビンズは一覧に業種が無いため `industry` が空のことが多い

## 管理者向け（VPS）
- **APIキーの発行**（利用するサービスごとに1つ。キーはこのときだけ表示される）
  ```bash
  cd /home/ubuntu/webapp && node hub/bin/api-key.js add --name="転職サービスA"
  ```
- 一覧: `node hub/bin/api-key.js list`（キーそのものは表示しない）
- 停止: `node hub/bin/api-key.js revoke --name="転職サービスA"`（漏れたときなど。すぐに使えなくなる）
- 発行・停止はすぐ反映される（`pm2 restart` 不要）。保存先は `hub/data/api_keys.json`（キーのハッシュだけを保存）
- **キーが1つも無いと、APIはすべて `401` を返す**（誤って全データを公開しないため）。どうしても鍵なしで公開する場合だけ `hub/.env` に `HUB_API_OPEN=1`
- 従来の `hub/.env` の `HUB_API_KEYS=キー1,キー2` も引き続き使える
- 回数制限: `HUB_API_RATE=300`（1分あたり・キーごと）
- ブラウザから直接呼ぶ場合の許可元: `HUB_API_CORS_ORIGIN=https://other-app.example.com`（既定は `*`）。キーがブラウザに見えてしまうので、**通常は相手サービスのサーバーから呼ぶ**

## 詳細項目（details）とAPIキーの範囲（2026-12 追加）

### details
`/api/v1/jobs/{id}`・`/api/v1/jobs/bulk`・`/api/v1/export?fields=full`・`/api/v1/jobs?fields=full` に、4媒体共通の詳細項目 `details` が入ります（CSV にも「詳細:〜」列）。
求職者の応募判断に関わる項目だけです：業種・年間休日・休日休暇・勤務時間・残業・想定月給（下限/上限・万円）・給与の詳細・賞与・福利厚生・勤務地の詳細・転勤・受動喫煙対策・選考の流れ・従業員数・資本金・設立・上場区分・本社所在地・事業内容。

- kintone は最初から揃っています。ヒトリンク・ジョビンズ・circus は毎晩の同期のあと（締め切り 05:00 まで）に少しずつ詳細を読むため、全件が揃うまで数晩かかります。まだ読んでいない求人は一覧から分かる項目だけが入り、残りは `null` です。
- `detail_fetched_at`（詳細を読んだ日時）と `details_updated_at`（共通項目が変わった日時）も返します。

### APIキーの範囲（scope）
| 範囲 | 対象 | 出さない項目 |
|---|---|---|
| `public`（既定） | 他のサービス | `reward`（紹介報酬）・`url`（媒体の管理画面）・`raw`（元データ）・`reward_type` の絞り込み・CSV の成果報酬/媒体URL列 |
| `internal` | 社内用 | なし（すべて出す） |

```
node hub/bin/api-key.js add --name="転職サービスA"                 # public
node hub/bin/api-key.js add --name="社内ツール" --scope=internal
```
これまでに発行したキーは `public` 扱いです。`hub/.env` の `HUB_API_KEYS`（このアプリ自身が使うキー）は `internal` 扱いです。
見送り理由・面接のコツ・返金規定・手数料などのエージェント向けの情報は、どの範囲でも `details` には入りません。
