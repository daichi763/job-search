// ============================================================
// 外部向けAPI（/api/v1）のAPIキー管理
//
//   ・キーは利用するサービスごとに発行する（名前を付ける。止めるときはそのサービスの分だけ止められる）
//   ・保存するのはキーのハッシュ（SHA-256）だけ。キーそのものは発行したときに一度だけ表示する
//   ・保存先: hub/data/api_keys.json（git には入らない）。ファイルが変わったら自動で読み直す
//   ・hub/.env の HUB_API_KEYS（カンマ区切り）も引き続き使える（名前は「env」）
//
//   発行・一覧・停止は bin/api-key.js から行う
// ============================================================
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { HUB_DIR } from './env.js'

export const KEYS_PATH = process.env.HUB_API_KEYS_FILE || path.join(HUB_DIR, 'data', 'api_keys.json')
const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex')

export function readKeys(file = KEYS_PATH) {
  try { const a = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(a) ? a : [] } catch { return [] }
}
export function writeKeys(list, file = KEYS_PATH) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = file + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 })
  fs.renameSync(tmp, file)
}

// scope: 'public'（既定。他のサービス向け＝エージェント向けの情報を出さない）/ 'internal'（社内用。報酬・媒体URL・元データも出す）
export const SCOPES = ['public', 'internal']
export function createKey(name, file = KEYS_PATH, { scope = 'public' } = {}) {
  if (!SCOPES.includes(scope)) throw new Error(`範囲は ${SCOPES.join(' / ')} のどちらかです`)
  name = String(name || '').trim()
  if (!name) throw new Error('名前（どのサービス用か）を指定してください')
  const list = readKeys(file)
  if (list.some((k) => k.name === name && !k.revoked_at)) throw new Error(`「${name}」のキーはすでにあります（作り直す場合は先に停止してください）`)
  const key = 'jh_' + crypto.randomBytes(24).toString('hex')
  const rec = { id: crypto.randomBytes(4).toString('hex'), name, prefix: key.slice(0, 7), hash: sha256(key), scope, created_at: new Date().toISOString(), revoked_at: null }
  list.push(rec)
  writeKeys(list, file)
  return { key, rec }
}

export function revokeKey(idOrName, file = KEYS_PATH) {
  const list = readKeys(file)
  const hit = list.filter((k) => !k.revoked_at && (k.id === idOrName || k.name === idOrName))
  if (!hit.length) throw new Error(`有効なキーが見つかりません: ${idOrName}`)
  for (const k of hit) k.revoked_at = new Date().toISOString()
  writeKeys(list, file)
  return hit
}

// サーバー用: キーを確認して、利用者の名前を返す（だめなら null）。scopeOf(name) で範囲が分かる
export function createKeyChecker({ envKeys = '', file = KEYS_PATH } = {}) {
  // hub/.env の HUB_API_KEYS は既存アプリ（このアプリ自身）用の社内キーとして扱う
  const fromEnv = String(envKeys).split(',').map((s) => s.trim()).filter(Boolean).map((k, i) => ({ name: i ? `env${i + 1}` : 'env', hash: sha256(k), scope: 'internal' }))
  let cache = [], sig = null
  const load = () => {
    // 更新時刻だけだと同じミリ秒内の書き込みを見落とすので、大きさ・inode も見る（書き込みは別名→置き換え）
    let m = 'none'
    try { const st = fs.statSync(file); m = `${st.mtimeMs}:${st.size}:${st.ino}` } catch {}
    if (m !== sig) { sig = m; cache = readKeys(file).filter((k) => !k.revoked_at && k.hash) }
    return cache
  }
  return {
    count() { return fromEnv.length + load().length },
    // キーの範囲（古いキーは scope が無い → public 扱い）
    scopeOf(name) {
      const k = [...fromEnv, ...load()].find((x) => x.name === name)
      return k?.scope === 'internal' ? 'internal' : 'public'
    },
    check(key) {
      if (!key) return null
      const h = Buffer.from(sha256(key), 'hex')
      for (const k of [...fromEnv, ...load()]) {
        const x = Buffer.from(k.hash, 'hex')
        if (x.length === h.length && crypto.timingSafeEqual(x, h)) return k.name
      }
      return null
    },
  }
}
