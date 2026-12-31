/**
 * readmoo-indexeddb-reader.js
 *
 * 讀取 Readmoo 書庫 SPA 快取在頁面 origin 的 IndexedDB `read-db`
 * （結構見 docs/bookstores/readmoo.md〈IndexedDB read-db〉）。
 *
 * 只負責讀取與關聯，回傳原始 JSON:API 記錄；篩選與欄位轉換由 adapter 處理。
 *
 * 約束：
 * - 不可建立資料庫：留下空的 read-db 會干擾網站自己的初始化
 * - 不可卡住：開啟與讀取各有逾時
 */

const DATABASE_NAME = 'read-db'
const STORE_NAMES = ['library_items', 'readings', 'books']
const DEFAULT_TIMEOUT_MS = 5000

const failure = (reason, error) => ({ ok: false, reason, error: error?.name || error?.message || '' })

/**
 * 開啟既有資料庫（不帶版本號）。
 *
 * @returns {Promise<{ok: true, db: IDBDatabase}|{ok: false, reason: string, error: string}>}
 */
function openExistingDatabase (factory, timeoutMs) {
  return new Promise(resolve => {
    let settled = false
    let databaseMissing = false
    let timer = null

    const settle = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    let request
    try {
      request = factory.open(DATABASE_NAME)
    } catch (error) {
      // 原因隨結果回傳，由呼叫端記 warning
      settle(failure('open_failed', error))
      return
    }

    timer = setTimeout(() => settle(failure('open_timeout')), timeoutMs)

    // 不帶版本號時只有資料庫不存在才會升級；逾時之後才觸發也要中止
    request.onupgradeneeded = () => {
      databaseMissing = true
      request.transaction.abort()
      settle(failure('database_missing'))
    }
    request.onblocked = () => settle(failure('open_blocked'))
    request.onerror = (event) => {
      event?.preventDefault?.()
      settle(failure(databaseMissing ? 'database_missing' : 'open_failed', request.error))
    }
    request.onsuccess = () => {
      const db = request.result
      if (settled) {
        db.close()
        return
      }
      // 網站要升級資料庫時讓路
      db.onversionchange = () => db.close()
      settle({ ok: true, db })
    }
  })
}

/**
 * 以單一 readonly transaction 取出三個 store 的全部記錄。
 */
function readStores (db, timeoutMs) {
  return new Promise(resolve => {
    let settled = false
    let timer = null

    const settle = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }

    try {
      const transaction = db.transaction(STORE_NAMES, 'readonly')
      const requests = STORE_NAMES.map(name => transaction.objectStore(name).getAll())
      const fail = () => settle(failure('read_failed', transaction.error))

      transaction.oncomplete = () => settle({ ok: true, rows: requests.map(request => request.result || []) })
      transaction.onerror = fail
      transaction.onabort = fail
      timer = setTimeout(() => {
        settle(failure('read_timeout'))
        try {
          transaction.abort()
        } catch (error) {
          // 設計性靜默：transaction 可能已結束，逾時結果已回報
        }
      }, timeoutMs)
    } catch (error) {
      // 原因隨結果回傳，由呼叫端記 warning
      settle(failure('read_failed', error))
    }
  })
}

const indexById = (rows) => new Map(rows.map(row => [String(row?.id), row]))

const findRelated = (resource, name, index) => {
  const id = resource?.relationships?.[name]?.data?.id
  return (id !== undefined && index.get(String(id))) || null
}

/**
 * @param {Object} options
 * @param {Function} options.getIndexedDB - 回傳 IDBFactory；不可用時回傳 undefined
 * @param {number} [options.timeoutMs] - 開啟與讀取各自的逾時
 */
function createReadmooIndexedDBReader ({ getIndexedDB, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  return {
    /**
     * @returns {Promise<{ok: true, records: Array<{libraryItem: Object, reading: ?Object, book: ?Object}>}|
     *   {ok: false, reason: string, error: string}>}
     */
    async readRecords () {
      let factory
      try {
        factory = getIndexedDB()
      } catch (error) {
        // 存取 indexedDB 屬性本身可能丟 SecurityError；原因由呼叫端記 warning
        return failure('indexeddb_unavailable', error)
      }
      if (!factory) return failure('indexeddb_unavailable')

      const opened = await openExistingDatabase(factory, timeoutMs)
      if (!opened.ok) return opened

      const { db } = opened
      try {
        if (!STORE_NAMES.every(name => db.objectStoreNames.contains(name))) {
          return failure('missing_store')
        }

        const read = await readStores(db, timeoutMs)
        if (!read.ok) return read

        const [libraryItems, readingRows, bookRows] = read.rows
        const readings = indexById(readingRows)
        const books = indexById(bookRows)

        const records = libraryItems.map(libraryItem => {
          const reading = findRelated(libraryItem, 'reading', readings)
          return { libraryItem, reading, book: findRelated(reading, 'book', books) }
        })
        return { ok: true, records }
      } finally {
        db.close()
      }
    }
  }
}

module.exports = createReadmooIndexedDBReader
