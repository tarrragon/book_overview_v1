# 書的筆記與套書（擴充功能）

**版本**: v1.0（draft）
**建立日期**: 2026-12-02
**來源**: 2026-12-02 使用者需求（書與套書各加筆記，APP 與擴充功能都能顯示與編輯）與決定（筆記衝突照 WRAP 評估選定的方案 G，「略過」也照 G；擴充功能只編輯套書的筆記，APP 從擴充功能的檔只取套書筆記；筆記另存儲存鍵；申請 `unlimitedStorage`）
**狀態**: FR-1 到 FR-6 已實作（2026-12-03）

---

## 背景

交換格式 `book-interchange-v1` 3.1.0（`book-overview/docs/spec/book-interchange-v1.md` §13、§14）加了書的筆記與根層套書。本文件定義擴充功能這一端怎麼存、怎麼合併、怎麼顯示與編輯。APP 那一端見 APP repo 的 SPEC-002、SPEC-003、SPEC-019。

擴充功能原本沒有套書，也沒有單本書的詳情畫面。這次不做套書管理：套書只用來在書的詳情裡顯示「這本書屬於哪一套」與那一套的筆記，名稱、別名、歸屬、集數、篇章只在 APP 改。

---

## FR-1：儲存

| 儲存鍵 | 內容 | 寫入時機 |
|--------|------|---------|
| `book_notes` | `{ [書 id]: { text, updatedAt, previous? } }` | 編輯儲存、還原前一版、匯入 |
| `book_series` | 套書陣列，每一套照 canonical §14.1 原樣保存（含擴充功能不讀的 `arcOrder`、`arcName` 與不認識的鍵），另加本機的 `notesPrevious` | 匯入、編輯套書筆記 |

- 筆記不放進 `<書城>_books` 書籍陣列。改一份筆記只寫 `book_notes`，不重寫整個書庫（書籍陣列在 1 萬本時約 4.4 MB，2026-12-02 量測）。
- 書 id 在各書城之間不重複（Readmoo 是數字、Kobo 是 UUID、APP 自建是 `book_` 開頭），所以 `book_notes` 不分書城。
- `previous` 是前一版：`{ text, updatedAt, replacedAt }`，只留一層（canonical §13.3）。
- 刪除書時一併刪掉它的筆記。套書不因書被刪而刪除；歸屬指向不存在的書時，詳情不顯示那一項，匯出時原樣寫回。
- 筆記文字原樣保存，不去前後空白、不轉換換行（canonical §13.1）。
- 匯入的覆蓋與合併寫入（`replaceAllData`、`mergeAllData`）把 `book_notes`、`book_series` 納入同一次快照與回復（`withAtomicRollback`）：任一鍵寫入失敗，書、標籤、分類、筆記、套書全部回到匯入前。

## FR-2：容量

| 項目 | 現況 | 改成 |
|------|------|------|
| `manifest.json` 權限 | 沒有 `unlimitedStorage`，Chrome 上限 10 MB | 加 `unlimitedStorage`。擴充功能更新時 Chrome 會顯示新增權限的提示（2026-12-02 使用者接受） |
| 配額檢查（`tag-storage-adapter.js` 的 `MAX_STORAGE_SIZE` 5 MB 與 80%、90%、95% 門檻） | 以 5 MB 計算比率 | 有 `unlimitedStorage` 時不以 5 MB 擋寫入；寫入失敗仍照現行回報 `quota_exceeded` |
| 匯入檔案大小（`file-validator.js` 的 10 MB） | 約 1.6 萬本以上的 APP 匯出檔被拒 | 200 MB（5 萬本加筆記約 40 MB，2026-12-02 推估） |

## FR-3：匯入

**書的筆記**

| 匯入模式 | 規則 |
|---------|------|
| 合併 | 檔案的每一本（依 id 對到本機的書；本機沒有的是新書）照 canonical §13.3 |
| 覆蓋 | 覆蓋只換掉這次寫入的那個書城的書籍陣列（`replaceAllData` 的 `platformId`，現行是 readmoo）。那個書城原本的書：檔案裡有的，筆記換成檔案的（沒有就刪），不留前一版；檔案裡沒有的（被覆蓋刪掉的書），筆記一併刪除。其他書城的書與它們的筆記不動 |

- `notes` 不是物件、`text` 不是字串：當成這一本沒有筆記，`console.warn` 記一筆，書照樣匯入（canonical §13.1 格式錯誤由各端定）。
- 同一次合併裡同一本書被取代兩次以上：前一版留這次匯入之前的那一份（canonical §13.3）。

**套書**（只來自 APP 的檔：`metadata.sourceApp` 是 `book_overview_app`；Extension 自己匯出的檔再匯回來時同樣處理）

| 匯入模式 | 規則 |
|---------|------|
| 合併 | 先以 `id` 對應，沒有再以比對鍵對應：名稱或任一別名，經 APP 的 `BookSeries.keyOf`（全形轉半形、轉小寫、去掉全部空白與標點，APP SPEC-019 3.1）之後相同。對到的那一套：`id`、名稱、別名、`arcOrder` 與其他鍵換成檔案的；歸屬裡檔案有的書照檔案，本機有而檔案沒有的書留著；筆記照 canonical §13.3；本機的 `notesPrevious` 留著。沒對到的新增 |
| 覆蓋 | `book_series` 整份換成檔案的，不留前一版 |

