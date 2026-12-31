/**
 * 博客來與 Kobo：書城頁面片段經 adapter 解析，再經 EXTRACTION.COMPLETED 寫進 storage
 *
 * 驗證封面、作者、進度寫進正式欄位（cover、authors、progress），
 * 且這次沒讀到進度時保留本機的值。
 */

const BooksComTwAdapter = require('src/content/adapters/books-com-tw-adapter')
const KoboAdapter = require('src/content/adapters/kobo-adapter')
const BookSchemaV2 = require('src/data-management/BookSchemaV2')

const BOOKS_COVER = 'https://s3public-ebook.books.com.tw/cover/G000034891.jpg'
const KOBO_COVER = 'https://cdn.kobo.com/book-images/abc/cover.jpg'

function booksComTwPage ({ width }) {
  const progress = width === undefined
    ? ''
    : `<div class="book__progress"><div style="width: ${width}"></div></div>`
  return `
    <div class="bookshelf__main">
      <div class="bookshelf__book">
        <div class="book__cover"><img src="${BOOKS_COVER}"></div>
        <div class="book__description__title">蜜蜂與遠雷</div>
        <div class="book__description__author">作者：恩田陸、王蘊潔</div>
        ${progress}
      </div>
    </div>`
}

function koboPage ({ status, slug = 'bee-and-thunder' }) {
  const title = slug
    ? `<a href="/tw/zh/ebook/${slug}">蜜蜂與遠雷</a>`
    : '蜜蜂與遠雷'
  return `
    <section class="library-content book-list"><ul>
      <li class="item-wrapper book">
        <img class="cover-image book-image" src="${KOBO_COVER.replace('https:', '')}">
        <div class="title product-field">${title}</div>
        <span class="contributor-name">恩田陸</span>
        <span class="contributor-name">王蘊潔</span>
        <div class="item-status-field">${status}</div>
      </li>
    </ul></section>`
}

const STORES = [
  {
    name: '博客來',
    createAdapter: BooksComTwAdapter,
    key: 'books_com_tw_books',
    tag: 'books_com_tw',
    source: 'books-com-tw',
    platformBookId: 'G000034891',
    cover: BOOKS_COVER,
    readPage: booksComTwPage({ width: '67%' }),
    unreadablePage: booksComTwPage({}),
    zeroPage: booksComTwPage({ width: '0%' })
  },
  {
    name: 'Kobo',
    createAdapter: KoboAdapter,
    key: 'kobo_books',
    tag: 'kobo',
    source: 'kobo',
    platformBookId: 'bee-and-thunder',
    cover: KOBO_COVER,
    readPage: koboPage({ status: '已閱讀 67%' }),
    unreadablePage: koboPage({ status: '未完成' }),
    zeroPage: koboPage({ status: '未閱讀' })
  }
]

