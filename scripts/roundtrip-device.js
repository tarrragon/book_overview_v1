#!/usr/bin/env node
/**
 * 擴充功能 ↔ APP 往返驗證的第二層（book-overview/docs/spec/roundtrip-verification.md 第 6 節）：
 * 擴充功能在 Chrome for Testing 的真畫面、APP 在 Android 實機的真畫面，照情境檔一步一步接起來跑
 *
 * 用法（手機接上、解鎖）：
 *   node scripts/roundtrip-device.js [--scenario notes-series-rules] [--out <報告資料夾>]
 * 環境變數：APP_DIR（預設並排的 ../book_overview_app）、ANDROID_SERIAL（只接一台時可省）、
 *   ADB（預設 PATH 上的 adb，再找 ~/Library/Android/sdk/platform-tools/adb）、
 *   CHROME_FOR_TESTING（預設 Playwright 附的 Chrome for Testing）
 *
 * 做的事：
 * 1. 檢查：手機連上且解鎖、電腦磁碟至少 2 GB；建置擴充功能，複製一份到報告資料夾載入（不碰使用者
 *    瀏覽器載入的資料夾）
 * 2. 先把使用者的 APP 資料備份到報告資料夾，記下它的安裝時間
 * 3. `flutter build apk -P e2e=true` 把 integration_test/roundtrip_device_test.dart 建成套件名稱加
 *    `.e2e` 的 APK，用 aapt2 確認套件名稱之後，由本腳本以 adb 安裝、啟動（跟使用者的 APP 分開、各有
 *    資料庫）。**不用 flutter drive、flutter run**：flutter 工具在手機上用的套件名稱取自專案設定、不含
 *    後綴，結束時會解除安裝使用者的 APP（2026-12-03 發生過）。本腳本裡會改變手機上套件的 adb 指令只有
 *    e2eOnly() 一處，它只接受 `.e2e` 的套件名稱
 * 4. 開 HTTP 服務、`adb reverse` 到手機，APP 裡的代理向這裡領指令
 * 5. 照情境的每一步：擴充功能的步驟操作總覽頁與詳情面板（上傳檔案、按匯入模式、編輯筆記、按匯出並
 *    接住下載）；APP 的步驟交給手機。匯入用的檔是上一步真的匯出的檔
 * 6. 每一步對照情境的 expect；每一次匯出正規化之後對照第一層的 golden：第一層在電腦上算出的結果，
 *    在真的瀏覽器與手機上也要一樣
 * 7. 結束時解除安裝 `.e2e` 的 APP、移除 adb reverse、關瀏覽器；核對使用者的 APP 還在、安裝時間沒變，
 *    不然列為嚴重問題並印出第 2 步的備份。結果寫進報告資料夾（summary.md、每一次匯出的檔、截圖、
 *    建置 log）
 *
 * 只有啟動失敗（建置、安裝、瀏覽器啟動）時結束碼是 2；比對不符一律是 1，不重試。
 */

'use strict'

const { spawnSync } = require('child_process')
const fs = require('fs')
const http = require('http')
const os = require('os')
const path = require('path')

const puppeteer = require('puppeteer')
const { TimeBook, symbolsIn, canonicalStringify, sortExportLists, subsetMismatches, observedNotes } =
  require('../tests/roundtrip/roundtrip-lib')

const EXT_DIR = path.resolve(__dirname, '..')
const APP_DIR = path.resolve(process.env.APP_DIR || path.join(EXT_DIR, '..', 'book_overview_app'))
const USER_PACKAGE = 'com.tarragonstop.bookoverview'
const E2E_PACKAGE = `${USER_PACKAGE}.e2e`
const E2E_ACTIVITY = `${E2E_PACKAGE}/${USER_PACKAGE}.MainActivity`
const PORT = Number(process.env.ROUNDTRIP_PORT || 47615)
const ROUNDTRIP = path.join(EXT_DIR, 'tests', 'roundtrip')
const args = process.argv.slice(2)
const argOf = (name, fallback) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : fallback
}
const SCENARIO = argOf('scenario', 'notes-series-rules')
const OUT = path.resolve(argOf('out', fs.mkdtempSync(path.join(os.tmpdir(), 'roundtrip-device-'))))
const SENTINEL = '__roundtrip_pending__'