- 檔案把一本書歸到某一套，而本機那本書屬於另一套時，從另一套移除（一本書至多屬於一套，canonical §14.1）。
- 只有舊位置的 3.0.0 檔（canonical §14.3）照舊位置讀進 `book_series`。
- 檔案有 `series`（含空陣列）時：合併模式下檔案裡沒有的本機套書留著（可能是只匯出部分來源的檔）。

**結果**

- 匯入完成的訊息加上「N 本書、M 套書的筆記被較新的版本取代，可在筆記裡還原」；兩個數都是 0 時不顯示這一句。
- 根層 `extensions` 與根層不認識的鍵不保存（canonical §9）。

## FR-4：匯出

- 書照 canonical §4.1 寫 `notes`；沒寫過筆記的書省略，清空過的寫空字串（§13.1）；本機沒有筆記時間時省略 `updatedAt`。
- 一律寫根層 `series`，沒有套書時寫空陣列（canonical §14.1）。每一套照 `book_series` 原樣寫回，只有 `notes` 是 Extension 這邊的現值；`notesPrevious` 不寫。不寫舊位置 `extensions.book_overview_app.series`。
- APP 讀這份檔時只取套書的筆記（canonical §14.2），所以套書的其他欄位寫回去不會改到 APP。
- 書的不認識的頂層欄位照 canonical §9 保留並寫回（現行的讀取端會丟掉它們，這次一起修）。

## 實作對照（2026-12-03）

| 需求 | 程式 |
|------|------|
| FR-1 儲存鍵、同一次回復 | `src/storage/adapters/tag-storage-adapter.js`：`STORAGE_KEYS.BOOK_NOTES`、`BOOK_SERIES`，`replaceAllData`、`mergeAllData` 的快照含這兩鍵；讀取 `getBookNotes`、`getBookSeries` |
| FR-2 容量 | `manifest.json` 的 `unlimitedStorage`；`checkQuotaLevel` 有這個權限時不擋；`file-validator.js` 預設 200MB |
| FR-3 合併規則 | `src/storage/notes-series-merge.js`（純函式，規則跟 APP 的 `BookNotes.mergeIncoming`、`BookSeries.keyOf` 相同）；讀檔在 `content-parser.js` 的 `_extractCanonicalBooks`、`_extractCanonicalSeries`；結果的說明在 `overview.html` 的 `importNotice` |
| FR-4 匯出 | `book-data-exporter.js` 的 `_exportToJSONCanonical`（3.1.0、根層 `series`）；書的 `notes` 與不認識的頂層欄位在 `book-interchange-v1-adapter.js` |
| FR-5 詳情面板 | `src/overview/book-detail-panel.js`；寫入在 `tag-storage-adapter.js` 的 `updateBookNotes`、`restoreBookNotesPrevious`、`updateSeriesNotes`、`restoreSeriesNotesPrevious`；入口在 `overview-book-grid.js` 與 `createBookRow` 的封面與書名按鈕（選取模式中改為切換選取） |
| FR-6 搜尋 | `overview-page-controller.js` 的 `_matchesSearch` |

- 擴充功能沒有單本刪除書的功能，「刪除書時一併刪掉它的筆記」目前只發生在匯入覆蓋。重新提取書城的書籍陣列不經 `replaceAllData`，提取時消失的書，筆記留在 `book_notes`；匯出只寫書籍陣列裡的書，所以不會寫出這些筆記。

## FR-5：書的詳情面板

封面檢視與表格檢視的一般模式點封面或書名開啟；勾選要先按「選取」進入選取模式（2026-12-31 改，見 `docs/spec/user-experience/book-detail-panel-states.md`〈入口〉）。內容：

1. 書目：封面、書名、作者、書城或來源類型、閱讀狀態、進度（唯讀，跟總覽頁顯示的相同）；有譯者、出版社時一併列出。
2. 這本書的筆記：多行輸入框、「儲存」「取消」。有前一版時顯示「前一版（{被取代的時間}）」與「還原」。
3. 所屬套書（有歸屬時）：套書名稱、這本是第幾集，以及那一套的筆記，編輯方式同第 2 項。沒有歸屬時不顯示這一區。

- 只在按「儲存」時寫入；關閉面板、按 Esc 或切到另一本時，有沒存的修改要先問「捨棄修改？」。
- 儲存只寫 `book_notes`（或 `book_series`），不重寫書籍陣列，不改書與套書的 `updatedAt`（canonical §13.2）。
- 畫面狀態矩陣：`docs/spec/user-experience/book-detail-panel-states.md`。

## FR-6：搜尋

總覽頁的文字搜尋也比對書的筆記內容（2026-12-02 使用者決定）。套書筆記不參與搜尋。

---

## 不做

| 項目 | 說明 |
|------|------|
| 套書清單頁、套書管理 | 名稱、別名、歸屬、集數、篇章只在 APP 改 |
| 前一版多層 | 只留一層（canonical §13.3） |
| 筆記的格式（Markdown、連結） | 純文字 |
| 筆記長度上限 | 不設 |

---

## 相關文件

- `book-overview/docs/spec/book-interchange-v1.md` §9、§13、§14：交換格式
- `docs/spec/data-management/data-management.md`：既有的儲存鍵
- `docs/spec/data-management/multi-platform-storage-isolation-spec.md`：各書城的書籍儲存鍵
- APP repo：`docs/spec/import/chrome-extension-import.md`（SPEC-002）、`docs/spec/export/library-export.md`（SPEC-003）、`docs/spec/library/SPEC-019-series-management.md`

---

**Last Updated**: 2026-12-03 | **Version**: v1.1（draft）— 實作對照；v1.0 — 初版
