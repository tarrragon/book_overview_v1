/**
 * 重新提取時，把這次從書城頁面讀到的書目合併進本機既有的書目（UC-02）。
 *
 * 欄位分兩邊管：
 * - 頁面決定的欄位（書名、作者、封面、進度等）以這次提取為準。
 * - 使用者決定的欄位以本機為準：tagIds（取聯集）、isManualStatus，
 *   以及手動設定時的 readingStatus。非手動狀態依新的進度重新推導（由呼叫端先算好）。
 *
 * 例外：「這次沒讀到」不代表「書沒有」，下列情況保留本機的值：
 * - 作者、出版社、譯者為空（捲動備援沒有這三項），或閱讀器 ID（readNowId）為空。
 * - 值為 undefined 的欄位（例如沒讀到的進度與狀態）保留本機；新增的書補 0、unread。
 * - identifiers 逐鍵合併：空值或缺少的鍵保留本機（匯入帶來的 isbn 等）。
 * - 封面為空或佔位圖而本機有正常封面：cover、coverInfo、identifiers.coverId 一起保留。
 *
 * 頁面上這次沒讀到的本機書目原樣保留、不刪除：書城頁面可能還沒載入完，
 * 刪除會讓使用者在本機加的標籤一起消失。
 */

const { isPlaceholderCover } = require('src/utils/placeholder-cover')

// 使用者決定、或由合併規則另外處理的欄位，不從提取結果覆寫
const USER_OWNED_FIELDS = new Set(['id', 'tagIds', 'isManualStatus', 'readingStatus', 'tags'])

// 每次提取都會變、或只隨擷取路徑而異的欄位，不代表書目內容有變，判斷「有沒有變化」時不比
const VOLATILE_FIELDS = new Set(['extractedAt', 'updatedAt', 'schemaVersion', 'extractedFrom', 'progressInfo'])

// 不是每條擷取路徑都讀得到；這次為空代表「沒讀到」，不代表書沒有
const KEEP_LOCAL_WHEN_EMPTY = new Set(['authors', 'publisher', 'translators', 'readNowId'])

function notRead (field, value) {
  if (!KEEP_LOCAL_WHEN_EMPTY.has(field)) return false
  return !value || value.length === 0
}

function fallbackKey (book) {
  if (!book.title) return null
  // 舊版博客來／Kobo 紀錄的封面存在 coverUrl，cover 是空的
  return `${book.title}|${book.cover || book.coverUrl || ''}`
}

// 閱讀器 ID 一本一個：兩邊都有而不同就是不同的書，書名類的比對不可合併
function differentReader (a, b) {
  return Boolean(a.readNowId && b.readNowId && a.readNowId !== b.readNowId)
}

function withUnreadDefaults (book) {
  const hasUnread = ('progress' in book && book.progress === undefined) ||
    ('readingStatus' in book && book.readingStatus === undefined)
  if (!hasUnread) return book
  return { ...book, progress: book.progress ?? 0, readingStatus: book.readingStatus ?? 'unread' }
}

// 早期提取拿不到閱讀連結時，ID 退回 cover-<封面 ID>（有封面）或 title-<書名>（連封面都沒有）。
// 之後再提取同一本書會拿到 reader- ID，封面網址的版本參數也可能變了，id 與「書名|封面」
// 都對不上，所以這兩類舊紀錄另外用提取結果的 identifiers.coverId 與 identifiers.titleBased 比對。
const TITLE_ID_PREFIX = 'title-'
const COVER_ID_PREFIX = 'cover-'

function withPrefix (prefix, raw) {
  if (!raw) return null
  return raw.startsWith(prefix) ? raw : `${prefix}${raw}`
}

function legacyIds (extracted) {
  const ids = extracted.identifiers || {}
  return [withPrefix(COVER_ID_PREFIX, ids.coverId), withPrefix(TITLE_ID_PREFIX, ids.titleBased)].filter(Boolean)
}

/**
 * @param {Object} extracted
 * @param {Object} index - buildIndex 的結果
 * @param {Map} claimed - 這次已經對上的本機紀錄；舊 ID 可能撞號，撞號時跳過已被認領的那一筆
 */
