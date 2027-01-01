/**
 * manifest 權限白名單，由 validate-manifest.js 與 validate-build.js 共用
 *
 * manifest.json 是權限的正本；本檔是發版前的人工登記。manifest 新增權限時
 * 在這裡明確加一筆，否則 validate:manifest:prod 失敗、無法發版。
 * 不從 manifest 推導：自己比對自己擋不下誤加的權限。
 */

const ALLOWED_PERMISSIONS = [
  'storage',
  'unlimitedStorage', // 筆記儲存量，docs/spec/notes-and-series.md FR-2
  'activeTab',
  'tabs' // 跨視窗比對總覽頁網址，避免重複開啟
]

// 每個支援的書城一筆，逐字比對，不接受萬用網域
const ALLOWED_HOST_PERMISSIONS = [
  '*://*.readmoo.com/*',
  '*://*.books.com.tw/*',
  '*://*.kobo.com/*'
]

module.exports = {
  ALLOWED_PERMISSIONS,
  ALLOWED_HOST_PERMISSIONS
}
