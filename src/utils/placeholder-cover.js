/**
 * Readmoo 封面佔位圖判定。
 *
 * 書庫頁尚未載入的封面是 /images/openbook.png 之類的佔位圖。
 * 擷取端（等封面載入）與合併端（不讓佔位圖蓋掉本機封面）共用同一份判定。
 */
const PLACEHOLDER_COVER_PATTERN = /openbook|\/images\/(undefined|placeholder|default)/i

function isPlaceholderCover (url) {
  return typeof url === 'string' && PLACEHOLDER_COVER_PATTERN.test(url)
}

module.exports = { PLACEHOLDER_COVER_PATTERN, isPlaceholderCover }
