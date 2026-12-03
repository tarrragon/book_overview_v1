/**
 * 擴充功能 ↔ APP 往返驗證：擴充功能這一邊的重播（book-overview/docs/spec/roundtrip-verification.md 第一層）
 *
 * 讀 tests/roundtrip/scenarios/ 的每一個情境（整合 repo book-overview 的 tests/roundtrip/ 主本的副本，
 * 情境只改主本），依序做擴充功能的步驟：
 * - export：像重新開總覽頁一樣，新建一個 OverviewPageController、從 storage 讀書，按 JSON 匯出，
 *   接住下載的內容；正規化之後要等於 golden（tests/roundtrip/golden/<情境>/<檔名>.json）
 * - import：拿 APP 產生的 golden 當檔案，走 ImportFlowController（模式選擇換成情境指定的模式），
 *   寫進 storage；之後讀 storage 對照情境的 expect
 * - editBookNotes / editSeriesNotes：照詳情面板呼叫的 TagStorageAdapter 函式寫筆記
 * APP 的步驟在這裡略過，APP 那一邊的重播做（book_overview_app 的 test/roundtrip/）。
 *
 * UPDATE_ROUNDTRIP=1 時，本邊匯出的內容跟 golden 不同就改寫 golden；還沒有 APP 產生的檔時停在那一步。
 * 兩邊輪流更新到 golden 不再改變，由整合 repo book-overview 的 `make roundtrip` 負責。
 *
 * @jest-environment jsdom
 */

'use strict'

const fs = require('fs')
const path = require('path')

const {
  TimeBook,
  symbolsIn,
  canonicalStringify,
  sortExportLists,
  subsetMismatches,
  observedNotes
} = require('../roundtrip/roundtrip-lib')

const ROOT = path.resolve(__dirname, '..', 'roundtrip')
const SCENARIO_DIR = path.join(ROOT, 'scenarios')
const GOLDEN_DIR = path.join(ROOT, 'golden')
const UPDATE = process.env.UPDATE_ROUNDTRIP === '1'
const OVERVIEW_HTML = fs.readFileSync(path.resolve(__dirname, '..', '..', 'src', 'overview', 'overview.html'), 'utf8')

const scenarios = fs.readdirSync(SCENARIO_DIR)
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map((name) => JSON.parse(fs.readFileSync(path.join(SCENARIO_DIR, name), 'utf8')))

/** 記憶體裡的 chrome.storage.local：callback 與 Promise 兩種呼叫都接 */
function installStorage () {
  const store = {}
  const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)))
  const pick = (keys) => {
    if (keys === null || keys === undefined) return clone(store)
    const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys)
    const out = {}
    for (const key of list) {
      if (store[key] !== undefined) out[key] = clone(store[key])
      else if (keys && typeof keys === 'object' && !Array.isArray(keys)) out[key] = keys[key]
    }
    return out
  }
  const reply = (value, callback) => {
    if (typeof callback === 'function') {
      callback(value)
      return undefined
    }
    return Promise.resolve(value)
  }
  delete chrome.runtime.lastError
  chrome.storage.local.get.mockImplementation((keys, callback) => reply(pick(keys), callback))
  chrome.storage.local.set.mockImplementation((items, callback) => {
    for (const [k, v] of Object.entries(items)) store[k] = clone(v)
    return reply(undefined, callback)
  })
  chrome.storage.local.remove.mockImplementation((keys, callback) => {
    for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k]
    return reply(undefined, callback)
  })
  chrome.storage.local.getBytesInUse.mockImplementation((keys, callback) => reply(JSON.stringify(store).length, callback))
  chrome.runtime.getManifest = () => ({ permissions: ['storage', 'unlimitedStorage'] })
  return store
}

function freshPage () {
  document.documentElement.innerHTML = OVERVIEW_HTML.replace(/<script[\s\S]*?<\/script>/g, '')
  jest.resetModules()
  const TagStorageAdapter = require('src/storage/adapters/tag-storage-adapter')
  const { OverviewPageController } = require('src/overview/overview-page-controller')
  const controller = new OverviewPageController(null, document)
  return { controller, TagStorageAdapter }
}

async function exportJson () {
  const { controller } = freshPage()
  await controller.loadBooksFromChromeStorage()
  let content = null
  jest.spyOn(controller, '_triggerExportDownload').mockImplementation((json) => { content = json })
  jest.spyOn(controller, 'showError').mockImplementation((message) => { throw new Error(`匯出失敗：${message}`) })
  await controller.handleExportJSONv3()
  if (content === null) throw new Error('沒有下載任何內容')
  return JSON.parse(content)
}

async function importJson (fileObject, mode) {
  const { controller } = freshPage()
  await controller.loadBooksFromChromeStorage()
  let counts = null
  const errors = []
  jest.spyOn(controller, 'promptImportMode').mockResolvedValue(mode)
  jest.spyOn(controller, '_showImportNotice').mockImplementation((result) => { counts = result })
  jest.spyOn(controller, 'showError').mockImplementation((message) => { errors.push(message) })
  const file = new File([JSON.stringify(fileObject)], 'roundtrip.json', { type: 'application/json' })
  await controller.importFlowController.execute(file)
  if (errors.length > 0 || counts === null) throw new Error(`匯入沒有完成：${errors.join('；') || '沒有呼叫匯入成功'}`)
  return counts
}

