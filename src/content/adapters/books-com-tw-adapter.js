/**
 * @fileoverview Books.com.tw Adapter - 博客來電子書平台適配器
 * @version v1.0.0
 * @since 2026-06-26
 *
 * 負責功能：
 * - 博客來電子書書庫頁（viewer-ebook.books.com.tw）的書籍資料提取
 * - DOM 解析（書名 / 作者 / 封面 / 閱讀進度）
 * - 分頁載入（「看更多」按鈕點擊迴圈，非 infinite scroll）
 * - 安全性過濾（javascript: / data: URL 攔截、HTML 標籤移除）
 *
 * 設計考量：
 * - 繼承 PlatformAdapterInterface，實作 17 個抽象方法（Liskov 替換）
 * - v1.5.0 走純 DOM 解析路徑；API 攔截（page script 跨 world）留待後續版本
 * - hostname 採邊界比對，避免 evilbooks.com.tw 誤判為 books.com.tw
 *
 * 處理流程：
 * 1. extractAllBooks 優先透過 ReadList API 取得完整書目（含分頁）
 * 2. API 失敗時降級為 DOM 解析 fallback：
 *    a. checkPageReady → 等待 .bookshelf__main 容器出現
 *    b. 解析當前頁面 .bookshelf__book 元素
 *    c. 迴圈點擊「看更多」載入後續分頁直到按鈕隱藏
 * 3. sanitizeData 過濾每筆書籍資料
 *
 * 資料來源勘查：docs/bookstores/books-com-tw.md
 */

const PlatformAdapterInterface = require('../platform/platform-adapter-interface')
const { isLibraryPageUrl } = require('src/content/platform/library-page-rules')
const { Logger } = require('src/core/logging/Logger')
const { MessageDictionary } = require('src/core/messages/MessageDictionary')

/**
 * 博客來適配器專屬訊息字典（W1-107 module-specific local dict 模式）
 *
 * Business context: 與 readmoo-adapter 相同，將提取層訊息與 GlobalMessages
 * 解耦，避免跨模組詞彙污染共用字典。
 */
const booksComTwAdapterMessages = new MessageDictionary({
  BOOKS_COM_TW_INIT: '博客來適配器初始化完成',
  BOOKS_COM_TW_EXTRACT_START: '開始提取博客來書庫，初始書籍數：{count}',
  BOOKS_COM_TW_EXTRACT_DONE: '博客來書庫提取完成，成功 {success} / 失敗 {fail}',
  BOOKS_COM_TW_BOOK_PARSE_FAILED: '單一書籍解析失敗：{reason}',
  BOOKS_COM_TW_LOAD_MORE_FAILED: '分頁載入點擊失敗：{reason}',
  BOOKS_COM_TW_API_FETCH_FAILED: 'ReadList API 擷取失敗，改用 DOM 解析：{reason}'
})

/**
 * 博客來書城識別碼
 */
const PLATFORM_NAME = 'books-com-tw'

/**
 * 博客來書庫頁 URL
 */
const LIBRARY_URL = 'https://viewer-ebook.books.com.tw/viewer/index.html?readlist=all'

/**
 * 博客來書庫頁有效域名（邊界比對用）
 */
const VALID_HOSTNAME = 'books.com.tw'

/**
 * DOM 選擇器配置（對齊 docs/bookstores/books-com-tw.md 勘查結果）
 */
const SELECTORS = {
  bookContainer: '.bookshelf__main',
  bookItem: '.bookshelf__book',
  bookTitle: '.book__description__title',
  bookTitleSimple: '.book__title',
  bookAuthor: '.book__description__author',
  bookCover: '.book__cover img',
  bookProgress: '.book__progress > div',
  loadMoreButton: '.bookshelf__load-more button',
  loadMoreContainer: '.bookshelf__load-more'
}

/**
 * 作者欄位前綴（全形與半形冒號皆需處理）
 */
const AUTHOR_PREFIX_PATTERN = /^作者[：:]/

/**
 * 作者欄位分隔符
 */
