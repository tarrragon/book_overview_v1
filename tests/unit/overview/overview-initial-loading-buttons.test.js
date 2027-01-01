/**
 * 總覽頁第一次讀完書目之前，匯出、選取與切換呈現方式的按鈕停用
 *
 * 初始狀態寫在 overview.html，所以這裡載入真正的 overview.html，不用手寫的 DOM
 */
const fs = require('fs')
const path = require('path')

const OVERVIEW_HTML = fs.readFileSync(path.resolve(__dirname, '../../../src/overview/overview.html'), 'utf8')
  .replace(/<script[\s\S]*?<\/script>/g, '')

const BUTTON_IDS = ['exportCSVBtn', 'exportJSONBtn', 'enterSelectionBtn', 'selectAllBtn', 'viewGridBtn', 'viewTableBtn']
const EXPORT_BUTTON_IDS = ['exportCSVBtn', 'exportJSONBtn']
const BOOKS = [{ id: 'b1', title: '雪國', authors: ['川端康成'], progress: 0, tagIds: [] }]

describe('總覽頁第一次讀取完成前的按鈕', () => {
  const originalChrome = global.chrome
  const originalAlert = global.alert
  let controller
  let TagStorageAdapter
  let pendingReads

  const byId = (id) => document.getElementById(id)
  const disabledStates = () => Object.fromEntries(BUTTON_IDS.map((id) => [id, byId(id).disabled]))
  const allButtons = (disabled) => Object.fromEntries(BUTTON_IDS.map((id) => [id, disabled]))
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

  beforeEach(() => {
    document.documentElement.innerHTML = OVERVIEW_HTML
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'warn').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
    global.alert = jest.fn()

    // 書目的讀取停在這裡，由各測試決定何時成功或失敗
    pendingReads = []
    global.chrome = {
      storage: {
        local: { get: jest.fn(() => new Promise((resolve, reject) => pendingReads.push({ resolve, reject }))) },
        onChanged: { addListener: jest.fn() }
      }
    }

    jest.resetModules()
    TagStorageAdapter = require('src/storage/adapters/tag-storage-adapter')
    jest.spyOn(TagStorageAdapter, 'getAllTags').mockResolvedValue([])
    jest.spyOn(TagStorageAdapter, 'getAllTagCategories').mockResolvedValue([])
    jest.spyOn(TagStorageAdapter, 'getBookNotes').mockResolvedValue({})
    jest.spyOn(TagStorageAdapter, 'getBookSeries').mockResolvedValue([])
    const { OverviewPageController } = require('src/overview/overview-page-controller')
    controller = new OverviewPageController(null, document)
    jest.spyOn(controller, '_triggerExportDownload').mockImplementation(() => {})
  })

  afterEach(() => {
    jest.restoreAllMocks()
    global.chrome = originalChrome
    global.alert = originalAlert
  })

  test('讀取延遲中按鈕停用，按匯出不出現「沒有資料可以匯出」', async () => {
    controller.loadBooksFromChromeStorage()
    await flush()
    expect(pendingReads).toHaveLength(1)
    EXPORT_BUTTON_IDS.forEach((id) => byId(id).click())
    await flush()
    expect(global.alert).not.toHaveBeenCalled()
    expect(disabledStates()).toEqual(allButtons(true))
  })

  test('讀完有書：按鈕啟用，匯出可用', async () => {
    const loading = controller.loadBooksFromChromeStorage()
    pendingReads[0].resolve({ readmoo_books: { books: BOOKS } })
    await loading
    expect(disabledStates()).toEqual(allButtons(false))
    EXPORT_BUTTON_IDS.forEach((id) => byId(id).click())
    await flush()
    expect(global.alert).not.toHaveBeenCalled()
    expect(controller._triggerExportDownload.mock.calls.map((call) => call[1]).sort()).toEqual(['csv', 'json'])
  })

  test('讀完沒有書：按鈕維持停用', async () => {
    const loading = controller.loadBooksFromChromeStorage()
    pendingReads[0].resolve({})
    await loading
    expect(document.body.dataset.empty).toBe('library')
    expect(disabledStates()).toEqual(allButtons(true))
  })

  test('讀取失敗時維持停用，重新載入成功後啟用', async () => {
    const loading = controller.loadBooksFromChromeStorage()
    pendingReads[0].reject(new Error('讀取失敗'))
    await loading
    expect(byId('errorContainer').style.display).not.toBe('none')
    expect(disabledStates()).toEqual(allButtons(true))

    byId('reloadBtn').click()
    pendingReads[1].resolve({ readmoo_books: { books: BOOKS } })
    await flush()
    expect(disabledStates()).toEqual(allButtons(false))
  })

  test('Chrome Storage 不可用時，匯入檔案後啟用', async () => {
    global.chrome = undefined
    await controller.loadBooksFromChromeStorage()
    expect(disabledStates()).toEqual(allButtons(true))

    jest.spyOn(controller, 'promptImportMode').mockResolvedValue('overwrite')
    jest.spyOn(TagStorageAdapter, 'replaceAllData').mockResolvedValue({ success: true, counts: {} })
    const file = new File([JSON.stringify(BOOKS)], 'books.json', { type: 'application/json' })
    await controller.handleFileLoad(file)
    expect(controller.books).toHaveLength(1)
    expect(disabledStates()).toEqual(allButtons(false))
  })
})