function findAdb () {
  if (process.env.ADB) return process.env.ADB
  const onPath = spawnSync('which', ['adb'], { encoding: 'utf8' }).stdout.trim()
  if (onPath) return onPath
  return path.join(os.homedir(), 'Library', 'Android', 'sdk', 'platform-tools', 'adb')
}
const ADB = findAdb()
const CHROME = process.env.CHROME_FOR_TESTING || path.join(os.homedir(),
  'Library/Caches/ms-playwright/chromium-1217/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing')

const log = (...parts) => console.log('[device]', ...parts)
class SetupError extends Error {}

function adb (...adbArgs) {
  const serial = process.env.ANDROID_SERIAL ? ['-s', process.env.ANDROID_SERIAL] : []
  const r = spawnSync(ADB, [...serial, ...adbArgs], { encoding: 'utf8' })
  if (r.error) throw new SetupError(`adb 無法執行：${r.error.message}`)
  return { ok: r.status === 0, out: `${r.stdout || ''}${r.stderr || ''}`.trim() }
}

/** 會改變手機上套件的 adb 指令只走這裡，而且只對 .e2e 的套件 */
function e2eOnly (action) {
  const commands = {
    uninstall: ['uninstall', E2E_PACKAGE],
    start: ['shell', 'am', 'start', '-n', E2E_ACTIVITY],
    stop: ['shell', 'am', 'force-stop', E2E_PACKAGE]
  }
  const command = commands[action]
  if (!command || !command.some((a) => a === E2E_PACKAGE || a === E2E_ACTIVITY)) throw new Error(`e2eOnly 不認得 ${action}`)
  return adb(...command)
}

function installE2e (apk) {
  if (packageNameOf(apk) !== E2E_PACKAGE) throw new SetupError(`${apk} 的套件名稱不是 ${E2E_PACKAGE}，不安裝`)
  const r = adb('install', '-r', '-t', apk)
  if (!r.ok) throw new SetupError(`安裝測試版失敗：${r.out}`)
}

function packageNameOf (apk) {
  const tools = path.join(process.env.ANDROID_HOME || path.join(os.homedir(), 'Library', 'Android', 'sdk'), 'build-tools')
  const versions = fs.readdirSync(tools).sort().reverse()
  for (const v of versions) {
    const aapt2 = path.join(tools, v, 'aapt2')
    if (fs.existsSync(aapt2)) return spawnSync(aapt2, ['dump', 'packagename', apk], { encoding: 'utf8' }).stdout.trim()
  }
  throw new SetupError('找不到 aapt2，無法確認 APK 的套件名稱')
}

/** 使用者 APP 的狀態：有沒有裝、首次安裝與最後更新的時間 */
function userAppState () {
  const listed = adb('shell', 'pm', 'list', 'packages', USER_PACKAGE).out.split('\n').map((l) => l.trim())
  if (!listed.includes(`package:${USER_PACKAGE}`)) return { installed: false }
  const info = adb('shell', 'dumpsys', 'package', USER_PACKAGE).out
  return {
    installed: true,
    firstInstallTime: (/firstInstallTime=([^\n]+)/.exec(info) || [])[1],
    lastUpdateTime: (/lastUpdateTime=([^\n]+)/.exec(info) || [])[1]
  }
}