const AUTHOR_SEPARATOR = '、'

/**
 * 安全 URL 協定白名單
 */
const SAFE_URL_PROTOCOLS = ['https:', 'http:']

/**
 * ReadList API 端點與請求參數配置（對齊 docs/bookstores/books-com-tw.md）
 */
const READ_LIST_API_ENDPOINT = '//appapi-ebook.books.com.tw/V1.7/CMSAPIApp/ReadList'
const READ_LIST_PAGE_SIZE = 40
const READ_LIST_SORT_ORDER = 'ReadTimeDesc'
const READ_LIST_DEFAULT_LAST_UPDATED_TIME = '1900-01-01T00:00:00+08:00'
const READ_LIST_MAX_PAGES = 100

/**
 * 博客來電子書平台適配器
 *
 * @extends PlatformAdapterInterface
 */
class BooksComTwAdapter extends PlatformAdapterInterface {
  /**
   * @param {Object} [options] - 適配器選項（預留擴充）
   */
  constructor (options = {}) {
    super()
    this.platformName = PLATFORM_NAME
    this.options = options
    this.logger = new Logger('BooksComTwAdapter', 'INFO', booksComTwAdapterMessages)
    this._stats = this._createEmptyStats()
    this.logger.info('BOOKS_COM_TW_INIT')
  }

  /**
   * 建立初始統計物件
   * @returns {{ totalExtracted: number, successCount: number, failCount: number }}
   * @private
   */
  _createEmptyStats () {
    return { totalExtracted: 0, successCount: 0, failCount: 0 }
  }

  // ==================
  // 平台識別方法
  // ==================

  getPlatformName () {
    return PLATFORM_NAME
  }

  getLibraryUrl () {
    return LIBRARY_URL
  }

  requiresLogin () {
    return true
  }

  getLoginCheckSelector () {
    return SELECTORS.bookContainer
  }

  // ==================
  // 頁面檢測方法
  // ==================

  /**
   * 檢查域名是否為博客來
   * @param {string} [url] - 待檢查 URL
   * @returns {boolean}
   */
  isValidDomain (url) {
    const target = typeof url === 'string' ? url : this._currentUrl()
    let hostname
    try {
      hostname = new URL(target).hostname.toLowerCase()
    } catch (error) {
      // 設計性靜默：無法解析的 URL（空字串 / 'not-a-url'）即非有效博客來域名
      return false
    }
    return hostname === VALID_HOSTNAME || hostname.endsWith(`.${VALID_HOSTNAME}`)
  }

  /**
   * 判斷頁面類型
   * @param {string} [url] - 待判斷 URL
   * @returns {Promise<string>} 'library' 或 'unknown'
   */
  async getPageType (url) {
    const target = typeof url === 'string' ? url : this._currentUrl()
    // 書庫規則的單一來源在 library-page-rules（popup 也讀同一份）
    return isLibraryPageUrl('books-com-tw', target) ? 'library' : 'unknown'
  }

  /**
   * 判斷頁面是否可提取
   * @param {string} [url] - 待判斷 URL
   * @returns {Promise<boolean>}
   */
  async isExtractablePage (url) {
    return (await this.getPageType(url)) === 'library'
  }

  /**
   * 等待書庫容器出現
   * @returns {Promise<boolean>}
   */
  async checkPageReady () {
    await this.waitForBookElements()
    return this.findBookContainer() !== null
  }

  // ==================
  // 元素查找方法
  // ==================

  findBookContainer () {
    if (typeof document === 'undefined') {
      return null
    }
    return document.querySelector(SELECTORS.bookContainer)
  }

  getBookElements () {
    if (typeof document === 'undefined') {
      return []
    }
    return Array.from(document.querySelectorAll(SELECTORS.bookItem))
  }

  getBookCount () {
    return this.getBookElements().length
  }

  // ==================
  // 資料提取方法
  // ==================

