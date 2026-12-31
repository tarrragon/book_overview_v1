/**
 * 書的詳情面板的入口：封面檢視與表格檢視的書名
 *
 * 契約：docs/spec/user-experience/book-detail-panel-states.md〈入口〉
 * 一般模式點封面或書名開面板；選取模式點封面切換選取
 */
const { JSDOM } = require('jsdom')

describe('詳情面板的入口', () => {
  let controller
  let doc

  beforeEach(() => {
    const dom = new JSDOM(`<!DOCTYPE html><html><body>
      <ul id="bookGrid"></ul>
      <table><tbody id="tableBody"></tbody></table>
    </body></html>`)
    doc = dom.window.document
    global.document = doc
    global.window = dom.window
    jest.resetModules()
    const TagStorageAdapter = require('src/storage/adapters/tag-storage-adapter')
    jest.spyOn(TagStorageAdapter, 'getBookNotes').mockResolvedValue({})
    jest.spyOn(TagStorageAdapter, 'getBookSeries').mockResolvedValue([])
    const { OverviewPageController } = require('src/overview/overview-page-controller')
    controller = new OverviewPageController(null, doc)
  })

  const book = { id: 'b1', title: '挪威的森林', authors: ['村上春樹'], progress: 40, tagIds: [] }

  test('表格檢視：點書名開面板，書名不變', () => {
    const row = controller.createBookRow(book)
    const titleBtn = row.querySelector('.book-title-cell button')
    expect(titleBtn.textContent).toBe('挪威的森林')
    titleBtn.click()
    expect(controller.detailPanel.isOpen()).toBe(true)
    expect(doc.querySelector('.detail-title').textContent).toBe('挪威的森林')
  })

  test('封面檢視：選取模式點封面切換選取、不開面板；一般模式點書名開面板', () => {
    controller.viewMode = 'grid'
    controller._renderBookGrid([book])
    const card = doc.querySelector('.book-card')
    controller.enterSelectionMode()
    card.querySelector('.book-card-cover').click()
    expect(controller.selectedBookIds.has('b1')).toBe(true)
    expect(controller.detailPanel).toBeUndefined()
    controller.exitSelectionMode()
    card.querySelector('.book-card-title button').click()
    expect(controller.detailPanel.isOpen()).toBe(true)
  })
})
