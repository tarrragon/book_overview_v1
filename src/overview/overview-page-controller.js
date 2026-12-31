/**
 * Overview 頁面控制器 - TDD 循環 #26
 * 基於 EventHandler 實現 Overview 頁面與事件系統的整合
 *
 * 負責功能：
 * - 管理 Overview 頁面的初始化和資料顯示
 * - 處理事件驅動的資料載入和更新
 * - 提供搜尋、篩選和匯出功能
 * - 整合儲存系統和 UI 狀態管理
 *
 * 設計考量：
 * - 繼承 EventHandler 提供標準化的事件處理流程
 * - 響應式資料更新機制
 * - 完整的錯誤處理和載入狀態管理
 * - 支援多種資料來源和格式
 *
 * 處理流程：
 * 1. 初始化 DOM 元素引用和事件監聽器
 * 2. 處理儲存系統載入完成事件
 * 3. 管理書籍資料的顯示和篩選
 * 4. 提供使用者操作功能（搜尋、匯出、重載）
 * 5. 維護頁面狀態和統計資訊
 *
 * 使用情境：
 * - Overview 頁面的主要控制器
 * - 事件驅動的資料管理
 * - 使用者互動功能的協調中心
 */

// 引入核心模組（由 esbuild 在建置時打包解析）
const EventHandlerClass = require('src/core/event-handler')
const { BookExporter } = require('src/overview/book-exporter')
const { BookFileImporter } = require('src/overview/book-file-importer')
const { ImportFlowController } = require('src/overview/import-flow-controller')
const { createTagCellRenderer } = require('src/overview/tag-cell-renderer')
const facets = require('src/overview/overview-facets')
const { renderBookGrid } = require('src/overview/overview-book-grid')
const { BookDetailPanel, computeRevealOffsets } = require('src/overview/book-detail-panel')
const { createInput } = require('src/core/ui/components/ui-factory')
// v2 匯出器（Interchange Format v2）：book-data-exporter.js 使用 default export
const BookDataExporter = require('src/export/book-data-exporter')
// Tag 資料來源（v2 匯出需要 tags / tagCategories 頂層區段）
const TagStorageAdapter = require('src/storage/adapters/tag-storage-adapter')
// 多書城書目載入（1.6.0-W4-004）：合併所有書城的 {platform}_books storage key
const { loadAllPlatformBooks } = require('src/storage/helpers/multi-platform-storage')
const { PLATFORM_IDS, platformBooksKey } = require('src/background/constants/module-constants')

// 常數定義
const CONSTANTS = {
  // 控制器配置
  PRIORITY: 2,

  // UI 訊息
  MESSAGES: {
    DEFAULT_LOAD: '載入中...',
    RELOAD: '重新載入書籍資料...',
    EMPTY_BOOKS: '目前沒有書籍資料',
    NO_DATA_EXPORT: '沒有資料可以匯出',
    FILE_PARSE_ERROR: '檔案解析失敗',
    FILE_READ_ERROR: '檔案讀取失敗',
    INVALID_JSON: '無效的 JSON 格式',
    // l10n key 契約（1.5.0-W6-024）：searchBox placeholder 唯一來源，禁止在建立點硬編碼字面
    SEARCH_PLACEHOLDER: '搜尋書名',
    // 主區空狀態：書庫是空的／篩選後沒有結果，各給一個下一步
    LIBRARY_EMPTY_TITLE: '書庫還沒有書',
    LIBRARY_EMPTY_BODY: '到 Readmoo、博客來或 Kobo 的書櫃頁，打開擴充功能按「提取」；或匯入之前匯出的 JSON 檔。',
    LIBRARY_EMPTY_ACTION: '匯入 JSON 檔',
    NO_MATCH_TITLE: '沒有符合條件的書',
    NO_MATCH_ACTION: '清除篩選'
  },

  // 書目呈現方式（網格／表格），記在 localStorage，只影響這台瀏覽器
  VIEW: {
    STORAGE_KEY: 'overview.viewMode',
    DEFAULT: 'grid'
  },

  // 表格配置
  TABLE: {
    COLUMNS: 8,
    COVER_SIZE: { WIDTH: 50, HEIGHT: 75 },
    DEFAULT_COVER: '',
    // 作者欄位 placeholder：不是每條擷取路徑都取得到作者（例如 Readmoo 捲動備援）
    AUTHOR_PLACEHOLDER: '— 待補',
    AUTHOR_TOOLTIP: '這次擷取沒有取得作者，可手動編輯（v0.20.0 將支援標籤化編輯）'
  },

  // 事件配置
  EVENTS: {
    SUPPORTED: [
      'STORAGE.LOAD.COMPLETED',
      'EXTRACTION.COMPLETED',
      'UI.BOOKS.UPDATE'
    ],
    STORAGE_LOAD_REQUEST: 'STORAGE.LOAD.REQUESTED'
  },

  // 元素選取器
  SELECTORS: {
    LOADING_TEXT: '.loading-text'
  },

  // v2 匯出配置（Interchange Format v2）
  EXPORT_V2: {
    FORMAT_VERSION: '2.0.0',
    // COMPLETE_V2 涵蓋全部 v2 書籍欄位，最大化規格合規（含 readingStatus/tagIds/source 等）
    FIELD_PRESET: 'COMPLETE_V2',
    JSON_MIME: 'application/json;charset=utf-8;',
    CSV_MIME: 'text/csv;charset=utf-8;',
    FILENAME_PREFIX: '書籍資料_'
  },

  // v3 canonical 匯出配置（book-interchange-v1 everything-as-tags）
  // exporter 以 options.formatVersion 主版本 3 觸發 _exportToJSONCanonical 路徑（寫出 3.1.0）。
  // v3 不需 storage tags/tagCategories：tagTree 由 book 物件自身欄位（tagIds/authors/source）
  // 經 mapV1BookToCanonical 衍生（everything-as-tags），故 handleExportJSONv3 無 storage 載入步驟。
  EXPORT_V3: {
    FORMAT_VERSION: '3.1.0',
    JSON_MIME: 'application/json;charset=utf-8;'
  }
}

class OverviewPageController extends EventHandlerClass {
  /**
   * 建構 Overview 頁面控制器
   *
   * @param {Object} eventBus - 事件總線實例
   * @param {Document} document - DOM 文檔物件
   *
   * 負責功能：
   * - 初始化事件處理器基本配置
   * - 設定 DOM 文檔引用
   * - 初始化頁面狀態和元素引用
   * - 設置事件監聽器
   */
  constructor (eventBus, document) {
    super('OverviewPageController', CONSTANTS.PRIORITY)

    this.eventBus = eventBus
    this.document = document

    // 初始化頁面狀態
    this.currentBooks = []
    this.filteredBooks = []
    this.isLoading = false
    this.searchTerm = ''
    // 書的筆記（book_notes），文字搜尋也比對筆記內容（notes-and-series.md FR-6）
    this.bookNotes = {}
    this.statusFilter = null
    this.platformFilter = null
    this.importanceFilter = null
    this.viewMode = this._readViewMode()
    this.tagFilterState = { selectedTagIds: new Set(), mode: 'or' }
    this.tagMap = new Map()
    this.categoryMap = new Map()

    // 選取狀態（W6-012.7.1）：以 bookId 為唯一識別，UI 從此 Set 計算 checked / row-selected
    this.selectedBookIds = new Set()
    // 選取模式：開啟時點封面或書名切換選取，關閉時打開詳情。每次載入頁面從關閉開始
    this.selectionMode = false

    // 初始化 Tag Cell Renderer
    this.tagCellRenderer = createTagCellRenderer({
      getTagById: id => this.tagMap.get(id),
      getCategoryById: id => this.categoryMap.get(id),
      document: this.document
    })

    // 初始化匯出模組
    // 複製與匯出取同一份書單（_getBooksForExport）
    this.bookExporter = new BookExporter({
      getFilteredBooks: () => this._getBooksForExport(),
      document: this.document
    })

    // 初始化檔案載入模組
    this.bookFileImporter = new BookFileImporter({
      document: this.document,
      showError: (msg) => this.showError(msg)
    })

    // 動態建立 searchBox（1.5.0-W6-024，須在 initializeElements() 之前執行，
    // 確保 getElementById('searchBox') 查找得到）
    this._ensureSearchBox()

    // 初始化 DOM 元素引用（importFlowController 依賴 this.elements，故須先建立）
    this.initializeElements()

    // 初始化匯入流程控制器（W1-048.5.1）：抽出 controller 匯入相關職責
    // tagStorageAdapter 為模組參考而非物件快照，確保測試覆寫 replaceAllData /
    // mergeAllData 時匯入流程能讀到最新 mock。
    // promptImportModeFn 注入 controller.promptImportMode 作為 modal 觸發入口，
    // 確保 controller 對外保留 promptImportMode 公開方法供既有測試 spy 觀測。
    this.importFlowController = new ImportFlowController({
      bookFileImporter: this.bookFileImporter,
      elements: this.elements,
      document: this.document,
      tagStorageAdapter: TagStorageAdapter,
      showError: (msg) => this.showError(msg),
      showLoading: (msg) => this.showLoading(msg),
      onImportSuccess: (books, result) => {
        this._updateUIWithBooks(books)
        this._showImportNotice(result)
        // 匯入改了筆記：重讀之後，搜尋中的話重新篩選
        this._refreshBookNotes().then(() => {
          if (this.searchTerm) this.updateDisplay()
        })
      },
      promptImportModeFn: () => this.promptImportMode(),
      // W1-049：Modal B 相關 deps
      getCurrentBookCount: () => this.currentBooks.length,
      confirmEmptyFileOverwriteFn: (n) => this.confirmEmptyFileOverwrite(n)
    })

    // 設置事件監聽器
    this.setupEventListeners()
  }

