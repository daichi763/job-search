#!/usr/bin/env node
// ============================================================
// 外部向けAPI（/api/v1）のAPIキーを発行・一覧・停止する（VPSで実行）
//
//   node hub/bin/api-key.js add --name="転職サービスA"   # 発行（キーはこのときだけ表示）
//   node hub/bin/api-key.js add --name="社内ツール" --scope=internal
//       範囲: public（既定・他のサービス向け。紹介報酬・媒体の管理画面URL・元データなどエージェント向けの情報は出さない）
//             internal（社内用。すべて出す）
//   node hub/bin/api-key.js list                         # 一覧（キーそのものは表示しない）
//   node hub/bin/api-key.js revoke --name="転職サービスA" # 停止（id でも可）
//
//   変更はすぐ反映される（hub-api の再起動は不要）
// ============================================================
import { createKey, readKeys, revokeKey, KEYS_PATH } from '../lib/apikeys.js'

const [cmd, ...rest] = process.argv.slice(2)
const opt = Object.fromEntries(rest.map((a) => { const m = a.match(/^--([^=]+)(?:=(.*))?$/); return m ? [m[1], m[2] ?? true] : [a, true] }))
const jst = (s) => (s ? new Date(new Date(s).getTime() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ') : '—')

try {
  if (cmd === 'add') {
    const { key, rec } = createKey(opt.name, undefined, { scope: opt.scope && opt.scope !== true ? String(opt.scope) : 'public' })
    console.log(`発行しました: ${rec.name}（id ${rec.id}・範囲 ${rec.scope === 'internal' ? 'internal＝社内用・すべて出す' : 'public＝他のサービス向け・エージェント向けの情報は出さない'}）`)
    console.log('')
    console.log(`  APIキー: ${key}`)
    console.log('')
    console.log('※ このキーは二度と表示できません。利用するサービスの担当者に安全な方法で渡してください。')
    console.log('   使い方: リクエストのヘッダーに  X-API-Key: <キー>  を付ける')
  } else if (cmd === 'list') {
    const list = readKeys()
    if (!list.length) console.log(`キーはまだありません（${KEYS_PATH}）`)
    for (const k of list) console.log(`${k.id}\t${k.revoked_at ? '停止' : '有効'}\t${k.scope === 'internal' ? 'internal' : 'public'}\t${k.name}\t${k.prefix}…\t発行 ${jst(k.created_at)}${k.revoked_at ? `\t停止 ${jst(k.revoked_at)}` : ''}`)
  } else if (cmd === 'revoke') {
    const target = opt.id || opt.name
    if (!target || target === true) throw new Error('--name="名前" または --id=xxxx を指定してください')
    for (const k of revokeKey(String(target))) console.log(`停止しました: ${k.name}（id ${k.id}）`)
  } else {
    console.log('使い方:\n  node hub/bin/api-key.js add --name="サービス名" [--scope=public|internal]\n  node hub/bin/api-key.js list\n  node hub/bin/api-key.js revoke --name="サービス名"')
    process.exit(cmd ? 1 : 0)
  }
} catch (e) {
  console.error('エラー: ' + e.message)
  process.exit(1)
}
