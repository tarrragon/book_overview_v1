# 擴充功能 ↔ APP 往返驗證

**建立日期**: 2026-12-03
**取代**: `cross-project-verification-protocol.md`（2026-06 的雙向驗證流程。它的測試資料停在 3.0.0、沒有筆記，APP 端的測試檔已經不在；兩步手動複製沒人做之後兩邊各自改掉，沒有任何東西報錯）
**相關**: `book-interchange-v1.md`（交換格式）、`notes-and-series.md`（擴充功能的筆記與套書）；APP repo 的 SPEC-002、SPEC-003、SPEC-019

## 1. 目的

擴充功能與 APP 用同一個交換格式互相匯入匯出。同步正不正確，改由機器判定，不靠人工在瀏覽器和手機上點。

驗證分兩層：

| 層 | 在哪裡跑 | 什麼時候跑 | 驗什麼 |
|----|---------|-----------|--------|
| 第一層 | 電腦，不接手機、不開瀏覽器 | 每次 `npm test`、`flutter test`；改到交換格式或匯入匯出時跑 `npm run test:roundtrip` | 格式、合併規則、多次往返之後的內容 |
| 第二層 | Chrome for Testing 載入擴充功能、Android 實機 | 發版前、改到匯入匯出的畫面時 | 第一層驗不到的：真的畫面流程、手機上的資料庫、瀏覽器的 storage（第 6 節） |

## 2. 情境檔：兩邊共用的預期

情境檔放在 `tests/roundtrip/scenarios/`，APP repo 的 `test/fixtures/roundtrip/scenarios/` 是副本。一份情境是一串步驟，每一步標明在哪一邊做：

| 動作 | 欄位 | 擴充功能怎麼做 | APP 怎麼做 |
|------|------|---------------|-----------|
| `import` | `file`（前面某一步匯出的檔）或 `inline`（情境裡直接寫的檔）；擴充功能用 `mode`（`merge`、`overwrite`），APP 用 `duplicates`（`skip`、`overwrite`、`merge`，遇到重複書時選哪一個） | `ImportFlowController.execute`，模式選擇換成 `mode` | 匯入頁的 ViewModel：選檔、開始，遇到重複時照 `duplicates` |
| `export` | `out`：這個檔的名字 | 新建 `OverviewPageController`、從 storage 讀書（等於重開頁面），按 JSON 匯出 | 照 `exportBooksUseCaseProvider` 組出的 `ExportBooksUseCase`，只把資料夾換成暫存資料夾 |
| `editBookNotes` | `book`、`text` | `TagStorageAdapter.updateBookNotes`（詳情面板呼叫的） | `BookNotesStore.updateBookNotes`（筆記畫面呼叫的） |
| `editSeriesNotes` | `series`、`text` | `TagStorageAdapter.updateSeriesNotes` | `SeriesService.updateSeriesNotes` |

換掉的只有作業系統那一層（檔案選擇、下載位置、匯入模式的對話框）。

`expect` 寫在步驟上，是那一步做完之後狀態的**子集**：列出的欄位要相等，沒列的不管，`null` 表示那一項要不存在。可以列的欄位：

- `counts`：`notesReplacedBooks`、`notesReplacedSeries`（匯入結果顯示的本數與套數）
- `books`：書的 id，排序過
- `bookNotes`：`{ 書 id: { text, updatedAt, previous: { text, updatedAt } } }`
- `series`：`{ 套書 id: { name, notes: { text, updatedAt, previous }, items: [[書 id, 集數]] } }`

每一個預期都要能對到規格的某一段；情境的 `spec` 與步驟的 `note` 寫出依據。預期找不到依據時，兩邊照同一個錯的預期實作也會通過。

### 時間符號

時間不寫死，寫成符號，各邊執行時換成真的時間：

- `@now-30d`、`@now+2d`、`@now-3h`：以這次執行開始的時間為準的偏移。`@now+2d` 用來驗「時間晚於現在超過一天算最舊」。
- `@edit:<步驟 id>`：那一步編輯筆記時寫下的時間。別邊編輯的時間，照步驟順序排進本機的編輯之間。
- `@runtime`：執行當下產生、不精確比對的時間（匯出時間、匯入時寫的時間）。

