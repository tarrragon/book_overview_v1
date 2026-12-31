/**
 * 總覽頁的選取模式：平時點封面或書名打開詳情，按「選取」後才能勾選
 */
const fs = require('fs')
const path = require('path')
const { JSDOM } = require('jsdom')

const root = path.resolve(__dirname, '../../..')
const html = fs.readFileSync(path.join(root, 'src/overview/overview.html'), 'utf8')
  .replace(/<script[\s\S]*?<\/script>/g, '')
  // createInput 用的是 Jest 環境的 document，不能附到這裡另建的 JSDOM，搜尋框先放好
  .replace('class="ov-search"></div>', 'class="ov-search"><input type="search" id="searchBox"></div>')
const css = fs.readFileSync(path.join(root, 'src/overview/overview.css'), 'utf8')

const BOOKS = [
  { id: 'b1', title: '挪威的森林', authors: ['村上春樹'], progress: 40, tagIds: [], cover: 'https://example.com/a.jpg' },
  { id: 'b2', title: '雪國', authors: ['川端康成'], progress: 0, tagIds: [] }
]

describe('總覽頁的選取模式', () => {
  let dom
  let doc
  let controller

  const $ = (selector) => doc.querySelector(selector)
  const byId = (id) => doc.getElementById(id)
  const mode = () => doc.body.dataset.selectionMode
  const card = (id) => $(`#bookGrid .book-card[data-book-id="${id}"]`)
  const row = (id) => $(`#tableBody .row-checkbox[data-book-id="${id}"]`).closest('tr')
  const targets = {
    grid: {
      cover: (id) => card(id).querySelector('.book-card-cover'),
      title: (id) => card(id).querySelector('.book-title-btn'),
      checked: (id) => card(id).querySelector('.card-checkbox').checked
    },
    table: {
      cover: (id) => row(id).querySelector('.book-cover-cell'),
      title: (id) => row(id).querySelector('.book-title-btn'),
      checked: (id) => row(id).querySelector('.row-checkbox').checked
    }
  }
  const panelOpen = () => Boolean(controller.detailPanel && controller.detailPanel.isOpen())
  const esc = (target = doc.activeElement || doc.body) => {
    target.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  }
  const enter = () => byId('enterSelectionBtn').click()
  const exit = () => byId('exitSelectionBtn').click()

  beforeEach(() => {
    dom = new JSDOM(html, { url: 'https://localhost/' })
    doc = dom.window.document
    global.document = doc
    global.window = dom.window
    global.chrome = undefined
    jest.resetModules()
    const TagStorageAdapter = require('src/storage/adapters/tag-storage-adapter')
    jest.spyOn(TagStorageAdapter, 'getBookNotes').mockResolvedValue({})
    jest.spyOn(TagStorageAdapter, 'getBookSeries').mockResolvedValue([])
    const { OverviewPageController } = require('src/overview/overview-page-controller')
    controller = new OverviewPageController(null, doc)
    controller.viewMode = 'grid'
    controller._applyViewMode()
    controller._updateBooksData(BOOKS.map(b => ({ ...b })))
    controller.updateDisplay()
  })

  afterEach(() => dom.window.close())

  test('一開始是一般模式：只有「選取」，沒有已選本數、選取全部與完成', () => {
    expect(mode()).toBe('off')
    expect(byId('enterSelectionBtn').hidden).toBe(false)
    expect(byId('enterSelectionBtn').textContent).toBe('選取')
    expect(byId('selectionCount').hidden).toBe(true)
    expect(byId('selectAllBtn').hidden).toBe(true)
    expect(byId('exitSelectionBtn').hidden).toBe(true)
  })

  test('勾選框與勾選欄只在選取模式顯示（CSS）', () => {
    expect(css).toMatch(/\.card-checkbox\s*\{[^}]*display:\s*none/)
    expect(css).toMatch(/body\[data-selection-mode="on"\] \.card-checkbox\s*\{[^}]*display:\s*block/)
    expect(css).toMatch(/body:not\(\[data-selection-mode="on"\]\) #booksTable \.select-col\s*\{[^}]*display:\s*none/)
    expect(css).not.toMatch(/data-selection=/)
  })

  describe.each(['grid', 'table'])('%s 檢視', (view) => {
    const t = targets[view]
    beforeEach(() => controller.setViewMode(view))

    test.each(['cover', 'title'])('一般模式點 %s 打開詳情、不改變選取', (part) => {
      t[part]('b1').click()
      expect(panelOpen()).toBe(true)
      expect(controller.selectedBookIds.size).toBe(0)
      expect(t.title('b1').hasAttribute('aria-pressed')).toBe(false)
    })

    test('一般模式點封面開的面板，關閉後焦點回到書名', () => {
      t.cover('b1').click()
      controller.detailPanel.requestClose()
      expect(doc.activeElement).toBe(t.title('b1'))
    })

    test.each(['cover', 'title'])('選取模式點 %s 切換選取、不開詳情', (part) => {
      enter()
      expect(t.title('b1').getAttribute('aria-pressed')).toBe('false')
      t[part]('b1').click()
      expect(t.checked('b1')).toBe(true)
      expect(controller.selectedBookIds.has('b1')).toBe(true)
      expect(t.title('b1').getAttribute('aria-pressed')).toBe('true')
      expect(byId('selectionCount').textContent).toBe('已選 1 本')
      t[part]('b1').click()
      expect(t.checked('b1')).toBe(false)
      expect(t.title('b1').getAttribute('aria-pressed')).toBe('false')
      expect(panelOpen()).toBe(false)
    })

    test('選取全部讓書名反映已選', () => {
      enter()
      byId('selectAllBtn').click()
      expect(t.title('b1').getAttribute('aria-pressed')).toBe('true')
      expect(t.title('b2').getAttribute('aria-pressed')).toBe('true')
    })

    test('離開後清空選取與勾選，匯出是全部', () => {
      enter()
      t.cover('b1').click()
      expect(controller._getBooksForExport()).toHaveLength(1)
      exit()
      expect(mode()).toBe('off')
      expect(controller.selectedBookIds.size).toBe(0)
      expect(t.checked('b1')).toBe(false)
      expect(t.title('b1').hasAttribute('aria-pressed')).toBe(false)
      expect(controller._getBooksForExport()).toHaveLength(2)
      expect(doc.querySelectorAll('.is-selected, .row-selected')).toHaveLength(0)
    })
  })

  test('進入時焦點到「完成」，工具列顯示已選 0 本；離開時焦點回到「選取」', () => {
    enter()
    expect(mode()).toBe('on')
    expect(doc.activeElement).toBe(byId('exitSelectionBtn'))
    expect(byId('selectionCount').hidden).toBe(false)
    expect(byId('selectionCount').textContent).toBe('已選 0 本')
    expect(byId('selectAllBtn').hidden).toBe(false)
    expect(byId('enterSelectionBtn').hidden).toBe(true)
    exit()
    expect(doc.activeElement).toBe(byId('enterSelectionBtn'))
    expect(byId('selectionCount').hidden).toBe(true)
  })

  test('Esc 離開選取模式；一般模式下按 Esc 不搶焦點', () => {
    enter()
    esc()
    expect(mode()).toBe('off')
    expect(doc.activeElement).toBe(byId('enterSelectionBtn'))
    byId('searchBox').focus()
    esc()
    expect(doc.activeElement).toBe(byId('searchBox'))
  })

  test('詳情面板開著時，Esc 只關面板', () => {
    enter()
    controller.openBookDetail(controller.filteredBooks[0])
    esc()
    expect(panelOpen()).toBe(false)
    expect(mode()).toBe('on')
    esc()
    expect(mode()).toBe('off')
  })

  // createDialog 在對話框元素上處理 Esc、當場把遮罩藏起來；這裡用頁面上的對話框模擬同樣的順序
  test('對話框開著時，Esc 只關對話框、不離開模式', () => {
    enter()
    const overlay = byId('importModeOverlay')
    overlay.style.display = 'flex'
    byId('importModeModal').addEventListener('keydown', () => { overlay.style.display = 'none' })
    esc(byId('importModeCancelBtn'))
    expect(overlay.style.display).toBe('none')
    expect(mode()).toBe('on')
    esc(doc.body)
    expect(mode()).toBe('off')
  })

  test('切換檢視、搜尋、篩選、排序都維持模式與選取', () => {
    enter()
    targets.grid.cover('b1').click()
    controller.setViewMode('table')
    expect(targets.table.checked('b1')).toBe(true)
    expect(targets.table.title('b1').getAttribute('aria-pressed')).toBe('true')
    controller.handleSearchInput('雪國')
    controller.handleSearchInput('')
    controller.setStatusFilter(null)
    byId('sortDirection').value = 'desc'
    byId('sortDirection').dispatchEvent(new dom.window.Event('change'))
    controller.setViewMode('grid')
    expect(mode()).toBe('on')
    expect([...controller.selectedBookIds]).toEqual(['b1'])
    expect(targets.grid.title('b1').getAttribute('aria-pressed')).toBe('true')
    expect(targets.grid.checked('b1')).toBe(true)
  })

  test('跨搜尋選的書，匯出與複製取全部已選，順序照目前的排序', () => {
    enter()
    targets.grid.cover('b1').click()
    controller.handleSearchInput('雪國')
    targets.grid.cover('b2').click()
    const ids = (books) => books.map((b) => b.id)
    const sorted = (direction) => {
      byId('sortDirection').value = direction
      byId('sortDirection').dispatchEvent(new dom.window.Event('change'))
      return [ids(controller._getBooksForExport()), ids(controller.bookExporter.getFilteredBooks())]
    }
    const asc = [...BOOKS].sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase())).map((b) => b.id)
    expect(sorted('asc')).toEqual([asc, asc])
    const desc = [...asc].reverse()
    expect(sorted('desc')).toEqual([desc, desc])
  })

  test('沒有選取時匯出與複製取篩選結果', () => {
    controller.handleSearchInput('雪國')
    expect(controller._getBooksForExport().map((b) => b.id)).toEqual(['b2'])
    expect(controller.bookExporter.getFilteredBooks().map((b) => b.id)).toEqual(['b2'])
  })

  const typeSearch = (text) => {
    const box = byId('searchBox')
    box.focus()
    box.value = text
    controller.handleSearchInput(text)
    return box
  }
  const pressEsc = (target, init = {}) => {
    const event = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init })
    target.dispatchEvent(event)
    return event
  }

  test('搜尋框有字時按 Esc 清字並重新篩選；框是空的才離開模式', () => {
    enter()
    targets.grid.cover('b1').click()
    const box = typeSearch('雪')
    expect(byId('displayedBooks').textContent).toBe('1')
    const event = pressEsc(box)
    expect(event.defaultPrevented).toBe(true)
    expect(box.value).toBe('')
    expect(byId('displayedBooks').textContent).toBe('2')
    expect(mode()).toBe('on')
    expect([...controller.selectedBookIds]).toEqual(['b1'])
    pressEsc(box)
    expect(mode()).toBe('off')
  })

  test('一般模式下，搜尋框有字時按 Esc 一樣清字', () => {
    const box = typeSearch('雪')
    pressEsc(box)
    expect(box.value).toBe('')
    expect(byId('displayedBooks').textContent).toBe('2')
    expect(doc.activeElement).toBe(box)
  })

  test('輸入法選字中或對話框開著時，Esc 不清搜尋字', () => {
    const box = typeSearch('雪')
    pressEsc(box, { isComposing: true })
    byId('importModeOverlay').style.display = 'flex'
    pressEsc(box)
    expect(box.value).toBe('雪')
    expect(byId('displayedBooks').textContent).toBe('1')
  })

  test('書目換掉後，不存在的書不再算進已選本數', () => {
    enter()
    byId('selectAllBtn').click()
    controller.handleBooksUpdate({ books: [{ ...BOOKS[1] }] })
    expect([...controller.selectedBookIds]).toEqual(['b2'])
    expect(byId('selectionCount').textContent).toBe('已選 1 本')
    expect(targets.grid.checked('b2')).toBe(true)
    expect(targets.grid.title('b2').getAttribute('aria-pressed')).toBe('true')
  })

  test('輸入法選字中按 Esc 不離開模式', () => {
    enter()
    doc.body.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true, cancelable: true }))
    expect(mode()).toBe('on')
  })

  test('書庫變空時離開模式，「選取」停用', () => {
    enter()
    targets.grid.cover('b1').click()
    controller._updateBooksData([])
    controller.updateDisplay()
    expect(mode()).toBe('off')
    expect(controller.selectedBookIds.size).toBe(0)
    expect(byId('enterSelectionBtn').disabled).toBe(true)
    expect(doc.activeElement).toBe(byId('searchBox'))
  })

  // jsdom 不算版面；限制移回外層時，inline-block 的按鈕算一行而不收起
  test('封面書名的兩行限制放在書名按鈕上', () => {
    expect(css).toMatch(/\.book-card-title \.book-title-btn\s*\{[^}]*-webkit-line-clamp:\s*2/)
    expect(css).not.toMatch(/\.book-card-title\s*\{[^}]*line-clamp/)
  })
})