/** 使用者 APP 的資料打包到報告資料夾（debug 版才能 run-as；不能時停下，除非明確允許） */
function backupUserApp () {
  const file = path.join(OUT, 'user-app-backup.tar')
  const serial = process.env.ANDROID_SERIAL ? ['-s', process.env.ANDROID_SERIAL] : []
  // adb 把引數用空白接成一行交給手機的 shell：整段寫成一個字串，單引號裡的 $(...) 留給 run-as 之後的 sh 展開
  const r = spawnSync(ADB, [...serial, 'exec-out',
    `run-as ${USER_PACKAGE} sh -c 'tar -cf - $(ls -d databases app_flutter files shared_prefs 2>/dev/null)'`],
  { maxBuffer: 1024 * 1024 * 1024 })
  if (r.status !== 0 || !r.stdout || r.stdout.length < 1024) {
    if (process.env.ROUNDTRIP_ALLOW_NO_BACKUP === '1') return null
    throw new SetupError('備份不了使用者 APP 的資料（不是 debug 版或 run-as 失敗）；確定不需要備份時設 ROUNDTRIP_ALLOW_NO_BACKUP=1')
  }
  fs.writeFileSync(file, r.stdout)
  return file
}

function preflight () {
  const state = adb('get-state')
  if (!state.ok || state.out !== 'device') throw new SetupError(`手機沒有連上（adb get-state：${state.out}）`)
  const window = adb('shell', 'dumpsys', 'window').out
  if (/isKeyguardShowing=true|mDreamingLockscreen=true/.test(window)) throw new SetupError('手機鎖著，請解鎖後再跑')
  adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP')
  const free = spawnSync('df', ['-k', OUT], { encoding: 'utf8' }).stdout.trim().split('\n').pop().split(/\s+/)[3]
  if (Number(free) < 2 * 1024 * 1024) throw new SetupError(`電腦磁碟剩 ${Math.round(free / 1024)} MB，建置 APK 至少要 2 GB`)
  if (!fs.existsSync(CHROME)) throw new SetupError(`找不到 Chrome for Testing：${CHROME}（用 CHROME_FOR_TESTING 指定）`)
  return {
    model: adb('shell', 'getprop', 'ro.product.model').out,
    android: adb('shell', 'getprop', 'ro.build.version.release').out
  }
}

function buildExtension () {
  const r = spawnSync('npm', ['run', 'build:dev'], { cwd: EXT_DIR, encoding: 'utf8' })
  if (r.status !== 0) throw new SetupError(`擴充功能建置失敗：\n${(r.stdout || '') + (r.stderr || '')}`)
  const copy = path.join(OUT, 'extension')
  fs.cpSync(path.join(EXT_DIR, 'build', 'development'), copy, { recursive: true })
  return copy
}

/** 手機上的代理每完成一個指令就 POST /next 帶上結果，這裡回下一個指令 */
class DeviceChannel {
  constructor () {
    this.waitingResponse = null // 手機在等指令
    this.resultResolver = null // 這裡在等結果
    this.server = http.createServer((req, res) => {
      let body = ''
      req.on('data', (c) => { body += c })
      req.on('end', () => {
        const result = body ? JSON.parse(body) : {}
        this.waitingResponse = res
        if (this.resultResolver) {
          const resolve = this.resultResolver
          this.resultResolver = null
          resolve(result)
        }
      })
    })
  }

  listen (port) {
    return new Promise((resolve, reject) => {
      this.server.once('error', (e) => reject(new SetupError(`連接埠 ${port} 開不了：${e.message}（用 ROUNDTRIP_PORT 換一個）`)))
      this.server.listen(port, '127.0.0.1', () => resolve(port))
    })
  }

  /** 等手機第一次報到（建置與安裝要幾分鐘） */
  ready (timeoutMs, exited) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new SetupError('手機上的 APP 沒有在時限內報到')), timeoutMs)
      exited.then((why) => reject(new SetupError(`手機上的 APP 在報到之前就結束了（${why}）`)))
      this.resultResolver = (r) => { clearTimeout(timer); resolve(r) }
    })
  }

  send (command, timeoutMs = 5 * 60000) {
    return new Promise((resolve, reject) => {
      if (!this.waitingResponse) return reject(new Error('手機沒有在等指令'))
      const timer = setTimeout(() => reject(new Error(`手機在 ${timeoutMs / 1000} 秒內沒有回 ${command.do}`)), timeoutMs)
      this.resultResolver = (r) => { clearTimeout(timer); resolve(r) }
      const res = this.waitingResponse
      this.waitingResponse = null
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(command))
    })
  }

  finish () {
    if (this.waitingResponse) {
      this.waitingResponse.writeHead(200, { 'Content-Type': 'application/json' })
      this.waitingResponse.end(JSON.stringify({ do: 'done' }))
      this.waitingResponse = null
    }
    this.server.close()
  }
}

