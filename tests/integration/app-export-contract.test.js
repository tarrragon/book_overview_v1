/**
 * APP 匯出檔 → 擴充功能匯入的契約測試
 *
 * fixture 來源：APP repo 的 test/unit/use_cases/export/extension_contract_fixture_test.dart
 * 用 APP 真正的匯入與 JSON 匯出產生 test/fixtures/interchange/app_export_for_extension.json，
 * 原樣複製到本 repo 的 tests/integration/fixtures/app_export_for_extension.json。
 * APP 的匯出改了時，APP 那邊的測試會失敗並提示重產與複製；不要在本 repo 手改這份檔。
 *
 * 驗證：
 * - 每一本都解析得出來（id / title / cover 型別），不被 _filterValidBooks 濾掉
 * - 自訂標籤依 tagTree 重建成本 repo 的 tag 與 tag category（spec §6），
 *   合併與覆蓋兩種模式寫入後，書上的 tagIds 都對得到 tag、tag 都對得到 category
 * - APP 的 tags.source_type 保留在 _passthrough，實體書與借來的書在書城分組自成一組
 *
 * @jest-environment jsdom
 */

'use strict'

const fs = require('fs')
const path = require('path')

const { ContentParser } = require('src/overview/import/content-parser')
const TagStorageAdapter = require('src/storage/adapters/tag-storage-adapter')
const { mapV1BookToCanonical } = require('src/export/book-interchange-v1-adapter')
const BookDataExporter = require('src/export/book-data-exporter')
const facets = require('src/overview/overview-facets')
const {
  UNCATEGORIZED_CATEGORY_ID
} = require('src/data-management/presets/chinese-classification')

const FIXTURE = fs.readFileSync(
  path.resolve(__dirname, 'fixtures', 'app_export_for_extension.json'),
  'utf8'
)

function parseFixture () {
  return new ContentParser().parse(FIXTURE, 'json')
}

function byId (list) {
  return new Map(list.map(item => [item.id, item]))
}

function sequentialIds () {
  let n = 0
  return {
    nextCategoryId: () => `local-cat-${n++}`,
    nextTagId: () => `local-tag-${n++}`
  }
}

// 書上每個 tagId 換成「分類路徑/標籤名」，確認寫入後的三層 id 彼此對得上
function tagLabelsOf (book, tags, categories) {
  const tagMap = byId(tags)
  const categoryMap = byId(categories)
  return book.tagIds.map(tagId => {
    const tag = tagMap.get(tagId)
    if (!tag) return `<missing tag ${tagId}>`
    const names = []
    let category = categoryMap.get(tag.categoryId)
    if (!category) return `<missing category ${tag.categoryId}>/${tag.name}`
    while (category) {
      names.unshift(category.name)
      category = category.parentId ? categoryMap.get(category.parentId) : null
    }
    return [...names, tag.name].join('/')
  })
}

describe('APP 匯出檔的契約：解析', () => {
  test('每一本都解析得出來', () => {
    const source = JSON.parse(FIXTURE)
    const result = parseFixture()
    expect(result.books.map(b => b.id).sort()).toEqual(source.books.map(b => b.id).sort())
  })
})

describe('APP 匯出檔的契約：自訂標籤依 tagTree 重建', () => {
  test('有子節點的節點成為分類，書用到的節點與葉節點成為標籤', () => {
    const { tags, tagCategories } = parseFixture()
    const categoryNames = tagCategories.map(c => c.name).sort()
    expect(categoryNames).toEqual(['Uncategorized', '送同事', '送禮清單'].sort())
    expect(tags.map(t => t.name).sort()).toEqual(['小說', '年終', '送同事', '還沒用到'].sort())
  })

  test('頂層的標籤放在未分類，子分類的 parentId 指向父分類', () => {
    const { tags, tagCategories } = parseFixture()
    const categories = byId(tagCategories)
    const tagByName = new Map(tags.map(t => [t.name, t]))
    expect(tagByName.get('小說').categoryId).toBe(UNCATEGORIZED_CATEGORY_ID)
    expect(tagByName.get('還沒用到').categoryId).toBe(UNCATEGORIZED_CATEGORY_ID)
    const giftColleague = categories.get(tagByName.get('年終').categoryId)
    expect(giftColleague.name).toBe('送同事')
    expect(categories.get(giftColleague.parentId).name).toBe('送禮清單')
  })

  test('覆蓋模式：書上的標籤都對得到標籤與分類', () => {
    const { books, tags, tagCategories } = parseFixture()
    const book = books.find(b => b.id === 'contract-physical')
    expect(tagLabelsOf(book, tags, tagCategories)).toEqual([
      'Uncategorized/小說',
      '送禮清單/送同事/年終'
    ])
    const readmoo = books.find(b => b.id === 'contract-digital-readmoo')
    expect(tagLabelsOf(readmoo, tags, tagCategories)).toEqual([
      '送禮清單/送同事',
      'Uncategorized/小說'
    ])
  })

  test('合併到空的書庫：標籤沒有掉，分類層級沒有斷', () => {
    const merged = TagStorageAdapter.computeMergeResult(
      { books: [], tags: [], tagCategories: [] },
      parseFixture(),
      sequentialIds()
    )
    const book = merged.books.find(b => b.id === 'contract-physical')
    expect(tagLabelsOf(book, merged.tags, merged.tagCategories)).toEqual([
      'Uncategorized/小說',
      '送禮清單/送同事/年終'
    ])
  })

  test('合併到已有同名分類與標籤的書庫：對到既有的那一個，不重複建立', () => {
    const local = {
      books: [],
      tagCategories: [{ id: 'mine-uncat', name: 'Uncategorized', parentId: null }],
      tags: [{ id: 'mine-novel', name: '小說', categoryId: 'mine-uncat' }]
    }
    const merged = TagStorageAdapter.computeMergeResult(local, parseFixture(), sequentialIds())
    const book = merged.books.find(b => b.id === 'contract-physical')
    expect(book.tagIds[0]).toBe('mine-novel')
    expect(merged.tags.filter(t => t.name === '小說')).toHaveLength(1)
    expect(merged.tagCategories.filter(c => c.name === 'Uncategorized')).toHaveLength(1)
  })
})

