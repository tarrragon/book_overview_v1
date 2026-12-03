/**
 * 書的筆記與套書：匯入時的合併規則（純函式）
 *
 * 規格：docs/spec/notes-and-series.md FR-1、FR-3；book-overview/docs/spec/book-interchange-v1.md §13、§14。
 * 規則跟 APP 的 `BookNotes.mergeIncoming`、`BookSeries.keyOf` 相同，兩端對同一份檔案得到同一個結果。
 *
 * 儲存形狀：
 * - 書的筆記 `book_notes`：`{ [書 id]: { text, updatedAt?, previous? } }`，
 *   `previous` 是 `{ text, updatedAt?, replacedAt }`（前一版，只留一層）。
 * - 套書 `book_series`：canonical §14.1 的物件原樣保存，另加本機的 `notesPrevious`。
 *
 * 筆記文字原樣保存（不去空白、不轉換換行）；空字串是使用者清空過。
 */

/** 時間晚於匯入當下超過這麼久就當成時鐘錯誤，視為最舊（§13.3） */
const FUTURE_TOLERANCE_MS = 24 * 60 * 60 * 1000

function isPlainObject (value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/**
 * 讀檔案裡的 `notes`（§13.1）。格式不對時當成沒有筆記並回報。
 *
 * @param {*} raw - 書或套書的 `notes` 欄位
 * @param {Object} [options]
 * @param {boolean} [options.allowLegacyString=false] - 3.0.0 舊位置的套書筆記是字串（§14.3）
 * @param {Function} [options.warn] - 格式錯誤時呼叫
 * @returns {{ text: string, updatedAt?: string } | null}
 */
function readNotesField (raw, options = {}) {
  if (raw === undefined || raw === null) return null
  if (typeof raw === 'string' && options.allowLegacyString) return { text: raw }
  if (!isPlainObject(raw) || typeof raw.text !== 'string') {
    if (typeof options.warn === 'function') options.warn(raw)
    return null
  }
  const notes = { text: raw.text }
  if (typeof raw.updatedAt === 'string') notes.updatedAt = raw.updatedAt
  return notes
}

/** 可以拿來比較的時間（毫秒）；沒有、不合法或晚於 now 超過一天時是 null */
function usableTime (iso, nowMs) {
  if (typeof iso !== 'string') return null
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return null
  if (ms > nowMs + FUTURE_TOLERANCE_MS) return null
  return ms
}

/**
 * 比對本機的 [local] 與檔案的 [incoming]（§13.3）
 *
 * @param {Object} params
 * @param {{text,updatedAt?,previous?}|null} params.local
 * @param {{text,updatedAt?}|null} params.incoming
 * @param {string} params.now - ISO 時間
 * @param {boolean} [params.keepPrevious=false] - 這次匯入已經取代過，前一版留匯入前的那一份
 * @returns {{ notes: Object|null, changed: boolean, replaced: boolean }}
 */
function mergeIncomingNotes ({ local, incoming, now, keepPrevious = false }) {
  if (!incoming) return { notes: local || null, changed: false, replaced: false }
  if (!local) {
    return { notes: copyNotes(incoming), changed: true, replaced: false }
  }
  if (local.text === incoming.text) return { notes: local, changed: false, replaced: false }
  const nowMs = Date.parse(now)
  const incomingTime = usableTime(incoming.updatedAt, nowMs)
  const localTime = usableTime(local.updatedAt, nowMs)
  const incomingNewer = incomingTime !== null && (localTime === null || incomingTime > localTime)
  if (!incomingNewer) return { notes: local, changed: false, replaced: false }

  const next = copyNotes(incoming)
  if (keepPrevious) {
    if (local.previous) next.previous = local.previous
  } else {
    next.previous = { text: local.text, replacedAt: now }
    if (local.updatedAt !== undefined) next.previous.updatedAt = local.updatedAt
  }
  return { notes: next, changed: true, replaced: true }
}

function copyNotes (notes) {
  const copy = { text: notes.text }
  if (notes.updatedAt !== undefined) copy.updatedAt = notes.updatedAt
  return copy
}

/**
 * 合併模式：檔案的每一本書照 §13.3 比對（FR-3）
 *
 * @param {Object} localMap - 本機 `book_notes`
 * @param {Array<[string, Object]>} incomingEntries - [書 id, 檔案的筆記]，同一本可出現多次
 * @param {string} now - ISO 時間
 * @returns {{ notes: Object, replaced: number }}
 */
function mergeBookNotes (localMap, incomingEntries, now) {
  const notes = { ...(localMap || {}) }
  const replacedIds = new Set()
  for (const [bookId, incoming] of incomingEntries) {
    const outcome = mergeIncomingNotes({
      local: notes[bookId] || null,
      incoming,
      now,
      keepPrevious: replacedIds.has(bookId)
    })
    if (outcome.changed) notes[bookId] = outcome.notes
    if (outcome.replaced) replacedIds.add(bookId)
  }
  return { notes, replaced: replacedIds.size }
}

/**
 * 覆蓋模式：那個書城原本的書與這次寫入的書，筆記都換成檔案的（沒有就刪），不留前一版；
 * 其他書的筆記不動（FR-3）
 *
 * @param {Object} localMap - 本機 `book_notes`
 * @param {Array<string>} removedBookIds - 被覆蓋的那個書城原本的書 id
 * @param {Array<string>} writtenBookIds - 這次寫入的書 id
 * @param {Object} incomingById - 檔案的筆記
 * @returns {Object} 新的 `book_notes`
 */
function replaceBookNotes (localMap, removedBookIds, writtenBookIds, incomingById) {
  const notes = { ...(localMap || {}) }
  for (const id of removedBookIds) delete notes[id]
  for (const id of writtenBookIds) {
    delete notes[id]
    const incoming = incomingById && incomingById[id]
    if (incoming) notes[id] = copyNotes(incoming)
  }
  return notes
}

// ============================================================================
// 套書
// ============================================================================

// 大寫 Ⅰ–Ⅻ（U+2160–216B）與小寫 ⅰ–ⅻ（U+2170–217B）→ 英文字母（APP SeriesTitleParser）
const ROMAN_NUMERALS = {
  0x2160: 'i',
  0x2161: 'ii',
  0x2162: 'iii',
  0x2163: 'iv',
  0x2164: 'v',
  0x2165: 'vi',
  0x2166: 'vii',
  0x2167: 'viii',
  0x2168: 'ix',
  0x2169: 'x',
  0x216A: 'xi',
  0x216B: 'xii',
  0x2170: 'i',
  0x2171: 'ii',
  0x2172: 'iii',
  0x2173: 'iv',
  0x2174: 'v',
  0x2175: 'vi',
  0x2176: 'vii',
  0x2177: 'viii',
  0x2178: 'ix',
  0x2179: 'x',
  0x217A: 'xi',
  0x217B: 'xii'
}

// APP `BookSeries.keyOf` 的標點集合
const SERIES_KEY_STRIP = /[\s\-_:：·・‧．.•,，、;；!！?？'"「」『』《》〈〉()（）[\]【】/\\]+/g

/**
 * 套書名稱的比對鍵：跟 APP `BookSeries.keyOf` 相同（全形英數轉半形、轉小寫、羅馬數字轉字母、
 * 去掉空白與常見標點）
 *
 * @param {string} raw
 * @returns {string}
 */
function seriesKeyOf (raw) {
  if (typeof raw !== 'string') return ''
  const display = raw.replace(/\u3000/g, ' ').trim().replace(/\s+/g, ' ')
  let out = ''
  for (let i = 0; i < display.length; i++) {
    const code = display.charCodeAt(i)
    const roman = ROMAN_NUMERALS[code]
    if (roman) out += roman
    else if (code >= 0xFF10 && code <= 0xFF19) out += String.fromCharCode(code - 0xFEE0)
    else if (code >= 0xFF21 && code <= 0xFF3A) out += String.fromCharCode(code - 0xFEE0 + 32)
    else if (code >= 0xFF41 && code <= 0xFF5A) out += String.fromCharCode(code - 0xFEE0)
    else if (code >= 0x41 && code <= 0x5A) out += String.fromCharCode(code + 32)
    else out += display[i]
  }
  return out.replace(SERIES_KEY_STRIP, '')
}

function seriesKeys (series) {
  const keys = new Set()
  for (const name of [series.name, ...(Array.isArray(series.aliases) ? series.aliases : [])]) {
    const key = seriesKeyOf(name)
    if (key) keys.add(key)
  }
  return keys
}

/**
 * 讀檔案裡的套書（§14.1、§14.3）：不是物件、沒有 id 或 name 的略過；`notes` 讀成物件，
 * 舊位置的字串也接受；同 id 或同名的兩筆併成一套，筆記取時間最新的那一份
 *
 * @param {Array} rawList
 * @param {Object} [options]
 * @param {boolean} [options.legacy=false] - 舊位置（`notes` 是字串）
 * @param {Function} [options.warn]
 * @returns {Array<Object>}
 */
function readIncomingSeries (rawList, options = {}) {
  if (!Array.isArray(rawList)) return []
  const result = []
  for (const raw of rawList) {
    if (!isPlainObject(raw) || typeof raw.id !== 'string' || !raw.id ||
        typeof raw.name !== 'string' || !seriesKeyOf(raw.name)) {
      continue
    }
    const series = { ...raw, items: Array.isArray(raw.items) ? raw.items.filter(isItem) : [] }
    delete series.notesPrevious
    const notes = readNotesField(raw.notes, { allowLegacyString: options.legacy, warn: options.warn })
    if (notes) series.notes = notes
    else delete series.notes
    const same = result.find((s) => s.id === series.id ||
      [...seriesKeys(s)].some((k) => seriesKeys(series).has(k)))
    if (same) {
      mergeDuplicateInFile(same, series)
    } else {
      result.push(series)
    }
  }
  return result
}

function isItem (item) {
  return isPlainObject(item) && typeof item.bookId === 'string' && item.bookId !== ''
}

/** 同一份檔案裡的兩筆併成一套：保留第一筆的欄位，歸屬取聯集，筆記取時間最新的（§14.1） */
function mergeDuplicateInFile (target, other) {
  const known = new Set(target.items.map((i) => i.bookId))
  for (const item of other.items) {
    if (!known.has(item.bookId)) target.items.push(item)
  }
  if (!other.notes) return
  if (!target.notes) {
    target.notes = other.notes
    return
  }
  const a = Date.parse(target.notes.updatedAt)
  const b = Date.parse(other.notes.updatedAt)
  if (!Number.isNaN(b) && (Number.isNaN(a) || b > a)) target.notes = other.notes
}

function localNotesOf (series) {
  if (!series.notes) return null
  const notes = copyNotes(series.notes)
  if (series.notesPrevious) notes.previous = series.notesPrevious
  return notes
}

function applyNotes (series, notes) {
  delete series.notes
  delete series.notesPrevious
  if (!notes) return series
  series.notes = copyNotes(notes)
  if (notes.previous) series.notesPrevious = notes.previous
  return series
}

/**
 * 合併模式（FR-3）：先以 id、再以名稱或別名的比對鍵對應。對到的那一套：id、名稱、別名、
 * 篇章與其他鍵換成檔案的；檔案有的書照檔案，本機有而檔案沒有的書留著；筆記照 §13.3；
 * 沒對到的新增；檔案裡沒有的本機套書留著。一本書至多屬於一套
 *
 * @param {Array<Object>} localList - 本機 `book_series`
 * @param {Array<Object>} incomingList - readIncomingSeries 的結果
 * @param {string} now - ISO 時間
 * @returns {{ series: Array<Object>, replaced: number }}
 */
function mergeSeries (localList, incomingList, now) {
  const result = (localList || []).map((s) => ({ ...s, items: [...(s.items || [])] }))
  const replacedIds = new Set()
  for (const incoming of incomingList) {
    const keys = seriesKeys(incoming)
    let index = result.findIndex((s) => s.id === incoming.id)
    if (index < 0) index = result.findIndex((s) => [...seriesKeys(s)].some((k) => keys.has(k)))

    const fileBookIds = new Set(incoming.items.map((i) => i.bookId))
    let merged
    if (index < 0) {
      merged = applyNotes({ ...incoming, items: [...incoming.items] }, incoming.notes)
      result.push(merged)
    } else {
      const local = result[index]
      const outcome = mergeIncomingNotes({
        local: localNotesOf(local),
        incoming: incoming.notes || null,
        now,
        keepPrevious: replacedIds.has(incoming.id)
      })
      if (outcome.replaced) replacedIds.add(incoming.id)
      merged = applyNotes({
        ...incoming,
        items: [
          ...incoming.items,
          ...local.items.filter((i) => !fileBookIds.has(i.bookId))
        ]
      }, outcome.notes)
      result[index] = merged
    }
    // 一本書至多屬於一套：檔案把書歸到這一套時，從其他套移除
    for (const other of result) {
      if (other === merged) continue
      other.items = other.items.filter((i) => !fileBookIds.has(i.bookId))
    }
  }
  return { series: result, replaced: replacedIds.size }
}

/**
 * 覆蓋模式（FR-3）：整份換成檔案的，不留前一版
 *
 * @param {Array<Object>} incomingList - readIncomingSeries 的結果
 * @returns {Array<Object>}
 */
function replaceSeries (incomingList) {
  return incomingList.map((s) => applyNotes({ ...s, items: [...s.items] }, s.notes && copyNotes(s.notes)))
}

// ============================================================================
// 使用者在面板裡的編輯（FR-5）
// ============================================================================

/**
 * 使用者寫下 [text]：文字跟現值相同時回傳 null（不寫）；不同時時間是寫入當下，前一版不動
 * （canonical §13.2：編輯不留前一版）
 *
 * @param {Object|null} current
 * @param {string} text
 * @param {string} now - ISO 時間
 * @returns {Object|null}
 */
function editNotes (current, text, now) {
  if (current && current.text === text) return null
  const next = { text, updatedAt: now }
  if (current && current.previous) next.previous = current.previous
  return next
}

/**
 * 還原前一版：前一版與現值互換，時間是還原當下；沒有前一版時回傳 null
 *
 * @param {Object|null} current
 * @param {string} now - ISO 時間
 * @returns {Object|null}
 */
function restoreNotes (current, now) {
  if (!current || !current.previous) return null
  const previous = { text: current.text, replacedAt: now }
  if (current.updatedAt !== undefined) previous.updatedAt = current.updatedAt
  return { text: current.previous.text, updatedAt: now, previous }
}

module.exports = {
  editNotes,
  restoreNotes,
  FUTURE_TOLERANCE_MS,
  readNotesField,
  mergeIncomingNotes,
  mergeBookNotes,
  replaceBookNotes,
  seriesKeyOf,
  readIncomingSeries,
  mergeSeries,
  replaceSeries
}
