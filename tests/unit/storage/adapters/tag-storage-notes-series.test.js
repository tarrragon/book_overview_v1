/**
 * tag-storage-adapter：匯入時書的筆記與套書的寫入
 *
 * 契約：docs/spec/notes-and-series.md FR-1、FR-2、FR-3
 * - 合併：書的筆記與套書照 canonical §13.3；回報被取代的本數與套數
 * - 覆蓋：被覆蓋書城的書，筆記換成檔案的（沒有就刪）、不留前一版；其他書城不動；
 *   套書整份換成檔案的；檔案沒有套書資訊時不動
 * - book_notes、book_series 跟書、標籤、分類在同一次回復裡
 * - 有 unlimitedStorage 時不以 5 MB 擋寫入
 */

const TagStorageAdapter = require('src/storage/adapters/tag-storage-adapter')

const KEYS = TagStorageAdapter.STORAGE_KEYS
const T1 = '2026-11-01T00:00:00.000Z'
const T2 = '2026-11-20T00:00:00.000Z'

function createStorageMock (options = {}) {
  const store = {}
  delete chrome.runtime.lastError
  chrome.storage.local.get.mockImplementation((keys, callback) => {
    const result = {}
    for (const key of Array.isArray(keys) ? keys : [keys]) {
      result[key] = store[key] !== undefined ? JSON.parse(JSON.stringify(store[key])) : undefined
    }
    callback(result)
  })
  chrome.storage.local.set.mockImplementation((items, callback) => {
    if (options.setHook && options.setHook(items) === true) {
      chrome.runtime.lastError = { message: 'simulated set failure' }
      if (callback) callback()
      delete chrome.runtime.lastError
      return
    }
    for (const key of Object.keys(items)) store[key] = JSON.parse(JSON.stringify(items[key]))
    if (callback) callback()
  })
  chrome.storage.local.getBytesInUse.mockImplementation((keys, callback) => {
    callback(typeof options.bytesInUse === 'number' ? options.bytesInUse : JSON.stringify(store).length)
  })
  return store
}

const book = (id) => ({ id, title: `書 ${id}`, tagIds: [] })