  /**
   * 解析單一書籍元素
   * @param {Element} element - .bookshelf__book 元素
   * @returns {Object} 書籍資料物件
   */
  parseBookElement (element) {
    const cover = this._extractCoverUrl(element)
    return {
      bookId: this._extractBookIdFromCoverUrl(cover),
      title: this._extractText(element, SELECTORS.bookTitle),
      authors: this._splitAuthors(this._extractAuthor(element)),
      cover,
      ...this._progressField(this._extractProgress(element)),
      source: PLATFORM_NAME
    }
  }

  /**
   * 從書籍元素提取完整資料（含安全性過濾）
   * @param {Element} element - 書籍 DOM 元素
   * @returns {Object} 清理後書籍資料
   */
  extractBookData (element) {
    return this.sanitizeData(this.parseBookElement(element))
  }

  /**
   * 提取所有書籍：優先透過 ReadList API，失敗時降級為 DOM 解析
   * @returns {Promise<Array<Object>>} 書籍資料陣列
   */
  async extractAllBooks () {
    try {
      const apiBooks = await this._fetchBooksFromApi()
      this._recordApiExtractionStats(apiBooks.length)
      return apiBooks
    } catch (error) {
      this.logger.warn('BOOKS_COM_TW_API_FETCH_FAILED', { reason: error.message })
    }

    return this._extractAllBooksFromDom()
  }

  /**
   * 記錄 API 路徑提取統計
   * @param {number} count - 成功提取書籍數
   * @private
   */
  _recordApiExtractionStats (count) {
    this._stats.totalExtracted = count
    this._stats.successCount = count
    this._stats.failCount = 0
    this.logger.info('BOOKS_COM_TW_EXTRACT_DONE', { success: count, fail: 0 })
  }

  /**
   * DOM 解析路徑：分頁載入 + 逐一解析 .bookshelf__book 元素
   * @returns {Promise<Array<Object>>} 書籍資料陣列
   * @private
   */
  async _extractAllBooksFromDom () {
    await this.checkPageReady()
    this.logger.info('BOOKS_COM_TW_EXTRACT_START', { count: this.getBookCount() })

    await this._loadAllPages()

    const books = []
    for (const element of this.getBookElements()) {
      this._stats.totalExtracted += 1
      try {
        books.push(this.extractBookData(element))
        this._stats.successCount += 1
      } catch (error) {
        this._stats.failCount += 1
        this.logger.warn('BOOKS_COM_TW_BOOK_PARSE_FAILED', { reason: error.message })
      }
    }

    this.logger.info('BOOKS_COM_TW_EXTRACT_DONE', {
      success: this._stats.successCount,
      fail: this._stats.failCount
    })
    return books
  }

  /**
   * 透過 ReadList API 循環取得全部書目（offset 分頁）
   * @returns {Promise<Array<Object>>} 已對應 BookSchemaV2 的書籍資料陣列
   * @private
   */
  async _fetchBooksFromApi () {
    const records = []
    let offset = 0
    let totalRecords = Infinity
    let pageCount = 0

    while (offset < totalRecords && pageCount < READ_LIST_MAX_PAGES) {
      const payload = await this._requestReadListPage(offset)
      records.push(...payload.records)
      totalRecords = payload.total_records

      if (payload.records.length === 0) {
        break
      }

      offset = payload.current_offset + READ_LIST_PAGE_SIZE
      pageCount += 1
    }

    return records.map(record => this._mapApiRecordToBookData(record))
  }

