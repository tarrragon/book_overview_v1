/**
 * 書的詳情面板（notes-and-series.md FR-5）
 *
 * 狀態矩陣：docs/spec/user-experience/book-detail-panel-states.md。
 * 右側面板：書目（唯讀）、這本書的筆記、所屬套書與那一套的筆記。筆記只在按「儲存」時寫入；
 * 有沒存的修改時關閉、Esc、點遮罩或換另一本，先在面板底部問要不要捨棄。
 * 遮罩（.detail-scrim）與面板容器（.detail-overlay）是兩層，總覽頁把正在看的那本書放在兩層之間。
 *
 * 寫入由呼叫端給的 storage 做（tag-storage-adapter 的 updateBookNotes 等），本檔不碰 chrome.storage。
 * 所有文字以 textContent 寫入，不用 innerHTML。
 */

const TEXT = {
  close: '關閉',
  bookNotesHeading: '筆記',
  seriesHeadingPrefix: '套書：',
  seriesNotesHeading: '套書的筆記',
  hint: '寫下想記住的事',
  save: '儲存',
  saving: '儲存中…',
  cancel: '取消',
  restore: '還原這一版',
  previousBlank: '（空白）',
  saved: '已儲存',
  restored: '已還原前一版；再按一次「還原這一版」可以換回來',
  saveFailed: '沒有存到，請再試一次',
  loading: '讀取中…',
  loadFailed: '筆記讀不到',
  retry: '重試',
  discardQuestion: '有沒存的修改，要捨棄嗎？',
  discard: '捨棄',
  keepEditing: '繼續編輯',
  authorMissing: '作者未提供'
}

/** 前一版被換下的時間：本地時區，到分鐘 */
function formatReplacedAt (iso) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 面板顯示用的封面網址：Readmoo 的 210x315 換成 460x580（外框尺寸，實際寬度依圖片比例），
 * 其他網址原樣回傳。只用於顯示，不寫回書庫：coverId 由封面網址推導，改存的網址會讓書對不上
 *
 * @param {string} cover - 書庫裡存的封面網址
 * @returns {string}
 */
function toLargeCoverUrl (cover) {
  let url
  try {
    url = new URL(cover)
  } catch (_e) {
    return cover
  }
  if (url.hostname !== 'cdn.readmoo.com' || !url.pathname.includes('_210x315.')) return cover
  url.pathname = url.pathname.replace('_210x315.', '_460x580.')
  return url.href
}

