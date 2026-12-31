/**
 * Popup Component Rules（SSOT 來源模組，1.5.0-W6-001）
 *
 * 業務情境（PROP-013 工作項 4）：popup.html 內嵌 `<style>` 的共用元件樣式
 *   （卡片 / 狀態指示 / 按鈕 / 文字 / 標頭 / 進度條 / 佈局容器 / 摺疊元件，
 *   共 31 條 rule block 含 @keyframes pulse；原 32 條，1.5.0-W6-012 合併
 *   .progress-bar/.progress-fill 逐字重複宣告為群組選擇器）遷入 design-system.css，
 *   頁面專屬佈局（body / .header / .content / .version）豁免保留於 popup.html。
 *
 * 定位：generator（scripts/generate-design-system-css.js）的第 5 個來源模組，
 *   與 colors / spacing / typography / shadows 同為 SSOT——generator 管結構
 *   （區段註解由 buildCss() push），本模組管規則內容。
 *
 * 維護約束：
 *   - 規則值一律引用 var(--*) token，禁止 raw hex 色碼
 *     （tests/unit/design-system-css-snapshot.test.js C4 守護）。
 *   - 選擇器清單與 tests/unit/helpers/popup-migrated-selectors.js 對齊
 *     （C1 存在性 + S2 不並存斷言鏈攔漂移）。
 *   - 禁止直接編輯 design-system.css（AUTO-GENERATED），改本模組後執行
 *     node scripts/generate-design-system-css.js 重生成。
 *
 * @see docs/work-logs/v1/v1.5/v1.5.0/tickets/1.5.0-W6-001.md Solution Phase 3a 第 2 節
 */

