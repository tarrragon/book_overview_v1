const { mergeExtractedBooks } = require('src/data-management/extraction-merge')

const NOW = '2026-11-26T00:00:00.000Z'

function localBook (overrides = {}) {
  return {
    id: 'b1',
    title: '書一',
    cover: 'https://img/1.jpg',
    progress: 20,
    tags: ['readmoo'],
    tagIds: [],
    readingStatus: 'reading',
    isManualStatus: false,
    source: 'readmoo',
    ...overrides
  }
}

function extractedBook (overrides = {}) {
  return {
    id: 'b1',
    title: '書一',
    cover: 'https://img/1.jpg',
    progress: 20,
    tags: ['readmoo'],
    tagIds: [],
    readingStatus: 'reading',
    isManualStatus: false,
    source: 'readmoo',
    extractedAt: '2026-11-26T00:00:00.000Z',
    schemaVersion: '3.0.0',
    ...overrides
  }
}

describe('mergeExtractedBooks', () => {
  test('沒有本機書目時，全部算新增', () => {
    const { books, summary } = mergeExtractedBooks(undefined, [extractedBook()], NOW)
    expect(books).toHaveLength(1)
    expect(summary).toEqual({ added: 1, updated: 0, unchanged: 0, notOnPage: 0 })
  })

  test('頁面欄位都沒變時，保留本機那一筆原物件，不算更新', () => {
    const local = localBook({ tagIds: ['t1'] })
    const { books, summary } = mergeExtractedBooks([local], [extractedBook()], NOW)
    expect(books[0]).toBe(local)
    expect(summary).toEqual({ added: 0, updated: 0, unchanged: 1, notOnPage: 0 })
  })

  test('進度變了：更新進度、重新推導非手動狀態、寫入 updatedAt，保留 tagIds', () => {
    const local = localBook({ tagIds: ['t1'] })
    const { books, summary } = mergeExtractedBooks(
      [local], [extractedBook({ progress: 100, readingStatus: 'finished' })], NOW)
    expect(books[0]).toMatchObject({ id: 'b1', progress: 100, readingStatus: 'finished', tagIds: ['t1'], updatedAt: NOW })
    expect(summary.updated).toBe(1)
  })

  test('手動狀態不被提取結果覆蓋', () => {
    const local = localBook({ readingStatus: 'abandoned', isManualStatus: true })
    const { books } = mergeExtractedBooks(
      [local], [extractedBook({ progress: 60, readingStatus: 'reading' })], NOW)
    expect(books[0]).toMatchObject({ progress: 60, readingStatus: 'abandoned', isManualStatus: true })
  })

  test('tags 取聯集', () => {
    const local = localBook({ tags: ['readmoo', '小說'] })
    const { books } = mergeExtractedBooks([local], [extractedBook({ progress: 30, tags: ['readmoo', '新'] })], NOW)
    expect(books[0].tags).toEqual(['readmoo', '小說', '新'])
  })

  test('頁面這次沒讀到的本機書目保留，計入 notOnPage', () => {
    const other = localBook({ id: 'b2', title: '書二', cover: 'c2' })
    const { books, summary } = mergeExtractedBooks([localBook(), other], [extractedBook()], NOW)
    expect(books.map(b => b.id)).toEqual(['b1', 'b2'])
    expect(summary.notOnPage).toBe(1)
  })

  test('id 每次重新產生的書（沒有書城書號）依書名加封面對上本機那一筆，沿用本機 id', () => {
    const local = localBook({ id: 'uuid-old', tagIds: ['t1'] })
    const { books, summary } = mergeExtractedBooks(
      [local], [extractedBook({ id: 'uuid-new', progress: 40 })], NOW)
    expect(books).toHaveLength(1)
    expect(books[0]).toMatchObject({ id: 'uuid-old', progress: 40, tagIds: ['t1'] })
    expect(summary.updated).toBe(1)
  })

  test('依 platformBookId 對上本機那一筆', () => {
    const local = localBook({ id: 'uuid-old', platformBookId: 'K-9', title: '舊書名' })
    const { books } = mergeExtractedBooks(
      [local], [extractedBook({ id: 'uuid-new', platformBookId: 'K-9', title: '新書名' })], NOW)
    expect(books).toHaveLength(1)
    expect(books[0]).toMatchObject({ id: 'uuid-old', title: '新書名' })
  })

  test('同一次提取裡重複出現的書，第二筆不覆蓋第一筆的合併結果', () => {
    const { books, summary } = mergeExtractedBooks(
      [localBook()], [extractedBook({ progress: 30 }), extractedBook({ progress: 30 })], NOW)
    expect(summary.updated).toBe(1)
    expect(summary.added).toBe(1)
    expect(books).toHaveLength(2)
  })
})