/** 擴充功能的總覽頁：所有操作都經畫面 */
class ExtensionPage {
  constructor (browser, extensionId) {
    this.browser = browser
    this.url = `chrome-extension://${extensionId}/src/overview/overview.html`
    this.downloads = 0
  }

  async open () {
    this.page = await this.browser.newPage()
    this.page.on('dialog', (d) => d.dismiss())
    this.cdp = await this.browser.target().createCDPSession()
    await this.reload()
  }

  async reload () {
    await this.page.goto(this.url, { waitUntil: 'load' })
    await this.page.waitForSelector('#exportJSONBtn')
  }

  async seed (start) {
    await this.page.evaluate((s) => new Promise((resolve) => {
      const items = {}
      if (s.books && s.books.length) items.readmoo_books = { books: s.books }
      if (s.notes && Object.keys(s.notes).length) items.book_notes = s.notes
      if (s.series && s.series.length) items.book_series = s.series
      chrome.storage.local.set(items, resolve)
    }), start)
    await this.reload()
  }

  async importFile (file, mode) {
    await this.reload()
    await this.page.evaluate((sentinel) => {
      document.getElementById('fileUploader').style.display = 'block'
      const notice = document.getElementById('importNotice')
      notice.textContent = sentinel
    }, SENTINEL)
    const input = await this.page.$('#jsonFileInput')
    await input.uploadFile(file)
    await this.page.click('#loadFileBtn')
    const label = mode === 'overwrite' ? '覆蓋（清空現有書庫）' : '合併（保留現有書庫）'
    await this.page.waitForFunction(() => {
      const o = document.querySelector('.modal-overlay:not([id])')
      return !!o && o.style.display === 'flex'
    }, { timeout: 15000 })
    await this.page.evaluate((text) => {
      const o = document.querySelector('.modal-overlay:not([id])')
      const button = [...o.querySelectorAll('.modal-actions button')].find((b) => b.textContent === text)
      if (!button) throw new Error(`找不到「${text}」`)
      button.click()
    }, label)
    // 匯入成功時 _showImportNotice 一定改寫這一格（有取代時寫句子，沒有時清空）
    await this.page.waitForFunction((sentinel) => document.getElementById('importNotice').textContent !== sentinel,
      { timeout: 30000 }, SENTINEL)
    const text = await this.page.$eval('#importNotice', (n) => n.textContent)
    const books = /(\d+) 本書/.exec(text)
    const series = /(\d+) 套書/.exec(text)
    return {
      notesReplacedBooks: books ? Number(books[1]) : 0,
      notesReplacedSeries: series ? Number(series[1]) : 0
    }
  }

  async openPanel (bookId) {
    await this.reload()
    await this.page.evaluate((id) => {
      const holder = document.querySelector(`.book-card[data-book-id="${id}"]`) ||
        document.querySelector(`input.row-checkbox[data-book-id="${id}"]`)?.closest('tr')
      const button = holder && holder.querySelector('.book-title-btn')
      if (!button) throw new Error(`總覽頁上找不到 ${id} 的書名`)
      button.click()
    }, bookId)
    await this.page.waitForSelector('.detail-panel .detail-notes textarea', { timeout: 15000 })
  }