describe('書城頁面提取到 storage', () => {
  let storage

  beforeEach(() => {
    storage = {}
    chrome.storage.local.get.mockImplementation((keys, cb) => {
      const data = JSON.parse(JSON.stringify(storage))
      if (typeof cb === 'function') cb(data)
      return Promise.resolve(data)
    })
    chrome.storage.local.set.mockImplementation((items, cb) => {
      Object.assign(storage, JSON.parse(JSON.stringify(items)))
      if (typeof cb === 'function') cb()
      return Promise.resolve()
    })
    // 博客來 ReadList API 回應沒有 records，走網頁解析
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ error_code: 'id_err_203' })
    })
  })

  afterEach(() => {
    delete global.fetch
    document.body.innerHTML = ''
    Object.keys(require.cache).forEach(key => {
      if (key.includes('src/background/')) delete require.cache[key]
    })
    jest.clearAllMocks()
  })

  async function extract (store, html) {
    document.body.innerHTML = html
    const books = await store.createAdapter().extractAllBooks()
    const EventCoordinator = require('src/background/events/event-coordinator')
    const coordinator = new EventCoordinator()
    await coordinator.initialize()
    await coordinator.start()
    await coordinator.eventBusInstance.emit('EXTRACTION.COMPLETED', {
      booksData: books,
      count: books.length,
      source: store.source
    })
    return storage[store.key]
  }

  function localBook (store, overrides) {
    return {
      ...BookSchemaV2.applyDefaults({
        id: 'local-1',
        platformBookId: store.platformBookId,
        title: '蜜蜂與遠雷',
        cover: store.cover,
        authors: ['恩田陸', '王蘊潔'],
        progress: 67,
        readingStatus: 'reading',
        tags: [store.tag],
        tagIds: ['tag-user-1'],
        source: store.source,
        ...overrides
      }),
      schemaVersion: BookSchemaV2.SCHEMA_VERSION
    }
  }

  describe.each(STORES)('$name', (store) => {
    test('新書寫入封面、作者、進度與狀態', async () => {
      const { books } = await extract(store, store.readPage)

      expect(books).toHaveLength(1)
      expect(books[0]).toMatchObject({
        platformBookId: store.platformBookId,
        cover: store.cover,
        authors: ['恩田陸', '王蘊潔'],
        progress: 67,
        readingStatus: 'reading'
      })
      expect(books[0]).not.toHaveProperty('coverUrl')
      expect(books[0]).not.toHaveProperty('author')
    })

    test('沒讀到進度的新書預設為 0、unread', async () => {
      const { books } = await extract(store, store.unreadablePage)

      expect(books[0].progress).toBe(0)
      expect(books[0].readingStatus).toBe('unread')
    })

    test('沒讀到進度時保留本機的封面、進度與狀態，且不算有變化', async () => {
      await extract(store, store.readPage)
      const before = storage[store.key].books

      const result = await extract(store, store.unreadablePage)

      expect(result.extractionSummary).toMatchObject({ added: 0, updated: 0, unchanged: 1 })
      expect(result.books).toEqual(before)
      expect(result.books[0]).toMatchObject({ cover: store.cover, progress: 67, readingStatus: 'reading' })
    })

    test('進度真的讀到 0 時寫入 0', async () => {
      storage[store.key] = { books: [localBook(store)] }

      const { books } = await extract(store, store.zeroPage)

      expect(books[0].progress).toBe(0)
      expect(books[0].readingStatus).toBe('unread')
    })

    test('手動狀態保留', async () => {
      storage[store.key] = {
        books: [localBook(store, { readingStatus: 'abandoned', isManualStatus: true })]
      }

      const { books } = await extract(store, store.zeroPage)

      expect(books[0].readingStatus).toBe('abandoned')
      expect(books[0].isManualStatus).toBe(true)
    })

    test('修正前的舊紀錄重新提取後補上封面與作者，id 與標籤不變', async () => {
      storage[store.key] = {
        books: [localBook(store, {
          cover: '', coverUrl: store.cover, authors: [], progress: 0, readingStatus: 'unread'
        })]
      }

      const { books } = await extract(store, store.readPage)

      expect(books).toHaveLength(1)
      expect(books[0]).toMatchObject({
        id: 'local-1',
        cover: store.cover,
        authors: ['恩田陸', '王蘊潔'],
        progress: 67,
        readingStatus: 'reading',
        tagIds: ['tag-user-1']
      })
    })
  })

  test('Kobo 書名連到閱讀器、本機只有 readNowId 的舊紀錄：存進書號與未閱讀，不多出一本', async () => {
    const store = STORES[1]
    const readerId = '00000000-0000-4000-8000-000000000001'
    const legacy = localBook(store, { readNowId: readerId, cover: '' })
    delete legacy.platformBookId
    storage[store.key] = { books: [legacy] }
    const readerUrl = `https://readnow.kobo.com/${readerId}`
    const html = koboPage({ status: '狀態 <span class="product-field item-status">未閱讀</span>', slug: '' })
      .replace('>蜜蜂與遠雷</div>', `><a href="${readerUrl}">蜜蜂與遠雷</a></div><a href="${readerUrl}">立即閱讀</a>`)

    const { books } = await extract(store, html)

    expect(books).toHaveLength(1)
    expect(books[0]).toMatchObject({
      id: 'local-1',
      platformBookId: readerId,
      progress: 0,
      readingStatus: 'unread',
      tagIds: ['tag-user-1']
    })
  })

  test('沒有書號的舊紀錄以書名加 coverUrl 對上，不多出一本', async () => {
    const store = STORES[1]
    const legacy = localBook(store, { cover: '', coverUrl: store.cover, authors: [] })
    delete legacy.platformBookId
    storage[store.key] = { books: [legacy] }

    const { books } = await extract(store, koboPage({ status: '已閱讀 67%', slug: '' }))

    expect(books).toHaveLength(1)
    expect(books[0].id).toBe('local-1')
    expect(books[0].cover).toBe(store.cover)
  })

  test('沒有書號、coverUrl 是空字串的舊紀錄以書名對上，不多出一本', async () => {
    // Kobo 的封面是 // 開頭，舊版過濾後存下空字串
    const store = STORES[1]
    const legacy = localBook(store, { cover: '', coverUrl: '', authors: [] })
    delete legacy.platformBookId
    storage[store.key] = { books: [legacy] }

    const { books } = await extract(store, koboPage({ status: '已閱讀 67%', slug: '' }))

    expect(books).toHaveLength(1)
    expect(books[0]).toMatchObject({ id: 'local-1', cover: store.cover, tagIds: ['tag-user-1'] })
  })

  test('本機有書號與封面，這次書號與封面都沒讀到，不多出一本', async () => {
    const store = STORES[1]
    storage[store.key] = { books: [localBook(store)] }
    const html = koboPage({ status: '已閱讀 67%', slug: '' }).replace(/<img[^>]*>/, '')

    const { books } = await extract(store, html)

    expect(books).toHaveLength(1)
    expect(books[0]).toMatchObject({
      id: 'local-1',
      platformBookId: store.platformBookId,
      cover: store.cover,
      tagIds: ['tag-user-1']
    })
  })
})