describe('mergeExtractedBooks：舊紀錄只有書名 ID', () => {
  // 早期提取時拿不到閱讀連結與封面，ID 退回 title-<書名>、cover 為空。
  // 現在再提取同一本書會拿到 reader- ID 與封面，三個比對鍵都對不上舊紀錄。
  const oldRecord = () => localBook({
    id: 'title-卡片盒筆記',
    title: '卡片盒筆記',
    cover: '',
    readingStatus: undefined,
    tagIds: ['t1']
  })
  const reExtracted = () => extractedBook({
    id: 'reader-12345',
    title: '卡片盒筆記',
    cover: 'https://cdn.readmoo.com/cover/ab/cd_210x315.jpg',
    progress: 30,
    identifiers: { readerLinkId: '12345', titleBased: '卡片盒筆記', primarySource: 'reader-link' }
  })

  test('用書名 ID 對上舊紀錄：補上封面與狀態，不新增重複的書', () => {
    const { books, summary } = mergeExtractedBooks([oldRecord()], [reExtracted()], NOW)
    expect(books).toHaveLength(1)
    expect(summary).toMatchObject({ added: 0, updated: 1 })
    expect(books[0].id).toBe('title-卡片盒筆記')
    expect(books[0].cover).toBe('https://cdn.readmoo.com/cover/ab/cd_210x315.jpg')
    expect(books[0].readingStatus).toBe('reading')
    expect(books[0].tagIds).toEqual(['t1'])
  })

  test('本機已有穩定 ID 的書，不用書名去比對', () => {
    const local = localBook({ id: 'reader-999', title: '卡片盒筆記', cover: 'https://img/old.jpg' })
    const { books, summary } = mergeExtractedBooks([local], [reExtracted()], NOW)
    expect(summary.added).toBe(1)
    expect(books).toHaveLength(2)
  })
})

describe('mergeExtractedBooks：舊紀錄的封面 ID 與書名 ID 撞號（實際資料的三種情況）', () => {
  test('舊紀錄的 ID 是 cover-<封面 ID>、封面網址版本參數變了：用 identifiers.coverId 對上', () => {
    const old = localBook({ id: 'cover-f710gcf', title: '極限返航', cover: 'https://cdn.readmoo.com/cover/f7/f710gcf_210x315.jpg?v=1' })
    const now = extractedBook({
      id: 'reader-10371090',
      title: '極限返航',
      cover: 'https://cdn.readmoo.com/cover/f7/f710gcf_210x315.jpg?v=2',
      identifiers: { readerLinkId: '10371090', coverId: 'f710gcf', titleBased: '極限返航' }
    })
    const { books, summary } = mergeExtractedBooks([old], [now], NOW)
    expect(books).toHaveLength(1)
    expect(summary).toMatchObject({ added: 0, updated: 1 })
    expect(books[0].id).toBe('cover-f710gcf')
    expect(books[0].cover).toContain('v=2')
  })

  test('兩本書的書名 ID 撞號（十月堂舊書事１、２）：各自對上書名相同的那一筆，不新增', () => {
    const old1 = localBook({ id: 'title-十月堂舊書事', title: '十月堂舊書事１', cover: '' })
    const old2 = localBook({ id: 'title-十月堂舊書事', title: '十月堂舊書事２', cover: '' })
    const ids = (n) => ({ readerLinkId: String(n), titleBased: '十月堂舊書事' })
    const now2 = extractedBook({ id: 'reader-2', title: '十月堂舊書事２', cover: 'https://img/2.jpg', identifiers: ids(2) })
    const now1 = extractedBook({ id: 'reader-1', title: '十月堂舊書事１', cover: 'https://img/1.jpg', identifiers: ids(1) })
    const { books, summary } = mergeExtractedBooks([old1, old2], [now2, now1], NOW)
    expect(summary).toMatchObject({ added: 0, updated: 2, notOnPage: 0 })
    expect(books.find(b => b.title === '十月堂舊書事１').cover).toBe('https://img/1.jpg')
    expect(books.find(b => b.title === '十月堂舊書事２').cover).toBe('https://img/2.jpg')
  })

  test('頁面上已經沒有的舊書（克蘇魯神話辭典）照樣保留，計入 notOnPage', () => {
    const old = localBook({ id: 'title-克蘇魯神話辭典', title: '克蘇魯神話辭典', cover: '' })
    const other = extractedBook({ id: 'reader-9', title: '別本書', identifiers: { titleBased: '別本書' } })
    const { books, summary } = mergeExtractedBooks([old], [other], NOW)
    expect(books).toHaveLength(2)
    expect(summary).toMatchObject({ added: 1, notOnPage: 1 })
  })
})