  /** which：'book' 是這本書的筆記區，'series' 是所屬套書的筆記區；面板裡依此找區塊 */
  async saveNotes (which, text) {
    await this.page.evaluate((kind, value) => {
      const section = [...document.querySelectorAll('.detail-panel .detail-notes')]
        .find((s) => (kind === 'series') === !!s.closest('.detail-series'))
      const area = section.querySelector('textarea')
      area.focus()
      area.value = value
      area.dispatchEvent(new Event('input', { bubbles: true }))
      const save = [...section.querySelectorAll('button')].find((b) => b.textContent === '儲存')
      save.click()
    }, which, text)
    await this.page.waitForFunction((kind) => {
      const section = [...document.querySelectorAll('.detail-panel .detail-notes')]
        .find((s) => (kind === 'series') === !!s.closest('.detail-series'))
      const status = section && section.querySelector('.detail-status')
      return !!status && status.textContent === '已儲存'
    }, { timeout: 15000 }, which)
  }

  async storage () {
    return this.page.evaluate(() => new Promise((resolve) => chrome.storage.local.get(null, resolve)))
  }

  async editBookNotes (bookId, text) {
    await this.openPanel(bookId)
    await this.saveNotes('book', text)
    const notes = (await this.storage()).book_notes || {}
    return notes[bookId].updatedAt
  }

  async editSeriesNotes (seriesId, text) {
    const series = ((await this.storage()).book_series || []).find((s) => s.id === seriesId)
    if (!series || !series.items || !series.items.length) throw new Error(`storage 裡沒有套書 ${seriesId} 或它沒有書`)
    await this.openPanel(series.items[0].bookId)
    await this.page.waitForSelector('.detail-series .detail-notes textarea', { timeout: 15000 })
    await this.saveNotes('series', text)
    const after = ((await this.storage()).book_series || []).find((s) => s.id === seriesId)
    return after.notes.updatedAt
  }

  async exportJson () {
    await this.reload()
    const dir = path.join(OUT, 'downloads', String(++this.downloads))
    fs.mkdirSync(dir, { recursive: true })
    await this.cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir })
    await this.page.click('#exportJSONBtn')
    const limit = Date.now() + 30000
    while (Date.now() < limit) {
      const done = fs.readdirSync(dir).find((f) => f.endsWith('.json'))
      if (done) return JSON.parse(fs.readFileSync(path.join(dir, done), 'utf8'))
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new Error('30 秒內沒有下載到匯出檔')
  }

  async observe () {
    const raw = await this.storage()
    const books = []
    for (const [key, value] of Object.entries(raw)) {
      if (!key.endsWith('_books')) continue
      const list = Array.isArray(value) ? value : value && value.books
      if (Array.isArray(list)) books.push(...list)
    }
    const notes = raw.book_notes || {}
    return {
      books: books.map((b) => b.id).sort(),
      bookNotes: Object.fromEntries(Object.entries(notes).map(([id, n]) => [id, observedNotes(n)])),
      series: Object.fromEntries((raw.book_series || []).map((s) => [s.id, {
        name: s.name,
        notes: observedNotes(s.notes ? { ...s.notes, previous: s.notesPrevious } : null),
        items: (s.items || []).map((i) => [i.bookId, i.volumeNumber ?? null])
      }]))
    }
  }
}