  // Getter 方法：為了向後相容，提供 books 屬性存取
  get books () {
    return this.currentBooks
  }

  // Setter 方法：統一書籍資料設定
  set books (value) {
    this.currentBooks = value
    this.filteredBooks = [...value] // 預設顯示全部書籍
  }

  /**
   * 確保 searchBox 存在於 DOM（1.5.0-W6-024：收斂自 overview.html 硬編碼
   * input，改由 createInput 動態建立並插入 #searchBoxContainer）。
   *
   * 冪等設計：若 DOM 內已存在 id="searchBox" 元素（測試 fixture 常直接以
   * innerHTML 建置整組靜態元素）則略過建立，維持既有測試相容，不需逐一
   * 調整測試 setup。容器不存在時同樣略過，行為與遷移前一致（無搜尋框）。
   */
  _ensureSearchBox () {
    if (this.document.getElementById('searchBox')) return

    const container = this.document.getElementById('searchBoxContainer')
    if (!container) return

    const searchBox = createInput({
      type: 'search',
      id: 'searchBox',
      placeholder: CONSTANTS.MESSAGES.SEARCH_PLACEHOLDER,
      ariaLabel: CONSTANTS.MESSAGES.SEARCH_PLACEHOLDER
    })
    container.appendChild(searchBox)
  }

  /**
   * 初始化 DOM 元素引用
   *
   * 負責功能：
   * - 取得所有必要的 DOM 元素引用
   * - 建立元素快取以提高效能
   * - 分類組織元素引用
   */
  initializeElements () {
    // 定義元素映射表，提高可維護性
    const elementMap = {
      // 統計相關元素
      statistics: ['totalBooks', 'displayedBooks'],
      // 搜尋相關元素
      search: ['searchBox'],
      // 表格相關元素
      table: ['tableBody', 'booksTable'],
      // 操作按鈕元素
      buttons: ['exportCSVBtn', 'exportJSONBtn', 'importJSONBtn', 'copyTextBtn', 'selectAllBtn', 'reloadBtn', 'selectAllHeaderCheckbox', 'enterSelectionBtn', 'exitSelectionBtn'],
      // 檔案載入相關元素
      fileLoad: ['fileUploader', 'jsonFileInput', 'loadFileBtn', 'loadSampleBtn', 'sortSelect', 'sortDirection'],
      // 狀態顯示元素
      status: ['loadingIndicator', 'errorContainer', 'errorMessage', 'retryBtn'],
      // 匯入模式選擇 modal 元素（UC-04 Modal A）
      importMode: ['importModeOverlay', 'importModeModal', 'importModeTitle', 'importModeOverwriteBtn', 'importModeMergeBtn', 'importModeCancelBtn'],
      // 空檔案覆蓋二次確認 modal 元素（UC-04 Modal B / W1-049）
      emptyFileConfirm: ['emptyFileConfirmOverlay', 'emptyFileConfirmModal', 'emptyFileConfirmTitle', 'emptyFileConfirmDesc', 'emptyFileConfirmProceedBtn', 'emptyFileConfirmCancelBtn'],
      // 篩選欄、網格與主區空狀態（overview 改版）；舊的測試 fixture 沒有這些元素，各方法遇到 null 就略過
      browse: ['backToTopBtn', 'selectionCount', 'facetPanel', 'bookGrid', 'tableWrap', 'viewGridBtn', 'viewTableBtn', 'emptyState', 'emptyStateTitle', 'emptyStateBody', 'emptyStateAction']
    }

    // 批量取得元素引用
    this.elements = {}
    Object.values(elementMap).flat().forEach(id => {
      this.elements[id] = this.document.getElementById(id)
    })

    // 快取常用元素
    this.cachedElements = {
      loadingText: this.document.querySelector(CONSTANTS.SELECTORS.LOADING_TEXT)
    }
  }

  /**
   * 設置事件監聽器
   *
   * 負責功能：
   * - 註冊系統事件監聽器
   * - 設置 DOM 事件監聽器
   */
  setupEventListeners () {
    // 註冊系統事件監聽器
    if (this.eventBus) {
      this.eventBus.on('STORAGE.LOAD.COMPLETED', this.handleStorageLoadCompleted.bind(this))
      this.eventBus.on('EXTRACTION.COMPLETED', this.handleExtractionCompleted.bind(this))
      this.eventBus.on('UI.BOOKS.UPDATE', this.handleBooksUpdate.bind(this))
    }

    // 監聽 Chrome Storage 資料變更，實現跨上下文的自動資料同步
    // 多書城書目載入（1.6.0-W4-004）：任一書城的 {platform}_books key 變更皆觸發合併重載
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      const watchedKeys = Object.values(PLATFORM_IDS).map(platformBooksKey)
      // 標籤名稱與分類變更時也要重讀，表格上的標籤才會跟著更新
      const watchedTagKeys = ['tags', 'tag_categories']

      chrome.storage.onChanged.addListener((changes, area) => {
        try {
          if (area !== 'local') return

          const hasPlatformBooksChange = watchedKeys.some((key) => key in changes)
          const hasTagChange = watchedTagKeys.some((key) => key in changes)
          if (!hasPlatformBooksChange && !hasTagChange) return

          // 只有標籤或分類變更時才重讀標籤；書目變更沿用載入時讀好的 tagMap
          const reload = hasTagChange
            ? this._refreshTagMaps().then(() => loadAllPlatformBooks())
            : loadAllPlatformBooks()

          reload.then((books) => {
            this._updateBooksData(books)
            // 重套目前的篩選與排序，畫面上按下的篩選項才跟書目一致
            this.applyCurrentFilter()
          }).catch((error) => {
            // eslint-disable-next-line no-console
            console.warn('[WARNING] 處理 storage 變更失敗:', error)
          })
        } catch (error) {
          // Logger 後備方案: UI Component 輕量化設計
          // 設計理念: Overview 頁面組件優先保持輕量，避免依賴重量級 Logger
          // 後備機制: console.warn 提供 storage 事件處理錯誤的基本可見性
          // 使用場景: Chrome Storage API 事件監聽錯誤，不應中斷頁面功能
          // eslint-disable-next-line no-console
          console.warn('[WARNING] 處理 storage 變更失敗:', error)
        }
      })
    }

    // 設置 DOM 事件監聽器
    if (this.elements.searchBox) {
      this.elements.searchBox.addEventListener('input', (e) => {
        this.handleSearchInput(e.target.value)
      })
    }

    if (this.elements.reloadBtn) {
      this.elements.reloadBtn.addEventListener('click', () => {
        this.handleReload()
      })
    }

    // 匯出 CSV/JSON 按鈕（W1-042.1）：改接 BookDataExporter v2 路徑
    // 產出符合 Interchange Format v2 規格（含 metadata/tagCategories/tags 頂層、
    // readingStatus/tagIds 書籍欄位）。v2 路徑需從 storage 讀取 tags，故為 async。
    if (this.elements.exportCSVBtn) {
      this.elements.exportCSVBtn.addEventListener('click', () => {
        this.handleExportCSVv2()
      })
    }

    // 「匯出 JSON」鈕（W4-001 → W4-007）：v3 canonical（book-interchange-v1）為唯一 JSON 匯出入口，
    // 觸發 exporter _exportToJSONCanonical 路徑（everything-as-tags + tagTree）。
    // v2 匯出 UI 已於 W4-007 移除（reality-test：v2 對 APP everything-as-tags 多值資料有損，無前向消費者）。
    if (this.elements.exportJSONBtn) {
      this.elements.exportJSONBtn.addEventListener('click', () => {
        this.handleExportJSONv3()
      })
    }

    // 複製為文字按鈕（W6-012.7.3）：與 exportCSV/exportJSON 行為一致
    // selection-aware：透過 bookExporter.getFilteredBooks DI 自動尊重 selectedBookIds
    // （W6-012.7.2 已注入 selection-aware getter）
    if (this.elements.copyTextBtn) {
      this.elements.copyTextBtn.addEventListener('click', () => {
        this.bookExporter.handleCopyText()
      })
    }

    if (this.elements.importJSONBtn) {
      this.elements.importJSONBtn.addEventListener('click', () => {
        if (this.elements.fileUploader) {
          this.elements.fileUploader.style.display = this.elements.fileUploader.style.display === 'none' ? 'block' : 'none'
        }
      })
    }

    if (this.elements.loadFileBtn && this.elements.jsonFileInput) {
      this.elements.loadFileBtn.addEventListener('click', () => {
        const fileInput = this.elements.jsonFileInput
        if (fileInput && fileInput.files && fileInput.files[0]) {
          this.handleFileLoad(fileInput.files[0])
        }
      })
    }

    if (this.elements.sortSelect) {
      this.elements.sortSelect.addEventListener('change', () => this.applyCurrentFilter())
    }
    if (this.elements.sortDirection) {
      this.elements.sortDirection.addEventListener('change', () => this.applyCurrentFilter())
    }

    // 選取全部按鈕（W6-012.7.1）：toggle — 若已全選則清空，否則全選 displayedBooks
    if (this.elements.selectAllBtn) {
      this.elements.selectAllBtn.addEventListener('click', () => {
        this.handleSelectAllToggle()
      })
    }

    // 表格 header checkbox：與 selectAllBtn 行為一致
    if (this.elements.selectAllHeaderCheckbox) {
      this.elements.selectAllHeaderCheckbox.addEventListener('click', () => {
        this.handleSelectAllToggle()
      })
    }

