/**
 * ReadmooAdapter IndexedDB read-db 擷取單元測試（1.6.2-W1-001）
 *
 * 規格為票面〈實作設計（2026-12-31）〉。專案沒有 fake-indexeddb，
 * 這裡以最小的假 indexedDB 注入 adapter（options.indexedDB），
 * 逾時以 options.indexedDbTimeoutMs 注入。
 */

describe('ReadmooAdapter IndexedDB read-db 擷取', () => {
  let createReadmooAdapter
  let mockLogger

  const createMockLogger = () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() })

  /**
   * 最小的假 indexedDB。
   * stores=null 代表資料庫不存在；databases 記錄呼叫後實際存在的資料庫。
   */
  const createFakeIndexedDB = ({ stores = {}, mode = 'success' } = {}) => {
    const databases = new Set(stores ? ['read-db'] : [])

    const createTransaction = () => {
      const tx = { oncomplete: null, onerror: null, onabort: null, abort: jest.fn() }
      tx.objectStore = (name) => ({
        getAll: () => ({ result: (stores[name] || []).slice() })
      })
      if (mode !== 'read-hang') {
        setTimeout(() => {
          if (mode === 'read-error') {
            tx.error = { name: 'DataError' }
            tx.onabort && tx.onabort()
            return
          }
          tx.oncomplete && tx.oncomplete()
        }, 0)
      }
      return tx
    }

    const db = {
      objectStoreNames: { contains: (name) => Object.prototype.hasOwnProperty.call(stores || {}, name) },
      transaction: jest.fn(createTransaction),
      close: jest.fn(),
      onversionchange: null
    }

    const open = jest.fn((name) => {
      const request = { result: undefined, error: null, transaction: null }
      if (mode === 'hang') return request
      if (mode === 'late') {
        // 超過 adapter 的逾時（30ms）才開啟成功
        setTimeout(() => {
          request.result = db
          request.onsuccess && request.onsuccess()
        }, 60)
        return request
      }
      setTimeout(() => {
        if (mode === 'blocked') {
          request.onblocked && request.onblocked()
          return
        }
        if (mode === 'error') {
          request.error = { name: 'UnknownError' }
          request.onerror && request.onerror({ preventDefault: jest.fn() })
          return
        }
        if (!databases.has(name)) {
          databases.add(name)
          request.transaction = { abort: jest.fn(() => databases.delete(name)) }
          request.result = db
          request.onupgradeneeded && request.onupgradeneeded({ oldVersion: 0 })
          if (!databases.has(name)) {
            request.error = { name: 'AbortError' }
            request.onerror && request.onerror({ preventDefault: jest.fn() })
            return
          }
        }
        request.result = db
        request.onsuccess && request.onsuccess()
      }, 0)
      return request
    })

    return { db, open, databases }
  }

  const coverSet = (id) => ({
    small: { href: `https://cdn.readmoo.com/cover/s/${id}_120x180.jpg` },
    medium: { href: `https://cdn.readmoo.com/cover/m/${id}_210x315.jpg` },
    large: { href: `https://cdn.readmoo.com/cover/l/${id}_460x580.jpg` }
  })

  const buildStores = (specs) => ({
    library_items: specs.map(({ id, archive = false, loaned = false, borrowed = false }) => ({
      id: String(id),
      type: 'library_items',
      attributes: { archive, loaned, borrowed, urls: { reader: `https://readmoo.com/api/reader/999${id}` } },
      relationships: { reading: { data: { id: `r${id}`, type: 'readings' } } }
    })),
    readings: specs.map(({ id, progress = 0 }) => ({
      id: `r${id}`,
      type: 'readings',
      attributes: { progress },
      relationships: { book: { data: { id: `b${id}`, type: 'books' } } }
    })),
    books: specs.map(({ id, title = `書名${id}`, layout = 'reflowable', productType }) => ({
      id: `b${id}`,
      type: 'books',
      attributes: { title, cover: coverSet(id), product_type: productType, epub: { rendition: { layout } } },
      relationships: {}
    }))
  })

  const createAdapter = (indexedDB) => {
    const adapter = createReadmooAdapter({ logger: mockLogger, indexedDB, indexedDbTimeoutMs: 30 })
    const scrollSpy = jest.spyOn(adapter, 'loadAllBooksLazy').mockResolvedValue({
      loadedCount: 0, expectedTotal: null, coverageComplete: false, stopReason: 'test'
    })
    jest.spyOn(adapter, 'waitForBookElements').mockResolvedValue([])
    return { adapter, scrollSpy }
  }

  const extract = async (specs) => {
    const { adapter, scrollSpy } = createAdapter(createFakeIndexedDB({ stores: buildStores(specs) }))
    const books = await adapter.extractAllBooks()
    return { books, adapter, scrollSpy }
  }

  const warningsOf = (key) => mockLogger.warn.mock.calls.filter(([k]) => k === key).map(([, data]) => data)

  const setHeader = (text) => {
    document.body.innerHTML = `<div class="item-list-state">${text}</div>`
  }

  beforeEach(() => {
    jest.resetModules()
    createReadmooAdapter = require('src/content/adapters/readmoo-adapter')
    mockLogger = createMockLogger()
    document.body.textContent = ''
  })

  afterEach(() => {
    jest.restoreAllMocks()
    document.body.textContent = ''
  })

  describe('IndexedDB 路徑', () => {
    test('不呼叫捲動擷取即取得全部書目，且以單一 readonly transaction 讀取後關閉', async () => {
      const fake = createFakeIndexedDB({ stores: buildStores([{ id: 1 }, { id: 2 }, { id: 3 }]) })
      const { adapter, scrollSpy } = createAdapter(fake)

      const books = await adapter.extractAllBooks()

      expect(books).toHaveLength(3)
      expect(scrollSpy).not.toHaveBeenCalled()
      expect(fake.open).toHaveBeenCalledWith('read-db')
      expect(fake.db.transaction).toHaveBeenCalledTimes(1)
      expect(fake.db.transaction).toHaveBeenCalledWith(['library_items', 'readings', 'books'], 'readonly')
      expect(fake.db.close).toHaveBeenCalled()
      expect(warningsOf('INDEXEDDB_FALLBACK_TO_SCROLL')).toHaveLength(0)
      expect(adapter.getStats().source).toBe('indexeddb')
      expect(mockLogger.info).toHaveBeenCalledWith('EXTRACTION_COMPLETED',
        expect.objectContaining({ source: 'indexeddb', extracted: 3 }))
    })

    test('ID、url、title、cover、progress 欄位', async () => {
      const { books: [result] } = await extract([{ id: 8606906, title: '測試書', progress: 0.5 }])

      expect(result).toEqual(expect.objectContaining({
        id: 'reader-8606906',
        title: '測試書',
        cover: 'https://cdn.readmoo.com/cover/m/8606906_210x315.jpg',
        progress: 50,
        type: '流式',
        url: 'https://readmoo.com/api/reader/8606906',
        source: 'readmoo',
        extractedFrom: 'indexeddb'
      }))
      expect(result.identifiers.privacyBookId).toBe('8606906')
      expect(result.coverInfo.url).toBe(result.cover)
      expect(result.progressInfo.progress).toBe(50)
    })

    test.each([[0.192, 20], [0.07, 8], [0, 0], [1, 100], [1.5, 100], [-1, 0], [null, 0], ['x', 0]])(
      'progress %p 換算為 %p', async (raw, expected) => {
        const stores = buildStores([{ id: 1 }])
        stores.readings[0].attributes.progress = raw
        const { adapter } = createAdapter(createFakeIndexedDB({ stores }))

        const [result] = await adapter.extractAllBooks()

        expect(result.progress).toBe(expected)
      })

    test.each([
      ['medium 優先', { small: { href: 'https://cdn.readmoo.com/s_210x315.jpg' }, medium: { href: 'https://cdn.readmoo.com/m.jpg' } }, 'https://cdn.readmoo.com/m.jpg'],
      ['沒有 medium 時取 small', { small: { href: 'https://cdn.readmoo.com/s.jpg' }, large: { href: 'https://cdn.readmoo.com/l.jpg' } }, 'https://cdn.readmoo.com/s.jpg'],
      ['只有 large', { large: { href: 'https://cdn.readmoo.com/l.jpg' } }, 'https://cdn.readmoo.com/l.jpg'],
      ['不安全網址過濾', { medium: { href: 'javascript:alert(1)' } }, ''],
      ['沒有封面', undefined, '']
    ])('cover：%s', async (_label, cover, expected) => {
      const stores = buildStores([{ id: 1 }])
      stores.books[0].attributes.cover = cover
      const { adapter } = createAdapter(createFakeIndexedDB({ stores }))

      const [result] = await adapter.extractAllBooks()

      expect(result.cover).toBe(expected)
    })

    test.each([
      [{ layout: 'reflowable' }, '流式'],
      [{ layout: 'pre-paginated' }, '版式'],
      [{ layout: 'other' }, '未知'],
      [{ layout: null }, '未知'],
      [{ layout: null, productType: '版式' }, '未知'],
      [{ layout: 'reflowable', productType: '版式' }, '流式']
    ])('type：%p 對應 %p', async (attrs, expected) => {
      const { books: [result] } = await extract([{ id: 1, ...attrs }])

      expect(result.type).toBe(expected)
    })

    test('同一本書經 DOM 與 IndexedDB 得到相同的 id、title、url、progress、cover', async () => {
      document.body.innerHTML = `
        <div class="library-item">
          <a class="reader-link" href="https://readmoo.com/api/reader/210000000000101"></a>
          <img class="cover-img" src="https://cdn.readmoo.com/cover/m/8606906_210x315.jpg" alt="測試書">
          <div class="title">測試書</div>
          <div class="progress-bar" style="width: 20%"></div>
          <div class="privacy" id="privacy-8606906"></div>
        </div>`
      const element = document.querySelector('.library-item')
      const { adapter } = createAdapter(createFakeIndexedDB({
        stores: buildStores([{ id: 8606906, title: '測試書', progress: 0.192 }])
      }))

      const domBook = adapter.parseBookElement(element)
      const [idbBook] = await adapter.extractAllBooks()

      const pick = ({ id, title, url, progress, cover }) => ({ id, title, url, progress, cover })
      expect(pick(idbBook)).toEqual(pick(domBook))
    })

    test('排除封存與借出，保留借入', async () => {
      const { books, scrollSpy } = await extract([
        { id: 1 }, { id: 2, archive: true }, { id: 3, loaned: true }, { id: 4, borrowed: true }
      ])

      expect(books.map(b => b.identifiers.privacyBookId)).toEqual(['1', '4'])
      expect(scrollSpy).not.toHaveBeenCalled()
    })

    test('沒有頁首總數時，缺 reading 或 book 的項目跳過並記數量', async () => {
      const stores = buildStores([{ id: 1 }, { id: 2 }, { id: 3 }])
      stores.library_items[1].relationships.reading.data = null
      stores.readings[2].relationships.book.data = { id: 'b-missing' }
      const { adapter, scrollSpy } = createAdapter(createFakeIndexedDB({ stores }))

      const books = await adapter.extractAllBooks()

      expect(books).toHaveLength(1)
      expect(scrollSpy).not.toHaveBeenCalled()
      expect(warningsOf('INDEXEDDB_RECORDS_SKIPPED')).toEqual([
        { missingReading: 1, missingBook: 1, missingTitle: 0 }
      ])
    })

    test('本數等於頁首可見總數時不退回', async () => {
      setHeader('擁有 4 本書，其中封存 1 本，借出 1 本')

      const { books, scrollSpy } = await extract([
        { id: 1 }, { id: 2 }, { id: 3, archive: true }, { id: 4, loaned: true }
      ])

      expect(books).toHaveLength(2)
      expect(scrollSpy).not.toHaveBeenCalled()
    })
  })

  describe('退回捲動擷取', () => {
    const withStores = (mutate, mode) => () => {
      const stores = buildStores([{ id: 1 }])
      mutate(stores)
      return createFakeIndexedDB({ stores, mode })
    }

    test.each([
      ['indexedDB 不可用', () => undefined, 'indexeddb_unavailable'],
      ['資料庫不存在', () => createFakeIndexedDB({ stores: null }), 'database_missing'],
      ['open 失敗', () => createFakeIndexedDB({ mode: 'error' }), 'open_failed'],
      ['open 逾時', () => createFakeIndexedDB({ mode: 'hang' }), 'open_timeout'],
      ['讀取逾時', withStores(() => {}, 'read-hang'), 'read_timeout'],
      ['讀取錯誤', withStores(() => {}, 'read-error'), 'read_failed'],
      ['缺 library_items', withStores(s => delete s.library_items), 'missing_store'],
      ['缺 readings', withStores(s => delete s.readings), 'missing_store'],
      ['缺 books', withStores(s => delete s.books), 'missing_store'],
      ['未登入的空 store', () => createFakeIndexedDB({ stores: buildStores([]) }), 'no_valid_books'],
      ['全部封存', withStores(s => { s.library_items[0].attributes.archive = true }), 'no_valid_books'],
      ['library_items 缺 attributes', withStores(s => delete s.library_items[0].attributes), 'invalid_structure'],
      ['書名欄位改名', withStores(s => delete s.books[0].attributes.title), 'invalid_structure']
    ])('%s 時記 warning 並呼叫捲動流程', async (_label, makeFactory, reason) => {
      const { adapter, scrollSpy } = createAdapter(makeFactory())

      await adapter.extractAllBooks()

      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(warningsOf('INDEXEDDB_FALLBACK_TO_SCROLL')).toEqual([expect.objectContaining({ reason })])
      expect(adapter.getStats().source).toBe('dom-scroll')
      expect(mockLogger.info).toHaveBeenCalledWith('EXTRACTION_COMPLETED',
        expect.objectContaining({ source: 'dom-scroll' }))
    })

    test('本數少於頁首可見總數時退回', async () => {
      setHeader('擁有 5 本書，其中封存 1 本')

      const { scrollSpy } = await extract([{ id: 1 }, { id: 2 }, { id: 3 }])

      expect(scrollSpy).toHaveBeenCalledTimes(1)
      expect(warningsOf('INDEXEDDB_FALLBACK_TO_SCROLL')).toEqual([
        expect.objectContaining({ reason: 'incomplete_cache' })
      ])
    })

    test('資料庫不存在時中止升級，不留下新資料庫', async () => {
      const fake = createFakeIndexedDB({ stores: null })
      const { adapter } = createAdapter(fake)

      await adapter.extractAllBooks()

      expect(fake.databases.has('read-db')).toBe(false)
    })
  })

  describe('資源保護', () => {
    const run = async (mode) => {
      const fake = createFakeIndexedDB({ stores: buildStores([{ id: 1 }]), mode })
      const { adapter } = createAdapter(fake)
      await adapter.extractAllBooks()
      return fake
    }
    const fallbackReasons = () => warningsOf('INDEXEDDB_FALLBACK_TO_SCROLL').map(w => w.reason)

    test('逾時後才開啟成功時關閉資料庫，不讀取', async () => {
      const fake = await run('late')
      await new Promise(resolve => setTimeout(resolve, 60))

      expect(fallbackReasons()).toEqual(['open_timeout'])
      expect(fake.db.close).toHaveBeenCalledTimes(1)
      expect(fake.db.transaction).not.toHaveBeenCalled()
    })

    test('網站要升級資料庫時關閉連線', async () => {
      const fake = await run('success')
      fake.db.close.mockClear()

      fake.db.onversionchange()

      expect(fake.db.close).toHaveBeenCalledTimes(1)
    })

    test('讀取逾時時 abort transaction 並關閉', async () => {
      const fake = await run('read-hang')

      expect(fake.db.transaction.mock.results[0].value.abort).toHaveBeenCalled()
      expect(fake.db.close).toHaveBeenCalled()
    })

    test('開啟被阻擋時退回捲動', async () => {
      await run('blocked')

      expect(fallbackReasons()).toEqual(['open_blocked'])
    })
  })

  describe('頁首總數核對', () => {
    test('讀不到總數時採用結果並記 warning', async () => {
      const { books, scrollSpy } = await extract([{ id: 1 }, { id: 2 }])

      expect(books).toHaveLength(2)
      expect(scrollSpy).not.toHaveBeenCalled()
      expect(warningsOf('INDEXEDDB_TOTAL_UNVERIFIED')).toEqual([{ count: 2 }])
    })

    test('讀得到總數時不記', async () => {
      setHeader('擁有 2 本書')

      await extract([{ id: 1 }, { id: 2 }])

      expect(warningsOf('INDEXEDDB_TOTAL_UNVERIFIED')).toHaveLength(0)
    })
  })

  describe('作者、譯者與出版社', () => {
    const person = (id, name) => ({ id, type: 'contributors', attributes: { name } })
    const ref = (id, role) => ({ id, type: 'contributors', meta: { role, description: '' } })

    const extractCredits = async ({ refs, people = [], author = '甲|乙', mutate = () => {} }) => {
      const stores = buildStores([{ id: 1 }])
      stores.books[0].attributes.author = author
      stores.books[0].relationships = {
        contributors: refs ? { data: refs } : undefined,
        publisher: { data: { id: 'p1', type: 'publishers' } }
      }
      stores.contributors = people
      stores.publishers = [{ id: 'p1', type: 'publishers', attributes: { name: '某出版社' } }]
      mutate(stores)
      const fake = createFakeIndexedDB({ stores })
      const { adapter, scrollSpy } = createAdapter(fake)
      const [result] = await adapter.extractAllBooks()
      return { result, fake, scrollSpy }
    }

    test('多作者與原文作者依原順序、去重；譯者分開；其他角色不輸出', async () => {
      const { result } = await extractCredits({
        refs: [ref('1', 'A01'), ref('2', 'B06'), ref('3', 'A38'), ref('4', 'A12'), ref('5', 'A01')],
        people: [person('1', '作者甲'), person('2', '譯者乙'), person('3', 'Author C'), person('4', '插畫丁'), person('5', '作者甲')]
      })

      expect(result.authors).toEqual(['作者甲', 'Author C'])
      expect(result.translators).toEqual(['譯者乙'])
      expect(result.publisher).toBe('某出版社')
    })

    test('缺 contributors 時以 | 拆分 author 字串', async () => {
      const { result } = await extractCredits({ refs: null, author: ' 甲 | 乙 ||甲' })

      expect(result.authors).toEqual(['甲', '乙'])
      expect(result.translators).toEqual([])
    })

    test('缺選用 store 時仍走 IndexedDB，只讀必要 store', async () => {
      const { result, fake, scrollSpy } = await extractCredits({
        refs: [ref('1', 'A01')],
        mutate: s => { delete s.contributors; delete s.publishers }
      })

      expect(scrollSpy).not.toHaveBeenCalled()
      expect(fake.db.transaction).toHaveBeenCalledWith(['library_items', 'readings', 'books'], 'readonly')
      expect(result.authors).toEqual(['甲', '乙'])
      expect(result.publisher).toBe('')
    })

    test.each([
      ['查不到資源', []],
      ['沒有姓名', [person('2', undefined)]]
    ])('部分作者%s時改用 author 字串', async (_label, extra) => {
      const { result } = await extractCredits({
        refs: [ref('1', 'A01'), ref('2', 'A01')],
        people: [person('1', '甲'), ...extra]
      })

      expect(result.authors).toEqual(['甲', '乙'])
      expect(warningsOf('INDEXEDDB_TRANSLATORS_INCOMPLETE')).toHaveLength(0)
    })

    test('部分作者查不到且沒有 author 字串時保留查得到的', async () => {
      const { result } = await extractCredits({
        refs: [ref('1', 'A01'), ref('2', 'A01')], people: [person('1', '甲')], author: ''
      })

      expect(result.authors).toEqual(['甲'])
    })

    test('譯者查不到時記一則帶本數的 warning', async () => {
      const { result } = await extractCredits({
        refs: [ref('1', 'B06'), ref('2', 'B06'), ref('3', 'B06')], people: [person('1', '譯者甲')]
      })

      expect(result.translators).toEqual(['譯者甲'])
      expect(warningsOf('INDEXEDDB_TRANSLATORS_INCOMPLETE')).toEqual([{ bookCount: 1 }])
    })

    test('捲動路徑不輸出這三個欄位', () => {
      const { adapter } = createAdapter(undefined)
      const domBook = adapter._buildBookData({ readerId: '1', title: 't', cover: '', progressData: { progress: 0 } })

      expect(domBook).not.toHaveProperty('authors')
      expect(domBook).not.toHaveProperty('publisher')
      expect(domBook).not.toHaveProperty('translators')
    })
  })
})