async function main () {
  fs.mkdirSync(OUT, { recursive: true })
  log(`報告資料夾：${OUT}`)
  const scenario = JSON.parse(fs.readFileSync(path.join(ROUNDTRIP, 'scenarios', `${SCENARIO}.json`), 'utf8'))
  const device = preflight()
  log(`手機：${device.model}，Android ${device.android}`)
  const extensionCopy = buildExtension()

  const userBefore = userAppState()
  const userBackup = userBefore.installed ? backupUserApp() : null
  log(userBefore.installed ? `你的 APP 已備份：${userBackup || '（設了 ROUNDTRIP_ALLOW_NO_BACKUP，沒有備份）'}` : '手機上沒有你的 APP')

  log('建置 .e2e 的 APK（第一次要幾分鐘）')
  const build = spawnSync('flutter', ['build', 'apk', '--debug', '-P', 'e2e=true',
    '--target=integration_test/roundtrip_device_test.dart', `--dart-define=ROUNDTRIP_PORT=${PORT}`],
  { cwd: APP_DIR, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  fs.writeFileSync(path.join(OUT, 'build-apk.log'), `${build.stdout || ''}${build.stderr || ''}`)
  if (build.status !== 0) throw new SetupError(`APK 建置失敗，見 ${path.join(OUT, 'build-apk.log')}`)
  const apk = path.join(APP_DIR, 'build', 'app', 'outputs', 'flutter-apk', 'app-debug.apk')

  const channel = new DeviceChannel()
  await channel.listen(PORT)
  if (!adb('reverse', `tcp:${PORT}`, `tcp:${PORT}`).ok) throw new SetupError('adb reverse 失敗')
  e2eOnly('uninstall') // 上一次留下的測試版（沒有就略過）
  installE2e(apk)
  e2eOnly('start')
  // 報到之前 APP 的程序不見了，就是啟動失敗；不必等到逾時
  let launched = true
  const appExit = new Promise((resolve) => {
    const timer = setInterval(() => {
      if (!launched) return clearInterval(timer)
      if (!adb('shell', 'pidof', E2E_PACKAGE).out) { clearInterval(timer); resolve('程序不在了') }
    }, 5000)
  })

  let browser
  const problems = []
  const evidence = []
  try {
    const hello = await channel.ready(3 * 60000, appExit)
    launched = false
    const skewMs = Date.parse(hello.deviceNow) - Date.now()
    log(`手機報到；手機時鐘比電腦${skewMs >= 0 ? '快' : '慢'} ${Math.abs(skewMs)} ms`)

    browser = await puppeteer.launch({
      headless: true,
      executablePath: CHROME,
      userDataDir: path.join(OUT, 'chrome-profile'),
      args: [`--disable-extensions-except=${extensionCopy}`, `--load-extension=${extensionCopy}`]
    })
    const worker = await browser.waitForTarget((t) => t.type() === 'service_worker', { timeout: 20000 })
    const ext = new ExtensionPage(browser, new URL(worker.url()).host)
    await ext.open()

    const time = new TimeBook(scenario.steps.map((s) => s.id))
    const symbols = [...symbolsIn(scenario)]
    await ext.seed(time.materialize(scenario.start.ext))
    const files = {}
    const counts = { ext: null, app: null }

    const beforeEdit = async () => {
      await time.beforeLocalEdit()
      await new Promise((resolve) => setTimeout(resolve, Math.abs(skewMs) + 100))
    }
    const appCall = async (command) => {
      const r = await channel.send(command)
      if (r.error) throw new Error(`手機：${r.error}`)
      return r
    }

    for (const step of scenario.steps) {
      const tag = `${step.id}（${step.side} ${step.do}）`
      log(tag)
      try {
        const source = step.inline || files[step.file]
        if (step.do === 'import') {
          if (!source) throw new Error(`沒有 ${step.file}`)
          const content = JSON.stringify(time.materialize(source))
          const inputPath = path.join(OUT, 'files', `${step.id}-input.json`)
          fs.mkdirSync(path.dirname(inputPath), { recursive: true })
          fs.writeFileSync(inputPath, content)
          counts[step.side] = step.side === 'ext'
            ? await ext.importFile(inputPath, step.mode || 'merge')
            : (await appCall({ do: 'import', step: step.id, content, duplicates: step.duplicates || null })).counts
        } else if (step.do === 'editBookNotes' || step.do === 'editSeriesNotes') {
          await beforeEdit()
          let at
          if (step.side === 'ext') {
            at = step.do === 'editBookNotes'
              ? await ext.editBookNotes(step.book, step.text)
              : await ext.editSeriesNotes(step.series, step.text)
          } else {
            at = (await appCall({ do: step.do, step: step.id, book: step.book, series: step.series, text: step.text })).updatedAt
          }
          time.recordLocalEdit(step.id, at)
        } else if (step.do === 'export') {
          const exported = step.side === 'ext'
            ? await ext.exportJson()
            : JSON.parse((await appCall({ do: 'export', step: step.id })).content)
          files[step.out] = time.symbolize(exported, symbols)
          const normalized = canonicalStringify(sortExportLists(files[step.out]))
          fs.writeFileSync(path.join(OUT, 'files', `${step.out}.json`), normalized)
          const golden = path.join(ROUNDTRIP, 'golden', scenario.id, `${step.out}.json`)
          if (!fs.existsSync(golden)) problems.push(`${tag}：沒有第一層的 golden ${step.out}（先在整合 repo 根目錄跑 make roundtrip）`)
          else if (fs.readFileSync(golden, 'utf8') !== normalized) {
            problems.push(`${tag}：匯出的 ${step.out} 跟第一層的 golden 不同（比對 ${path.join(OUT, 'files', `${step.out}.json`)} 與 ${golden}）`)
          }
        }

        if (step.expect) {
          const observed = step.side === 'ext'
            ? await ext.observe()
            : (await appCall({ do: 'observe', step: step.id })).observed
          observed.counts = counts[step.side]
          for (const m of subsetMismatches(step.expect, time.symbolize(observed, symbols))) {
            problems.push(`${tag} ${m.path}：預期 ${JSON.stringify(m.expected)}，實際 ${JSON.stringify(m.actual)}`)
          }
        }

        if (step.evidence) {
          const shot = path.join(OUT, `${step.id}-${step.side}-${step.evidence}.png`)
          if (step.side === 'ext') {
            await ext.openPanel(step.evidence)
            await ext.page.screenshot({ path: shot, fullPage: false })
          } else {
            await appCall({ do: 'showBookNotes', step: step.id, book: step.evidence })
            fs.writeFileSync(shot, spawnSync(ADB, [...(process.env.ANDROID_SERIAL ? ['-s', process.env.ANDROID_SERIAL] : []), 'exec-out', 'screencap', '-p']).stdout)
            await appCall({ do: 'home', step: step.id })
          }
          evidence.push(shot)
        }
      } catch (error) {
        problems.push(`${tag}：${error.message}`)
        break
      }
    }
  } finally {
    channel.finish()
    if (browser) await browser.close()
    launched = false
    await new Promise((resolve) => setTimeout(resolve, 2000))
    e2eOnly('stop')
    adb('reverse', '--remove', `tcp:${PORT}`)
    e2eOnly('uninstall')
    const userAfter = userAppState()
    if (userBefore.installed && (!userAfter.installed || userAfter.firstInstallTime !== userBefore.firstInstallTime)) {
      problems.unshift(`**嚴重：你的 APP 被解除安裝或重新安裝了**（之前 ${JSON.stringify(userBefore)}，之後 ${JSON.stringify(userAfter)}）。資料備份在 ${userBackup}`)
      console.error(`[device] 嚴重：你的 APP 被解除安裝或重新安裝了。備份：${userBackup}`)
    }
  }

  const summary = [
    `# 往返驗證（第二層）：${scenario.id}`,
    '',
    `- 時間：${new Date().toISOString()}`,
    `- 手機：${device.model}，Android ${device.android}；測試用的 APP ${E2E_PACKAGE}（跑完已解除安裝）`,
    `- 你的 APP：跑之前 ${userBefore.installed ? `已安裝（首次安裝 ${userBefore.firstInstallTime}），資料備份 ${userBackup}` : '沒有安裝'}`,
    `- 擴充功能：${spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: EXT_DIR, encoding: 'utf8' }).stdout.trim()}；APP：${spawnSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: APP_DIR, encoding: 'utf8' }).stdout.trim()}`,
    `- 結果：${problems.length === 0 ? '通過' : `${problems.length} 項不符`}`,
    '',
    ...problems.map((p) => `- ${p}`),
    '',
    '## 截圖',
    ...evidence.map((e) => `- ${e}`)
  ].join('\n')
  fs.writeFileSync(path.join(OUT, 'summary.md'), summary + '\n')
  console.log(summary)
  process.exit(problems.length === 0 ? 0 : 1)
}

main().catch((error) => {
  console.error(`[device] ${error instanceof SetupError ? '環境' : '執行'}失敗：${error.message}`)
  console.error(`[device] 報告資料夾：${OUT}`)
  process.exit(error instanceof SetupError ? 2 : 1)
})
