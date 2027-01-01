/**
 * Bookstore configuration — SSOT for all supported bookstores.
 *
 * Adding a new bookstore requires only appending an entry here;
 * popup.js and ui-factory read this list at runtime.
 *
 * 同一家書城有多個地區站時，每個地區站是一個入口（項目）：
 * - platformId：所屬書城的 id；省略時以 id 為準。擷取與儲存只認書城 id，不認入口 id
 * - regionPath：該地區站的網址路徑開頭；省略時是這家書城的預設入口
 */

const BOOKSTORE_LIST = Object.freeze([
  {
    id: 'readmoo',
    name: 'Readmoo',
    url: 'https://read.readmoo.com/#/library',
    enabled: true
  },
  {
    id: 'books-com-tw',
    name: '博客來',
    url: 'https://viewer-ebook.books.com.tw/viewer/index.html?readlist=all',
    enabled: true
  },
  {
    id: 'kobo',
    name: 'Kobo',
    url: 'https://www.kobo.com/tw/zh/library/books',
    enabled: true
  },
  {
    id: 'kobo-jp',
    platformId: 'kobo',
    regionPath: '/jp/ja/',
    name: 'Kobo（日本）',
    url: 'https://www.kobo.com/jp/ja/library/books',
    enabled: true
  }
])

/**
 * @param {Object} store - BOOKSTORE_LIST 項目
 * @returns {string} 所屬書城的 id
 */
function getStorePlatformId (store) {
  return store.platformId || store.id
}

/**
 * 找出分頁對應的入口：先比對地區路徑，都不符時用這家書城第一個啟用的入口。
 *
 * @param {string|null} platformId - 分頁所屬書城的 id
 * @param {string} href - 分頁網址（platformId 由它判定而來，必為可解析的網址）
 * @param {Object[]} [stores] - 入口清單
 * @returns {Object|null} 對應的入口；這家書城沒有啟用的入口時為 null
 */
function findStoreForUrl (platformId, href, stores = BOOKSTORE_LIST) {
  const candidates = stores.filter(store => store.enabled && getStorePlatformId(store) === platformId)
  if (candidates.length === 0) return null

  // 補上結尾斜線，地區首頁（/jp/ja）才比得到
  const path = `${new URL(href).pathname}/`
  return candidates.find(store => store.regionPath && path.startsWith(store.regionPath)) || candidates[0]
}

module.exports = { BOOKSTORE_LIST, getStorePlatformId, findStoreForUrl }