## 3. golden 與收斂

每一個 `export` 的結果正規化之後存成 golden：`tests/roundtrip/golden/<情境>/<檔名>.json`，APP repo 有副本。正規化會做這幾件事：

- 時間換回符號。
- APP 新建作者時給的隨機 UUID 換成 `@author:<顯示名稱>`，其他 UUID 換成 `@uuid`。
- 書、套書、標籤樹、作者，以及書與作者的對應，依 id 排序。
- key 排序，兩格縮排。

每一份 golden 只由產生它的那一邊寫，另一邊只拿它當匯入的檔。

兩邊的重播測試（擴充功能 `tests/integration/roundtrip-replay.test.js`、APP `test/roundtrip/roundtrip_replay_test.dart`）都只做自己那一邊的步驟。要匯入的檔就拿 golden；自己匯出的結果，要等於 golden。所以兩邊都通過、而且兩邊的 golden 相同時，每一跳的輸出就等於下一跳讀進去的檔，效果等於真的接起來跑一遍。

`npm run test:roundtrip`（`scripts/roundtrip.js`）負責讓 golden 收斂：

1. 擴充功能以更新模式重播（`UPDATE_ROUNDTRIP=1`：匯出跟 golden 不同就改寫，缺輸入檔就停在那一步）。
2. 把情境與 golden 複製到 APP repo，APP 以更新模式重播。
3. 把 golden 複製回來。
4. 重複以上三步，直到一輪下來 golden 沒有變、也沒有停在等輸入檔的步驟；超過 8 輪就算失敗。最常見的原因是正規化漏了每次執行都會變的值。
5. 兩邊再以驗證模式各跑一次。

APP repo 的重播測試另外檢查兩個 repo 的情境與 golden 是否相同；沒有並排的 repo 時略過，略過時會印出原因。

**改了匯入或匯出之後**：跑 `npm run test:roundtrip`，看 golden 的 diff 是不是預期的改變，再把兩個 repo 的 golden 一起提交。

## 4. 現有的情境

| 情境 | 驗什麼 |
|------|-------|
| `notes-series-rules` | 套書在 APP 建立、經 APP 的檔帶到擴充功能；兩邊各自編輯書與套書的筆記；匯入時 G 規則的每一種情況：檔案較新、本機較新、時間相同或兩邊都沒有時間但內容不同、本機時間在未來；APP 從擴充功能的檔只取套書的筆記（SPEC-019 3.6 第 6 點）；前一版只留一層；最後再匯入一次不取代任何筆記 |
| `notes-random` | `tests/roundtrip/generate-random-scenario.js` 用固定種子產生 40 本書的筆記，來回兩趟之後原樣保存。筆記涵蓋多種文字：emoji 與 ZWJ 序列、組合字元、由右往左的文字、零寬字元、不斷行空格、Tab、`\r\n`、全形空格、空字串、2000 字的長文，以及沒有時間的筆記。改產生方式要重跑這支程式 |

## 5. 這套機制怎麼確認自己抓得到錯

2026-12-03 建立時的正對照：

- 把擴充功能的 G 規則改成「時間相同也取代」（`notes-series-merge.js` 的 `>` 改成 `>=`），驗證失敗。APP 的 `BookNotes.mergeIncoming` 做同樣的改動，也會失敗。
- 第一次做這個正對照時沒有失敗，原因是情境裡時間相同的筆記內容也相同，會先被「文字相同就不動」那一條處理掉。補上「時間相同但內容不同」的步驟（`s04b`、`s05b`）之後才會失敗。**加新規則時，先做一次正對照，確認情境走得到那一條。**

同一次建立時抓到一個已經存在的錯：擴充功能的書庫是空的時候匯入，書存成陣列，但總覽頁讀書的 `loadAllPlatformBooks` 只認 `{ books: [...] }`，重開頁面之後看不到書，匯出也說沒有資料。已經修正，並補了單元測試。

## 6. 第二層：瀏覽器與實機

`node scripts/roundtrip-device.js [--scenario notes-series-rules] [--out <報告資料夾>]`，要先接上手機並解鎖。