function findLocalMatch (extracted, index, claimed) {
  if (extracted.id && index.byId.has(extracted.id)) return index.byId.get(extracted.id)
  if (extracted.platformBookId && index.byPlatformId.has(extracted.platformBookId)) {
    return index.byPlatformId.get(extracted.platformBookId)
  }
  // Kobo：書號可能是 slug 或閱讀器 ID，修正前的紀錄也可能沒有書號
  if (extracted.readNowId && index.byReadNowId.has(extracted.readNowId)) {
    return index.byReadNowId.get(extracted.readNowId)
  }
  const key = fallbackKey(extracted)
  const byKey = key && index.byFallback.get(key)
  if (byKey && !differentReader(byKey, extracted)) return byKey

  // 書名 ID 會撞號（例如「十月堂舊書事１」「十月堂舊書事２」產生的書名 ID 相同），
  // 同一個舊 ID 有多筆時，先找書名完全相同、還沒被認領的那一筆
  for (const legacyId of legacyIds(extracted)) {
    const candidates = (index.byLegacyId.get(legacyId) || []).filter(book => !claimed.has(book))
    if (candidates.length === 0) continue
    return candidates.find(book => book.title === extracted.title) || candidates[0]
  }
  return null
}

/**
 * 最後的後備：只比書名（博客來、Kobo）。封面與書號都可能某次沒讀到，「書名|封面」就對不上。
 * 條件有任一不成立就回 null 照舊新增：寧可多一本，也不對錯本。
 *
 * @param {Object} extracted
 * @param {Array<Object>} localBooks
 * @param {Array<Object>} extractedBooks - 這次提取的全部書目
 * @param {Map} claimed - 這次已經對上的本機紀錄
 */
function findTitleOnlyMatch (extracted, localBooks, extractedBooks, claimed) {
  const { title, source, platformBookId, cover } = extracted
  if (!title || !source || source === 'readmoo') return null

  const candidates = localBooks.filter(book => book.title === title && !claimed.has(book))
  if (candidates.length !== 1) return null
  if (extractedBooks.filter(book => book.title === title).length !== 1) return null

  const [candidate] = candidates
  if (differentReader(candidate, extracted)) return null
  if (cover && (candidate.cover || candidate.coverUrl)) return null
  if (platformBookId && candidate.platformBookId && platformBookId !== candidate.platformBookId) return null
  return candidate
}

function buildIndex (localBooks) {
  const index = { byId: new Map(), byPlatformId: new Map(), byReadNowId: new Map(), byFallback: new Map(), byLegacyId: new Map() }
  for (const book of localBooks) {
    if (book.id) index.byId.set(book.id, book)
    if (book.platformBookId) index.byPlatformId.set(book.platformBookId, book)
    if (book.readNowId) index.byReadNowId.set(book.readNowId, book)
    const key = fallbackKey(book)
    if (key && !index.byFallback.has(key)) index.byFallback.set(key, book)
    // 只收 ID 本身就是封面 ID 或書名 ID 的紀錄；已有閱讀連結 ID 的書不靠這兩種比對
    const isLegacy = typeof book.id === 'string' &&
      (book.id.startsWith(TITLE_ID_PREFIX) || book.id.startsWith(COVER_ID_PREFIX))
    if (isLegacy) {
      if (!index.byLegacyId.has(book.id)) index.byLegacyId.set(book.id, [])
      index.byLegacyId.get(book.id).push(book)
    }
  }
  return index
}

function isNormalCover (url) {
  return Boolean(url) && !isPlaceholderCover(url)
}

/**
 * 以本機為底，只讓這次有值的鍵覆寫。
 * coverId 跟著封面走：keepCover 時沿用本機（本機沒有這個鍵就維持沒有）；
 * takeCover 時照抄這次的值，含 null，舊封面的 coverId 不留下。
 */