const COMPONENT_RULES = `
/* 卡片：權重三級，次階 panel 為預設（狀態 / 進度 / 結果 / 頁面資訊卡） */
.status-card {
  background: var(--color-panel);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  padding: var(--spacing-md);
  margin-bottom: var(--spacing-md);
}

/* 主階 primary surface：主操作卡升 surface 白底 + sm shadow，成為視覺重心 */
.status-card.primary-surface {
  background: var(--color-surface);
  border: none;
  border-radius: var(--radius-md);
  padding: var(--spacing-lg);
  box-shadow: 0 2px 8px var(--shadow-color-sm);
}

.error-card {
  background-color: var(--color-error-light);
  border: 1px solid var(--color-error-light);
  color: var(--color-error);
}

/* 狀態指示 */
.status-indicator {
  display: flex;
  align-items: center;
  gap: var(--spacing-sm);
  margin-bottom: var(--spacing-sm);
}

.status-dot {
  width: var(--spacing-sm);
  height: var(--spacing-sm);
  border-radius: 50%;
  background: var(--color-success);
}

.status-dot.loading {
  background: var(--color-warning);
  animation: pulse 1.5s ease-in-out infinite;
}

.status-dot.error {
  background: var(--color-error);
}

@keyframes pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

/* 按鈕主次三級：radius 去 pill（sm 8px，對齊資料工具類別） */
.button {
  width: 100%;
  padding: var(--spacing-sm) var(--spacing-md);
  border: none;
  border-radius: var(--radius-sm);
  font-size: var(--font-size-body-large);
  font-weight: var(--font-weight-medium);
  cursor: pointer;
  transition: all 0.2s ease;
  margin-bottom: var(--spacing-sm);
}

.button.primary {
  background: var(--color-primary);
  color: var(--color-surface);
  font-weight: var(--font-weight-semi-bold);
}

.button.primary:hover {
  background: var(--color-primary-dark);
}

.button.secondary {
  background: var(--color-panel);
  color: var(--color-on-background);
  border: 1px solid var(--color-border);
  font-size: var(--font-size-body-medium);
}

.button.secondary:hover {
  background: var(--color-primary-lightest);
}

.button.danger {
  background: var(--color-error);
  color: var(--color-surface);
}

.button.danger:hover {
  background: var(--color-error);
  opacity: 0.9;
}

/* confirm：正向確認語意（APP AppButton.confirm 對照，跨平台命名契約 §14.6），
   token 沿用 v1 既有 color-success（契約標記 token 主名差異 success vs positive，
   僅記錄不重命名，屬 W6-006/W6-007 範疇） */
.button.confirm {
  background: var(--color-success);
  color: var(--color-surface);
  font-weight: var(--font-weight-semi-bold);
}

.button.confirm:hover {
  background: var(--color-success-dark);
}

/* ghost：輔助低調語意（APP AppButton.ghost 對照），transparent 背景 + primary 文字 */
.button.ghost {
  background: transparent;
  color: var(--color-primary);
  border: 1px solid transparent;
}

.button.ghost:hover {
  background: var(--color-primary-lightest);
}

.button:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.button.small {
  padding: var(--spacing-sm) var(--spacing-md);
  font-size: var(--font-size-caption);
}

/* large：對齊 §14.6 size 契約（small/medium/large），medium 為既有預設 .button
   基準樣式，本規則僅補 large 差異值 */
.button.large {
  padding: var(--spacing-md) var(--spacing-lg);
  font-size: var(--font-size-title-small);
}

/* 文字 */
.info-text {
  font-size: var(--font-size-caption);
  color: var(--color-on-surface-muted);
  line-height: 1.5;
}

.error-message {
  font-size: var(--font-size-caption);
  color: var(--color-error);
  line-height: 1.5;
  margin-bottom: var(--spacing-md);
}

/* 進度 / 結果 / 錯誤區段標題（區塊標題層級：body 字級 + 半粗） */
.progress-header, .results-header, .error-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: var(--spacing-sm);
}

.progress-header strong, .results-header strong, .error-header strong {
  font-size: var(--font-size-body-medium);
  color: var(--color-on-background);
  font-weight: var(--font-weight-semi-bold);
}

.progress-percentage {
  font-size: var(--font-size-body-medium);
  color: var(--color-on-background);
  font-weight: var(--font-weight-semi-bold);
}

/* 進度條 */
.progress-bar-container {
  height: var(--spacing-sm);
  background-color: var(--color-border);
  border-radius: var(--radius-xs);
  overflow: hidden;
  margin-bottom: var(--spacing-sm);
}

/* 容器（.progress-bar，JS 查詢錨點）與內層填充（.progress-fill，JS 驅動 width）
   宣告逐字相同，合併為群組選擇器（1.5.0-W6-012）；兩 class 均為 JS 活躍查詢
   目標（popup.js / popup-ui-components.js / ui-progress-handler.js），禁止刪除 */
.progress-bar, .progress-fill {
  height: 100%;
  background: var(--color-primary);
  border-radius: var(--radius-xs);
  transition: width 0.3s ease-in-out;
}

/* 佈局容器 */
.action-buttons {
  display: flex;
  gap: var(--spacing-sm);
  margin-top: var(--spacing-md);
}

/* 摺疊元件 */
.collapsible-header {
  cursor: pointer;
  user-select: none;
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0;
}

.collapsible-header[aria-expanded="true"] {
  margin-bottom: var(--spacing-sm);
}

.collapsible-chevron {
  font-size: var(--font-size-caption);
  color: var(--color-on-surface-muted);
  transition: transform 0.2s ease;
}

.collapsible-header[aria-expanded="true"] .collapsible-chevron {
  transform: rotate(180deg);
}

.collapsible-body {
  overflow: hidden;
  max-height: 0;
  transition: max-height 0.2s ease;
}

.collapsible-body.expanded {
  max-height: 500px;
}

/* 分割陰影（取代分隔線，1.5.0-W6-004，spec §8.2）：以 box-shadow 呈現分隔語意，
   不使用 border。厚度固定 1px，offset/blur 隨變體遞增（對齊 APP UIShadows）。 */
.divider {
  height: 1px;
  width: 100%;
  background: transparent;
  border: none;
}

.divider.divider-subtle {
  box-shadow: 0 1px 2px var(--divider-subtle);
}

.divider.divider-normal {
  box-shadow: 0 2px 4px var(--divider-normal);
}

.divider.divider-strong {
  box-shadow: 0 3px 6px var(--divider-strong);
}

/* Badge（契約 §14.6：AppBadge.success/.warning/.info/.muted ↔ createBadge，1.5.0-W6-023）。
   基礎樣式與 overview .reading-status-badge 收斂共用（該元件 6 閱讀狀態色值透過
   data-status 屬性保留，不透過 variant，映射設計見該 ticket Solution），
   故選擇器合併列出，值與收斂前的 .reading-status-badge 基礎樣式完全一致。 */
.badge, .reading-status-badge {
  padding: var(--spacing-xs) var(--spacing-sm);
  border-radius: var(--radius-md);
  font-size: var(--font-size-body-small);
  font-weight: var(--font-weight-medium);
  display: inline-block;
}

.badge--success {
  background-color: var(--color-success-light);
  color: var(--color-success-dark);
}

.badge--warning {
  background-color: var(--color-warning-light);
  color: var(--color-warning-dark);
}

.badge--info {
  background-color: var(--color-primary-light);
  color: var(--color-primary-dark);
}

.badge--muted {
  background-color: var(--color-panel);
  color: var(--color-on-surface-muted);
}

/* Input（契約 §14.6：AppTextField.text/.search ↔ createInput，1.5.0-W6-024）。
   石碑刻痕 inset 效果（design-system-spec.md §8.3，凹陷語意對齊選中/按下狀態）
   目前無獨立 token，借用既有 --shadow-color-sm 搭配 CSS inset 關鍵字呈現
   凹陷感，非新增未定義 CSS 變數。 */
.input {
  width: 100%;
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--color-border);
  border-radius: var(--radius-sm);
  font-size: var(--font-size-body-medium);
  color: var(--color-on-background);
  background: var(--color-surface);
  box-shadow: inset 0 1px 2px var(--shadow-color-sm);
}

.input:focus {
  outline: none;
  border-color: var(--color-primary);
}

.input--search {
  /* search 型別 v1 沿用 .input 基礎樣式（無 icon 消費場景），class 區分僅供
     契約型別語意與未來擴充預留 */
}

/* ===== popup 介面（.popup-shell 範圍，不影響 overview）=====
   深藍鋪滿、直角；主動作是白色實體鍵，下緣厚度畫成書口（書頁邊）；
   提取中與完成時鍵面取代提取鍵（按鍵即進度）；滑過浮起、按下下沉。
   只用既有 token 數值，圓角取 0。 */
/* 底層字級：不設時，繼承字級的文字會落到瀏覽器對擴充功能頁的預設值（12px），不跟著 token 走 */
.popup-shell {
  font-size: var(--font-size-body-small);
}

.popup-shell [hidden] {
  display: none !important;
}

.popup-shell ::selection {
  background: var(--color-primary-light);
  color: var(--color-primary-darkest);
}

.popup-shell .button {
  border-radius: 0;
  font-family: inherit;
  line-height: 1.4;
}

.popup-shell .button:focus-visible, .popup-shell .menu-toggle:focus-visible {
  outline: 2px solid var(--color-surface);
  outline-offset: 3px;
}

.popup-shell .menu-toggle {
  background: transparent;
  border: 0;
  border-bottom: 1px solid var(--color-primary-medium);
  color: var(--color-surface);
  font: inherit;
  font-size: var(--font-size-body-small);
  padding: var(--spacing-xxs) 0;
  cursor: pointer;
}

.popup-shell .menu-toggle[aria-expanded="true"] {
  border-bottom-color: var(--color-surface);
}

.popup-shell .popup-menu {
  position: absolute;
  top: var(--spacing-xxl);
  right: var(--spacing-lg);
  z-index: 10;
  min-width: 220px;
  padding: var(--spacing-xs) 0;
  background: var(--color-surface);
  border: 1px solid var(--color-primary-light);
  box-shadow: 0 12px 24px var(--shadow-color-md);
}

/* 選單項目：平時是純文字列，滑過或聚焦時整列反白 */
.popup-shell .popup-menu .button {
  display: block;
  width: 100%;
  margin: 0;
  padding: var(--spacing-sm) var(--spacing-md);
  background: transparent;
  border: 0;
  color: var(--color-primary-darkest);
  font-size: var(--font-size-body-medium);
  font-weight: var(--font-weight-semi-bold);
  text-align: left;
}

.popup-shell .popup-menu .button:hover, .popup-shell .popup-menu .button:focus-visible {
  background: var(--color-primary-darkest);
  color: var(--color-surface);
  outline: none;
}

.popup-shell .context-stores .status-card {
  margin: 0;
  padding: 0;
  background: transparent;
  border: 0;
  border-radius: 0;
}

.popup-shell .content > .status-card strong, .popup-shell #importPanelMount .status-card strong {
  color: var(--color-surface);
}

.popup-shell .popup-menu .status-card {
  margin: var(--spacing-xs) 0 0;
  padding: var(--spacing-xs) 0 0;
  background: transparent;
  border: 0;
  border-top: 1px solid var(--color-primary-light);
  border-radius: 0;
}

.popup-shell .popup-menu .action-buttons, .popup-shell .context-stores .action-buttons {
  display: flex;
  flex-direction: column;
  gap: 0;
  margin: 0;
}

.popup-shell .context-title {
  margin: 0;
  font-size: var(--font-size-headline3);
  font-weight: var(--font-weight-bold);
  line-height: 1.3;
  color: var(--color-surface);
}

.popup-shell .context-count {
  margin: var(--spacing-xxs) 0 0;
  font-size: var(--font-size-body-large);
  color: var(--color-primary-lightest);
  font-variant-numeric: tabular-nums;
}

.popup-shell .context-count[data-empty="true"] {
  visibility: hidden;
}

.popup-shell[data-context="store"] .context-count, .popup-shell[data-context="none"] .context-count, .popup-shell[data-context="none"] .context-title {
  display: none;
}

/* 通知區：只在需要留意時出現（連線中、錯誤、取消） */
.popup-shell .status-notice {
  margin-top: var(--spacing-md);
  padding: var(--spacing-sm) var(--spacing-md);
  border: 1px solid var(--color-primary-medium);
  color: var(--color-surface);
}

.popup-shell .status-notice[data-status="ready"], .popup-shell[data-extracting="true"] .status-notice {
  display: none;
}

.popup-shell .status-notice[data-status="error"] {
  border-color: var(--color-error-light);
}

/* 深藍底上 error 紅點只有 2.2:1，改用 error-light（非文字元件需 3:1） */
.popup-shell .status-dot.error {
  background: var(--color-error-light);
}

.popup-shell .status-notice .status-indicator {
  margin-bottom: 0;
}

.popup-shell .status-notice .info-text {
  margin-top: var(--spacing-xxs);
  color: var(--color-primary-light);
  font-size: var(--font-size-body-small);
}

.popup-shell .keycap-slot {
  margin-top: var(--spacing-lg);
}

.popup-shell[data-context="none"] .keycap-slot {
  margin-top: var(--spacing-xs);
}

/* 實體鍵：白色直角，下緣厚度是書口 */
.popup-shell .keycap, .popup-shell .context-stores .button {
  box-sizing: border-box;
  position: relative;
  display: block;
  width: 100%;
  margin: 0 0 var(--spacing-md);
  padding: var(--spacing-md);
  background: var(--color-surface);
  border: 0;
  color: var(--color-primary-darkest);
  font-size: var(--font-size-body-large);
  font-weight: var(--font-weight-bold);
  text-align: left;
  transition: transform 140ms cubic-bezier(0.16, 1, 0.3, 1);
}

.popup-shell .keycap::after, .popup-shell .context-stores .button::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: -7px;
  height: 7px;
  background: repeating-linear-gradient(180deg, var(--color-primary-lightest) 0 1px, var(--color-primary-medium) 1px 2px);
  transition: height 140ms cubic-bezier(0.16, 1, 0.3, 1), bottom 140ms cubic-bezier(0.16, 1, 0.3, 1);
}

.popup-shell .keycap:not(:disabled):not(.keycap-face):hover, .popup-shell .context-stores .button:hover {
  background: var(--color-surface);
  transform: translateY(-2px);
}

.popup-shell .keycap:not(:disabled):not(.keycap-face):hover::after, .popup-shell .context-stores .button:hover::after {
  bottom: -9px;
  height: 9px;
}

.popup-shell .keycap:not(:disabled):not(.keycap-face):active, .popup-shell .context-stores .button:active {
  transform: translateY(5px);
}

.popup-shell .keycap:not(:disabled):not(.keycap-face):active::after, .popup-shell .context-stores .button:active::after {
  bottom: -2px;
  height: 2px;
}

.popup-shell .keycap:disabled {
  opacity: 1;
  background: var(--color-primary-light);
  color: var(--color-primary-dark);
  cursor: default;
}

/* 按鍵即進度：鍵面取代提取鍵；提取中是一段移動的填色（不顯示百分比） */
.popup-shell .keycap-face {
  cursor: default;
  line-height: 1.4;
  transform: translateY(5px);
  animation: keycap-press 160ms cubic-bezier(0.16, 1, 0.3, 1);
}

/* 鍵面是按下去之後的鍵：保持下沉，書口收成 2px */
.popup-shell .keycap-face::after {
  bottom: -2px;
  height: 2px;
}

@keyframes keycap-press {
  from { transform: translateY(0); }
  to { transform: translateY(5px); }
}

.popup-shell .keycap-fill {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, transparent, var(--color-primary-light), transparent) no-repeat;
  background-size: 45% 100%;
  animation: keycap-scan 1.6s cubic-bezier(0.65, 0, 0.35, 1) infinite;
}

.popup-shell .keycap-face[data-state="done"] .keycap-fill {
  display: none;
}

.popup-shell .keycap-label {
  position: relative;
}

@keyframes keycap-scan {
  from { background-position: -80% 0; }
  to { background-position: 180% 0; }
}

.popup-shell .extract-hint {
  margin: var(--spacing-xs) 0 0;
  color: var(--color-primary-lightest);
  font-size: var(--font-size-body-small);
}

.popup-shell .cancel-extract {
  display: block;
  text-align: left;
  margin-top: var(--spacing-xxs);
  padding: var(--spacing-xs) 0;
  background: transparent;
  border: 0;
  color: var(--color-surface);
  font-size: var(--font-size-body-medium);
  text-decoration: underline;
  text-underline-offset: 4px;
}

/* 次要入口：白色描邊鍵 */
.popup-shell .keycap-outline {
  display: block;
  width: 100%;
  margin-top: var(--spacing-lg);
  padding: var(--spacing-sm) var(--spacing-md);
  background: transparent;
  border: 2px solid var(--color-surface);
  border-bottom-width: 4px;
  color: var(--color-surface);
  font-size: var(--font-size-body-large);
  font-weight: var(--font-weight-bold);
  text-align: left;
  transition: transform 140ms cubic-bezier(0.16, 1, 0.3, 1);
}

.popup-shell .keycap-outline:hover {
  background: transparent;
  color: var(--color-surface);
  transform: translateY(-2px);
}

.popup-shell .keycap-outline:active {
  transform: translateY(2px);
}

/* 深藍底上的卡片（初始化進度、結果、錯誤、匯入結果） */
.popup-shell .content > .status-card, .popup-shell #importPanelMount .status-card, .popup-shell #errorContainer {
  margin: var(--spacing-md) 0 0;
  background: transparent;
  border: 1px solid var(--color-primary-medium);
  border-radius: 0;
  color: var(--color-surface);
}

.popup-shell .content > .error-card, .popup-shell #errorContainer {
  margin-top: var(--spacing-xs);
  padding: 0;
  background: transparent;
  border: 0;
}

/* 錯誤原因只在主鍵下方的通知區講一次；主鍵就是重試，卡片只留重新載入的文字連結 */
.popup-shell #errorContainer .error-header, .popup-shell #errorContainer .error-message, .popup-shell #errorContainer #retryBtn {
  display: none;
}

.popup-shell #errorContainer .action-buttons {
  justify-content: flex-start;
  margin: 0;
}

.popup-shell #errorContainer #reloadExtensionBtn {
  width: auto;
  flex: 0 0 auto;
  text-align: left;
  padding: var(--spacing-xs) 0;
  background: transparent;
  border: 0;
  color: var(--color-surface);
  font-size: var(--font-size-body-medium);
  font-weight: var(--font-weight-regular);
  text-decoration: underline;
  text-underline-offset: 4px;
}

.popup-shell .content .error-message {
  color: var(--color-error-light);
}

.popup-shell .content > .status-card .info-text, .popup-shell #importPanelMount .info-text {
  color: var(--color-primary-lightest);
}

.popup-shell .content > .status-card .button.primary, .popup-shell #importPanelMount .button.primary {
  background: var(--color-surface);
  color: var(--color-primary-darkest);
}

.popup-shell .content > .status-card .button.secondary, .popup-shell #importPanelMount .button.secondary {
  background: transparent;
  border: 2px solid var(--color-surface);
  color: var(--color-surface);
}

.popup-shell .progress-bar-container {
  background: var(--color-primary-dark);
}

.popup-shell .progress-fill {
  background: var(--color-surface);
}

@media (prefers-reduced-motion: reduce) {
  .popup-shell .keycap, .popup-shell .keycap::after, .popup-shell .context-stores .button, .popup-shell .context-stores .button::after, .popup-shell .keycap-outline {
    transition: none;
  }

  .popup-shell .keycap-face {
    animation: none;
  }

  .popup-shell .keycap-fill {
    animation: none;
    background: var(--color-primary-light);
    opacity: 0.5;
  }
}
`

module.exports = { COMPONENT_RULES }
