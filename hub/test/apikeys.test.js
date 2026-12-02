// APIキーの発行・確認・停止のテスト
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createKey, readKeys, revokeKey, createKeyChecker } from '../lib/apikeys.js'

test('発行したキーで利用者が分かる・ファイルにはハッシュだけ・停止すると使えない', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'keys-')), 'api_keys.json')
  const chk = createKeyChecker({ file })
  assert.equal(chk.count(), 0)
  const { key, rec } = createKey('転職サービスA', file)
  assert.match(key, /^jh_[0-9a-f]{48}$/)
  assert.ok(!fs.readFileSync(file, 'utf8').includes(key))            // キーそのものは保存しない
  assert.equal((fs.statSync(file).mode & 0o777).toString(8), '600')
  assert.equal(chk.check(key), '転職サービスA')                        // ファイルの変更を自動で読み直す
  assert.equal(chk.check(key + 'x'), null); assert.equal(chk.check(''), null)
  assert.throws(() => createKey('転職サービスA', file), /すでにあります/)
  const b = createKey('転職サービスB', file)
  assert.equal(chk.count(), 2)
  revokeKey(rec.id, file)
  // 同じミリ秒内の書き込みでも読み直されるよう、時刻を進める
  const t = new Date(Date.now() + 2000); fs.utimesSync(file, t, t)
  assert.equal(chk.check(key), null)
  assert.equal(chk.check(b.key), '転職サービスB')
  assert.equal(readKeys(file).filter((k) => k.revoked_at).length, 1)
  assert.throws(() => revokeKey('nope', file), /見つかりません/)
})

test('hub/.env の HUB_API_KEYS も使える', () => {
  const chk = createKeyChecker({ envKeys: 'aaa, bbb', file: '/nonexistent/x.json' })
  assert.equal(chk.check('aaa'), 'env'); assert.equal(chk.check('bbb'), 'env2'); assert.equal(chk.check('ccc'), null)
})
