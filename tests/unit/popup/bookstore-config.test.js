const { BOOKSTORE_LIST, getStorePlatformId, findStoreForUrl } = require('../../../src/popup/constants/bookstore-config')

describe('bookstore-config', () => {
  test('BOOKSTORE_LIST is a frozen array', () => {
    expect(Array.isArray(BOOKSTORE_LIST)).toBe(true)
    expect(Object.isFrozen(BOOKSTORE_LIST)).toBe(true)
  })

  test('each entry has required fields: id, name, url, enabled', () => {
    BOOKSTORE_LIST.forEach(store => {
      expect(typeof store.id).toBe('string')
      expect(store.id.length).toBeGreaterThan(0)
      expect(typeof store.name).toBe('string')
      expect(store.name.length).toBeGreaterThan(0)
      expect(typeof store.url).toBe('string')
      expect(store.url).toMatch(/^https?:\/\//)
      expect(typeof store.enabled).toBe('boolean')
    })
  })

  test('contains Readmoo entry with correct URL', () => {
    const readmoo = BOOKSTORE_LIST.find(s => s.id === 'readmoo')
    expect(readmoo).toBeDefined()
    expect(readmoo.name).toBe('Readmoo')
    expect(readmoo.url).toBe('https://read.readmoo.com/#/library')
    expect(readmoo.enabled).toBe(true)
  })

  test('no duplicate ids', () => {
    const ids = BOOKSTORE_LIST.map(s => s.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  test('日本站是 kobo 的地區入口，不是新書城', () => {
    const koboJp = BOOKSTORE_LIST.find(s => s.id === 'kobo-jp')
    expect(koboJp).toMatchObject({
      name: 'Kobo（日本）',
      url: 'https://www.kobo.com/jp/ja/library/books',
      platformId: 'kobo',
      enabled: true
    })
  })

  test('getStorePlatformId：沒有 platformId 的項目以 id 為準', () => {
    expect(getStorePlatformId({ id: 'readmoo' })).toBe('readmoo')
    expect(getStorePlatformId({ id: 'kobo-jp', platformId: 'kobo' })).toBe('kobo')
  })
})

describe('findStoreForUrl', () => {
  test.each([
    ['日本站書庫頁', 'https://www.kobo.com/jp/ja/library/books', 'kobo-jp'],
    ['日本站商品頁', 'https://www.kobo.com/jp/ja/ebook/some-title', 'kobo-jp'],
    ['日本站首頁（路徑結尾沒有斜線）', 'https://www.kobo.com/jp/ja', 'kobo-jp'],
    ['日本站首頁帶查詢參數', 'https://www.kobo.com/jp/ja?utm=1', 'kobo-jp'],
    ['台灣站書庫頁', 'https://www.kobo.com/tw/zh/library/books', 'kobo'],
    ['其他地區', 'https://www.kobo.com/us/en/library/books', 'kobo'],
    ['沒有地區路徑', 'https://www.kobo.com/', 'kobo'],
    ['地區路徑只是前綴相同', 'https://www.kobo.com/jp/jazz', 'kobo'],
    ['地區路徑出現在查詢參數', 'https://www.kobo.com/tw/zh?from=/jp/ja/', 'kobo'],
    ['地區路徑不在開頭', 'https://www.kobo.com/tw/zh/jp/ja/', 'kobo']
  ])('Kobo %s', (_label, url, expectedId) => {
    expect(findStoreForUrl('kobo', url).id).toBe(expectedId)
  })

  test('單一地區的書城回傳該書城', () => {
    expect(findStoreForUrl('readmoo', 'https://read.readmoo.com/#/library').id).toBe('readmoo')
  })

  test('不屬於任何書城時回傳 null', () => {
    expect(findStoreForUrl(null, 'https://www.google.com/jp/ja/')).toBeNull()
    expect(findStoreForUrl('unknown', 'https://www.google.com/')).toBeNull()
  })

  test('略過停用的項目', () => {
    const stores = [
      { id: 'kobo-old', platformId: 'kobo', enabled: false },
      { id: 'kobo', enabled: true },
      { id: 'kobo-jp', platformId: 'kobo', regionPath: '/jp/ja/', enabled: false }
    ]
    expect(findStoreForUrl('kobo', 'https://www.kobo.com/jp/ja/', stores).id).toBe('kobo')
    expect(findStoreForUrl('kobo', 'https://www.kobo.com/', stores.slice(0, 1))).toBeNull()
  })
})