- **擴充功能**：Chrome for Testing 以沒有視窗的模式全新載入建置的副本（不碰使用者瀏覽器載入的資料夾）。匯入時把檔案交給 `#jsonFileInput`、按匯入模式；在詳情面板裡編輯筆記並儲存；按「匯出 JSON」，用 CDP 接住下載的檔。
- **APP**：`integration_test/roundtrip_device_test.dart` 是在真的 APP 裡執行的代理，透過 `adb reverse` 向腳本的 HTTP 服務一步一步領取指令。
  - 匯入走匯入頁的真畫面，只把系統的檔案選擇器換成回傳電腦送來的檔。
  - 書的筆記走詳情頁與筆記面板的真畫面。
  - 套書筆記用 `SeriesService`，匯出用 `exportBooksUseCaseProvider`。
- **共用**：用的是同一份情境檔，每一步都對照 `expect`。匯入用的檔是上一步真的匯出的檔。每一次匯出正規化之後，都要等於第一層的 golden，也就是電腦上算出來的結果，在真的瀏覽器和手機上也要一樣。情境步驟上有 `evidence` 的，截下那本書的筆記畫面。比對不符一律不重試。
- **報告資料夾**：`summary.md`、每一次匯出的檔、截圖、APK 建置 log、使用者 APP 的資料備份。

### 不碰使用者的 APP

測試版的套件名稱是 `com.tarragonstop.bookoverview.e2e`：`android/app/build.gradle` 只在帶 `-P e2e=true` 時加這個後綴。兩個 APP 分開安裝，各有各的資料庫。

**只能用 `flutter build apk -P e2e=true` 建置，安裝、啟動與解除安裝用 adb。** 依 Flutter 3.41.3 flutter_tools 的原始碼（路徑相對於 `packages/flutter_tools/lib/src/`）：
- `flutter drive -P e2e=true`：安裝的是建置後從新 APK 重讀的名稱（`.e2e`），但結束時停止並解除安裝用的名稱是建置之前決定的：`build/app/outputs/flutter-apk/app-<模式>.apk` 存在時讀它的套件名稱，不存在時取 manifest 或 `namespace`（`android/application_package.dart`、`drive/drive_service.dart` 的 `stop`）。`build/` 裡是上一次不帶 `-P` 的建置時，被解除安裝的是使用者的 APP。
- `flutter run -P e2e=true`：安裝與安裝失敗時的解除安裝重裝都對準建置後重讀的名稱（`android/android_device.dart` 的 `startApp`），對使用者的資料沒有動作；結束時停止 APP 用建置前決定的名稱（`resident_runner.dart`），可能 force-stop 使用者的 APP。不帶 `-P` 的 `flutter run` 覆蓋安裝失敗時（簽章不同、手機上的 versionCode 較高），會解除安裝使用者的 APP 再重裝。
- `flutter test integration_test` 不接受 `-P`；`flutter install` 不建置、依模式（預設 release）取 `build/` 裡的 APK，安裝之前先解除安裝同名的 APP。

這幾條除了 `flutter drive` 那一條是實測，其餘是讀原始碼得到的。2026-12-03 第一次實作時用的是 `flutter drive`，它結束時下了 `cmd package uninstall com.tarragonstop.bookoverview`，把使用者的 APP 連同資料解除安裝了。當時從前一晚的備份還原，逐表核對後內容相同。

所以腳本這樣做：

1. 執行前把使用者 APP 的資料打包到報告資料夾（`run-as`，debug 版才能做；做不到就停下，除非設了 `ROUNDTRIP_ALLOW_NO_BACKUP=1`），並記下它的首次安裝時間。
2. 建好 APK 之後用 `aapt2` 確認套件名稱是 `.e2e` 才安裝。
3. 會改變手機上套件的 adb 指令（解除安裝、啟動、停止）只寫在 `e2eOnly()` 一處，只接受 `.e2e` 的套件名稱。flutter 工具不連到手機。
4. 結束後核對使用者的 APP 還在、首次安裝時間沒變。不然就列為嚴重問題，並印出第 1 步的備份位置。
