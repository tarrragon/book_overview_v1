/**
 * 擴充功能 ↔ APP 往返驗證的共用工具（book-overview/docs/spec/roundtrip-verification.md）
 *
 * APP 那一邊有同樣行為的 Dart 版（book_overview_app 的 test/roundtrip/roundtrip_lib.dart）；
 * 改了這裡的時間符號、正規化或比對規則，兩邊要一起改，否則 golden 會一邊產一個樣子。
 *
 * 同一層的 scenarios/、golden/ 是副本，主本在整合 repo book-overview 的 tests/roundtrip/（情境產生器也在那裡）；
 * 由 `make roundtrip` 分發，直接改副本會被主本蓋掉。
 *
 * 時間符號：情境檔與 golden 裡的時間不寫死，寫成符號，各邊執行時換成真的時間。
 * - `@now-30d`、`@now+2d`、`@now-3h`：以這次執行開始的時間為準的偏移
 * - `@edit:<步驟 id>`：那一步編輯筆記時寫下的時間
 * - `@runtime`：執行當下產生、不必精確比對的時間（匯出時間、書的匯入時間）
 */

'use strict'

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
const OFFSET_RE = /^@now([+-])(\d+)([dhm])$/
const UNIT_MS = { d: 86400000, h: 3600000, m: 60000 }
/** 本機的兩次編輯至少隔這麼久，別邊編輯的時間才排得進中間 */
const EDIT_GAP_MS = 60
/** 這個範圍內、又不是任何符號的時間，算成 @runtime */
const RUNTIME_SLACK_MS = 5 * 60000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 一次重播裡的時間對照：符號 → 真的時間，和反過來
 *
 * @param {string[]} stepIds - 情境的步驟 id，依序；別邊的編輯時間照步驟順序排進本機的編輯之間
 */
class TimeBook {
  constructor (stepIds) {
    this.start = Math.floor(Date.now())
    this.stepIndex = new Map(stepIds.map((id, i) => [id, i]))
    this.localEdits = new Map() // 步驟 id → ms
    this.foreignEdits = new Map() // 步驟 id → ms
  }

  /** 符號 → ms；不是符號時回傳 null */
  resolve (symbol) {
    if (symbol === '@runtime') return this.start
    const offset = OFFSET_RE.exec(symbol)
    if (offset) {
      const ms = Number(offset[2]) * UNIT_MS[offset[3]]
      return this.start + (offset[1] === '+' ? ms : -ms)
    }
    if (symbol.startsWith('@edit:')) {
      const stepId = symbol.slice('@edit:'.length)
      if (this.localEdits.has(stepId)) return this.localEdits.get(stepId)
      if (!this.foreignEdits.has(stepId)) this.foreignEdits.set(stepId, this._placeForeign(stepId))
      return this.foreignEdits.get(stepId)
    }
    return null
  }

  /** 別邊在 stepId 編輯的時間：排在本機比它早的編輯之後，加上步驟序號的毫秒數 */
  _placeForeign (stepId) {
    const index = this._indexOf(stepId)
    let lo = this.start
    for (const [id, ms] of this.localEdits) {
      if (this._indexOf(id) < index && ms > lo) lo = ms
    }
    return lo + index + 1
  }

  _indexOf (stepId) {
    if (!this.stepIndex.has(stepId)) throw new Error(`情境裡沒有步驟 ${stepId}`)
    return this.stepIndex.get(stepId)
  }

  /** 本機編輯之前呼叫：等到現在比所有已知的時間都晚 EDIT_GAP_MS */
  async beforeLocalEdit () {
    const known = [this.start, ...this.localEdits.values(), ...this.foreignEdits.values()]
    const target = Math.max(...known) + EDIT_GAP_MS
    const wait = target - Date.now()
    if (wait > 0) await sleep(wait)
  }

  recordLocalEdit (stepId, iso) {
    this.localEdits.set(stepId, Date.parse(iso))
  }

  /** ms → 符號；對不到任何符號時，落在這次執行期間的算 @runtime，其餘回傳 null */
  symbolOf (ms) {
    for (const [id, value] of this.localEdits) if (value === ms) return `@edit:${id}`
    for (const [id, value] of this.foreignEdits) if (value === ms) return `@edit:${id}`
    if (ms >= this.start - RUNTIME_SLACK_MS && ms <= Date.now() + RUNTIME_SLACK_MS) return '@runtime'
    return null
  }