describe('作者、出版社、譯者這次沒讀到時', () => {
  const credits = { authors: ['甲'], publisher: '社', translators: ['乙'] }
  const empty = { authors: [], publisher: '', translators: [] }

  test('保留本機值，且算沒有變化', () => {
    const local = localBook(credits)
    const { books, summary } = mergeExtractedBooks([local], [extractedBook(empty)], NOW)
    expect(books[0]).toBe(local)
    expect(summary.unchanged).toBe(1)
  })

  test('其他欄位有更新時仍保留本機值', () => {
    const { books } = mergeExtractedBooks(
      [localBook(credits)], [extractedBook({ ...empty, progress: 30 })], NOW)
    expect(books[0]).toMatchObject({ ...credits, progress: 30 })
  })

  test('本機原本沒有這些欄位時，空值不算變化', () => {
    const { summary } = mergeExtractedBooks([localBook()], [extractedBook(empty)], NOW)
    expect(summary.unchanged).toBe(1)
  })

  test('這次有讀到時寫入', () => {
    const { books, summary } = mergeExtractedBooks([localBook()], [extractedBook(credits)], NOW)
    expect(books[0]).toMatchObject(credits)
    expect(summary.updated).toBe(1)
  })
})

const REAL_COVER = 'https://cdn.readmoo.com/cover/ab/cd_210x315.jpg'
const PLACEHOLDER_COVER = 'https://read.readmoo.com/images/openbook.png'

function coverFields (url, coverId) {
  return { cover: url, coverInfo: { url }, identifiers: { coverId, readerLinkId: '1' } }
}

describe('重新提取的識別碼逐鍵合併', () => {
  const local = () => localBook({ identifiers: { isbn: '978', readerLinkId: '1', coverId: 'old' } })

  test('本機獨有的 isbn 保留，有值的鍵更新', () => {
    const { books, summary } = mergeExtractedBooks(
      [local()], [extractedBook({ identifiers: { readerLinkId: '2', coverId: 'new' } })], NOW)
    expect(books[0].identifiers).toEqual({ isbn: '978', readerLinkId: '2', coverId: 'new' })
    expect(summary.updated).toBe(1)
  })

  test.each([[''], [null], [undefined]])('擷取的鍵為 %p 時保留本機值，算沒有變化', (empty) => {
    const book = local()
    const identifiers = { isbn: empty, readerLinkId: '1', coverId: 'old', privacyBookId: '' }
    const { books, summary } = mergeExtractedBooks([book], [extractedBook({ identifiers })], NOW)
    expect(books[0]).toBe(book)
    expect(summary.unchanged).toBe(1)
  })

  test('只差 isbn 時算沒有變化', () => {
    const book = local()
    const { books, summary } = mergeExtractedBooks(
      [book], [extractedBook({ identifiers: { readerLinkId: '1', coverId: 'old' } })], NOW)
    expect(books[0]).toBe(book)
    expect(summary.unchanged).toBe(1)
  })
})

