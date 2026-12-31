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

  describe('正在看的書的標示', () => {
    const other = { id: 'b2', title: '海邊的卡夫卡', authors: ['村上春樹'], progress: 0, tagIds: [] }
    const marked = () => [...doc.querySelectorAll('.is-detail-open')]
    const scrim = () => doc.querySelector('.detail-scrim')
    const clickOutsidePanel = () => doc.querySelector('.detail-overlay')
      .dispatchEvent(new doc.defaultView.MouseEvent('mousedown', { bubbles: true }))

    afterEach(() => jest.restoreAllMocks())

    function render (viewMode, books = [book, other]) {
      controller.viewMode = viewMode
      controller.currentBooks = [book, other]
      controller.filteredBooks = books
      controller.updateDisplay()
    }

    function item (viewMode, id) {
      const root = viewMode === 'grid' ? '#bookGrid' : '#tableBody'
      const button = doc.querySelector(`${root} .book-title-btn[data-book-id="${id}"]`)
      return { button, node: button.closest(viewMode === 'grid' ? '.book-card' : 'tr') }
    }

    describe.each(['grid', 'table'])('%s 檢視', (viewMode) => {
      beforeEach(() => render(viewMode))

      test('打開時標示那一本，換書移到新的那本，關閉時清掉', () => {
        item(viewMode, 'b1').button.click()
        expect(marked()).toEqual([item(viewMode, 'b1').node])
        expect(scrim().hidden).toBe(false)
        item(viewMode, 'b2').button.click()
        expect(marked()).toEqual([item(viewMode, 'b2').node])
        controller.detailPanel.requestClose()
        expect(marked()).toEqual([])
        expect(scrim().hidden).toBe(true)
      })

      test('面板開著時重新渲染會重新標示；書被篩掉時清掉', () => {
        item(viewMode, 'b1').button.click()
        render(viewMode)
        expect(marked()).toEqual([item(viewMode, 'b1').node])
        render(viewMode, [other])
        expect(marked()).toEqual([])
        render(viewMode)
        expect(marked()).toEqual([item(viewMode, 'b1').node])
      })

      test('點面板容器（正在看的書在它之下）關閉面板', () => {
        item(viewMode, 'b1').button.click()
        clickOutsidePanel()
        expect(controller.detailPanel.isOpen()).toBe(false)
        expect(marked()).toEqual([])
      })
    })

    test('有沒存的筆記時點面板外先詢問，標示保留', async () => {
      render('grid')
      item('grid', 'b1').button.click()
      await new Promise((resolve) => setTimeout(resolve, 0))
      const input = doc.querySelector('.detail-notes-input')
      input.value = '還沒存'
      input.dispatchEvent(new doc.defaultView.Event('input'))
      clickOutsidePanel()
      expect(doc.querySelector('.detail-confirm').hidden).toBe(false)
      expect(controller.detailPanel.isOpen()).toBe(true)
      expect(marked()).toEqual([item('grid', 'b1').node])
    })

    // 只驗接線：矩形是假的，實際位置由 computeRevealOffsets 的測試與瀏覽器確認
    test('書目區的左移在打開時套上，書被篩掉或關閉時清掉', () => {
      const body = doc.createElement('div')
      body.className = 'ov-body'
      doc.body.appendChild(body)
      body.appendChild(doc.getElementById('bookGrid'))
      jest.spyOn(doc.documentElement, 'clientWidth', 'get').mockReturnValue(1000)
      jest.spyOn(doc.documentElement, 'clientHeight', 'get').mockReturnValue(800)
      jest.spyOn(doc.defaultView.HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(480)
      jest.spyOn(doc.defaultView.Element.prototype, 'getBoundingClientRect')
        .mockReturnValue({ left: 600, right: 750, top: 100, bottom: 300 })
      render('grid')

      item('grid', 'b1').button.click()
      expect(body.style.left).toBe('-254px')
      render('grid', [other])
      expect(body.style.left).toBe('')
      render('grid')
      expect(body.style.left).toBe('-254px')
      controller.detailPanel.requestClose()
      expect(body.style.left).toBe('')
    })
  })
})
