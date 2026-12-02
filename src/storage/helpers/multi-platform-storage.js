const { PLATFORM_IDS, platformBooksKey } = require('src/background/constants/module-constants')

/**
 * 讀取所有書城的書目並合併為單一陣列（每個書城的值可能是 { books: [...] } 或直接是陣列）
 * @returns {Promise<Array>} 合併後的書目陣列（每本書含 source 欄位）
 */
async function loadAllPlatformBooks () {
  const allKeys = Object.values(PLATFORM_IDS).map(platformBooksKey)
  const result = await chrome.storage.local.get(allKeys)
  const merged = []
  for (const key of allKeys) {
    // 書目的值有兩種寫法：{ books: [...] }（提取時寫的），或直接是陣列（storage 原本沒有這個 key 時
    // saveBooksWrapper 寫的、資料遷移寫的）；兩種都要讀，否則匯入到空的書庫之後重開頁面會看不到書
    const data = result[key]
    const books = Array.isArray(data) ? data : data?.books
    if (Array.isArray(books) && books.length > 0) {
      merged.push(...books)
    }
  }
  return merged
}

module.exports = { loadAllPlatformBooks }