describe('重新提取時封面沒讀到', () => {
  const local = () => localBook(coverFields(REAL_COVER, 'cd'))

  test.each([
    ['佔位圖', coverFields(PLACEHOLDER_COVER, 'openbook')],
    ['空封面', coverFields('', '')]
  ])('%s：cover、coverInfo、coverId 保留本機，算沒有變化', (_, fields) => {
    const book = local()
    const { books, summary } = mergeExtractedBooks([book], [extractedBook(fields)], NOW)
    expect(books[0]).toBe(book)
    expect(summary).toMatchObject({ updated: 0, unchanged: 1 })
  })

  test('同時進度有變：進度更新而封面保留', () => {
    const { books, summary } = mergeExtractedBooks(
      [local()], [extractedBook({ ...coverFields(PLACEHOLDER_COVER, 'openbook'), progress: 30 })], NOW)
    expect(books[0]).toMatchObject({ ...coverFields(REAL_COVER, 'cd'), progress: 30 })
    expect(summary.updated).toBe(1)
  })

  test('本機沒有 coverInfo 與 coverId 時，不寫入佔位圖的值', () => {
    const book = localBook({ cover: REAL_COVER, identifiers: { isbn: '978' } })
    const { books } = mergeExtractedBooks(
      [book], [extractedBook({ ...coverFields(PLACEHOLDER_COVER, 'openbook'), progress: 30 })], NOW)
    expect(books[0].cover).toBe(REAL_COVER)
    expect(books[0]).not.toHaveProperty('coverInfo')
    expect(books[0].identifiers).toEqual({ isbn: '978', readerLinkId: '1' })
  })

  test('本機是佔位圖、這次是正常封面時更新', () => {
    const { books, summary } = mergeExtractedBooks(
      [localBook(coverFields(PLACEHOLDER_COVER, 'openbook'))], [extractedBook(coverFields(REAL_COVER, 'cd'))], NOW)
    expect(books[0]).toMatchObject(coverFields(REAL_COVER, 'cd'))
    expect(summary.updated).toBe(1)
  })

  test('兩邊都是正常封面且不同時照樣更新', () => {
    const next = 'https://cdn.readmoo.com/cover/ef/gh_210x315.jpg'
    const { books, summary } = mergeExtractedBooks([local()], [extractedBook(coverFields(next, 'gh'))], NOW)
    expect(books[0]).toMatchObject(coverFields(next, 'gh'))
    expect(summary.updated).toBe(1)
  })
})

describe('有無變化的比較不受物件鍵順序影響', () => {
  // chrome.storage.local 讀回的物件依鍵名排序
  const stored = () => localBook({ coverInfo: { domain: 'd', filename: 'f', url: 'u' } })

  test('內容相同、鍵順序不同：算沒有變化並保留原物件', () => {
    const local = stored()
    const { books, summary } = mergeExtractedBooks(
      [local], [extractedBook({ coverInfo: { url: 'u', filename: 'f', domain: 'd' } })], NOW)
    expect(books[0]).toBe(local)
    expect(summary).toMatchObject({ updated: 0, unchanged: 1 })
  })

  test.each([
    ['值不同', { url: 'u2', filename: 'f', domain: 'd' }],
    ['少一個鍵', { url: 'u', filename: 'f' }],
    ['多一個鍵', { url: 'u', filename: 'f', domain: 'd', size: 1 }]
  ])('內容%s時仍算更新', (_, coverInfo) => {
    const { summary } = mergeExtractedBooks([stored()], [extractedBook({ coverInfo })], NOW)
    expect(summary.updated).toBe(1)
  })

  test('陣列順序不同仍算更新', () => {
    const { summary } = mergeExtractedBooks(
      [localBook({ authors: ['甲', '乙'] })], [extractedBook({ authors: ['乙', '甲'] })], NOW)
    expect(summary.updated).toBe(1)
  })
})

describe('換成新的正常封面時 coverId 跟著走', () => {
  test('新封面推不出 coverId（null）時，不留舊封面的 coverId', () => {
    const next = 'https://cdn.readmoo.com/other/new.jpg'
    const { books } = mergeExtractedBooks(
      [localBook(coverFields(REAL_COVER, 'cd'))], [extractedBook(coverFields(next, null))], NOW)
    expect(books[0].cover).toBe(next)
    expect(books[0].identifiers.coverId).toBeNull()
  })
})

describe('沒讀到的進度與狀態（undefined）', () => {
  const unread = { progress: undefined, readingStatus: undefined }

  test('保留本機的進度與狀態，且不算有更新', () => {
    const local = localBook({ progress: 67 })
    const { books, summary } = mergeExtractedBooks([local], [extractedBook(unread)], NOW)
    expect(books[0]).toBe(local)
    expect(summary).toMatchObject({ updated: 0, unchanged: 1 })
  })

  test('其他欄位有變化時，進度與狀態仍保留本機', () => {
    const local = localBook({ progress: 67 })
    const { books } = mergeExtractedBooks([local], [extractedBook({ ...unread, title: '書一改版' })], NOW)
    expect(books[0]).toMatchObject({ title: '書一改版', progress: 67, readingStatus: 'reading' })
  })

  test('新增的書補 0、unread', () => {
    const { books } = mergeExtractedBooks([], [extractedBook(unread)], NOW)
    expect(books[0]).toMatchObject({ progress: 0, readingStatus: 'unread' })
  })
})