function el (document, tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function button (document, label, variant) {
  const node = el(document, 'button', `ov-btn ${variant}`, label)
  node.type = 'button'
  return node
}

/**
 * 一個筆記區（書或套書）：輸入框、儲存、取消、前一版與還原（狀態 notes.*）
 *
 * @param {Object} options
 * @param {Document} options.document
 * @param {string} options.heading
 * @param {string} options.idPrefix - 元素 id 前綴（label 與輸入框對應用）
 * @param {(text: string) => Promise<Object|null>} options.save
 * @param {() => Promise<Object|null>} options.restore
 * @param {() => void} options.onStateChange - 有沒有沒存的修改改變時
 * @param {(notes: Object|null) => void} [options.onWritten] - 寫入成功之後
 */
function createNotesSection (options) {
  const { document } = options
  let notes = null
  let busy = false

  const section = el(document, 'section', 'detail-notes')
  const label = el(document, 'label', 'detail-section-heading', options.heading)
  const input = el(document, 'textarea', 'detail-notes-input')
  input.id = `${options.idPrefix}-input`
  label.htmlFor = input.id
  input.rows = 6
  input.placeholder = TEXT.hint

  const actions = el(document, 'div', 'detail-actions')
  const saveBtn = button(document, TEXT.save, 'ov-btn--key-dark')
  const cancelBtn = button(document, TEXT.cancel, 'ov-btn--plain')
  actions.append(saveBtn, cancelBtn)

  const error = el(document, 'p', 'detail-error')
  error.setAttribute('role', 'alert')
  error.hidden = true

  const previous = el(document, 'div', 'detail-previous')
  const previousHeading = el(document, 'p', 'detail-previous-heading')
  const previousText = el(document, 'p', 'detail-previous-text')
  const restoreBtn = button(document, TEXT.restore, 'ov-btn--plain')
  previous.append(previousHeading, previousText, restoreBtn)
  previous.hidden = true

  const status = el(document, 'p', 'detail-status')
  status.setAttribute('role', 'status')

  section.append(label, input, actions, error, status, previous)

  const currentText = () => (notes ? notes.text : '')
  const isDirty = () => input.value !== currentText()

  function render () {
    const dirty = isDirty()
    saveBtn.disabled = busy || !dirty
    cancelBtn.disabled = busy || !dirty
    saveBtn.textContent = busy ? TEXT.saving : TEXT.save
    input.disabled = busy
    const prev = notes && notes.previous
    previous.hidden = !prev
    if (prev) {
      const at = formatReplacedAt(prev.replacedAt)
      previousHeading.textContent = at ? `前一版（${at} 換下）` : '前一版'
      previousText.textContent = prev.text === '' ? TEXT.previousBlank : prev.text
      // 有沒存的修改時不能還原：先儲存或取消，打的字才不會被蓋掉
      restoreBtn.disabled = busy || dirty
    }
  }

  function setNotes (next, { keepInput = false } = {}) {
    notes = next || null
    if (!keepInput) input.value = currentText()
    render()
    options.onStateChange()
  }

  async function run (write, doneMessage) {
    busy = true
    error.hidden = true
    status.textContent = ''
    render()
    try {
      const written = await write()
      busy = false
      // null：沒有寫（文字相同、沒有前一版），維持現值
      setNotes(written === undefined || written === null ? notes : written)
      status.textContent = doneMessage
      if (options.onWritten) options.onWritten(notes)
    } catch (_e) {
      busy = false
      error.textContent = TEXT.saveFailed
      error.hidden = false
      render()
    }
  }

  input.addEventListener('input', () => {
    status.textContent = ''
    render()
    options.onStateChange()
  })
  saveBtn.addEventListener('click', () => {
    if (!isDirty() || busy) return
    run(() => options.save(input.value), TEXT.saved)
  })
  cancelBtn.addEventListener('click', () => {
    input.value = currentText()
    error.hidden = true
    render()
    options.onStateChange()
  })
  restoreBtn.addEventListener('click', () => {
    if (busy || isDirty()) return
    run(() => options.restore(), TEXT.restored)
  })

  return {
    element: section,
    setNotes,
    isDirty,
    focus: () => input.focus(),
    /** 測試與面板用：目前的筆記 */
    get notes () { return notes }
  }
}

/** 這本書所屬的套書與那一項歸屬（一本書至多屬於一套） */
function findMembership (seriesList, bookId) {
  for (const series of seriesList || []) {
    const item = (series.items || []).find((i) => i && i.bookId === bookId)
    if (item) return { series, item }
  }
  return null
}

function volumeText (item) {
  if (item.volumeLabel) return item.volumeLabel
  if (typeof item.volumeNumber === 'number') return `第 ${item.volumeNumber} 集`
  return ''
}

/** 左移後封面右緣與面板左緣的距離 */
const REVEAL_GAP = 24
/** 卡片四周外擴的紙白框（overview.css 的 .is-detail-open），垂直捲動要一起露出 */
const REVEAL_FRAME = 8
/** 面板開著時加在根元素上，鎖住頁面捲動 */
const SCROLL_LOCK_CLASS = 'is-detail-locked'

/**
 * 正在看的書要移到哪裡才看得到（book-detail-panel-states.md〈正在看的書〉）
 *
 * @param {Object} options
 * @param {{left: number, right: number, top: number, bottom: number}} options.cover - 封面在沒有左移時的視窗座標
 * @param {{top: number, bottom: number}} [options.item] - 整張卡片（表格是整列）；垂直方向優先以它加外框為準
 * @param {number} options.panelLeft - 面板左緣的視窗座標（量面板本身，不由視窗寬推算：捲軸溝槽會讓推算偏掉）
 * @param {number} options.viewportHeight
 * @param {number} options.visibleTop - 頂欄、工具列、表頭的下緣；沒有擋住時為 0
 * @returns {{shiftLeft: number, scrollBy: number}} 頁面左移量與垂直捲動量（負值向上）
 */
function computeRevealOffsets ({ cover, item, panelLeft, viewportHeight, visibleTop }) {
  let shiftLeft = 0
  if (cover.right > panelLeft && cover.right - cover.left <= panelLeft) {
    // 間距放不下時貼著視窗左緣，不把封面移出畫面
    shiftLeft = Math.max(0, Math.min(cover.right - (panelLeft - REVEAL_GAP), cover.left))
  }
  const framed = item && { top: item.top - REVEAL_FRAME, bottom: item.bottom + REVEAL_FRAME }
  const fits = framed && framed.bottom - framed.top <= viewportHeight - visibleTop
  const target = fits ? framed : cover
  let scrollBy = 0
  if (target.top < visibleTop) {
    scrollBy = target.top - visibleTop
  } else if (target.bottom > viewportHeight) {
    // 目標比可見範圍高時以上緣為準
    scrollBy = Math.min(target.bottom - viewportHeight, target.top - visibleTop)
  }
  return { shiftLeft, scrollBy }
}

class BookDetailPanel {
  /**
   * @param {Object} deps
   * @param {Document} deps.document
   * @param {Object} deps.storage - getBookNotes、getBookSeries、updateBookNotes、
   *   restoreBookNotesPrevious、updateSeriesNotes、restoreSeriesNotesPrevious
   * @param {() => void} [deps.onBookNotesChanged] - 書的筆記寫入之後（搜尋重讀）
   * @param {(book: Object) => void} [deps.onShow] - 面板顯示某一本之後（打開或換書）
   * @param {() => void} [deps.onHide] - 面板關閉之後
   * @param {() => HTMLElement|null} [deps.fallbackFocus] - 書名按鈕不在了時焦點回到哪裡
   */
  constructor (deps) {
    this.document = deps.document
    this.storage = deps.storage
    this.onBookNotesChanged = deps.onBookNotesChanged || (() => {})
    this.fallbackFocus = deps.fallbackFocus || (() => null)
    this.onShow = deps.onShow || (() => {})
    this.onHide = deps.onHide || (() => {})
    this.book = null
    this.trigger = null
    this.pendingAfterDiscard = null
    this.loadToken = 0
    this._onKeydown = (e) => this._handleKeydown(e)
  }

  isOpen () {
    return Boolean(this.overlay && !this.overlay.hidden)
  }

  /**
   * 打開這本書的面板；已經開著另一本而且有沒存的修改時，先問要不要捨棄
   *
   * @param {Object} book - 內部 book model（取 id）
   * @param {Object} display - 總覽頁的顯示資料：title、authors、authorIsMissing、source、statusLabel、progress
   * @param {HTMLElement} [trigger] - 點的那個書名按鈕（關閉後焦點回到這裡）
   */
  open (book, display, trigger) {
    if (this.isOpen() && this._isDirty()) {
      this._askDiscard(() => this._show(book, display, trigger))
      return
    }
    this._show(book, display, trigger)
  }

  /** 關閉；有沒存的修改時先問 */
  requestClose () {
    if (!this.isOpen()) return
    if (this._isDirty()) {
      this._askDiscard(() => this._hide())
      return
    }
    this._hide()
  }

  _isDirty () {
    return Boolean((this.bookNotes && this.bookNotes.isDirty()) ||
      (this.seriesNotes && this.seriesNotes.isDirty()))
  }

  _build () {
    const d = this.document
    const scrim = el(d, 'div', 'detail-scrim')
    scrim.hidden = true
    scrim.dataset.colorScope = 'workspace'
    const overlay = el(d, 'div', 'detail-overlay')
    overlay.hidden = true
    overlay.dataset.colorScope = 'workspace'
    overlay.addEventListener('mousedown', (e) => {
      if (e.target === overlay) this.requestClose()
    })

    const panel = el(d, 'aside', 'detail-panel')
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-modal', 'true')
    panel.setAttribute('aria-labelledby', 'detailPanelTitle')

    const header = el(d, 'div', 'detail-header')
    const title = el(d, 'h2', 'detail-title')
    title.id = 'detailPanelTitle'
    const closeBtn = button(d, TEXT.close, 'ov-btn--plain')
    closeBtn.classList.add('detail-close')
    closeBtn.addEventListener('click', () => this.requestClose())
    header.append(title, closeBtn)

    const body = el(d, 'div', 'detail-body')
    const biblio = el(d, 'div', 'detail-biblio')
    const notesArea = el(d, 'div', 'detail-notes-area')
    body.append(biblio, notesArea)

    const confirm = el(d, 'div', 'detail-confirm')
    confirm.hidden = true
    const question = el(d, 'p', 'detail-confirm-text', TEXT.discardQuestion)
    const discardBtn = button(d, TEXT.discard, 'ov-btn--plain detail-discard')
    const keepBtn = button(d, TEXT.keepEditing, 'ov-btn--plain')
    discardBtn.addEventListener('click', () => this._resolveDiscard(true))
    keepBtn.addEventListener('click', () => this._resolveDiscard(false))
    confirm.append(question, discardBtn, keepBtn)

    panel.append(header, body, confirm)
    overlay.appendChild(panel)
    d.body.append(scrim, overlay)

    Object.assign(this, { scrim, overlay, panel, title, closeBtn, body, biblio, notesArea, confirm, keepBtn })
  }

  _show (book, display, trigger) {
    if (!this.overlay) this._build()
    this.book = book
    this.trigger = trigger || null
    this.confirm.hidden = true
    this.pendingAfterDiscard = null
    this.title.textContent = display.title
    this._renderBiblio(book, display)
    this.scrim.hidden = false
    this.overlay.hidden = false
    // 面板元素重複使用，會留著上一次的捲動位置；要在顯示之後設定，隱藏中的元素寫 scrollTop 無效
    this.body.scrollTop = 0
    this.document.documentElement.classList.add(SCROLL_LOCK_CLASS)
    this.onShow(book)
    this.document.addEventListener('keydown', this._onKeydown, true)
    this.closeBtn.focus()
    this._load()
  }

  _hide () {
    this.scrim.hidden = true
    this.overlay.hidden = true
    this.confirm.hidden = true
    this.document.documentElement.classList.remove(SCROLL_LOCK_CLASS)
    this.onHide()
    this.document.removeEventListener('keydown', this._onKeydown, true)
    this.loadToken++
    this.bookNotes = null
    this.seriesNotes = null
    const target = this.trigger && this.trigger.isConnected ? this.trigger : this.fallbackFocus()
    // 不讓瀏覽器為了焦點把頁面捲到別處：使用者關閉後應停在原本看的位置
    if (target && typeof target.focus === 'function') target.focus({ preventScroll: true })
    this.book = null
  }

  _renderBiblio (book, display) {
    const d = this.document
    this.biblio.textContent = ''
    if (book.cover && /^https?:\/\//i.test(book.cover)) {
      const img = el(d, 'img', 'detail-cover')
      const largeCover = toLargeCoverUrl(book.cover)
      let fallback = largeCover === book.cover ? null : book.cover
      img.src = largeCover
      img.alt = ''
      // 大圖讀不到先退回原網址；仍讀不到才整個拿掉：高度歸零的圖片仍會畫出書頁細線
      img.addEventListener('error', () => {
        if (!fallback) {
          img.remove()
          return
        }
        img.src = fallback
        fallback = null
      })
      this.biblio.appendChild(img)
    }
    const list = el(d, 'dl', 'detail-facts')
    const translators = Array.isArray(book.translators) ? book.translators.join('、') : ''
    const rows = [
      ['作者', display.authorIsMissing ? TEXT.authorMissing : display.authors],
      ...[['譯者', translators], ['出版社', book.publisher]].filter(([, value]) => value),
      ['書城', display.source],
      ['閱讀狀態', display.statusLabel],
      ['進度', `${display.progress}%`]
    ]
    for (const [term, value] of rows) {
      list.append(el(d, 'dt', '', term), el(d, 'dd', '', value || '—'))
    }
    this.biblio.appendChild(list)
  }

  async _load () {
    const token = ++this.loadToken
    const d = this.document
    this.bookNotes = null
    this.seriesNotes = null
    this.notesArea.textContent = ''
    this.notesArea.appendChild(el(d, 'p', 'detail-status', TEXT.loading))
    let notesById
    let seriesList
    try {
      [notesById, seriesList] = await Promise.all([
        this.storage.getBookNotes(),
        this.storage.getBookSeries()
      ])
    } catch (_e) {
      if (token !== this.loadToken) return
      this.notesArea.textContent = ''
      const message = el(d, 'p', 'detail-error', TEXT.loadFailed)
      message.setAttribute('role', 'alert')
      const retry = button(d, TEXT.retry, 'ov-btn--plain')
      retry.addEventListener('click', () => this._load())
      this.notesArea.append(message, retry)
      return
    }
    if (token !== this.loadToken) return
    this._renderNotes(notesById || {}, seriesList || [])
  }

  _renderNotes (notesById, seriesList) {
    const d = this.document
    const bookId = this.book.id
    this.notesArea.textContent = ''

    this.bookNotes = createNotesSection({
      document: d,
      heading: TEXT.bookNotesHeading,
      idPrefix: 'detailBookNotes',
      save: (text) => this.storage.updateBookNotes(bookId, text),
      restore: () => this.storage.restoreBookNotesPrevious(bookId),
      onStateChange: () => {},
      onWritten: () => this.onBookNotesChanged()
    })
    this.bookNotes.setNotes(notesById[bookId] || null)
    this.notesArea.appendChild(this.bookNotes.element)

    const membership = findMembership(seriesList, bookId)
    if (!membership) return
    const { series, item } = membership
    const block = el(d, 'section', 'detail-series')
    const volume = volumeText(item)
    block.appendChild(el(d, 'h3', 'detail-series-name',
      `${TEXT.seriesHeadingPrefix}${series.name}${volume ? `（${volume}）` : ''}`))
    this.seriesNotes = createNotesSection({
      document: d,
      heading: TEXT.seriesNotesHeading,
      idPrefix: 'detailSeriesNotes',
      save: (text) => this.storage.updateSeriesNotes(series.id, text),
      restore: () => this.storage.restoreSeriesNotesPrevious(series.id),
      onStateChange: () => {}
    })
    const current = series.notes
      ? { ...series.notes, ...(series.notesPrevious ? { previous: series.notesPrevious } : {}) }
      : null
    this.seriesNotes.setNotes(current)
    block.appendChild(this.seriesNotes.element)
    this.notesArea.appendChild(block)
  }

  _askDiscard (after) {
    this.pendingAfterDiscard = after
    this.confirm.hidden = false
    this.keepBtn.focus()
  }

  _resolveDiscard (discard) {
    const after = this.pendingAfterDiscard
    this.pendingAfterDiscard = null
    this.confirm.hidden = true
    if (discard) {
      if (after) after()
      return
    }
    const first = [this.bookNotes, this.seriesNotes].find((s) => s && s.isDirty())
    if (first) first.focus()
  }

  _handleKeydown (e) {
    if (!this.isOpen()) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (!this.confirm.hidden) this._resolveDiscard(false)
      else this.requestClose()
      return
    }
    if (e.key === 'Tab') this._trapFocus(e)
  }

  /** Tab 在面板內循環 */
  _trapFocus (e) {
    const focusable = [...this.panel.querySelectorAll('button, textarea, [href], input')]
      .filter((node) => !node.disabled && !node.closest('[hidden]'))
    if (focusable.length === 0) return
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    const active = this.document.activeElement
    if (e.shiftKey && (active === first || !this.panel.contains(active))) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (active === last || !this.panel.contains(active))) {
      e.preventDefault()
      first.focus()
    }
  }
}

module.exports = { BookDetailPanel, computeRevealOffsets, createNotesSection, findMembership, formatReplacedAt, toLargeCoverUrl }
