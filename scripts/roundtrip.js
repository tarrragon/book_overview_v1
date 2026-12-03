#!/usr/bin/env node
/**
 * 擴充功能 ↔ APP 往返驗證的第一層（book-overview/docs/spec/roundtrip-verification.md）：兩邊輪流重播到 golden 不再改變，再兩邊各驗一次
 *
 * 用法：
 *   node scripts/roundtrip.js                 # 更新 golden 到收斂，再驗證
 *   node scripts/roundtrip.js --verify        # 只驗證（不改 golden），兩邊的副本要先一致
 *   APP_DIR=/path/to/book_overview_app node scripts/roundtrip.js
 *
 * APP_DIR 沒設時用並排的 ../book_overview_app。要 flutter 在 PATH 上。
 *
 * 每一輪：擴充功能重播（UPDATE_ROUNDTRIP=1）→ 情境與 golden 複製到 APP → APP 重播（UPDATE_ROUNDTRIP=1）
 * → golden 複製回來。每份 golden 只由一邊產生、另一邊只讀，所以整份複製不會蓋掉對方的新內容。
 * 一輪下來 golden 沒有變、也沒有停在等輸入檔的步驟，就是收斂：每一跳的輸出都等於下一跳讀進去的檔。
 *
 * 結束碼：0 兩邊都通過；1 有步驟不符預期或沒有收斂；2 環境問題（找不到 APP repo、flutter）。
 */

'use strict'

const { spawnSync } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')

const EXT_DIR = path.resolve(__dirname, '..')
const APP_DIR = path.resolve(process.env.APP_DIR || path.join(EXT_DIR, '..', 'book_overview_app'))
const EXT_ROUNDTRIP = path.join(EXT_DIR, 'tests', 'roundtrip')
const APP_ROUNDTRIP = path.join(APP_DIR, 'test', 'fixtures', 'roundtrip')
const EXT_TEST = 'tests/integration/roundtrip-replay.test.js'
const APP_TEST = 'test/roundtrip/roundtrip_replay_test.dart'
const MAX_PASSES = 8
const VERIFY_ONLY = process.argv.includes('--verify')

function listJson (root) {
  if (!fs.existsSync(root)) return []
  const out = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) out.push(...listJson(full))
    else if (entry.name.endsWith('.json')) out.push(full)
  }
  return out.sort()
}

/** from 底下的每一份 .json 複製到 to 的同一個相對路徑；只新增與覆寫，不刪 */
function copyTree (from, to) {
  for (const file of listJson(from)) {
    const target = path.join(to, path.relative(from, file))
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(file, target)
  }
}

function digest (root) {
  const hash = crypto.createHash('sha256')
  for (const file of listJson(root)) {
    hash.update(path.relative(root, file))
    hash.update(fs.readFileSync(file))
  }
  return hash.digest('hex')
}

function run (label, command, args, cwd, update) {
  const env = { ...process.env }
  if (update) env.UPDATE_ROUNDTRIP = '1'
  else delete env.UPDATE_ROUNDTRIP
  const started = Date.now()
  const result = spawnSync(command, args, { cwd, env, encoding: 'utf8' })
  const output = `${result.stdout || ''}${result.stderr || ''}`
  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  if (result.error) {
    console.error(`[roundtrip] ${label}：無法執行 ${command}（${result.error.message}）`)
    process.exit(2)
  }
  const pending = [...output.matchAll(/\[roundtrip\] ([^\s$`]+ 停在 [^\s$`：]+)/g)].map((m) => m[1])
  console.log(`[roundtrip] ${label}：${result.status === 0 ? '通過' : '失敗'}（${seconds} 秒）`)
  return { ok: result.status === 0, output, pending }
}

const runExt = (update) => run(`擴充功能${update ? '（更新）' : '（驗證）'}`, 'npx', ['jest', EXT_TEST], EXT_DIR, update)
const runApp = (update) => run(`APP${update ? '（更新）' : '（驗證）'}`, 'flutter', ['test', APP_TEST], APP_DIR, update)

function fail (step) {
  console.error(step.output.split('\n').slice(-80).join('\n'))
  process.exit(1)
}

function main () {
  if (!fs.existsSync(path.join(APP_DIR, 'pubspec.yaml'))) {
    console.error(`[roundtrip] 找不到 APP repo：${APP_DIR}（用 APP_DIR 指定）`)
    process.exit(2)
  }

  if (!VERIFY_ONLY) {
    let converged = false
    for (let pass = 1; pass <= MAX_PASSES && !converged; pass++) {
      const before = digest(path.join(EXT_ROUNDTRIP, 'golden'))
      const ext = runExt(true)
      if (!ext.ok) fail(ext)
      copyTree(EXT_ROUNDTRIP, APP_ROUNDTRIP)
      const app = runApp(true)
      if (!app.ok) fail(app)
      copyTree(path.join(APP_ROUNDTRIP, 'golden'), path.join(EXT_ROUNDTRIP, 'golden'))
      copyTree(path.join(EXT_ROUNDTRIP, 'golden'), path.join(APP_ROUNDTRIP, 'golden'))
      const pending = [...ext.pending, ...app.pending]
      const changed = digest(path.join(EXT_ROUNDTRIP, 'golden')) !== before
      console.log(`[roundtrip] 第 ${pass} 輪：golden ${changed ? '有變' : '沒變'}${pending.length ? `；${pending.join('；')}` : ''}`)
      converged = !changed && pending.length === 0
    }
    if (!converged) {
      console.error(`[roundtrip] ${MAX_PASSES} 輪內沒有收斂：每一輪的匯出都不一樣，通常是正規化漏了某個每次執行都會變的值`)
      process.exit(1)
    }
  }

  const ext = runExt(false)
  if (!ext.ok) fail(ext)
  const app = runApp(false)
  if (!app.ok) fail(app)
  console.log('[roundtrip] 兩邊都通過：每一跳的匯出等於下一跳讀進去的檔，每一步都符合情境的預期')
}

main()