  /** 把物件裡每一個時間符號換成 ISO 字串 */
  materialize (value) {
    if (typeof value === 'string') {
      if (!value.startsWith('@')) return value
      const ms = this.resolve(value)
      return ms === null ? value : new Date(ms).toISOString()
    }
    if (Array.isArray(value)) return value.map((v) => this.materialize(v))
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.materialize(v)]))
    }
    return value
  }

  /** 把物件裡每一個 ISO 時間換回符號；@now 偏移照情境檔裡出現過的符號對回去 */
  symbolize (value, knownSymbols = []) {
    const byMs = new Map()
    for (const symbol of knownSymbols) {
      // 編輯時間由 symbolOf 對；這裡先排別邊的編輯，會排在之後才發生的本機編輯前面
      if (symbol.startsWith('@edit:')) continue
      const ms = this.resolve(symbol)
      if (ms !== null && !byMs.has(ms)) byMs.set(ms, symbol)
    }
    const walk = (v) => {
      if (typeof v === 'string' && ISO_RE.test(v)) {
        const ms = Date.parse(v)
        const edit = this.symbolOf(ms)
        if (edit && edit !== '@runtime') return edit
        if (byMs.has(ms)) return byMs.get(ms)
        return edit || v
      }
      if (Array.isArray(v)) return v.map(walk)
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
      return v
    }
    return walk(value)
  }
}

/** 情境檔裡出現過的所有時間符號 */
function symbolsIn (value, found = new Set()) {
  if (typeof value === 'string' && value.startsWith('@')) found.add(value)
  else if (Array.isArray(value)) value.forEach((v) => symbolsIn(v, found))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => symbolsIn(v, found))
  return found
}

/** key 排序、兩格縮排、結尾換行：兩邊產出的 golden 寫法一致 */
function canonicalStringify (value) {
  const sortKeys = (v) => {
    if (Array.isArray(v)) return v.map(sortKeys)
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]))
    }
    return v
  }
  return JSON.stringify(sortKeys(value), null, 2) + '\n'
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 每次執行都不同的 id 換成固定的名字：APP 新建作者時給的 UUID 換成 `@author:<顯示名稱>`
 * （有消歧義時加上），其他 UUID 換成 `@uuid`
 */
function stableIds (file) {
  const names = new Map()
  const collect = (v) => {
    if (Array.isArray(v)) v.forEach(collect)
    else if (v && typeof v === 'object') {
      if (typeof v.id === 'string' && UUID_RE.test(v.id) && typeof v.displayName === 'string') {
        names.set(v.id, `@author:${v.displayName}${v.disambiguation ? `（${v.disambiguation}）` : ''}`)
      }
      Object.values(v).forEach(collect)
    }
  }
  const replace = (v) => {
    if (typeof v === 'string' && UUID_RE.test(v)) return names.get(v) || '@uuid'
    if (Array.isArray(v)) return v.map(replace)
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, replace(x)]))
    return v
  }
  collect(file)
  return replace(file)
}

/** 匯出檔正規化：id 換成固定的名字，順序沒有意義的清單依 id 排序 */
/** 照 UTF-16 碼位比較（跟 Dart 的 String.compareTo 相同）；localeCompare 依語系排，兩邊的 golden 會排成不同順序 */
const byCodeUnit = (x, y) => (x < y ? -1 : x > y ? 1 : 0)

function sortExportLists (file) {
  const byId = (a, b) => byCodeUnit(String(a.id), String(b.id))
  const out = stableIds(JSON.parse(JSON.stringify(file)))
  const app = out.extensions && out.extensions.book_overview_app
  if (app && Array.isArray(app.authors)) app.authors.sort(byId)
  if (app && Array.isArray(app.bookAuthors)) {
    app.bookAuthors.sort((a, b) => byCodeUnit(`${a.bookId}\u0000${a.authorId}`, `${b.bookId}\u0000${b.authorId}`))
  }
  if (Array.isArray(out.books)) out.books.sort(byId)
  if (Array.isArray(out.series)) out.series.sort(byId)
  if (out.tagTree) {
    for (const key of Object.keys(out.tagTree)) {
      if (Array.isArray(out.tagTree[key])) out.tagTree[key].sort(byId)
    }
  }
  return out
}

/**
 * 預期（情境檔的 expect）是觀察到的狀態的子集：列出的欄位要相等，沒列的不管
 * null 表示那一項要不存在。回傳不相符的路徑與兩邊的值。
 */
function subsetMismatches (expected, actual, path = '') {
  if (expected === null) {
    return actual === null || actual === undefined ? [] : [{ path, expected: null, actual }]
  }
  if (Array.isArray(expected) || typeof expected !== 'object') {
    return JSON.stringify(expected) === JSON.stringify(actual) ? [] : [{ path, expected, actual }]
  }
  if (!actual || typeof actual !== 'object') return [{ path, expected, actual }]
  return Object.entries(expected).flatMap(([k, v]) => subsetMismatches(v, actual[k], `${path}/${k}`))
}

/** 觀察到的筆記（書與套書共用）：不含被換下的時間，那是本機的匯入時間 */
function observedNotes (notes) {
  if (!notes) return null
  return {
    text: notes.text,
    updatedAt: notes.updatedAt || null,
    previous: notes.previous
      ? { text: notes.previous.text, updatedAt: notes.previous.updatedAt || null }
      : null
  }
}

module.exports = {
  TimeBook,
  symbolsIn,
  canonicalStringify,
  sortExportLists,
  subsetMismatches,
  observedNotes,
  ISO_RE
}