describe('tag-storage-adapter：書的筆記與套書', () => {
  beforeEach(() => {
    global.testUtils.cleanup()
  })

  afterEach(() => {
    delete chrome.runtime.getManifest
  })

  test('合併：檔案較新的筆記取代本機的、留前一版；回報本數與套數；書沒有 notes 欄位', async () => {
    const store = createStorageMock()
    store[KEYS.READMOO_BOOKS] = [book('b1')]
    store[KEYS.BOOK_NOTES] = { b1: { text: '本機', updatedAt: T1 }, other: { text: '別的書' } }
    store[KEYS.BOOK_SERIES] = [{ id: 's1', name: '龍族', notes: { text: '本機套書', updatedAt: T1 }, items: [{ bookId: 'b1' }] }]

    const result = await TagStorageAdapter.mergeAllData({
      books: [book('b1')],
      tags: [],
      tagCategories: [],
      notes: [['b1', { text: '檔案', updatedAt: T2 }]],
      series: [{ id: 's1', name: '龍族', notes: { text: '檔案套書', updatedAt: T2 }, items: [{ bookId: 'b1' }] }]
    })

    expect(result.success).toBe(true)
    expect(result.counts.notesReplacedBooks).toBe(1)
    expect(result.counts.notesReplacedSeries).toBe(1)
    expect(store[KEYS.BOOK_NOTES].b1.text).toBe('檔案')
    expect(store[KEYS.BOOK_NOTES].b1.previous).toMatchObject({ text: '本機', updatedAt: T1 })
    expect(store[KEYS.BOOK_NOTES].other).toEqual({ text: '別的書' })
    expect(store[KEYS.BOOK_SERIES][0].notes).toEqual({ text: '檔案套書', updatedAt: T2 })
    expect(store[KEYS.BOOK_SERIES][0].notesPrevious).toMatchObject({ text: '本機套書' })
    expect(store[KEYS.READMOO_BOOKS][0].notes).toBeUndefined()
  })

  test('合併：檔案沒有套書資訊（非 canonical 檔）時套書不動', async () => {
    const store = createStorageMock()
    const series = [{ id: 's1', name: '龍族', items: [] }]
    store[KEYS.BOOK_SERIES] = series
    await TagStorageAdapter.mergeAllData({ books: [book('b1')], tags: [], tagCategories: [] })
    expect(store[KEYS.BOOK_SERIES]).toEqual(series)
  })

  test('覆蓋：被覆蓋書城的書刪筆記或換成檔案的、不留前一版；其他書城的筆記不動；套書整份換掉', async () => {
    const store = createStorageMock()
    store[KEYS.READMOO_BOOKS] = [book('gone'), book('kept')]
    store[KEYS.BOOK_NOTES] = {
      gone: { text: '被覆蓋刪掉的書' },
      kept: { text: '本機', previous: { text: '更早', replacedAt: T1 } },
      'kobo-1': { text: '別的書城' }
    }
    store[KEYS.BOOK_SERIES] = [{ id: 's-old', name: '舊套書', items: [] }]

    const result = await TagStorageAdapter.replaceAllData({
      books: [book('kept'), book('new')],
      tags: [],
      tagCategories: [],
      notes: [['kept', { text: '檔案', updatedAt: T2 }]],
      series: [{ id: 's-new', name: '新套書', items: [{ bookId: 'kept' }] }]
    })

    expect(result.success).toBe(true)
    expect(result.counts.notesReplacedBooks).toBe(0)
    expect(store[KEYS.BOOK_NOTES]).toEqual({
      kept: { text: '檔案', updatedAt: T2 },
      'kobo-1': { text: '別的書城' }
    })
    expect(store[KEYS.BOOK_SERIES]).toEqual([{ id: 's-new', name: '新套書', items: [{ bookId: 'kept' }] }])
  })

  test('寫入套書失敗：書、標籤、分類、筆記、套書全部回到匯入前', async () => {
    const store = createStorageMock({ setHook: (items) => KEYS.BOOK_SERIES in items && items[KEYS.BOOK_SERIES].length === 2 })
    store[KEYS.READMOO_BOOKS] = [book('b1')]
    store[KEYS.TAGS] = []
    store[KEYS.TAG_CATEGORIES] = []
    store[KEYS.BOOK_NOTES] = { b1: { text: '本機', updatedAt: T1 } }
    store[KEYS.BOOK_SERIES] = [{ id: 's1', name: '龍族', items: [] }]

    const result = await TagStorageAdapter.mergeAllData({
      books: [book('b1'), book('b2')],
      tags: [],
      tagCategories: [],
      notes: [['b1', { text: '檔案', updatedAt: T2 }]],
      series: [{ id: 's2', name: '黃金神威', items: [] }]
    })

    expect(result).toEqual({ success: false, error: 'storage_error' })
    expect(store[KEYS.READMOO_BOOKS]).toEqual([book('b1')])
    expect(store[KEYS.BOOK_NOTES]).toEqual({ b1: { text: '本機', updatedAt: T1 } })
    expect(store[KEYS.BOOK_SERIES]).toEqual([{ id: 's1', name: '龍族', items: [] }])
  })

  test('配額：沒有 unlimitedStorage 時 5 MB 的 95% 擋下；有的時候不擋（FR-2）', async () => {
    createStorageMock({ bytesInUse: 5242880 })
    chrome.runtime.getManifest = () => ({ permissions: ['storage'] })
    expect((await TagStorageAdapter.checkQuotaLevel()).level).toBe('blocked')
    chrome.runtime.getManifest = () => ({ permissions: ['storage', 'unlimitedStorage'] })
    expect((await TagStorageAdapter.checkQuotaLevel()).level).toBe('normal')
    const result = await TagStorageAdapter.mergeAllData({ books: [book('b1')], tags: [], tagCategories: [] })
    expect(result.success).toBe(true)
  })

  test('讀取：沒有存過時是空的', async () => {
    createStorageMock()
    expect(await TagStorageAdapter.getBookNotes()).toEqual({})
    expect(await TagStorageAdapter.getBookSeries()).toEqual([])
  })

  describe('詳情面板的編輯與還原（FR-5）', () => {
    test('寫書的筆記：時間是寫入當下、前一版不動、書籍陣列不寫；文字相同時不寫', async () => {
      const store = createStorageMock()
      store[KEYS.READMOO_BOOKS] = [book('b1')]
      store[KEYS.BOOK_NOTES] = { b1: { text: '舊', updatedAt: T1, previous: { text: '更早', replacedAt: T1 } } }
      chrome.storage.local.set.mockClear()

      const written = await TagStorageAdapter.updateBookNotes('b1', '新')
      expect(written.text).toBe('新')
      expect(Date.parse(written.updatedAt)).toBeGreaterThan(Date.parse(T2))
      expect(written.previous).toEqual({ text: '更早', replacedAt: T1 })
      const writtenKeys = chrome.storage.local.set.mock.calls.flatMap(([items]) => Object.keys(items))
      expect(writtenKeys).toEqual([KEYS.BOOK_NOTES])

      chrome.storage.local.set.mockClear()
      await TagStorageAdapter.updateBookNotes('b1', '新')
      expect(chrome.storage.local.set).not.toHaveBeenCalled()
    })

    test('還原書的筆記：前一版與現值互換；沒有前一版時不寫、回傳 null', async () => {
      const store = createStorageMock()
      store[KEYS.BOOK_NOTES] = {
        b1: { text: '現在', updatedAt: T2, previous: { text: '之前', updatedAt: T1, replacedAt: T2 } },
        b2: { text: '只有現值' }
      }
      const restored = await TagStorageAdapter.restoreBookNotesPrevious('b1')
      expect(restored.text).toBe('之前')
      expect(restored.previous).toMatchObject({ text: '現在', updatedAt: T2 })
      expect(store[KEYS.BOOK_NOTES].b1).toEqual(restored)
      expect(await TagStorageAdapter.restoreBookNotesPrevious('b2')).toBeNull()
      expect(store[KEYS.BOOK_NOTES].b2).toEqual({ text: '只有現值' })
    })

    test('套書的筆記：寫入與還原只改那一套的 notes 與 notesPrevious；找不到那一套時擲例外', async () => {
      const store = createStorageMock()
      store[KEYS.BOOK_SERIES] = [
        { id: 's1', name: '龍族', arcOrder: [''], notes: { text: '舊', updatedAt: T1 }, notesPrevious: { text: '更早', replacedAt: T1 }, items: [{ bookId: 'b1' }] },
        { id: 's2', name: '黃金神威', items: [] }
      ]
      await TagStorageAdapter.updateSeriesNotes('s1', '新')
      const s1 = store[KEYS.BOOK_SERIES][0]
      expect(s1.notes.text).toBe('新')
      expect(s1.notesPrevious).toEqual({ text: '更早', replacedAt: T1 })
      expect(s1.arcOrder).toEqual([''])
      expect(store[KEYS.BOOK_SERIES][1]).toEqual({ id: 's2', name: '黃金神威', items: [] })

      await TagStorageAdapter.restoreSeriesNotesPrevious('s1')
      expect(store[KEYS.BOOK_SERIES][0].notes.text).toBe('更早')
      expect(store[KEYS.BOOK_SERIES][0].notesPrevious.text).toBe('新')

      await expect(TagStorageAdapter.updateSeriesNotes('s-gone', 'x')).rejects.toThrow()
    })
  })
})
