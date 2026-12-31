/**
 * 書的詳情面板
 *
 * 契約：docs/spec/notes-and-series.md FR-5；
 * 狀態：docs/spec/user-experience/book-detail-panel-states.md（panel.*、notes.*）
 */
const { BookDetailPanel, computeRevealOffsets, toLargeCoverUrl } = require('src/overview/book-detail-panel')
const { editNotes, restoreNotes } = require('src/storage/notes-series-merge')

const T1 = '2026-11-01T00:00:00.000Z'
const T2 = '2026-11-20T00:00:00.000Z'

/** 記憶體裡的 storage，行為照 tag-storage-adapter 的同名函式 */
function createStorage ({ notes = {}, series = [] } = {}) {
  const state = { notes: { ...notes }, series: series.map((s) => ({ ...s })) }
  const storage = {
    state,
    failNext: false,
    getBookNotes: jest.fn(async () => ({ ...state.notes })),
    getBookSeries: jest.fn(async () => state.series.map((s) => ({ ...s }))),
    updateBookNotes: jest.fn(async (id, text) => {
      if (storage.failNext) { storage.failNext = false; throw new Error('write failed') }
      const next = editNotes(state.notes[id] || null, text, T2)
      if (next) state.notes[id] = next
      return state.notes[id] || null
    }),
    restoreBookNotesPrevious: jest.fn(async (id) => {
      const next = restoreNotes(state.notes[id] || null, T2)
      if (next) state.notes[id] = next
      return next
    }),
    updateSeriesNotes: jest.fn(async (seriesId, text) => {
      const s = state.series.find((x) => x.id === seriesId)
      s.notes = { text, updatedAt: T2 }
      return s.notes
    }),
    restoreSeriesNotesPrevious: jest.fn(async () => null)
  }
  return storage
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

const book = { id: 'b1', title: '挪威的森林', cover: 'https://example.com/b1.jpg' }
const display = { title: '挪威的森林', authors: '村上春樹', authorIsMissing: false, source: 'Readmoo', statusLabel: '閱讀中', progress: 40 }

function setup (storageOptions) {
  document.body.innerHTML = '<input id="searchBox"><button id="trigger">挪威的森林</button>'
  const storage = createStorage(storageOptions)
  const onBookNotesChanged = jest.fn()
  const panel = new BookDetailPanel({
    document,
    storage,
    onBookNotesChanged,
    fallbackFocus: () => document.getElementById('searchBox')
  })
  const trigger = document.getElementById('trigger')
  return { panel, storage, onBookNotesChanged, trigger }
}

const q = (selector) => document.querySelector(selector)
const qa = (selector) => [...document.querySelectorAll(selector)]
const buttonByText = (scope, text) => [...scope.querySelectorAll('button')].find((b) => b.textContent === text)

function type (textarea, value) {
  textarea.value = value
  textarea.dispatchEvent(new Event('input'))
}

function pressKey (key) {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
}

describe('書的詳情面板', () => {
  test('panel.loading → panel.ready：標題、書目、筆記預填；沒有修改時儲存與取消停用；焦點在關閉', async () => {
    const { panel, trigger } = setup({ notes: { b1: { text: '原本', updatedAt: T1 } } })
    panel.open(book, display, trigger)
    expect(q('.detail-notes-area').textContent).toBe('讀取中…')
    expect(document.activeElement.textContent).toBe('關閉')
    await flush()
    expect(q('.detail-panel').getAttribute('role')).toBe('dialog')
    expect(q('.detail-title').textContent).toBe('挪威的森林')
    expect(q('.detail-facts').textContent).toContain('村上春樹')
    expect(q('.detail-facts').textContent).toContain('40%')
    const section = q('.detail-notes')
    expect(section.querySelector('textarea').value).toBe('原本')
    expect(buttonByText(section, '儲存').disabled).toBe(true)
    expect(buttonByText(section, '取消').disabled).toBe(true)
    expect(q('.detail-series')).toBeNull()
  })

  test('notes.dirty → 儲存：原文交給 storage，狀態「已儲存」，通知搜尋重讀', async () => {
    const { panel, storage, onBookNotesChanged, trigger } = setup()
    panel.open(book, display, trigger)
    await flush()
    const section = q('.detail-notes')
    type(section.querySelector('textarea'), ' 第一行\n第二行 ')
    expect(buttonByText(section, '儲存').disabled).toBe(false)
    buttonByText(section, '儲存').click()
    await flush()
    expect(storage.updateBookNotes).toHaveBeenCalledWith('b1', ' 第一行\n第二行 ')
    expect(section.querySelector('.detail-status').textContent).toBe('已儲存')
    expect(buttonByText(section, '儲存').disabled).toBe(true)
    expect(onBookNotesChanged).toHaveBeenCalledTimes(1)
  })

  test('notes.saveError：錯誤字、打的字留著；取消回到現值', async () => {
    const { panel, storage, trigger } = setup({ notes: { b1: { text: '原本' } } })
    panel.open(book, display, trigger)
    await flush()
    const section = q('.detail-notes')
    const input = section.querySelector('textarea')
    type(input, '改了')
    storage.failNext = true
    buttonByText(section, '儲存').click()
    await flush()
    expect(section.querySelector('.detail-error').hidden).toBe(false)
    expect(section.querySelector('.detail-error').textContent).toBe('沒有存到，請再試一次')
    expect(input.value).toBe('改了')
    buttonByText(section, '取消').click()
    expect(input.value).toBe('原本')
  })

  test('notes.hasPrevious：前一版與換下時間；有修改時還原停用；還原之後互換', async () => {
    const { panel, trigger } = setup({
      notes: { b1: { text: '檔案的', updatedAt: T2, previous: { text: '本機的', updatedAt: T1, replacedAt: T2 } } }
    })
    panel.open(book, display, trigger)
    await flush()
    const section = q('.detail-notes')
    const input = section.querySelector('textarea')
    expect(section.querySelector('.detail-previous-heading').textContent).toMatch(/^前一版（\d{4}\/\d{2}\/\d{2} \d{2}:\d{2} 換下）$/)
    expect(section.querySelector('.detail-previous-text').textContent).toBe('本機的')
    type(input, '打了字')
    expect(buttonByText(section, '還原這一版').disabled).toBe(true)
    buttonByText(section, '取消').click()
    buttonByText(section, '還原這一版').click()
    await flush()
    expect(input.value).toBe('本機的')
    expect(section.querySelector('.detail-previous-text').textContent).toBe('檔案的')
    expect(section.querySelector('.detail-status').textContent).toContain('已還原前一版')
  })

  test('所屬套書：名稱與集數、套書的筆記，儲存寫到那一套', async () => {
    const { panel, storage, trigger } = setup({
      series: [{ id: 's1', name: '村上春樹選集', notes: { text: '套書的' }, items: [{ bookId: 'b1', volumeNumber: 3 }] }]
    })
    panel.open(book, display, trigger)
    await flush()
    expect(q('.detail-series-name').textContent).toBe('套書：村上春樹選集（第 3 集）')
    const section = q('.detail-series .detail-notes')
    expect(section.querySelector('textarea').value).toBe('套書的')
    type(section.querySelector('textarea'), '套書改了')
    buttonByText(section, '儲存').click()
    await flush()
    expect(storage.updateSeriesNotes).toHaveBeenCalledWith('s1', '套書改了')
    expect(storage.updateBookNotes).not.toHaveBeenCalled()
  })

  test('panel.discardConfirm：有修改時關閉先問；繼續編輯回到輸入框；捨棄才關，焦點回到書名', async () => {
    const { panel, trigger } = setup()
    panel.open(book, display, trigger)
    await flush()
    const input = q('.detail-notes textarea')
    type(input, '沒存的')
    buttonByText(q('.detail-header'), '關閉').click()
    expect(panel.isOpen()).toBe(true)
    expect(q('.detail-confirm').hidden).toBe(false)
    expect(document.activeElement.textContent).toBe('繼續編輯')
    pressKey('Escape')
    expect(q('.detail-confirm').hidden).toBe(true)
    expect(document.activeElement).toBe(input)
    pressKey('Escape')
    expect(q('.detail-confirm').hidden).toBe(false)
    buttonByText(q('.detail-confirm'), '捨棄').click()
    expect(panel.isOpen()).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  test('沒有修改時 Esc 直接關；書名按鈕不在了時焦點回到搜尋框', async () => {
    const { panel, trigger } = setup()
    panel.open(book, display, trigger)
    await flush()
    trigger.remove()
    pressKey('Escape')
    expect(panel.isOpen()).toBe(false)
    expect(document.activeElement.id).toBe('searchBox')
  })

  test('有修改時換另一本：先問，捨棄之後換成那一本', async () => {
    const { panel, trigger } = setup()
    panel.open(book, display, trigger)
    await flush()
    type(q('.detail-notes textarea'), '沒存的')
    panel.open({ id: 'b2', title: '海邊的卡夫卡' }, { ...display, title: '海邊的卡夫卡' }, trigger)
    expect(q('.detail-title').textContent).toBe('挪威的森林')
    buttonByText(q('.detail-confirm'), '捨棄').click()
    await flush()
    expect(q('.detail-title').textContent).toBe('海邊的卡夫卡')
    expect(q('.detail-notes textarea').value).toBe('')
  })

  test('panel.loadError：讀不到時說明與重試', async () => {
    const { panel, storage, trigger } = setup()
    storage.getBookNotes.mockRejectedValueOnce(new Error('read failed'))
    panel.open(book, display, trigger)
    await flush()
    expect(q('.detail-notes-area').textContent).toContain('筆記讀不到')
    buttonByText(q('.detail-notes-area'), '重試').click()
    await flush()
    expect(q('.detail-notes textarea')).not.toBeNull()
  })

  test('Tab 在面板內循環', async () => {
    const { panel, trigger } = setup()
    panel.open(book, display, trigger)
    await flush()
    const focusable = qa('.detail-panel button, .detail-panel textarea').filter((n) => !n.disabled && !n.closest('[hidden]'))
    focusable[focusable.length - 1].focus()
    pressKey('Tab')
    expect(document.activeElement).toBe(focusable[0])
  })
})

describe('詳情面板的譯者與出版社', () => {
  const terms = () => qa('.detail-facts dt').map((n) => n.textContent)

  test('有值時顯示', () => {
    const { panel, trigger } = setup()
    panel.open({ ...book, translators: ['甲', '乙'], publisher: '某出版社' }, display, trigger)

    expect(terms()).toEqual(['作者', '譯者', '出版社', '書城', '閱讀狀態', '進度'])
    expect(qa('.detail-facts dd').map((n) => n.textContent).slice(1, 3)).toEqual(['甲、乙', '某出版社'])
  })

  test('沒有值時不顯示該列', () => {
    const { panel, trigger } = setup()
    panel.open({ ...book, translators: [], publisher: '' }, display, trigger)

    expect(terms()).toEqual(['作者', '書城', '閱讀狀態', '進度'])
  })
})

describe('面板開著時的頁面捲動與焦點', () => {
  const locked = () => document.documentElement.classList.contains('is-detail-locked')

  test('打開時鎖住頁面捲動，關閉時解除', () => {
    const { panel, trigger } = setup()
    panel.open(book, display, trigger)
    expect(locked()).toBe(true)
    panel.open({ ...book, id: 'b2' }, display, trigger)
    expect(locked()).toBe(true)
    panel.requestClose()
    expect(locked()).toBe(false)
  })

  test('關閉時焦點回書名按鈕，不捲動頁面', () => {
    const { panel, trigger } = setup()
    const focus = jest.spyOn(trigger, 'focus')
    panel.open(book, display, trigger)
    panel.requestClose()
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  test('書名按鈕已不在時改回搜尋框，也不捲動頁面', () => {
    const { panel, trigger } = setup()
    const focus = jest.spyOn(document.getElementById('searchBox'), 'focus')
    panel.open(book, display, trigger)
    trigger.remove()
    panel.requestClose()
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  })
})

describe('面板封面', () => {
  test('載入失敗時移除圖片，不留書頁細線', () => {
    const { panel, trigger } = setup()
    panel.open(book, display, trigger)
    q('.detail-cover').dispatchEvent(new Event('error'))
    expect(q('.detail-cover')).toBeNull()
    expect(q('.detail-facts')).not.toBeNull()
  })

  const medium = 'https://cdn.readmoo.com/cover/jb/qpfmrmi_210x315.jpg?v=2'
  const large = 'https://cdn.readmoo.com/cover/jb/qpfmrmi_460x580.jpg?v=2'
  const fail = () => q('.detail-cover').dispatchEvent(new Event('error'))

  test('Readmoo 封面換成 460x580，查詢字串保留', () => {
    expect(toLargeCoverUrl(medium)).toBe(large)
  })

  test.each([
    'https://example.com/cover/a_210x315.jpg',
    'https://cdn.readmoo.com.example.com/cover/a_210x315.jpg',
    'https://cdn.readmoo.com/cover/a_120x180.jpg',
    'https://cdn.readmoo.com/cover/a.jpg?size=_210x315.',
    'not a url'
  ])('不是可換的網址就原樣使用：%s', (url) => {
    expect(toLargeCoverUrl(url)).toBe(url)
  })

  test('大圖讀不到退回原網址，原網址也讀不到才移除；book.cover 不變', () => {
    const { panel, trigger } = setup()
    const target = { ...book, cover: medium }
    panel.open(target, display, trigger)
    expect(q('.detail-cover').src).toBe(large)
    fail()
    expect(q('.detail-cover').src).toBe(medium)
    fail()
    expect(q('.detail-cover')).toBeNull()
    expect(target.cover).toBe(medium)
  })

  test('網址沒有換過時，第一次讀不到就移除', () => {
    const { panel, trigger } = setup()
    panel.open(book, display, trigger)
    expect(q('.detail-cover').src).toBe(book.cover)
    fail()
    expect(q('.detail-cover')).toBeNull()
  })
})

describe('內容區捲動位置', () => {
  /** jsdom 不算版面；照瀏覽器的行為，元素隱藏時寫 scrollTop 不生效，捲動位置保留 */
  function scrolledBody () {
    const body = q('.detail-body')
    let top = 300
    Object.defineProperty(body, 'scrollTop', {
      configurable: true,
      get: () => top,
      set: (value) => { if (!q('.detail-overlay').hidden) top = value }
    })
    return body
  }

  test('捲動後關閉再打開同一本：從頂端開始', () => {
    const { panel, trigger } = setup()
    panel.open(book, display, trigger)
    const body = scrolledBody()
    panel.requestClose()
    panel.open(book, display, trigger)
    expect(body.scrollTop).toBe(0)
  })

  test('面板開著時直接換書：從頂端開始', () => {
    const { panel, trigger } = setup()
    panel.open(book, display, trigger)
    const body = scrolledBody()
    panel.open({ ...book, id: 'b2' }, { ...display, title: '另一本' }, trigger)
    expect(body.scrollTop).toBe(0)
  })
})

describe('computeRevealOffsets', () => {
  const view = { panelLeft: 720, viewportHeight: 800, visibleTop: 134 }
  const cover = (left, top = 200) => ({ left, right: left + 150, top, bottom: top + 225 })

  test('已可見：不左移也不捲', () => {
    expect(computeRevealOffsets({ ...view, cover: cover(300) })).toEqual({ shiftLeft: 0, scrollBy: 0 })
    // 右緣貼著面板左緣，沒有被蓋住
    expect(computeRevealOffsets({ ...view, cover: cover(570) }).shiftLeft).toBe(0)
  })

  test('被面板擋住：左移到封面右緣距面板 24px', () => {
    expect(computeRevealOffsets({ ...view, cover: cover(900) }).shiftLeft).toBe(354)
  })

  test('被工具列或視窗下緣擋住：捲到完整可見', () => {
    expect(computeRevealOffsets({ ...view, cover: cover(300, 100) }).scrollBy).toBe(-34)
    expect(computeRevealOffsets({ ...view, cover: cover(300, 700) }).scrollBy).toBe(125)
    // 封面比可見範圍高時以上緣為準
    expect(computeRevealOffsets({ ...view, viewportHeight: 300, cover: cover(300, 150) }).scrollBy).toBe(16)
  })

  test('垂直以整張卡片加 8px 外框為準；放不下整張時退回以封面為準', () => {
    const item = (top, height = 320) => ({ top, bottom: top + height })
    // 封面 500..725 已可見，卡片下緣 820 加外框超出視窗
    expect(computeRevealOffsets({ ...view, cover: cover(300, 500), item: item(500) }).scrollBy).toBe(28)
    expect(computeRevealOffsets({ ...view, cover: cover(300, 140), item: item(140) }).scrollBy).toBe(-2)
    expect(computeRevealOffsets({ ...view, cover: cover(300), item: item(200) }).scrollBy).toBe(0)
    // 可見範圍 134..434 放不下整張卡片
    expect(computeRevealOffsets({ ...view, viewportHeight: 434, cover: cover(300, 250), item: item(250) }).scrollBy).toBe(41)
  })

  test('窄畫面：放不下面板加一張完整封面時不左移', () => {
    expect(computeRevealOffsets({ ...view, panelLeft: 120, cover: cover(300) }).shiftLeft).toBe(0)
  })

  test('放得下封面但放不下間距：不把封面移出左緣', () => {
    // 面板左緣 160、封面寬 150：左移量以封面貼齊視窗左緣為上限
    expect(computeRevealOffsets({ ...view, panelLeft: 160, cover: cover(300) }).shiftLeft).toBe(300)
    expect(computeRevealOffsets({ ...view, panelLeft: 160, cover: cover(100) }).shiftLeft).toBe(100)
    expect(computeRevealOffsets({ ...view, panelLeft: 160, cover: cover(10) }).shiftLeft).toBe(0)
  })
})