    if (this.elements.enterSelectionBtn) {
      this.elements.enterSelectionBtn.addEventListener('click', () => this.enterSelectionMode())
    }
    if (this.elements.exitSelectionBtn) {
      this.elements.exitSelectionBtn.addEventListener('click', () => this.exitSelectionMode())
    }
    // 用 capture：面板與對話框的 Esc 處理會把自己關掉，要在它們之前看它們是否開著
    if (this.document && this.document.addEventListener) {
      this.document.addEventListener('keydown', (e) => this._handleSelectionEscape(e), true)
    }
    this._applySelectionMode()

    if (this.elements.viewGridBtn) {
      this.elements.viewGridBtn.addEventListener('click', () => this.setViewMode('grid'))
    }
    if (this.elements.viewTableBtn) {
      this.elements.viewTableBtn.addEventListener('click', () => this.setViewMode('table'))
    }
    this._applyViewMode()
    this._setupScrollAffordances()
  }

  /**
   * 書目很長時，工具列跟著捲動（CSS sticky），捲過第一個畫面後工具列出現「回到頂部」。
   * 工具列高度會因換行而變，量出來寫進 --ov-tools-height，表頭的 sticky 位置與
   * scroll-padding-top 依它計算，鍵盤移動焦點時目標不會停在工具列底下。
   * @private
   */
  _setupScrollAffordances () {
    const win = this.document && this.document.defaultView
    const btn = this.elements.backToTopBtn
    if (!win || !btn) return

    const tools = this.document.querySelector('.ov-tools')
    if (tools && typeof win.ResizeObserver === 'function') {
      const ro = new win.ResizeObserver(() => {
        this.document.documentElement.style.setProperty('--ov-tools-height', `${tools.offsetHeight}px`)
      })
      ro.observe(tools)
    }

    // 隱藏時 aria-hidden 加 tabindex=-1，CSS 另設 visibility: hidden，按鈕不在 Tab 順序與無障礙樹裡；
    // 用 visibility 而不是 display，出現時工具列不跳動
    const setShown = (shown) => {
      btn.dataset.shown = shown ? 'true' : 'false'
      btn.setAttribute('aria-hidden', shown ? 'false' : 'true')
      btn.tabIndex = shown ? 0 : -1
    }
    let ticking = false
    const update = () => {
      ticking = false
      setShown(win.scrollY > win.innerHeight * 0.6)
    }
    win.addEventListener('scroll', () => {
      if (ticking) return
      ticking = true
      win.requestAnimationFrame(update)
    }, { passive: true })
    update()

    btn.addEventListener('click', () => {
      const reduce = typeof win.matchMedia === 'function' && win.matchMedia('(prefers-reduced-motion: reduce)').matches
      win.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' })
      // 焦點移到搜尋框：回到頂部多半是為了找書；按鈕隨即隱藏，焦點不能留在它身上
      if (this.elements.searchBox) this.elements.searchBox.focus({ preventScroll: true })
    })
  }

  // ========== 篩選欄與呈現方式 ==========

  setPlatformFilter (platformId) {
    this.platformFilter = platformId
    this.applyCurrentFilter()
  }

  setImportanceFilter (importanceId) {
    this.importanceFilter = importanceId
    this.applyCurrentFilter()
  }

  /**
   * 篩選欄點了一項：同一組再點一次是取消；標籤可以多選（任一符合）
   */
  handleFacetSelect (group, value) {
    if (group === 'tags') {
      const next = new Set(this.tagFilterState.selectedTagIds)
      if (next.has(value)) next.delete(value)
      else next.add(value)
      this.tagFilterState = { selectedTagIds: next, mode: 'or' }
      this.applyCurrentFilter()
      return
    }
    const key = { status: 'statusFilter', platform: 'platformFilter', importance: 'importanceFilter' }[group]
    if (!key) return
    this[key] = this[key] === value ? null : value
    this.applyCurrentFilter()
  }

  /**
   * 清除篩選欄的條件與搜尋字
   */
  clearAllFilters () {
    this.statusFilter = null
    this.platformFilter = null
    this.importanceFilter = null
    this.tagFilterState = { selectedTagIds: new Set(), mode: 'or' }
    this._resetSearchState()
    this.applyCurrentFilter()
  }

  setViewMode (mode) {
    if (mode !== 'grid' && mode !== 'table') return
    this.viewMode = mode
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(CONSTANTS.VIEW.STORAGE_KEY, mode)
    } catch (error) {
      // localStorage 不可用時只影響這次的選擇，不中斷頁面
    }
    this._applyViewMode()
    this.updateDisplay()
  }

  _readViewMode () {
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem(CONSTANTS.VIEW.STORAGE_KEY) : null
      return saved === 'table' || saved === 'grid' ? saved : CONSTANTS.VIEW.DEFAULT
    } catch (error) {
      return CONSTANTS.VIEW.DEFAULT
    }
  }

  _applyViewMode () {
    const isGrid = this.viewMode === 'grid'
    const { viewGridBtn, viewTableBtn } = this.elements
    if (viewGridBtn) viewGridBtn.setAttribute('aria-pressed', isGrid ? 'true' : 'false')
    if (viewTableBtn) viewTableBtn.setAttribute('aria-pressed', isGrid ? 'false' : 'true')
    if (this.document && this.document.body) this.document.body.dataset.view = this.viewMode
  }

  // ========== 選取模式 ==========

  enterSelectionMode () {
    this.selectionMode = true
    this._applySelectionMode()
    if (this.elements.exitSelectionBtn) this.elements.exitSelectionBtn.focus()
  }

  /**
   * 離開時清空選取：畫面上看不到的選取不可以影響匯出
   */
  exitSelectionMode () {
    this._resetSelection()
    if (this.elements.enterSelectionBtn) this.elements.enterSelectionBtn.focus()
  }

  /** 只改狀態與畫面，不移焦點；不重繪清單，展開中的標籤維持原狀 */
  _resetSelection () {
    this.selectionMode = false
    this.selectedBookIds.clear()
    for (const root of [this.elements.bookGrid, this.elements.tableBody]) {
      if (!root) continue
      root.querySelectorAll('.card-checkbox, .row-checkbox').forEach(box => { box.checked = false })
      root.querySelectorAll('.is-selected, .row-selected').forEach(node => {
        node.classList.remove('is-selected', 'row-selected')
      })
    }
    this._applySelectionMode()
    this._syncHeaderCheckboxState()
  }

  _applySelectionMode () {
    const on = this.selectionMode
    if (this.document && this.document.body) {
      this.document.body.dataset.selectionMode = on ? 'on' : 'off'
    }
    const { enterSelectionBtn, exitSelectionBtn, selectAllBtn } = this.elements
    if (enterSelectionBtn) enterSelectionBtn.hidden = on
    if (exitSelectionBtn) exitSelectionBtn.hidden = !on
    if (selectAllBtn) selectAllBtn.hidden = !on
    this._syncSelectionSummary()
    this._syncTitlePressed()
  }

  /**
   * 選取模式中書名按鈕以 aria-pressed 反映是否已選；一般模式它是開詳情的按鈕，不帶
   * @param {string} [bookId] - 只更新這一本；省略時全部更新
   */
  _syncTitlePressed (bookId) {
    for (const root of [this.elements.bookGrid, this.elements.tableBody]) {
      if (!root) continue
      root.querySelectorAll('.book-title-btn[data-book-id]').forEach(btn => {
        if (bookId !== undefined && btn.dataset.bookId !== String(bookId)) return
        if (this.selectionMode) {
          btn.setAttribute('aria-pressed', this.selectedBookIds.has(btn.dataset.bookId) ? 'true' : 'false')
        } else {
          btn.removeAttribute('aria-pressed')
        }
      })
    }
  }

  _handleSelectionEscape (e) {
    if (e.key !== 'Escape' || e.isComposing) return
    if (this._isDialogOpen()) return
    // 搜尋框是一般文字框，瀏覽器不會用 Esc 清字：有字時由這裡清，兩種模式一致
    const searchBox = this.elements.searchBox
    if (searchBox && e.target === searchBox && searchBox.value !== '') {
      e.preventDefault()
      searchBox.value = ''
      this.handleSearchInput('')
      return
    }
    if (!this.selectionMode) return
    e.preventDefault()
    this.exitSelectionMode()
  }

  _isDialogOpen () {
    return [...this.document.querySelectorAll('[role="dialog"]')].some(dialog => {
      for (let node = dialog; node; node = node.parentElement) {
        if (node.hidden || node.style.display === 'none') return false
      }
      return true
    })
  }

  _renderFacetPanel () {
    if (!this.elements.facetPanel) return
    const model = facets.buildFacetModel(this.currentBooks, this.tagMap)
    facets.renderFacetPanel(this.elements.facetPanel, model, {
      status: this.statusFilter,
      platform: this.platformFilter,
      importance: this.importanceFilter,
      tags: this.tagFilterState.selectedTagIds
    }, {
      total: this.currentBooks.length,
      onSelect: (group, value) => this.handleFacetSelect(group, value),
      onClear: () => this.clearAllFilters()
    }, this.document)
  }

  _renderBookGrid (books) {
    if (!this.elements.bookGrid) return
    if (this.viewMode !== 'grid') {
      this.elements.bookGrid.textContent = ''
      return
    }
    renderBookGrid(this.elements.bookGrid, books, {
      document: this.document,
      getId: (book) => this._getBookId(book),
      isSelected: (id) => this.selectedBookIds.has(id),
      onToggleSelect: (id) => this.handleRowCheckboxToggle(id),
      isSelectionMode: () => this.selectionMode,
      onOpenDetail: (book, trigger) => this.openBookDetail(book, trigger),
      format: (book) => this._formatBookCardData(book),
      createTagCell: (tagIds) => this.tagCellRenderer.createTagCell(tagIds)
    })
    this._syncTitlePressed()
  }

  /**
   * 主區空狀態：書庫是空的時給兩條下一步；篩選後沒有結果時給清除篩選
   */
  _renderEmptyState (books) {
    const { emptyState, emptyStateTitle, emptyStateBody, emptyStateAction } = this.elements
    if (!emptyState) return
    const libraryEmpty = this.currentBooks.length === 0
    const noMatch = !libraryEmpty && books.length === 0
    emptyState.hidden = !(libraryEmpty || noMatch)
    if (this.document && this.document.body) {
      this.document.body.dataset.empty = libraryEmpty ? 'library' : (noMatch ? 'filter' : 'none')
    }
    // 書庫是空的時，匯出、選取與切換呈現方式沒有對象，停用
    for (const key of ['exportCSVBtn', 'exportJSONBtn', 'enterSelectionBtn', 'selectAllBtn', 'viewGridBtn', 'viewTableBtn']) {
      if (this.elements[key]) this.elements[key].disabled = libraryEmpty
    }
    if (emptyState.hidden) return

    const M = CONSTANTS.MESSAGES
    if (emptyStateTitle) emptyStateTitle.textContent = libraryEmpty ? M.LIBRARY_EMPTY_TITLE : M.NO_MATCH_TITLE
    if (emptyStateBody) {
      emptyStateBody.textContent = libraryEmpty ? M.LIBRARY_EMPTY_BODY : ''
      emptyStateBody.hidden = !libraryEmpty
    }
    if (emptyStateAction) {
      emptyStateAction.textContent = libraryEmpty ? M.LIBRARY_EMPTY_ACTION : M.NO_MATCH_ACTION
      emptyStateAction.onclick = libraryEmpty
        ? () => this._openFileUploader()
        : () => this.clearAllFilters()
    }
  }

  _openFileUploader () {
    const uploader = this.elements.fileUploader
    if (!uploader) return
    uploader.style.display = 'block'
    if (this.elements.jsonFileInput) this.elements.jsonFileInput.focus()
  }

  /**
   * 切換全選狀態（W6-012.7.1）
   *
   * 規則：
   * - 若當前已選取的書本數 === displayedBooks 數量，則清空選取
   * - 否則將 displayedBooks 中所有書本加入選取
   * - 切換後重新渲染表格以同步 UI
   */
  handleSelectAllToggle () {
    const displayed = this.filteredBooks || []
    const displayedIds = displayed.map(b => this._getBookId(b)).filter(id => id !== null)

    const allSelected = displayedIds.length > 0 &&
      displayedIds.every(id => this.selectedBookIds.has(id))

    if (allSelected) {
      // 清空 displayed 範圍內的選取（保留範圍外的已選，雖然當前 UI 只看到 displayed）
      displayedIds.forEach(id => this.selectedBookIds.delete(id))
    } else {
      displayedIds.forEach(id => this.selectedBookIds.add(id))
    }

    this.renderBooksTable(this.filteredBooks)
    this._renderBookGrid(this.filteredBooks)
    this._syncHeaderCheckboxState()
  }

  /**
   * 切換單筆書本的選取狀態（W6-012.7.1）
   * @param {string} bookId
   */
  handleRowCheckboxToggle (bookId) {
    if (!bookId) return
    if (this.selectedBookIds.has(bookId)) {
      this.selectedBookIds.delete(bookId)
    } else {
      this.selectedBookIds.add(bookId)
    }
    // 只 toggle 該 row 的視覺，不 re-render 整表（效能 + 不打斷使用者）
    this._updateRowSelectedClass(bookId)
    this._syncHeaderCheckboxState()
    this._syncTitlePressed(bookId)
  }

  /**
   * 取得書本唯一識別（W6-012.7.1）
   * @private
   */
  _getBookId (book) {
    if (!book) return null
    return book.id || book.bookId || null
  }

  /**
   * 同步 header checkbox 的 checked 狀態（W6-012.7.1）
   * @private
   */
  _syncHeaderCheckboxState () {
    this._syncSelectionSummary()
    const header = this.elements.selectAllHeaderCheckbox
    if (!header) return
    const displayed = this.filteredBooks || []
    const displayedIds = displayed.map(b => this._getBookId(b)).filter(id => id !== null)
    const allSelected = displayedIds.length > 0 &&
      displayedIds.every(id => this.selectedBookIds.has(id))
    header.checked = allSelected
  }

  /**
   * 已選本數：匯出只匯出選取的書，所以選取模式中在工具列寫出本數（0 本也寫）
   * @private
   */
  _syncSelectionSummary () {
    const summary = this.elements.selectionCount
    if (summary) {
      summary.hidden = !this.selectionMode
      summary.textContent = this.selectionMode ? `已選 ${this.selectedBookIds.size} 本` : ''
    }
  }

  /**
   * 更新單筆 row 的選取視覺（W6-012.7.1）
   * @private
   */
  _updateRowSelectedClass (bookId) {
    if (!this.elements.tableBody) return
    const checkbox = this.elements.tableBody.querySelector(
      `input.row-checkbox[data-book-id="${bookId}"]`
    )
    if (!checkbox) return
    const row = checkbox.closest('tr')
    if (!row) return
    if (this.selectedBookIds.has(bookId)) {
      row.classList.add('row-selected')
      checkbox.checked = true
    } else {
      row.classList.remove('row-selected')
      checkbox.checked = false
    }
  }

  // ========== 事件處理方法 ==========

  /**
   * 處理儲存系統載入完成事件
   *
   * @param {Object} eventData - 事件資料
   * @param {Array} eventData.books - 書籍資料陣列
   *
   * 負責功能：
   * - 接收載入完成的書籍資料
   * - 更新當前書籍列表
   * - 觸發頁面重新渲染
   */
  handleStorageLoadCompleted (eventData) {
    if (this._validateEventData(eventData, 'books')) {
      this._updateBooksData(eventData.books)
      this.updateDisplay()
    }
  }

  /**
   * 從 Chrome Storage 載入書籍資料
   *
   * 負責功能：
   * - 直接從 Chrome Storage 讀取書籍資料
   * - 處理載入錯誤和空資料狀況
   * - 更新頁面顯示
   */
  async loadBooksFromChromeStorage () {
    if (typeof chrome === 'undefined' || !chrome.storage) {
      // Logger 後備方案: 環境檢測警告
      // 設計理念: Chrome API 可用性檢測需要立即可見的警告
      // 後備機制: console.warn 確保環境問題能被立即發現
      // 使用場景: 非 Chrome Extension 環境或 API 不可用時的即時提醒
      // eslint-disable-next-line no-console
      console.warn('[WARNING] Chrome Storage API 不可用')
      return
    }

    try {
      this.showLoading('從儲存載入書籍資料...')

      // 多書城書目載入（1.6.0-W4-004）：合併所有書城的 {platform}_books storage key
      // 標籤名稱與分類一起讀進 tagMap / categoryMap，標籤欄才解析得出名稱
      const [books] = await Promise.all([
        loadAllPlatformBooks(),
        this._refreshTagMaps(),
        this._refreshBookNotes()
      ])

      if (books.length > 0) {
        this._updateBooksData(books)
        this.updateDisplay()
      } else {
        // Logger 後備方案: UI Component 狀態記錄
        // 設計理念: 空資料狀態需要明確記錄，便於使用者理解和開發者除錯
        // 後備機制: console.log 提供資料載入狀態的可見性
        // 使用場景: Chrome Storage 無書籍資料時的狀態說明
        // eslint-disable-next-line no-console
        console.log('Chrome Storage 中沒有書籍資料')
        this.hideLoading()
        // 顯示空資料狀態，但不顯示錯誤；走 updateDisplay，主區的空狀態與篩選欄才會一起更新
        this._updateBooksData([])
        this.updateDisplay()
      }
    } catch (error) {
      // Logger 後備方案: UI Component 關鍵錯誤記錄
      // 設計理念: Chrome Storage 載入失敗是嚴重錯誤，必須記錄
      // 後備機制: console.error 確保錯誤可見性，即使在無 Logger 環境
      // 使用場景: 頁面核心功能無法運作時的錯誤追蹤
      // eslint-disable-next-line no-console
      console.error('[ERROR] 從 Chrome Storage 載入書籍資料失敗:', error)
      this.showError('無法載入書籍資料: ' + error.message)
    }
  }

  /**
   * 處理提取完成事件
   *
   * @param {Object} eventData - 事件資料
   *
   * 負責功能：
   * - 處理新的書籍提取完成
   * - 觸發資料重新載入
   */
  handleExtractionCompleted (eventData) {
    this.handleReload()
  }

  /**
   * 處理書籍更新事件
   *
   * @param {Object} eventData - 事件資料
   *
   * 負責功能：
   * - 處理書籍資料更新
   * - 重新渲染頁面
   */
  handleBooksUpdate (eventData) {
    if (this._validateEventData(eventData, 'books')) {
      this._updateBooksData(eventData.books)
      this.applyCurrentFilter()
    }
  }

  /**
   * 處理搜尋輸入
   *
   * @param {string} searchTerm - 搜尋詞
   *
   * 負責功能：
   * - 根據搜尋詞篩選書籍
   * - 更新顯示的書籍列表
   * - 更新統計資訊
   */
  handleSearchInput (searchTerm) {
    this.searchTerm = searchTerm.toLowerCase().trim()
    this.applyCurrentFilter()
  }

  /**
   * 設定 readingStatus 篩選條件
   *
   * @param {string|null} status - readingStatus 值，null 表示顯示全部
   *
   * 業務規則：
   * - 設定特定狀態時只顯示該狀態的書籍
   * - 設定 null 時清除篩選顯示全部
   * - 與文字搜尋條件同時套用
   */
  setStatusFilter (status) {
    this.statusFilter = status
    this.applyCurrentFilter()
  }

  /**
   * 設定 Tag 篩選條件
   * @param {Set<string>} selectedTagIds - 已選 tag ID 集合
   * @param {'and'|'or'} mode - 篩選模式
   */
  setTagFilter (selectedTagIds, mode) {
    this.tagFilterState = { selectedTagIds, mode }
    this.applyCurrentFilter()
  }

  /**
   * 清除 Tag 篩選，恢復顯示全部
   */
  clearTagFilter () {
    this.tagFilterState = { selectedTagIds: new Set(), mode: 'or' }
    this.applyCurrentFilter()
  }

  /**
   * 應用當前篩選條件
   *
   * 篩選管線：狀態篩選 → Tag 篩選 → 文字搜尋 → 排序
   */
  applyCurrentFilter () {
    // 狀態篩選
    const statusFiltered = this.currentBooks.filter(book =>
      (!this.statusFilter || facets.getReadingStatus(book) === this.statusFilter) &&
      (!this.platformFilter || facets.getPlatformId(book) === this.platformFilter) &&
      facets.matchesImportance(book, this.importanceFilter)
    )

    // Tag 篩選
    const tagFiltered = this.tagFilterState.selectedTagIds.size === 0
      ? statusFiltered
      : statusFiltered.filter(book => {
        const bookTagIds = book.tagIds || []
        if (bookTagIds.length === 0) return false
        if (this.tagFilterState.mode === 'and') {
          return [...this.tagFilterState.selectedTagIds].every(id => bookTagIds.includes(id))
        }
        return bookTagIds.some(id => this.tagFilterState.selectedTagIds.has(id))
      })

    // 文字搜尋
    const base = !this.searchTerm
      ? tagFiltered
      : tagFiltered.filter(book => this._matchesSearch(book))

    this.filteredBooks = this._sortBooks(base)
    this.updateDisplay()
  }

  /**
   * 依工具列目前的排序設定排序（就地排序）
   * @private
   */
  _sortBooks (books) {
    const sortKey = this.elements.sortSelect ? this.elements.sortSelect.value : 'title'
    const direction = this.elements.sortDirection ? this.elements.sortDirection.value : 'asc'
    const sign = direction === 'desc' ? -1 : 1

    const normalizeTitle = (t) => (t || '').toString().toLowerCase()
    const getSource = (b) => this._formatBookSource(b)

    const compare = (a, b) => {
      if (sortKey === 'title') {
        return normalizeTitle(a.title).localeCompare(normalizeTitle(b.title)) * sign
      }
      if (sortKey === 'progress') {
        const pa = Number(a.progress || 0)
        const pb = Number(b.progress || 0)
        return (pa - pb) * sign
      }
      if (sortKey === 'source') {
        return String(getSource(a)).localeCompare(String(getSource(b))) * sign
      }
      return 0
    }

    return books.sort(compare)
  }

  // ========== Tag 顯示方法 ==========

  /**
   * 批量解析 tagIds 為顯示用資料
   * @param {string[]} tagIds - 書籍的 tagIds
   * @param {Map<string, Object>} tagMap - tag ID -> tag 物件的查找表
   * @param {Map<string, Object>} categoryMap - category ID -> category 物件的查找表
   * @returns {Array<{ tagId: string, tagName: string, categoryName: string, categoryColor: string }>}
   */
  resolveTagsForDisplay (tagIds, tagMap, categoryMap) {
    // 向後相容 proxy：支援 3 參數直接呼叫（測試使用）和無參數委派
    // 當明確傳入 tagMap/categoryMap 時，使用傳入的 Map 進行解析
    // 否則委派給 tagCellRenderer（使用 constructor 綁定的 getter）
    if (tagMap && categoryMap) {
      if (!Array.isArray(tagIds)) return []
      return tagIds.reduce((result, tagId) => {
        const tag = tagMap.get(tagId)
        if (!tag) return result
        const category = categoryMap.get(tag.categoryId) || {}
        result.push({
          tagId,
          tagName: tag.name,
          categoryName: category.name || '',
          categoryColor: category.color || ''
        })
        return result
      }, [])
    }
    return this.tagCellRenderer.resolveTagsForDisplay(tagIds)
  }

  /**
   * 更新頁面顯示
   *
   * 負責功能：
   * - 更新統計資訊
   * - 重新渲染書籍表格
   * - 隱藏載入和錯誤狀態
   */
  updateDisplay () {
    // 書庫變空時沒有可選的書，離開選取模式
    if (this.selectionMode && this.currentBooks.length === 0) {
      const focused = this.document.activeElement
      const onModeControl = [this.elements.exitSelectionBtn, this.elements.selectAllBtn].includes(focused)
      this._resetSelection()
      if (onModeControl && this.elements.searchBox) this.elements.searchBox.focus()
    }
    this.updateStatistics(this.filteredBooks)
    this.renderBooksTable(this.filteredBooks)
    this._renderFacetPanel()
    this._renderBookGrid(this.filteredBooks)
    this._renderEmptyState(this.filteredBooks)
    // 面板開著時清單重繪過：依 id 重新標示正在看的書
    this._syncDetailMarker()
    this.hideLoading()
    this.hideError()
  }

  /**
   * 更新統計資訊顯示
   *
   * @param {Array} books - 要統計的書籍陣列
   *
   * 負責功能：
   * - 更新總書籍數
   * - 更新顯示中的書籍數
   */
  updateStatistics (books) {
    if (this.elements.totalBooks) {
      this.elements.totalBooks.textContent = this.currentBooks.length.toString()
    }

    if (this.elements.displayedBooks) {
      this.elements.displayedBooks.textContent = books.length.toString()
    }
  }

  /**
   * 渲染書籍表格
   *
   * @param {Array} books - 要顯示的書籍陣列
   *
   * 負責功能：
   * - 清空現有表格內容
   * - 渲染書籍資料行
   * - 處理空資料狀態
   */
  renderBooksTable (books) {
    if (!this.elements.tableBody) return

    this.clearTableContent()

    if (!books || books.length === 0) {
      this.renderEmptyState()
      this._syncHeaderCheckboxState()
      return
    }

    this.renderBookRows(books)
    this._syncHeaderCheckboxState()
    this._syncTitlePressed()
  }

  /**
   * 清空表格內容
   */
  clearTableContent () {
    this.elements.tableBody.innerHTML = ''
  }

  /**
   * 渲染空資料狀態
   */
  renderEmptyState () {
    const emptyRow = this._createEmptyTableRow()
    this.elements.tableBody.appendChild(emptyRow)
  }

  /**
   * 渲染書籍資料行
   */
  renderBookRows (books) {
    books.forEach(book => {
      const row = this.createBookRow(book)
      this.elements.tableBody.appendChild(row)
    })
  }

  /**
   * 創建書籍資料行
   *
   * @param {Object} book - 書籍資料
   * @returns {HTMLElement} 表格行元素
   *
   * 負責功能：
   * - 創建單個書籍的表格行
   * - 格式化書籍資料顯示
   * - 處理缺失資料
   */
  createBookRow (book) {
    const row = this.document.createElement('tr')
    const rowData = this._formatBookRowData(book)

    // 選取 checkbox 欄位（W6-012.7.1）
    const bookId = this._getBookId(book)
    const selectCell = this.document.createElement('td')
    selectCell.className = 'select-col'
    if (bookId) {
      const checkbox = this.document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.className = 'row-checkbox'
      checkbox.setAttribute('data-book-id', bookId)
      checkbox.setAttribute('aria-label', '選取此書')
      if (this.selectedBookIds.has(bookId)) {
        checkbox.checked = true
        row.classList.add('row-selected')
      }
      checkbox.addEventListener('click', (e) => {
        e.stopPropagation()
        this.handleRowCheckboxToggle(bookId)
      })
      selectCell.appendChild(checkbox)
    }
    row.appendChild(selectCell)

    // XSS 防護：使用 DOM API 建立各欄位，避免 innerHTML 注入
    // cover 欄位：驗證 URL 協議後建立 img 元素
    const coverCell = this.document.createElement('td')
    coverCell.className = 'book-cover-cell'
    if (book.cover) {
      const isSafeUrl = /^https?:\/\//i.test(book.cover)
      if (isSafeUrl) {
        const img = this.document.createElement('img')
        img.src = book.cover
        img.alt = '封面'
        img.style.width = `${CONSTANTS.TABLE.COVER_SIZE.WIDTH}px`
        img.style.height = `${CONSTANTS.TABLE.COVER_SIZE.HEIGHT}px`
        img.style.objectFit = 'cover'
        coverCell.appendChild(img)
      } else {
        coverCell.textContent = CONSTANTS.TABLE.DEFAULT_COVER
      }
    } else {
      coverCell.textContent = CONSTANTS.TABLE.DEFAULT_COVER
    }
    row.appendChild(coverCell)

    // title, author, source, progress 欄位：使用 textContent 自動逸出
    const titleCell = this.document.createElement('td')
    titleCell.className = 'book-title-cell'
    // 書名是開詳情面板的按鈕（notes-and-series.md FR-5；狀態見 book-detail-panel-states.md）
    const titleBtn = this.document.createElement('button')
    titleBtn.type = 'button'
    titleBtn.className = 'book-title-btn'
    titleBtn.textContent = rowData.title
    if (bookId) titleBtn.dataset.bookId = bookId
    // 封面格與書名做同一件事，依當下模式決定（book-detail-panel-states.md〈入口〉）
    const activate = (e) => {
      e.stopPropagation()
      if (!this.selectionMode) this.openBookDetail(book, titleBtn)
      else if (bookId) this.handleRowCheckboxToggle(bookId)
    }
    titleBtn.addEventListener('click', activate)
    coverCell.addEventListener('click', activate)
    titleCell.appendChild(titleBtn)
    row.appendChild(titleCell)

    // author 欄位（W1-061.2）：authors=[] 時顯示 placeholder + tooltip
    // Why: 不是每條擷取路徑都取得到作者，空白會讓用戶分不出是沒取得還是顯示壞了
    const authorCell = this.document.createElement('td')
    authorCell.className = 'book-author-cell'
    if (rowData.authorIsMissing) {
      authorCell.textContent = CONSTANTS.TABLE.AUTHOR_PLACEHOLDER
      authorCell.setAttribute('title', CONSTANTS.TABLE.AUTHOR_TOOLTIP)
      authorCell.setAttribute('data-source-limited', 'authors')
    } else {
      authorCell.textContent = rowData.authors
    }
    row.appendChild(authorCell)

    const sourceCell = this.document.createElement('td')
    sourceCell.textContent = rowData.source
    row.appendChild(sourceCell)

    const progressCell = this.document.createElement('td')
    progressCell.textContent = rowData.progress
    row.appendChild(progressCell)

    // status 欄位：badge HTML 由內部生成（_formatBookRowData），非使用者輸入
    const statusCell = this.document.createElement('td')
    statusCell.innerHTML = rowData.status
    row.appendChild(statusCell)

    // 展開按鈕欄位：點擊切換標籤展開行
    const expandCell = this.document.createElement('td')
    expandCell.className = 'expand-col'
    const expandBtn = this.document.createElement('button')
    expandBtn.className = 'expand-toggle-btn'
    expandBtn.setAttribute('aria-label', '展開標籤')
    expandBtn.textContent = ''
    expandBtn.classList.add('expand-toggle-btn--collapsed')
    expandBtn.addEventListener('click', (e) => {
      e.stopPropagation()
      this._toggleTagExpandRow(row, book, expandBtn)
    })
    expandCell.appendChild(expandBtn)
    row.appendChild(expandCell)

    row.dataset.expanded = 'false'

    return row
  }

  /**
   * @private
   */
  _toggleTagExpandRow (row, book, toggleBtn) {
    const isExpanded = row.dataset.expanded === 'true'

    if (isExpanded) {
      const expandRow = row.nextElementSibling
      if (expandRow && expandRow.classList.contains('tag-expand-row')) {
        expandRow.remove()
      }
      row.dataset.expanded = 'false'
      toggleBtn.textContent = ''
      toggleBtn.classList.remove('expand-toggle-btn--expanded')
      toggleBtn.classList.add('expand-toggle-btn--collapsed')
      toggleBtn.setAttribute('aria-label', '展開標籤')
    } else {
      const expandRow = this.document.createElement('tr')
      expandRow.className = 'tag-expand-row'
      const expandTd = this.document.createElement('td')
      expandTd.setAttribute('colspan', CONSTANTS.TABLE.COLUMNS)
      const tagCell = this.tagCellRenderer.createTagCell(book.tagIds || [])
      while (tagCell.firstChild) {
        expandTd.appendChild(tagCell.firstChild)
      }
      expandRow.appendChild(expandTd)
      row.parentNode.insertBefore(expandRow, row.nextSibling)
      row.dataset.expanded = 'true'
      toggleBtn.textContent = ''
      toggleBtn.classList.remove('expand-toggle-btn--collapsed')
      toggleBtn.classList.add('expand-toggle-btn--expanded')
      toggleBtn.setAttribute('aria-label', '收合標籤')
    }
  }

  // ========== 狀態管理方法 ==========

  /**
   * 顯示載入狀態
   *
   * @param {string} message - 載入訊息
   *
   * 負責功能：
   * - 顯示載入指示器
   * - 更新載入訊息
   * - 設置載入狀態標記
   */
  showLoading (message = CONSTANTS.MESSAGES.DEFAULT_LOAD) {
    this.isLoading = true
    this._toggleElement('loadingIndicator', true)
    this._updateLoadingText(message)
  }

  /**
   * 隱藏載入狀態
   *
   * 負責功能：
   * - 隱藏載入指示器
   * - 清除載入狀態標記
   */
  hideLoading () {
    this.isLoading = false
    this._toggleElement('loadingIndicator', false)
  }

  /**
   * 顯示錯誤訊息
   *
   * @param {string} message - 錯誤訊息
   *
   * 負責功能：
   * - 顯示錯誤容器
   * - 更新錯誤訊息文字
   * - 隱藏載入狀態
   */
  showError (message) {
    this.hideLoading()
    this._toggleElement('errorContainer', true)
    this._updateErrorText(message)
  }

  /**
   * 隱藏錯誤訊息
   *
   * 負責功能：
   * - 隱藏錯誤容器
   */
  hideError () {
    this._toggleElement('errorContainer', false)
  }

  // ========== v3 canonical 匯出方法（委派至 BookDataExporter，book-interchange-v1） ==========

  /**
   * 處理 JSON 匯出（v3 canonical 路徑，W4-001）
   *
   * 接 BookDataExporter 的 canonical 路徑（傳 options.formatVersion=3.1.0），產出
   * book-interchange-v1 everything-as-tags 結構：
   * - root 含 format='book-interchange-v1' / formatVersion='3.1.0' / metadata / books / tagTree / series
   * - 書的筆記（book_notes）寫在各書的 notes，套書（book_series）寫在根層 series（notes-and-series.md FR-4）
   * - 逐書經 mapV1BookToCanonical 轉 canonical（author/platform/custom 等入 book.tags）
   * - tagTree 由 canonical books 的 tagIds/ccl 階層聚合（buildTagTree）
   *
   * 與 v2 路徑差異：v3 為 everything-as-tags，tagTree 由 book 物件自身欄位衍生，
   * 不需另傳 storage 的 tags/tagCategories 頂層區段，故無 _loadTagData 步驟。
   * selection-aware：透過 _getBooksForExport() 尊重 selectedBookIds。
   *
   * @returns {Promise<void>}
   */
  async handleExportJSONv3 () {
    const books = this._getBooksForExport()
    if (!books || books.length === 0) {
      alert(CONSTANTS.MESSAGES.NO_DATA_EXPORT)
      return
    }

    try {
      // 沒有 chrome.storage（非擴充功能環境）時沒有筆記與套書可寫；讀取失敗則整個匯出失敗，
      // 不默默少寫筆記
      const hasStorage = typeof chrome !== 'undefined' && chrome.storage
      const [notesById, series] = hasStorage
        ? await Promise.all([TagStorageAdapter.getBookNotes(), TagStorageAdapter.getBookSeries()])
        : [{}, []]
      const exporter = new BookDataExporter(books)
      const json = exporter.exportToJSON({
        formatVersion: CONSTANTS.EXPORT_V3.FORMAT_VERSION,
        notesById,
        series
      })
      this._triggerExportDownload(json, 'json', CONSTANTS.EXPORT_V3.JSON_MIME)
    } catch (error) {
      // 匯出失敗（序列化或 canonical 映射錯誤，如書缺 id/title）須讓使用者可見
      // eslint-disable-next-line no-console
      console.error('[ERROR] v3 canonical JSON 匯出失敗:', error)
      this.showError('JSON 匯出失敗: ' + (error && error.message ? error.message : error))
    }
  }

  // ========== v2 CSV 匯出方法（委派至 BookDataExporter，Interchange Format v2） ==========
  // 註：v2 JSON 匯出方法（handleExportJSONv2）已於 W4-007 移除（v3 為唯一 JSON 匯出入口，
  // reality-test 確認 v2 JSON 無前向消費者）。CSV v2 仍為 spreadsheet 受眾的主要匯出格式，保留。

  /**
   * 處理 CSV 匯出（v2 路徑，W1-042.1）
   *
   * 改接 BookDataExporter 的 v2 路徑，產出符合 csv-export-spec v2 的 CSV：
   * - headers 為英文欄位名（id,title,authors,...,readingStatus,tagIds,tagNames,tagCategories）
   * - 衍生欄位 tagNames / tagCategories 由 tagIds 解析
   *
   * @returns {Promise<void>}
   */
  async handleExportCSVv2 () {
    const books = this._getBooksForExport()
    if (!books || books.length === 0) {
      alert(CONSTANTS.MESSAGES.NO_DATA_EXPORT)
      return
    }

    try {
      const { tags, tagCategories } = await this._loadTagData()
      const exporter = new BookDataExporter(books)
      const csv = exporter.exportToCSV({
        formatVersion: CONSTANTS.EXPORT_V2.FORMAT_VERSION,
        fieldPreset: CONSTANTS.EXPORT_V2.FIELD_PRESET,
        tags,
        tagCategories,
        // W1-061.2: overview 匯出明示 source limitation 給用戶；Excel/LibreOffice/pandas 容忍 # 註解列
        includeSourceLimitations: true
      })
      this._triggerExportDownload(csv, 'csv', CONSTANTS.EXPORT_V2.CSV_MIME)
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('[ERROR] v2 CSV 匯出失敗:', error)
      this.showError('CSV 匯出失敗: ' + (error && error.message ? error.message : error))
    }
  }

  /**
   * 取得待匯出的書籍清單（selection-aware）
   *
   * CSV、JSON 匯出與複製共用：
   * - 有選取時取全部已選的書（含目前被搜尋或篩選藏起來的），照目前的排序設定
   * - 沒有選取時取篩選結果
   *
   * @private
   * @returns {Array} 待匯出書籍陣列
   */
  _getBooksForExport () {
    if (this.selectedBookIds.size === 0) return this.filteredBooks
    return this._sortBooks(this.currentBooks.filter(b => this.selectedBookIds.has(this._getBookId(b))))
  }

  /**
   * 把標籤與分類讀進 tagMap / categoryMap
   *
   * 書目只存 tagIds，標籤欄要靠這兩個 Map 解析出名稱與分類；沒讀進來時每本書
   * 都只顯示「未分類」。載入書目與 tags / tag_categories 變更時呼叫。
   *
   * @private
   * @returns {Promise<void>}
   */
  async _refreshTagMaps () {
    try {
      const { tags, tagCategories } = await this._loadTagData()
      this.tagMap = new Map(tags.map((tag) => [tag.id, tag]))
      this.categoryMap = new Map(tagCategories.map((category) => [category.id, category]))
    } catch (error) {
      // 標籤讀取失敗不擋書目顯示：標籤欄退回「未分類」
      // eslint-disable-next-line no-console
      console.warn('[WARNING] 讀取標籤資料失敗:', error)
    }
  }

  /**
   * 從 Chrome Storage 讀取 tags 與 tagCategories
   *
   * 透過 TagStorageAdapter 讀取對應 storage key（tags / tag_categories），供
   * _refreshTagMaps 與 v2 匯出共用（v2 匯出需要完整的 tags / tagCategories 頂層區段）。
   * 非 Chrome Extension 環境（如測試）或 storage 無資料時退回空陣列。
   *
   * @private
   * @returns {Promise<{tags: Array, tagCategories: Array}>}
   */
  async _loadTagData () {
    if (typeof chrome === 'undefined' || !chrome.storage) {
      return { tags: [], tagCategories: [] }
    }
    const [tags, tagCategories] = await Promise.all([
      TagStorageAdapter.getAllTags(),
      TagStorageAdapter.getAllTagCategories()
    ])
    return {
      tags: Array.isArray(tags) ? tags : [],
      tagCategories: Array.isArray(tagCategories) ? tagCategories : []
    }
  }

  /**
   * 觸發 v2 匯出檔案下載
   *
   * 以 this.document 建立隱藏 anchor 並觸發 click，與 BookExporter 的下載
   * 機制一致（不使用 BookDataExporter.downloadFile，因其依賴 global.document）。
   *
   * @private
   * @param {string} content - 檔案內容
   * @param {string} extension - 副檔名（不含點，如 'json' / 'csv'）
   * @param {string} mimeType - MIME 類型
   */
  _triggerExportDownload (content, extension, mimeType) {
    const blob = new Blob([content], { type: mimeType })
    const date = new Date().toISOString().slice(0, 10)
    const filename = `${CONSTANTS.EXPORT_V2.FILENAME_PREFIX}${date}.${extension}`

    const link = this.document.createElement('a')
    const url = URL.createObjectURL(blob)

    link.setAttribute('href', url)
    link.setAttribute('download', filename)
    link.style.visibility = 'hidden'

    this.document.body.appendChild(link)
    link.click()
    this.document.body.removeChild(link)

    URL.revokeObjectURL(url)
  }

  /**
   * 處理重新載入操作
   *
   * 負責功能：
   * - 從 Chrome Storage 重新載入資料
   * - 顯示載入狀態
   * - 重置搜尋條件
   */
  async handleReload () {
    this._resetSearchState()

    // 優先使用 Chrome Storage 載入
    if (typeof chrome !== 'undefined' && chrome.storage) {
      await this.loadBooksFromChromeStorage()
    } else {
      // 降級方案：使用事件系統
      this.showLoading(CONSTANTS.MESSAGES.RELOAD)
      this._emitStorageLoadRequest('overview-reload')
    }
  }

  // ========== 匯入流程委派（W1-048.5.1） ==========
  // 匯入相關職責（modal、檔案載入、持久化分流）已抽出至 ImportFlowController。
  // 本 controller 保留 promptImportMode / handleFileLoad 作薄包裝，
  // 維持既有測試（import-mode-modal.test.js 等）對 controller 的呼叫介面不變。

  /**
   * 顯示匯入模式選擇 modal，回傳使用者選擇的模式（UC-04 / IMP-E）
   *
   * 薄包裝：委派至 importFlowController.promptImportMode。回傳 Promise，
   * resolve 值為 'overwrite' / 'merge' / null（取消）或內部哨兵值（modal DOM 缺失）。
   *
   * @returns {Promise<'overwrite' | 'merge' | null | symbol>}
   */
  promptImportMode () {
    return this.importFlowController.promptImportMode()
  }

  /**
   * 顯示空檔案覆蓋二次確認 modal（UC-04 / W1-049）
   *
   * 薄包裝：委派至 importFlowController.confirmEmptyFileOverwrite。回傳 Promise<boolean>，
   * true 表示使用者明確確認清空，false 表示取消或 DOM 缺失（安全 default）。
   *
   * @param {number} currentBookCount - 目前書庫的書目數（用於動態文案）
   * @returns {Promise<boolean>}
   */
  confirmEmptyFileOverwrite (currentBookCount) {
    return this.importFlowController.confirmEmptyFileOverwrite(currentBookCount)
  }

  /**
   * 處理檔案載入操作（委派至 ImportFlowController）
   *
   * 薄包裝：委派至 importFlowController.execute。完整流程（驗證 → modal →
   * 讀檔 → 持久化 → UI 更新）由 ImportFlowController 編排，本方法僅作對外
   * 入口，呼叫端介面不變。
   *
   * @param {File} file - 要載入的檔案
   * @returns {Promise<void>} 載入完成 Promise
   */
  async handleFileLoad (file) {
    return this.importFlowController.execute(file)
  }

  // EventHandler 抽象方法實現

  // ========== 私有輔助方法 ==========

  /**
   * 驗證事件資料的有效性
   * @private
   */
  _validateEventData (eventData, property) {
    return eventData && eventData[property] && Array.isArray(eventData[property])
  }

  /**
   * 更新書籍資料
   * @private
   */
  _updateBooksData (books) {
    this.currentBooks = books
    this.filteredBooks = [...books]
    this._pruneSelection()
  }

  /**
   * 書目換掉後，已不存在的書移出選取，已選本數跟著更新
   * @private
   */
  _pruneSelection () {
    if (this.selectedBookIds.size === 0) return
    const existing = new Set(this.currentBooks.map(b => this._getBookId(b)))
    for (const id of this.selectedBookIds) {
      if (!existing.has(id)) this.selectedBookIds.delete(id)
    }
    this._syncHeaderCheckboxState()
  }

  /**
   * 切換元素的顯示/隱藏狀態
   * @private
   */
  _toggleElement (elementKey, show) {
    const element = this.elements[elementKey]
    if (element) {
      element.style.display = show ? 'block' : 'none'
    }
  }

  /**
   * 更新載入文字
   * @private
   */
  _updateLoadingText (message) {
    if (this.cachedElements.loadingText) {
      this.cachedElements.loadingText.textContent = message
    }
  }

  /**
   * 更新錯誤文字
   * @private
   */
  _updateErrorText (message) {
    if (this.elements.errorMessage && message) {
      this.elements.errorMessage.textContent = message
    }
  }

  /**
   * 創建空表格行
   * @private
   */
  _createEmptyTableRow () {
    const emptyRow = this.document.createElement('tr')
    emptyRow.innerHTML = `
      <td colspan="${CONSTANTS.TABLE.COLUMNS}" class="table-empty-cell">
        ${CONSTANTS.MESSAGES.EMPTY_BOOKS}
      </td>
    `
    return emptyRow
  }

  /**
   * 格式化書籍行資料
   * @private
   */
  _formatBookRowData (book) {
    const { WIDTH, HEIGHT } = CONSTANTS.TABLE.COVER_SIZE
    // 舊資料缺 readingStatus 時由進度推導，與篩選欄的分組一致
    const readingStatus = facets.getReadingStatus(book)

    // authors 處理（W1-061.2）：
    // - Array 且非空：以「、」分隔顯示
    // - Array 空 / undefined / null：標記為 missing，由 createBookRow 顯示 placeholder + tooltip
    const authorsArray = Array.isArray(book.authors) ? book.authors : []
    const authorIsMissing = authorsArray.length === 0
    const authors = authorIsMissing ? '' : authorsArray.join('、')

    return {
      cover: book.cover
        ? `<img src="${book.cover}" alt="封面" style="width: ${WIDTH}px; height: ${HEIGHT}px; object-fit: cover;">`
        : CONSTANTS.TABLE.DEFAULT_COVER,
      title: book.title || '未知書名',
      authors,
      authorIsMissing,
      source: this._formatBookSource(book),
      progress: book.progress ? `${book.progress}%` : '-',
      // readingStatus 是 schema 的固定列舉；顯示中文，原值留在 data-status 給樣式用
      status: `<span class="reading-status-badge" data-status="${readingStatus}">${facets.getStatusLabel(readingStatus)}</span>`
    }
  }

  /**
   * 封面網格的卡片資料（文字一律經 textContent 寫入，這裡不組 HTML）
   * @private
   */
  _formatBookCardData (book) {
    const row = this._formatBookRowData(book)
    const readingStatus = facets.getReadingStatus(book)
    const progress = Math.max(0, Math.min(100, Math.round(Number(book.progress) || 0)))
    return {
      title: row.title,
      authors: row.authors,
      authorIsMissing: row.authorIsMissing,
      source: row.source,
      statusValue: readingStatus,
      statusLabel: facets.getStatusLabel(readingStatus),
      progress
    }
  }

  /**
   * 格式化書城來源顯示
   * @private
   * @param {Object} book - 書籍資料
   * @returns {string} 格式化的書城來源
   */
  _formatBookSource (book) {
    // 優先使用 tags 陣列
    // 書城 id 換成顯示名稱（readmoo → Readmoo、books_com_tw → 博客來）；不認得的值原樣顯示
    const label = facets.getPlatformLabel
    if (Array.isArray(book.tags) && book.tags.length > 0) {
      // 如果有多個來源，顯示所有，以頓號分隔
      return book.tags.map(label).join('、')
    }

    // 其次使用單一 tag 或 store 字段
    if (book.tag) {
      return label(book.tag)
    }

    if (book.store) {
      return label(book.store)
    }

    // 最後檢查 source 字段
    if (book.source) {
      return label(book.source)
    }

    // 默認值
    return label('readmoo')
  }

  /**
   * 重置搜尋狀態
   * @private
   */
  _resetSearchState () {
    this.searchTerm = ''
    if (this.elements.searchBox) {
      this.elements.searchBox.value = ''
    }
  }

  /**
   * 發送儲存載入請求
   * @private
   */
  _emitStorageLoadRequest (source) {
    if (this.eventBus) {
      this.eventBus.emit(CONSTANTS.EVENTS.STORAGE_LOAD_REQUEST, {
        source,
        timestamp: Date.now()
      })
    }
  }

  /**
   * 更新UI與書籍資料
   * @private
   * @param {Array} books - 書籍陣列
   */
  _updateUIWithBooks (books) {
    this._updateBooksData(books)
    this.updateDisplay()
  }

  /**
   * 打開書的詳情面板（notes-and-series.md FR-5）
   *
   * @param {Object} book
   * @param {HTMLElement} [trigger] - 這本書的書名按鈕，關閉後焦點回到這裡
   */
  openBookDetail (book, trigger) {
    if (!this.document || !book) return
    if (!this.detailPanel) {
      this.detailPanel = new BookDetailPanel({
        document: this.document,
        storage: TagStorageAdapter,
        // 書的筆記改了：搜尋重讀（FR-6）
        onBookNotesChanged: () => {
          this._refreshBookNotes().then(() => {
            if (this.searchTerm) this.updateDisplay()
          })
        },
        fallbackFocus: () => this.document.getElementById('searchBox'),
        onShow: (shown) => {
          this.detailBookId = this._getBookId(shown)
          this._syncDetailMarker()
        },
        onHide: () => {
          this.detailBookId = null
          this._syncDetailMarker()
        }
      })
      const win = this.document.defaultView
      if (win) win.addEventListener('resize', () => this._revealDetailBook({ scroll: false }))
    }
    this.detailPanel.open(book, this._formatBookCardData(book), trigger)
  }

  /**
   * 標示面板正在看的那本書，並讓它不被面板擋住；沒有開面板、或那本書不在畫面上時清掉
   * @private
   */
  _syncDetailMarker () {
    if (!this.document) return
    for (const root of [this.elements.bookGrid, this.elements.tableBody]) {
      if (!root) continue
      root.querySelectorAll('.is-detail-open').forEach(node => node.classList.remove('is-detail-open'))
    }
    const marked = this._findDetailItem()
    if (marked) marked.classList.add('is-detail-open')
    this._revealDetailBook()
  }

  /**
   * 目前檢視中代表那本書的元素：封面檢視是卡片，表格檢視是整列
   * @private
   * @returns {HTMLElement|null}
   */
  _findDetailItem () {
    if (!this.detailBookId) return null
    const isGrid = this.viewMode === 'grid'
    const root = isGrid ? this.elements.bookGrid : this.elements.tableBody
    if (!root) return null
    const id = String(this.detailBookId)
    const node = [...root.querySelectorAll(isGrid ? '.book-card[data-book-id]' : '.book-title-btn[data-book-id]')]
      .find(item => item.dataset.bookId === id)
    if (!node) return null
    return isGrid ? node : node.closest('tr')
  }

  /**
   * 依封面與面板的位置左移 .ov-body、捲動頁面
   * @private
   * @param {Object} [options]
   * @param {boolean} [options.scroll] - 視窗大小改變時只重算左移量
   */
  _revealDetailBook ({ scroll = true } = {}) {
    const win = this.document.defaultView
    if (!win) return
    const body = this.document.querySelector('.ov-body')
    const item = this._findDetailItem()
    if (!item) {
      if (body) body.style.left = ''
      return
    }
    const cover = item.querySelector('.book-card-cover, .book-cover-cell img') ||
      item.querySelector('.book-cover-cell') || item
    const rect = cover.getBoundingClientRect()
    // 已經左移過（含動畫中途）時，換算回沒有左移的位置
    const applied = body ? parseFloat(win.getComputedStyle(body).left) || 0 : 0
    const stickyBottoms = [...this.document.querySelectorAll('.ov-top, .ov-tools, #booksTable th')]
      .map(node => node.getBoundingClientRect().bottom)
    const panel = this.detailPanel && this.detailPanel.panel
    const offsets = computeRevealOffsets({
      cover: { left: rect.left - applied, right: rect.right - applied, top: rect.top, bottom: rect.bottom },
      item: item.getBoundingClientRect(),
      viewportWidth: this.document.documentElement.clientWidth,
      viewportHeight: this.document.documentElement.clientHeight,
      panelWidth: panel ? panel.offsetWidth : 0,
      visibleTop: Math.max(0, ...stickyBottoms)
    })
    if (body) body.style.left = offsets.shiftLeft ? `-${offsets.shiftLeft}px` : ''
    if (scroll && offsets.scrollBy) win.scrollBy(0, offsets.scrollBy)
  }

  /**
   * 重讀書的筆記；讀不到時當成沒有筆記（搜尋只少比對筆記，不擋頁面）
   * @returns {Promise<void>}
   */
  async _refreshBookNotes () {
    try {
      const notes = await TagStorageAdapter.getBookNotes()
      this.bookNotes = notes && typeof notes === 'object' ? notes : {}
    } catch (_e) {
      this.bookNotes = {}
    }
  }

  /**
   * 文字搜尋：書名或書的筆記含搜尋詞（FR-6；套書筆記不參與）
   * @param {Object} book
   * @returns {boolean}
   */
  _matchesSearch (book) {
    if (book.title && book.title.toLowerCase().includes(this.searchTerm)) return true
    const notes = this.bookNotes && this.bookNotes[book.id]
    return Boolean(notes && typeof notes.text === 'string' &&
      notes.text.toLowerCase().includes(this.searchTerm))
  }

  /**
   * 匯入完成：筆記被檔案較新的版本取代時說明本數與套數，兩個都是 0 時隱藏
   * （notes-and-series.md FR-3「結果」）
   *
   * @param {{ notesReplacedBooks?: number, notesReplacedSeries?: number }} [result]
   */
  _showImportNotice (result) {
    const el = this.document && this.document.getElementById('importNotice')
    if (!el) return
    const books = (result && result.notesReplacedBooks) || 0
    const series = (result && result.notesReplacedSeries) || 0
    const parts = []
    if (books > 0) parts.push(`${books} 本書`)
    if (series > 0) parts.push(`${series} 套書`)
    if (parts.length === 0) {
      el.hidden = true
      el.textContent = ''
      return
    }
    el.textContent = `${parts.join('、')}的筆記被較新的版本取代，可在筆記裡還原`
    el.hidden = false
  }

  // ========== EventHandler 抽象方法實現 ==========

  /**
   * 取得支援的事件類型
   *
   * @returns {string[]} 支援的事件類型列表
   */
  getSupportedEvents () {
    return [...CONSTANTS.EVENTS.SUPPORTED]
  }

  /**
   * 處理事件的主要邏輯
   *
   * @param {Object} event - 事件物件
   * @returns {Promise<boolean>} 處理結果
   */
  async process (event) {
    const { type: eventType, data: eventData } = event

    try {
      switch (eventType) {
        case 'STORAGE.LOAD.COMPLETED':
          this.handleStorageLoadCompleted(eventData)
          break
        case 'EXTRACTION.COMPLETED':
          this.handleExtractionCompleted(eventData)
          break
        case 'UI.BOOKS.UPDATE':
          this.handleBooksUpdate(eventData)
          break
        default:
          return false
      }

      return true
    } catch (error) {
      // Logger 後備方案: UI Component 事件處理錯誤
      // 設計理念: 事件處理失敗是控制器層級的嚴重錯誤，必須記錄
      // 後備機制: console.error 確保事件處理錯誤的可追蹤性
      // 使用場景: Overview 控制器事件處理失敗時的錯誤記錄
      // eslint-disable-next-line no-console
      console.error(`Overview 控制器處理事件失敗: ${eventType}`, error)
      throw error
    }
  }

  /**
   * 取得當前狀態
   *
   * @returns {Object} 當前狀態資訊
   */
  getStatus () {
    return {
      name: this.name,
      isLoading: this.isLoading,
      booksCount: this.currentBooks.length,
      filteredCount: this.filteredBooks.length,
      searchTerm: this.searchTerm,
      lastUpdate: new Date().toISOString()
    }
  }

  // ========== 歷史備註 ==========
  // W1-048.1 Stage C.7：移除三個 test-only proxy 方法（_handleFileContent /
  // _validateFileBasics / _validateFileSize）；測試已遷移至 importer public API
  // （validate / read / parseContent）。handleFileLoad 為唯一對外匯入入口。
  //
  // W1-048.5.1：移除 _handleDuplicateBooks（DuplicateBookMerger 委派方法）。
  // 該方法為孤兒 proxy，生產路徑（handleFileLoad → TagStorageAdapter.mergeAllData）
  // 未呼叫。對應測試（duplicate-handling-v2 / overview-import-duplicate-handling）
  // 連同 src/overview/duplicate-book-merger.js 整檔一併刪除。
}

// 瀏覽器環境：將 OverviewPageController 定義為全域變數
if (typeof window !== 'undefined') {
  window.OverviewPageController = OverviewPageController
}

// Node.js 環境：保持 CommonJS 匯出
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { OverviewPageController }
}