function mergeIdentifiers (local, extracted, { keepCover, takeCover }) {
  const read = Object.entries(extracted || {})
    .filter(([, value]) => value !== '' && value !== null && value !== undefined)
  if (!local && read.length === 0) return undefined

  const merged = { ...local, ...Object.fromEntries(read) }
  if (takeCover && extracted && 'coverId' in extracted) merged.coverId = extracted.coverId
  if (!keepCover) return merged
  if (local && 'coverId' in local) merged.coverId = local.coverId
  else delete merged.coverId
  return merged
}

// 這次提取要寫進本機那一筆的頁面欄位；沒讀到的欄位不列入或沿用本機值
function readPageFields (local, extracted) {
  const keepCover = isNormalCover(local.cover) && !isNormalCover(extracted.cover)
  const fields = {}
  for (const [field, value] of Object.entries(extracted)) {
    if (USER_OWNED_FIELDS.has(field) || value === undefined) continue
    if (keepCover && (field === 'cover' || field === 'coverInfo')) continue
    if (notRead(field, value) && !notRead(field, local[field])) continue
    fields[field] = value
  }
  const takeCover = !keepCover && isNormalCover(extracted.cover)
  const identifiers = mergeIdentifiers(local.identifiers, extracted.identifiers, { keepCover, takeCover })
  if (identifiers) fields.identifiers = identifiers
  else delete fields.identifiers
  return fields
}

// 深度比較，不受物件鍵順序影響（chrome.storage.local 讀回的物件依鍵名排序）；
// 陣列順序算差異，值為 undefined 的鍵視為不存在（storage 不保存）
function sameValue (a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) return a.length === b.length && a.every((item, i) => sameValue(item, b[i]))
  return Object.keys({ ...a, ...b }).every(key => sameValue(a[key], b[key]))
}

// 拿合併後的值跟本機比，沒讀到的欄位才不會被算成有變化
function pageFieldsChanged (local, fields) {
  return Object.keys(fields).some((field) => {
    if (VOLATILE_FIELDS.has(field)) return false
    if (notRead(field, fields[field])) return false
    return !sameValue(local[field], fields[field])
  })
}

function mergeOne (local, extracted, fields, now) {
  const merged = { ...local, ...fields }
  merged.id = local.id
  merged.tags = [...new Set([...(local.tags || []), ...(extracted.tags || [])])]
  merged.tagIds = [...new Set([...(local.tagIds || []), ...(extracted.tagIds || [])])]
  merged.isManualStatus = Boolean(local.isManualStatus)
  merged.readingStatus = local.isManualStatus
    ? local.readingStatus
    : extracted.readingStatus ?? local.readingStatus
  merged.updatedAt = now
  return merged
}

/**
 * @param {Array<Object>} localBooks - 本機既有的書目（同一書城）
 * @param {Array<Object>} extractedBooks - 這次提取、已正規化的書目
 * @param {string} [now] - ISO 時間字串，寫進有更新的書的 updatedAt
 * @returns {{ books: Array<Object>, summary: { added: number, updated: number, unchanged: number, notOnPage: number } }}
 */
function mergeExtractedBooks (localBooks, extractedBooks, now = new Date().toISOString()) {
  const local = Array.isArray(localBooks) ? localBooks : []
  const index = buildIndex(local)
  const replaced = new Map()
  const added = []
  const summary = { added: 0, updated: 0, unchanged: 0, notOnPage: 0 }

  for (const extracted of extractedBooks) {
    const match = findLocalMatch(extracted, index, replaced) ||
      findTitleOnlyMatch(extracted, local, extractedBooks, replaced)
    if (!match || replaced.has(match)) {
      added.push(withUnreadDefaults(extracted))
      summary.added++
      continue
    }
    const fields = readPageFields(match, extracted)
    const statusChanged = !match.isManualStatus &&
      extracted.readingStatus !== undefined &&
      match.readingStatus !== extracted.readingStatus
    if (pageFieldsChanged(match, fields) || statusChanged) {
      replaced.set(match, mergeOne(match, extracted, fields, now))
      summary.updated++
    } else {
      replaced.set(match, match)
      summary.unchanged++
    }
  }

  const books = local.map((book) => {
    if (replaced.has(book)) return replaced.get(book)
    summary.notOnPage++
    return book
  })

  return { books: [...books, ...added], summary }
}

module.exports = { mergeExtractedBooks }