async function observe (counts) {
  jest.resetModules()
  const TagStorageAdapter = require('src/storage/adapters/tag-storage-adapter')
  const { loadAllPlatformBooks } = require('src/storage/helpers/multi-platform-storage')
  const books = await loadAllPlatformBooks()
  const notes = await TagStorageAdapter.getBookNotes()
  const series = await TagStorageAdapter.getBookSeries()
  return {
    counts,
    books: books.map((b) => b.id).sort(),
    bookNotes: Object.fromEntries(Object.entries(notes).map(([id, n]) => [id, observedNotes(n)])),
    series: Object.fromEntries(series.map((s) => [s.id, {
      name: s.name,
      notes: observedNotes(s.notes ? { ...s.notes, previous: s.notesPrevious } : null),
      items: (s.items || []).map((i) => [i.bookId, i.volumeNumber ?? null])
    }]))
  }
}

function goldenPath (scenario, fileId) {
  return path.join(GOLDEN_DIR, scenario.id, `${fileId}.json`)
}

async function replay (scenario) {
  const time = new TimeBook(scenario.steps.map((s) => s.id))
  const symbols = [...symbolsIn(scenario)]
  const store = installStorage()
  const start = time.materialize(scenario.start.ext)
  // 空的就不寫那個 key：跟剛安裝、還沒提取過書的擴充功能一樣
  if (start.books && start.books.length > 0) store.readmoo_books = { books: start.books }
  if (start.notes && Object.keys(start.notes).length > 0) store.book_notes = start.notes
  if (start.series && start.series.length > 0) store.book_series = start.series

  const problems = []
  let counts = null
  for (const step of scenario.steps) {
    if (step.side !== 'ext') continue
    const tag = `${scenario.id} ${step.id}（${step.do}）`
    let outcome
    try {
      outcome = await runStep(scenario, step, tag, time, symbols, problems)
    } catch (error) {
      problems.push(`${tag}：擲出例外 ${error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n') : error}`)
      return { problems }
    }
    if (outcome.stop) return { problems, pendingAt: outcome.pendingAt }
    if (outcome.counts) counts = outcome.counts

    if (step.expect) {
      const observed = time.symbolize(await observe(counts), symbols)
      for (const m of subsetMismatches(step.expect, observed)) {
        problems.push(`${tag} ${m.path}：預期 ${JSON.stringify(m.expected)}，實際 ${JSON.stringify(m.actual)}`)
      }
    }
  }
  return { problems }
}

/** 做一步；回傳 { counts }（匯入之後）或 { stop, pendingAt }（沒有輸入檔） */
async function runStep (scenario, step, tag, time, symbols, problems) {
  if (step.do === 'export') {
    const actual = canonicalStringify(sortExportLists(time.symbolize(await exportJson(), symbols)))
    const file = goldenPath(scenario, step.out)
    const golden = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
    if (golden !== actual) {
      if (UPDATE) {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, actual)
      } else {
        problems.push(`${tag}：匯出的 ${step.out} 跟 golden 不同（UPDATE_ROUNDTRIP=1 重產，或在整合 repo 根目錄跑 make roundtrip 兩邊一起更新）`)
      }
    }
  } else if (step.do === 'import') {
    let source = step.inline
    if (!source) {
      const file = goldenPath(scenario, step.file)
      if (!fs.existsSync(file)) {
        if (!UPDATE) problems.push(`${tag}：還沒有 APP 產生的 ${step.file}`)
        return { stop: true, pendingAt: UPDATE ? step.id : undefined }
      }
      source = JSON.parse(fs.readFileSync(file, 'utf8'))
    }
    const result = await importJson(time.materialize(source), step.mode || 'merge')
    return { counts: { notesReplacedBooks: result.notesReplacedBooks, notesReplacedSeries: result.notesReplacedSeries } }
  } else if (step.do === 'editBookNotes' || step.do === 'editSeriesNotes') {
    jest.resetModules()
    const TagStorageAdapter = require('src/storage/adapters/tag-storage-adapter')
    await time.beforeLocalEdit()
    const written = step.do === 'editBookNotes'
      ? await TagStorageAdapter.updateBookNotes(step.book, step.text)
      : await TagStorageAdapter.updateSeriesNotes(step.series, step.text)
    time.recordLocalEdit(step.id, written.updatedAt)
  } else {
    problems.push(`${tag}：不認得的動作`)
  }
  return {}
}

describe('擴充功能 ↔ APP 往返：擴充功能的步驟', () => {
  test.each(scenarios.map((s) => [s.id, s]))('%s', async (_id, scenario) => {
    const { problems, pendingAt } = await replay(scenario)
    if (pendingAt) {
      // eslint-disable-next-line no-console
      console.warn(`[roundtrip] ${scenario.id} 停在 ${pendingAt}：等 APP 產生輸入檔`)
    }
    expect(problems).toEqual([])
  }, 60000)
})