  /**
   * 呼叫 ReadList API 取得單頁資料
   * @param {number} offset - 分頁起始位置
   * @returns {Promise<{total_records: number, current_offset: number, records: Array<Object>}>}
   * @private
   */
  async _requestReadListPage (offset) {
    const response = await fetch(READ_LIST_API_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        offset,
        page_size: READ_LIST_PAGE_SIZE,
        sort_order: READ_LIST_SORT_ORDER,
        last_updated_time: READ_LIST_DEFAULT_LAST_UPDATED_TIME,
        eplanid: 'all',
        is_buyout: '',
        listname: '["all"]',
        cat: 'all'
      })
    })

    if (!response.ok) {
      throw new Error(`ReadList API 回應狀態碼 ${response.status}`)
    }

    const payload = await response.json()
    if (!Array.isArray(payload.records)) {
      throw new Error('ReadList API 回應缺少 records 陣列')
    }
    return payload
  }

  /**
   * 將 ReadList API 單筆 record 對應為 BookSchemaV2 欄位
   * @param {Object} record - API records[] 單筆項目
   * @returns {Object} 清理後書籍資料
   * @private
   */
  _mapApiRecordToBookData (record) {
    const info = record.item_info || {}
    return this.sanitizeData({
      bookId: info.item || '',
      title: info.c_title || '',
      authors: this._splitAuthors(info.author),
      publisher: info.publisher_name || '',
      publishDate: info.publish_date || '',
      cover: info.efile_cover_url || '',
      ...this._progressField(info.percent),
      lastReadAt: info.last_read_time || '',
      purchaseDate: info.auth_time || '',
      format: info.book_format || '',
      language: info.language || '',
      itemType: info.type || '',
      source: PLATFORM_NAME
    })
  }

  /**
   * 迴圈點擊「看更多」載入後續分頁，直到按鈕隱藏
   * @param {number} [maxClicks=100] - 最大點擊次數（防無限迴圈）
   * @returns {Promise<void>}
   * @private
   */
  async _loadAllPages (maxClicks = 100) {
    let clicks = 0
    while (clicks < maxClicks && this._hasLoadMore()) {
      try {
        this._clickLoadMore()
        await this.waitForRenderSettle()
        clicks += 1
      } catch (error) {
        this.logger.warn('BOOKS_COM_TW_LOAD_MORE_FAILED', { reason: error.message })
        break
      }
    }
  }

  /**
   * 判斷是否仍有「看更多」按鈕可點擊
   * @returns {boolean}
   * @private
   */
  _hasLoadMore () {
    if (typeof document === 'undefined') {
      return false
    }
    const container = document.querySelector(SELECTORS.loadMoreContainer)
    const button = document.querySelector(SELECTORS.loadMoreButton)
    if (!container || !button) {
      return false
    }
    return container.style.display !== 'none'
  }

  /**
   * 點擊「看更多」按鈕
   * @private
   */
  _clickLoadMore () {
    const button = document.querySelector(SELECTORS.loadMoreButton)
    if (button && typeof button.click === 'function') {
      button.click()
    }
  }

  // ==================
  // 工具方法
  // ==================

  /**
   * 清理書籍資料（XSS 防護）
   * @param {Object} data - 待清理資料
   * @returns {Object} 清理後資料
   */
  sanitizeData (data) {
    const sanitized = { ...data }
    if (typeof sanitized.cover === 'string') {
      sanitized.cover = this._sanitizeUrl(sanitized.cover)
    }
    if (typeof sanitized.title === 'string') {
      sanitized.title = this._stripHtml(sanitized.title)
    }
    if (Array.isArray(sanitized.authors)) {
      sanitized.authors = sanitized.authors.map(name => this._stripHtml(name)).filter(Boolean)
    }
    return sanitized
  }

  getStats () {
    return { ...this._stats }
  }

  reset () {
    this._stats = this._createEmptyStats()
  }

  // ==================
  // 私有解析 helper
  // ==================

  /**
   * 從容器取指定選擇器的文字內容
   * @param {Element} element - 容器元素
   * @param {string} selector - 子元素選擇器
   * @returns {string} 去除頭尾空白的文字，找不到回傳空字串
   * @private
   */
  _extractText (element, selector) {
    if (!element || typeof element.querySelector !== 'function') {
      return ''
    }
    const target = element.querySelector(selector)
    return target ? target.textContent.trim() : ''
  }

  /**
   * 提取作者並去除「作者：」前綴
   * @param {Element} element - 書籍元素
   * @returns {string}
   * @private
   */
  _extractAuthor (element) {
    const raw = this._extractText(element, SELECTORS.bookAuthor)
    return raw.replace(AUTHOR_PREFIX_PATTERN, '').trim()
  }

  /**
   * 以頓號切開作者字串；其他符號不切，避免切壞外文姓名
   * @param {string} [text] - 作者字串
   * @returns {string[]}
   * @private
   */
  _splitAuthors (text) {
    if (typeof text !== 'string') {
      return []
    }
    return text.split(AUTHOR_SEPARATOR).map(name => name.trim()).filter(Boolean)
  }

  /**
   * 有讀到進度才輸出 progress；缺少這個鍵代表沒讀到，儲存流程會保留本機值
   * @param {*} value - 讀到的進度
   * @returns {{ progress?: number }}
   * @private
   */
  _progressField (value) {
    if (!Number.isFinite(value)) {
      return {}
    }
    return { progress: Math.min(100, Math.max(0, value)) }
  }

  /**
   * 提取封面 URL
   * @param {Element} element - 書籍元素
   * @returns {string}
   * @private
   */
  _extractCoverUrl (element) {
    if (!element || typeof element.querySelector !== 'function') {
      return ''
    }
    const img = element.querySelector(SELECTORS.bookCover)
    if (!img) {
      return ''
    }
    return img.getAttribute('src') || ''
  }

  /**
   * 從封面 URL 檔名提取 bookId（去除路徑與副檔名，如 G000034891.jpg -> G000034891）
   * @param {string} coverUrl - 封面 URL
   * @returns {string} bookId，無法提取時回傳空字串
   * @private
   */
  _extractBookIdFromCoverUrl (coverUrl) {
    if (typeof coverUrl !== 'string' || coverUrl.trim() === '') {
      return ''
    }
    const withoutQuery = coverUrl.split(/[?#]/)[0]
    const segments = withoutQuery.split('/')
    const filename = segments[segments.length - 1] || ''
    return filename.replace(/\.[^./]+$/, '')
  }

  /**
   * 從進度條 style.width 提取閱讀進度百分比
   * @param {Element} element - 書籍元素
   * @returns {number|undefined} 整數百分比，讀不到回傳 undefined
   * @private
   */
  _extractProgress (element) {
    if (!element || typeof element.querySelector !== 'function') {
      return undefined
    }
    const bar = element.querySelector(SELECTORS.bookProgress)
    if (!bar || !bar.style || !bar.style.width) {
      return undefined
    }
    const value = parseInt(bar.style.width, 10)
    return Number.isNaN(value) ? undefined : value
  }

  /**
   * 過濾不安全 URL 協定（javascript: / data: 等）
   * @param {string} url - 待過濾 URL
   * @returns {string} 安全 URL 或空字串
   * @private
   */
  _sanitizeUrl (url) {
    const trimmed = url.trim().replace(/^\/\//, 'https://')
    if (trimmed === '') {
      return ''
    }
    try {
      const protocol = new URL(trimmed).protocol.toLowerCase()
      return SAFE_URL_PROTOCOLS.includes(protocol) ? trimmed : ''
    } catch (error) {
      // 設計性靜默：無協定的相對路徑非預期封面來源，一律捨棄
      return ''
    }
  }

  /**
   * 移除字串中的 HTML 標籤
   * @param {string} text - 待清理文字
   * @returns {string}
   * @private
   */
  _stripHtml (text) {
    return text.replace(/<[^>]*>/g, '').trim()
  }

  /**
   * 取得當前頁面 URL（測試環境降級為空字串）
   * @returns {string}
   * @private
   */
  _currentUrl () {
    if (typeof window !== 'undefined' && window.location) {
      return window.location.href
    }
    return ''
  }
}

/**
 * 工廠函式：建立博客來適配器實例
 *
 * 與 readmoo-adapter / PlatformRegistry.createAdapter 一致採工廠模式，
 * 由 config.adapterFactory()(options) 呼叫。
 *
 * @param {Object} [options] - 適配器選項
 * @returns {BooksComTwAdapter}
 */
function createBooksComTwAdapter (options) {
  return new BooksComTwAdapter(options)
}

module.exports = createBooksComTwAdapter
module.exports.BooksComTwAdapter = BooksComTwAdapter