describe('只比書名的後備（博客來、Kobo）', () => {
  const local = (overrides) => localBook({ id: 'l1', cover: '', source: 'kobo', ...overrides })
  const extracted = (overrides) => extractedBook({ id: 'e1', source: 'kobo', ...overrides })
  const added = (locals, books) => mergeExtractedBooks(locals, books, NOW).summary.added

  test.each([
    ['本機沒有封面、這次有', {}, {}],
    ['本機有封面、這次沒有', { cover: 'https://img/1.jpg' }, { cover: '' }],
    ['只有一邊有書號', { platformBookId: 'p1' }, { cover: '' }]
  ])('%s：對上本機那一筆', (_label, localFields, extractedFields) => {
    const { books, summary } = mergeExtractedBooks([local(localFields)], [extracted(extractedFields)], NOW)
    expect(summary.added).toBe(0)
    expect(books).toHaveLength(1)
    expect(books[0].id).toBe('l1')
  })

  test('本機同書名兩筆時照舊新增', () => {
    expect(added([local(), local({ id: 'l2' })], [extracted()])).toBe(1)
  })

  test('這次擷取同書名兩本時照舊新增', () => {
    expect(added([local()], [extracted(), extracted({ id: 'e2' })])).toBe(2)
  })

  test('兩邊書號不同時照舊新增', () => {
    expect(added([local({ platformBookId: 'p1' })], [extracted({ platformBookId: 'p2' })])).toBe(1)
  })

  test('兩邊都有封面時照舊新增', () => {
    expect(added([local({ cover: 'https://img/old.jpg' })], [extracted()])).toBe(1)
  })

  test('本機只有 coverUrl 也算有封面', () => {
    expect(added([local({ coverUrl: 'https://img/old.jpg' })], [extracted()])).toBe(1)
  })

  test('Readmoo 不走這條', () => {
    expect(added([local({ source: 'readmoo' })], [extracted({ source: 'readmoo' })])).toBe(1)
  })
})

describe('佔位封面判定', () => {
  test.each([
    [PLACEHOLDER_COVER, true],
    ['/images/undefined', true],
    ['https://x/images/default.png', true],
    [REAL_COVER, false],
    ['https://cdn.readmoo.com/cover/f7/f710gcf_210x315.jpg?v=1', false]
  ])('%s -> %p', (url, expected) => {
    const { isPlaceholderCover } = require('src/utils/placeholder-cover')
    expect(isPlaceholderCover(url)).toBe(expected)
  })
})

describe('Kobo 閱讀器 ID 比對', () => {
  const kobo = { source: 'kobo', tags: ['kobo'] }
  const local = (overrides) => localBook({ ...kobo, id: 'local-1', tagIds: ['t1'], readNowId: 'r-1', ...overrides })
  const extracted = (overrides) => extractedBook({ ...kobo, id: 'new-1', readNowId: 'r-1', ...overrides })

  test.each([
    ['本機只有 readNowId', {}, { platformBookId: 'r-1' }],
    ['本機書號是 slug、這次是閱讀器 ID', { platformBookId: 'slug-1' }, { platformBookId: 'r-1' }],
    ['本機書號是閱讀器 ID、這次是 slug', { platformBookId: 'r-1' }, { platformBookId: 'slug-1' }]
  ])('%s：不多出一本，id 與標籤保留', (_, localFields, readFields) => {
    // 封面不同，「書名加封面」對不上
    const { books } = mergeExtractedBooks(
      [local(localFields)], [extracted({ ...readFields, cover: 'https://img/2.jpg' })], NOW)

    expect(books).toHaveLength(1)
    expect(books[0]).toMatchObject({ id: 'local-1', tagIds: ['t1'], platformBookId: readFields.platformBookId })
  })

  test.each([
    ['有封面', 'https://img/1.jpg'],
    ['兩邊都沒有封面', '']
  ])('readNowId 不同的同名書不合併（%s）', (_, cover) => {
    const { books, summary } = mergeExtractedBooks(
      [local({ cover })], [extracted({ readNowId: 'r-2', cover: '' })], NOW)

    expect(books).toHaveLength(2)
    expect(summary.added).toBe(1)
  })

  test('這次沒讀到 readNowId 時保留本機的值', () => {
    const { books } = mergeExtractedBooks(
      [local({ platformBookId: 'slug-1' })], [extracted({ platformBookId: 'slug-1', readNowId: '' })], NOW)

    expect(books[0].readNowId).toBe('r-1')
  })
})