describe('APP 匯出檔的契約：書的來源類型', () => {
  test('實體書與借來的書在書城分組自成一組，不算成 Readmoo', () => {
    const books = byId(parseFixture().books)
    expect(facets.getPlatformId(books.get('contract-physical'))).toBe('physical')
    expect(facets.getPlatformLabel('physical')).toBe('實體書')
    expect(facets.getPlatformId(books.get('contract-borrowed'))).toBe('borrowed')
    expect(facets.getPlatformLabel('borrowed')).toBe('借來的書')
    expect(facets.getPlatformId(books.get('contract-digital-readmoo'))).toBe('readmoo')
  })

  test('沒有平台的電子書照舊歸到預設書城', () => {
    const books = byId(parseFixture().books)
    expect(facets.getPlatformId(books.get('contract-digital-no-platform'))).toBe('readmoo')
  })

  test('source_type 匯出回去不遺失', () => {
    const source = byId(JSON.parse(FIXTURE).books)
    for (const book of parseFixture().books) {
      const canonical = mapV1BookToCanonical(book)
      expect(canonical.tags.source_type).toEqual(source.get(book.id).tags.source_type)
    }
  })
})

describe('APP 匯出檔的契約：書的筆記與套書（3.1.0，notes-and-series.md FR-3、FR-4）', () => {
  const source = JSON.parse(FIXTURE)

  test('書的筆記原樣讀出（含清空過的空字串），不放在書上', () => {
    const parsed = parseFixture()
    const expected = source.books.filter(b => b.notes).map(b => [b.id, b.notes])
    expect(parsed.notes).toEqual(expected)
    expect(expected.some(([, n]) => n.text === '')).toBe(true)
    for (const book of parsed.books) expect(book.notes).toBeUndefined()
  })

  test('根層套書讀出：id、名稱、歸屬與筆記照檔案', () => {
    const parsed = parseFixture()
    expect(parsed.series.map(s => s.id)).toEqual(source.series.map(s => s.id))
    expect(parsed.series[0].notes).toEqual(source.series[0].notes)
    expect(parsed.series[0].items).toEqual(source.series[0].items)
  })

  test('匯入再匯出：書的筆記與套書寫回 3.1.0，跟原檔相同', () => {
    const parsed = parseFixture()
    const notesById = Object.fromEntries(parsed.notes)
    const exported = JSON.parse(new BookDataExporter(parsed.books).exportToJSON({
      formatVersion: '3.1.0',
      notesById,
      series: parsed.series
    }))
    expect(exported.formatVersion).toBe('3.1.0')
    const out = byId(exported.books)
    for (const book of source.books) {
      expect(out.get(book.id).notes).toEqual(book.notes)
    }
    expect(exported.series).toEqual(source.series)
  })

  test('書的不認識的頂層欄位照樣寫回（§9）', () => {
    const withExtra = { ...source.books[0], futureField: { kept: true } }
    const [parsedBook] = new ContentParser().parse(JSON.stringify({ ...source, books: [withExtra] }), 'json').books
    expect(mapV1BookToCanonical(parsedBook).futureField).toEqual({ kept: true })
  })

  test('沒有套書時一律寫空陣列', () => {
    const exported = JSON.parse(new BookDataExporter(parseFixture().books).exportToJSON({ formatVersion: '3.1.0' }))
    expect(exported.series).toEqual([])
  })
})
