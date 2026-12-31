/**
 * KoboAdapter - SSR 分頁提取 單元測試
 *
 * 測試覆蓋率目標：
 * 1. _extractTotalCount - 從篩選器文字解析總筆數
 * 2. _buildPageUrl - 建構分頁 URL
 * 3. _fetchPageHtml - 透過 chrome.runtime.sendMessage 取 HTML
 * 4. _parseHtmlToBooks - DOMParser 解析 HTML 並提取書目
 * 5. extractAllBooks - 分頁迴圈（多頁整合、停止條件）
 *
 * Ticket: 1.6.0-W3-001.2
 */

describe('KoboAdapter - SSR 分頁', () => {
  let createKoboAdapter
  let adapter

  beforeEach(() => {
    jest.resetModules()

    // Mock chrome.runtime.sendMessage
    global.chrome = {
      runtime: {
        sendMessage: jest.fn()
      }
    }

    createKoboAdapter = require('src/content/adapters/kobo-adapter')
    adapter = createKoboAdapter()
  })

  afterEach(() => {
    delete global.chrome
    jest.clearAllMocks()
  })

  // 建立含書目的 HTML 片段
  const createBookHtml = (books) => {
    const bookItems = books.map(book => `
      <li class="item-wrapper book">
        <div class="item-detail">
          <div class="item-info main-meta">
            <div class="title product-field">
              <h2><a href="/tw/zh/ebook/${book.slug}">${book.title}</a></h2>
            </div>
            <div class="authors product-field">
              <span class="contributor-name">${book.author}</span>
            </div>
            <div class="genre product-field">${book.genre || '小說與文學'}</div>
          </div>
          <div class="item-bar">
            <div class="item-status-field">${book.status || '未閱讀'}</div>
          </div>
          <div class="date-field">2024/1/15</div>
        </div>
      </li>
    `).join('')

    return `<html><body>
      <nav class="library-filters">
        <span class="filter-chip">所有項目 (${books.length})</span>
      </nav>
      <section class="library-content book-list">
        <ul>${bookItems}</ul>
      </section>
    </body></html>`
  }

  describe('_extractTotalCount', () => {
    it('應從篩選器 "(N)" 文字解析總筆數', () => {
      // 設定 DOM：模擬篩選器含「所有項目 (120)」
      document.body.innerHTML = `
        <nav class="library-filters">
          <span class="filter-chip">所有項目 (120)</span>
        </nav>
      `

      const total = adapter._extractTotalCount()
      expect(total).toBe(120)
    })

    it('應在找不到篩選器時回傳 0', () => {
      document.body.innerHTML = '<div></div>'

      const total = adapter._extractTotalCount()
      expect(total).toBe(0)
    })

    it('應正確解析三位數以上的數字', () => {
      document.body.innerHTML = `
        <nav class="library-filters">
          <span class="filter-chip">所有項目 (1523)</span>
        </nav>
      `

      const total = adapter._extractTotalCount()
      expect(total).toBe(1523)
    })

    it('應忽略非數字的篩選器文字', () => {
      document.body.innerHTML = `
        <nav class="library-filters">
          <span class="filter-chip">所有項目</span>
        </nav>
      `

      const total = adapter._extractTotalCount()
      expect(total).toBe(0)
    })
  })

  describe('_buildPageUrl', () => {
    it('應建構含 pageSize=60 和 pageNumber 的 URL', () => {
      const url = adapter._buildPageUrl(2)
      expect(url).toContain('pageSize=60')
      expect(url).toContain('pageNumber=2')
    })

    it('應包含 Kobo 書庫基底 URL', () => {
      const url = adapter._buildPageUrl(3)
      expect(url).toContain('kobo.com')
      expect(url).toContain('/library/books')
    })

    it('pageNumber=1 時也應正常產生 URL', () => {
      const url = adapter._buildPageUrl(1)
      expect(url).toContain('pageNumber=1')
    })
  })

  describe('_fetchPageHtml', () => {
    it('應透過 chrome.runtime.sendMessage 取得 HTML', async () => {
      const mockHtml = '<html><body>page content</body></html>'
      global.chrome.runtime.sendMessage.mockResolvedValue({
        success: true,
        html: mockHtml,
        status: 200
      })

      const html = await adapter._fetchPageHtml('https://www.kobo.com/tw/zh/library/books?pageSize=60&pageNumber=2')

      expect(global.chrome.runtime.sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'CONTENT.FETCH.PAGE_HTML',
          url: 'https://www.kobo.com/tw/zh/library/books?pageSize=60&pageNumber=2'
        })
      )
      expect(html).toBe(mockHtml)
    })

    it('應在 sendMessage 回傳 success:false 時拋出錯誤', async () => {
      global.chrome.runtime.sendMessage.mockResolvedValue({
        success: false,
        error: 'Fetch failed: 403'
      })

      await expect(
        adapter._fetchPageHtml('https://www.kobo.com/tw/zh/library/books?pageSize=60&pageNumber=2')
      ).rejects.toThrow()
    })
  })

  describe('_parseHtmlToBooks', () => {
    it('應解析 HTML 字串並提取書目資料', () => {
      const html = createBookHtml([
        { slug: 'book-1', title: '測試書名', author: '測試作者' }
      ])

      const books = adapter._parseHtmlToBooks(html)

      expect(books).toHaveLength(1)
      expect(books[0].title).toBe('測試書名')
      expect(books[0].authors).toEqual(['測試作者'])
      expect(books[0]).not.toHaveProperty('author')
      expect(books[0]).not.toHaveProperty('coverUrl')
      expect(books[0]).not.toHaveProperty('readStatus')
      expect(books[0].cover).toBe('')
      expect(books[0].progress).toBe(0)
      expect(books[0].bookId).toBe('book-1')
    })

    it.each([
      ['已閱讀 45%', 45],
      ['120%', 100],
      ['99.6%', 99],
      ['未閱讀', 0],
      ['未読', 0],
      ['unread', 0],
      ['已完成', 100],
      ['已讀完', 100],
      ['完成', 100],
      ['読了', 100],
      ['Finished', 100]
    ])('翻頁取得的書狀態「%s」的進度為 %d', (status, progress) => {
      const html = createBookHtml([{ slug: 'b', title: 'T', author: 'A', status }])
      expect(adapter._parseHtmlToBooks(html)[0].progress).toBe(progress)
    })

    it.each(['未完成', '閱讀中', 'Not Finished'])('認不得的狀態「%s」不輸出 progress', (status) => {
      const html = createBookHtml([{ slug: 'b', title: 'T', author: 'A', status }])
      expect(adapter._parseHtmlToBooks(html)[0]).not.toHaveProperty('progress')
    })

    it('翻頁取得的書雙斜線封面補 https:', () => {
      const html = '<li class="item-wrapper book"><img class="cover-image book-image" src="//cdn.kobo.com/a.jpg"></li>'
      const [book] = adapter._parseHtmlToBooks(html)
      expect(book.cover).toBe('https://cdn.kobo.com/a.jpg')
      expect(book.authors).toEqual([])
    })

    it('應正確解析多本書', () => {
      const html = createBookHtml([
        { slug: 'book-1', title: '書名 A', author: '作者 A' },
        { slug: 'book-2', title: '書名 B', author: '作者 B' },
        { slug: 'book-3', title: '書名 C', author: '作者 C' }
      ])

      const books = adapter._parseHtmlToBooks(html)
      expect(books).toHaveLength(3)
    })

    it('應在空 HTML 時回傳空陣列', () => {
      const books = adapter._parseHtmlToBooks('<html><body></body></html>')
      expect(books).toHaveLength(0)
    })
  })

  describe('extractAllBooks - 分頁迴圈', () => {
    beforeEach(() => {
      // 讓 checkPageReady 直接 resolve
      adapter.checkPageReady = jest.fn().mockResolvedValue(true)
    })

    it('不超過 60 本時應僅解析當前頁面（不呼叫 sendMessage）', async () => {
      // 當前頁面有 10 本書
      document.body.innerHTML = createBookHtml(
        Array.from({ length: 10 }, (_, i) => ({
          slug: `book-${i}`, title: `Book ${i}`, author: `Author ${i}`
        }))
      )

      const books = await adapter.extractAllBooks()

      expect(books).toHaveLength(10)
      expect(global.chrome.runtime.sendMessage).not.toHaveBeenCalled()
    })

    it('超過 60 本時應 fetch 後續頁面並彙整', async () => {
      // 第一頁：60 本（篩選器顯示總共 80 本）
      const page1Books = Array.from({ length: 60 }, (_, i) => ({
        slug: `book-${i}`, title: `Book ${i}`, author: `Author ${i}`
      }))
      document.body.innerHTML = `
        <nav class="library-filters">
          <span class="filter-chip">所有項目 (80)</span>
        </nav>
        <section class="library-content book-list">
          <ul>${page1Books.map(b => `
            <li class="item-wrapper book">
              <div class="item-detail">
                <div class="item-info main-meta">
                  <div class="title product-field"><h2><a href="/tw/zh/ebook/${b.slug}">${b.title}</a></h2></div>
                  <span class="contributor-name">${b.author}</span>
                  <div class="genre product-field">小說</div>
                </div>
                <div class="item-bar"><div class="item-status-field">未閱讀</div></div>
                <div class="date-field">2024/1/15</div>
              </div>
            </li>
          `).join('')}</ul>
        </section>
      `

      const page1Html = createBookHtml(page1Books)

      // 第二頁：20 本
      const page2Html = createBookHtml(
        Array.from({ length: 20 }, (_, i) => ({
          slug: `book-${60 + i}`, title: `Book ${60 + i}`, author: `Author ${60 + i}`
        }))
      )

      global.chrome.runtime.sendMessage.mockImplementation(async ({ url }) => ({
        success: true,
        html: url.includes('pageNumber=1') ? page1Html : page2Html,
        status: 200
      }))

      const books = await adapter.extractAllBooks()

      expect(books).toHaveLength(80)
      expect(global.chrome.runtime.sendMessage).toHaveBeenCalledTimes(2)
    })

    it('fetch 失敗時應停止分頁並回傳已取得的書籍', async () => {
      // 第一頁 60 本，篩選器顯示 120 本
      const page1Books = Array.from({ length: 60 }, (_, i) => ({
        slug: `book-${i}`, title: `Book ${i}`, author: `Author ${i}`
      }))
      document.body.innerHTML = `
        <nav class="library-filters">
          <span class="filter-chip">所有項目 (120)</span>
        </nav>
        <section class="library-content book-list">
          <ul>${page1Books.map(b => `
            <li class="item-wrapper book">
              <div class="item-detail">
                <div class="item-info main-meta">
                  <div class="title product-field"><h2><a href="/tw/zh/ebook/${b.slug}">${b.title}</a></h2></div>
                  <span class="contributor-name">${b.author}</span>
                  <div class="genre product-field">小說</div>
                </div>
                <div class="item-bar"><div class="item-status-field">未閱讀</div></div>
                <div class="date-field">2024/1/15</div>
              </div>
            </li>
          `).join('')}</ul>
        </section>
      `

      // fetch 第二頁失敗
      global.chrome.runtime.sendMessage.mockResolvedValue({
        success: false,
        error: 'Network error'
      })

      const books = await adapter.extractAllBooks()

      // 應回傳第一頁的 60 本
      expect(books.length).toBeGreaterThanOrEqual(60)
      expect(books.length).toBeLessThan(120)
    })

    it('應遵守 MAX_PAGES 硬上限防止無限迴圈', async () => {
      // 篩選器顯示極大數字
      document.body.innerHTML = `
        <nav class="library-filters">
          <span class="filter-chip">所有項目 (999999)</span>
        </nav>
        <section class="library-content book-list">
          <ul><li class="item-wrapper book">
            <div class="item-detail">
              <div class="item-info main-meta">
                <div class="title product-field"><h2><a href="/tw/zh/ebook/test">Test</a></h2></div>
                <span class="contributor-name">Author</span>
                <div class="genre product-field">小說</div>
              </div>
              <div class="item-bar"><div class="item-status-field">未閱讀</div></div>
              <div class="date-field">2024/1/15</div>
            </div>
          </li></ul>
        </section>
      `

      // 每頁都回傳 60 本（永遠不停止）
      const pageHtml = createBookHtml(
        Array.from({ length: 60 }, (_, i) => ({
          slug: `book-${i}`, title: `Book ${i}`, author: `Author ${i}`
        }))
      )

      global.chrome.runtime.sendMessage.mockResolvedValue({
        success: true,
        html: pageHtml,
        status: 200
      })

      await adapter.extractAllBooks()

      // sendMessage 呼叫次數應不超過 MAX_PAGES（100）
      expect(global.chrome.runtime.sendMessage.mock.calls.length).toBeLessThanOrEqual(100)
    })
  })

  describe('extractAllBooks - 畫面只有部分的書', () => {
    // 實際書庫頁的書目形狀：書名可能連到閱讀器，狀態欄含「狀態」標籤
    const readerId = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
    const item = (i, { status = '未閱讀', toReader = false, noId = false } = {}) => {
      const readNow = `https://readnow.kobo.com/${readerId(i)}`
      const href = toReader ? readNow : `https://www.kobo.com/tw/zh/ebook/slug-${i}`
      const title = noId ? `虛構書 ${i}` : `<a href="${href}">虛構書 ${i}</a>`
      return `<li class="item-wrapper book">
        <div class="title product-field"><h2>${title}</h2></div>
        ${noId ? '' : `<a class="readnow" href="${readNow}">立即閱讀</a>`}
        <span class="item-status-field">狀態 <span class="product-field item-status">${status}</span></span>
      </li>`
    }
    const range = (from, to) => Array.from({ length: to - from }, (_, k) => from + k)
    const page = (indexes, total) => `
      <span class="filter-chip">所有項目 (${total})</span>
      <section class="library-content book-list"><ul>${indexes.map(i => item(i)).join('')}</ul></section>`
    const respond = (pages) => {
      global.chrome.runtime.sendMessage.mockImplementation(async ({ url }) => {
        const html = pages[Number(new URL(url).searchParams.get('pageNumber')) - 1]
        return html === undefined ? { success: false, error: 'x' } : { success: true, html }
      })
    }
    const calls = () => global.chrome.runtime.sendMessage.mock.calls.map(([message]) => message.url)
    const ids = (books) => books.map(book => book.readNowId)

    beforeEach(() => {
      adapter.checkPageReady = jest.fn().mockResolvedValue(true)
    })

    it('畫面 24 本、總數 40：抓第 1 頁後回傳 40 本不重複', async () => {
      document.body.innerHTML = page(range(0, 24), 40)
      respond([page(range(0, 40), 40)])

      const books = await adapter.extractAllBooks()

      expect(ids(books)).toEqual(range(0, 40).map(readerId))
      expect(calls()).toHaveLength(1)
      expect(calls()[0]).toContain('pageSize=60&pageNumber=1')
      expect(adapter.getStats()).toEqual({ totalExtracted: 40, successCount: 40, failCount: 0 })
    })

    it('總數 100：抓 2 頁', async () => {
      document.body.innerHTML = page(range(0, 24), 100)
      respond([page(range(0, 60), 100), page(range(60, 100), 100)])

      const books = await adapter.extractAllBooks()

      expect(new Set(ids(books)).size).toBe(100)
      expect(books).toHaveLength(100)
      expect(calls()).toHaveLength(2)
    })

    it('畫面是 60 本的第 1 頁時，第 1 頁全是畫面上的書仍繼續抓下一頁', async () => {
      document.body.innerHTML = page(range(0, 60), 80)
      respond([page(range(0, 60), 80), page(range(60, 80), 80)])

      expect(await adapter.extractAllBooks()).toHaveLength(80)
    })

    it('第 1 頁抓取失敗：回傳畫面上的書', async () => {
      document.body.innerHTML = page(range(0, 24), 40)
      respond([])

      expect(await adapter.extractAllBooks()).toHaveLength(24)
    })

    it('第 2 頁抓取失敗：回傳已取得的書', async () => {
      document.body.innerHTML = page(range(0, 24), 100)
      respond([page(range(0, 60), 100)])

      expect(await adapter.extractAllBooks()).toHaveLength(60)
    })

    it('超出範圍重給同一頁：停止且不重複', async () => {
      document.body.innerHTML = page(range(0, 24), 200)
      const same = page(range(0, 40), 200)
      respond([same, same, same, same])

      const books = await adapter.extractAllBooks()

      expect(books).toHaveLength(40)
      expect(calls()).toHaveLength(2)
      expect(adapter.getStats()).toEqual({ totalExtracted: 40, successCount: 40, failCount: 0 })
    })

    it('畫面上已有全部的書：不發請求', async () => {
      document.body.innerHTML = page(range(0, 24), 24)

      expect(await adapter.extractAllBooks()).toHaveLength(24)
      expect(calls()).toHaveLength(0)
    })

    it('沒有任何 ID 的書不被去掉', async () => {
      document.body.innerHTML = page([], 2)
      respond([`<ul>${item(1, { noId: true })}${item(1, { noId: true })}</ul>`])

      expect(await adapter.extractAllBooks()).toHaveLength(2)
    })

    it.each([
      ['未閱讀', 0],
      ['已閱讀 45%', 45],
      ['已閱讀 0%', 0],
      ['完成', 100]
    ])('實際頁面的狀態「%s」進度為 %d', (status, progress) => {
      const [book] = adapter._parseHtmlToBooks(`<ul>${item(1, { status })}</ul>`)
      expect(book.progress).toBe(progress)
    })

    it('沒有 .item-status 時，整欄文字去掉「狀態」標籤後比對', () => {
      const html = '<li class="item-wrapper book"><span class="item-status-field">狀態 未閱讀</span></li>'
      expect(adapter._parseHtmlToBooks(html)[0].progress).toBe(0)
    })

    it('書名連到閱讀器時，書號用閱讀器 ID', () => {
      const [book] = adapter._parseHtmlToBooks(`<ul>${item(1, { toReader: true })}</ul>`)
      expect(book.bookId).toBe(readerId(1))
      expect(book.readNowId).toBe(readerId(1))
    })

    it('書名連到書籍頁時，書號用 slug', () => {
      const [book] = adapter._parseHtmlToBooks(`<ul>${item(1)}</ul>`)
      expect(book.bookId).toBe('slug-1')
    })
  })
})
