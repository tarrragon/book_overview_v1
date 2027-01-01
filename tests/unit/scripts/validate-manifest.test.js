/**
 * validate-manifest.js 單元測試
 *
 * 涵蓋四類驗證邏輯（對應 W1-066 acceptance）：
 * 1. manifest_version=3 + SW (background.service_worker) 路徑存在
 * 2. content_scripts[].js 路徑存在
 * 3. permissions 與共用白名單嚴格比對（不可多、不可少）
 * 4. host_permissions 限共用白名單列出的書城網域
 *
 * 另以子行程執行 validate-build.js，確認它讀同一份白名單，
 * 且檔案超標在統計表標為警告。
 *
 * 設計原則：
 * - 純函式優先，所有驗證邏輯接收 (manifest, buildDir, fsAdapter) 參數
 * - fsAdapter 注入便於測試 mock 檔案存在性
 * - 回傳結構化結果 { ok: boolean, errors: string[] }，避免 process.exit 干擾測試
 */

const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawnSync } = require('child_process')
const {
  validateManifestVersionAndServiceWorker,
  validateContentScripts,
  validatePermissionsWhitelist,
  validateHostPermissions,
  validateAll
} = require('../../../scripts/validate-manifest')
const { createMinimalFsAdapter } = require('./script-test-helpers')

const BUILD_DIR = '/fake/build/production'
const SCRIPTS_DIR = path.join(__dirname, '../../../scripts')

// 預期值在測試中明列，不從白名單模組讀取：白名單被誤改時測試才會翻紅
const EXPECTED_PERMISSIONS = ['storage', 'unlimitedStorage', 'activeTab', 'tabs']
const EXPECTED_HOSTS = ['*://*.readmoo.com/*', '*://*.books.com.tw/*', '*://*.kobo.com/*']

describe('validate-manifest', () => {
  describe('validateManifestVersionAndServiceWorker', () => {
    it('應在 manifest_version=3 且 SW 路徑存在時通過', () => {
      const manifest = {
        manifest_version: 3,
        background: { service_worker: 'src/background/background.js' }
      }
      const swPath = path.join(BUILD_DIR, 'src/background/background.js')
      const fsAdapter = createMinimalFsAdapter([swPath])

      const result = validateManifestVersionAndServiceWorker(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(true)
      expect(result.errors).toEqual([])
    })

    it('應在 manifest_version !== 3 時失敗', () => {
      const manifest = {
        manifest_version: 2,
        background: { service_worker: 'src/background/background.js' }
      }
      const fsAdapter = createMinimalFsAdapter([])

      const result = validateManifestVersionAndServiceWorker(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(
        expect.arrayContaining([expect.stringContaining('manifest_version')])
      )
    })

    it('應在缺少 background 欄位時失敗', () => {
      const manifest = { manifest_version: 3 }
      const fsAdapter = createMinimalFsAdapter([])

      const result = validateManifestVersionAndServiceWorker(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(
        expect.arrayContaining([expect.stringContaining('background.service_worker')])
      )
    })

    it('應在缺少 background.service_worker 時失敗', () => {
      const manifest = { manifest_version: 3, background: {} }
      const fsAdapter = createMinimalFsAdapter([])

      const result = validateManifestVersionAndServiceWorker(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(
        expect.arrayContaining([expect.stringContaining('background.service_worker')])
      )
    })

    it('應在 SW 檔案不存在於 build 目錄時失敗', () => {
      const manifest = {
        manifest_version: 3,
        background: { service_worker: 'src/background/background.js' }
      }
      const fsAdapter = createMinimalFsAdapter([]) // 檔案不存在

      const result = validateManifestVersionAndServiceWorker(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(
        expect.arrayContaining([expect.stringContaining('background/background.js')])
      )
    })
  })

  describe('validateContentScripts', () => {
    it('應在 content_scripts[].js 路徑全部存在時通過', () => {
      const manifest = {
        content_scripts: [{
          matches: ['*://*.readmoo.com/*'],
          js: ['src/content/content-modular.js']
        }]
      }
      const csPath = path.join(BUILD_DIR, 'src/content/content-modular.js')
      const fsAdapter = createMinimalFsAdapter([csPath])

      const result = validateContentScripts(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(true)
      expect(result.errors).toEqual([])
    })

    it('應在缺少 content_scripts 欄位時失敗', () => {
      const manifest = {}
      const fsAdapter = createMinimalFsAdapter([])

      const result = validateContentScripts(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(
        expect.arrayContaining([expect.stringContaining('content_scripts')])
      )
    })

    it('應在 content_scripts 不是陣列時失敗', () => {
      const manifest = { content_scripts: 'not-an-array' }
      const fsAdapter = createMinimalFsAdapter([])

      const result = validateContentScripts(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(false)
    })

    it('應在 CS js 檔案不存在於 build 目錄時失敗', () => {
      const manifest = {
        content_scripts: [{
          matches: ['*://*.readmoo.com/*'],
          js: ['src/content/content-modular.js']
        }]
      }
      const fsAdapter = createMinimalFsAdapter([]) // 檔案不存在

      const result = validateContentScripts(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(
        expect.arrayContaining([expect.stringContaining('content-modular.js')])
      )
    })

    it('應驗證多個 content_scripts entry 的所有 js 檔案', () => {
      const manifest = {
        content_scripts: [
          { matches: ['*://*.readmoo.com/*'], js: ['src/content/a.js'] },
          { matches: ['*://readmoo.com/*'], js: ['src/content/b.js'] }
        ]
      }
      const existing = [path.join(BUILD_DIR, 'src/content/a.js')] // 只有 a 存在
      const fsAdapter = createMinimalFsAdapter(existing)

      const result = validateContentScripts(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(
        expect.arrayContaining([expect.stringContaining('b.js')])
      )
    })

    it('應在 content_scripts entry 缺少 js 陣列時失敗', () => {
      const manifest = {
        content_scripts: [{ matches: ['*://*.readmoo.com/*'] }] // 缺 js
      }
      const fsAdapter = createMinimalFsAdapter([])

      const result = validateContentScripts(manifest, BUILD_DIR, fsAdapter)

      expect(result.ok).toBe(false)
    })
  })

  describe('validatePermissionsWhitelist', () => {
    it('應在 permissions 完全等於白名單時通過', () => {
      const manifest = { permissions: [...EXPECTED_PERMISSIONS] }

      const result = validatePermissionsWhitelist(manifest)

      expect(result.ok).toBe(true)
      expect(result.errors).toEqual([])
    })

    it('應在 permissions 順序不同但內容相同時通過', () => {
      const manifest = { permissions: [...EXPECTED_PERMISSIONS].reverse() }

      const result = validatePermissionsWhitelist(manifest)

      expect(result.ok).toBe(true)
    })

    it('應在 permissions 含超出白名單項目時失敗', () => {
      const manifest = { permissions: [...EXPECTED_PERMISSIONS, 'history'] }

      const result = validatePermissionsWhitelist(manifest)

      expect(result.errors).toEqual([
        expect.stringContaining('超出白名單項目: history（')
      ])
      expect(result.ok).toBe(false)
    })

    it.each(EXPECTED_PERMISSIONS)('應在 permissions 缺少 %s 時失敗', (missing) => {
      const manifest = { permissions: EXPECTED_PERMISSIONS.filter((p) => p !== missing) }

      const result = validatePermissionsWhitelist(manifest)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual([`permissions 缺少必要項目: ${missing}`])
    })

    it('應在缺少 permissions 欄位時失敗', () => {
      const manifest = {}

      const result = validatePermissionsWhitelist(manifest)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(
        expect.arrayContaining([expect.stringContaining('permissions')])
      )
    })

    it('應在 permissions 是空陣列時失敗', () => {
      const manifest = { permissions: [] }

      const result = validatePermissionsWhitelist(manifest)

      expect(result.ok).toBe(false)
    })
  })

  describe('validateHostPermissions', () => {
    it('應在 host_permissions 全部為白名單網域時通過', () => {
      const manifest = { host_permissions: [...EXPECTED_HOSTS] }

      const result = validateHostPermissions(manifest)

      expect(result.ok).toBe(true)
      expect(result.errors).toEqual([])
    })

    it.each([
      '*://*.example.com/*',
      '<all_urls>',
      '*://*/*',
      '*://*.kobo.com.example.com/*',
      '*://*.com.tw/*'
    ])('應在 host_permissions 於白名單之外另含 %s 時失敗', (host) => {
      const manifest = { host_permissions: [...EXPECTED_HOSTS, host] }

      const result = validateHostPermissions(manifest)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual([expect.stringContaining(host)])
    })

    it('應在缺少 host_permissions 時失敗', () => {
      const manifest = {}

      const result = validateHostPermissions(manifest)

      expect(result.ok).toBe(false)
      expect(result.errors).toEqual(
        expect.arrayContaining([expect.stringContaining('host_permissions')])
      )
    })

    it('應在 host_permissions 是空陣列時失敗', () => {
      const manifest = { host_permissions: [] }

      const result = validateHostPermissions(manifest)

      expect(result.ok).toBe(false)
    })
  })

  it('專案的 manifest.json 應符合白名單', () => {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(SCRIPTS_DIR, '../manifest.json'), 'utf8')
    )

    expect(validatePermissionsWhitelist(manifest).errors).toEqual([])
    expect(validateHostPermissions(manifest).errors).toEqual([])
  })

  describe('validateAll (整合)', () => {
    function validManifest () {
      return {
        manifest_version: 3,
        background: { service_worker: 'src/background/background.js' },
        content_scripts: [{
          matches: ['*://*.readmoo.com/*'],
          js: ['src/content/content-modular.js']
        }],
        permissions: [...EXPECTED_PERMISSIONS],
        host_permissions: [...EXPECTED_HOSTS]
      }
    }

    function validFsAdapter () {
      return createMinimalFsAdapter([
        path.join(BUILD_DIR, 'src/background/background.js'),
        path.join(BUILD_DIR, 'src/content/content-modular.js')
      ])
    }

    it('應在全部驗證通過時回傳 { ok: true }', () => {
      const result = validateAll(validManifest(), BUILD_DIR, validFsAdapter())

      expect(result.ok).toBe(true)
      expect(result.errors).toEqual([])
    })

    it('應在任一驗證失敗時回傳 { ok: false } 並彙總所有 errors', () => {
      const manifest = validManifest()
      manifest.permissions = [...EXPECTED_PERMISSIONS, 'history'] // 違反白名單
      manifest.host_permissions = ['*://*.example.com/*'] // 違反網域

      const result = validateAll(manifest, BUILD_DIR, validFsAdapter())

      expect(result.ok).toBe(false)
      expect(result.errors.length).toBeGreaterThanOrEqual(2)
    })

    it('應在 manifest 解析錯誤時透過 fsAdapter 缺檔回報明確錯誤', () => {
      // 全部檔案不存在
      const result = validateAll(validManifest(), BUILD_DIR, createMinimalFsAdapter([]))

      expect(result.ok).toBe(false)
      // 應同時包含 SW + CS 缺檔錯誤
      expect(result.errors.some(e => e.includes('background.js'))).toBe(true)
      expect(result.errors.some(e => e.includes('content-modular.js'))).toBe(true)
    })
  })
})

describe('validate-build', () => {
  const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const OVERSIZED_BYTES = 1025 * 1024
  let projectDir

  // 腳本以自身位置推算 build 目錄，因此把 scripts/ 複製到暫存專案執行，不碰真正的 build/
  beforeEach(() => {
    projectDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-build-'))
    fs.cpSync(SCRIPTS_DIR, path.join(projectDir, 'scripts'), { recursive: true })
  })

  afterEach(() => {
    fs.rmSync(projectDir, { recursive: true, force: true })
  })

  function writeBuildFile (relativePath, content) {
    const filePath = path.join(projectDir, 'build/production', relativePath)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, content)
  }

  function runValidateBuild ({ permissions = EXPECTED_PERMISSIONS, hosts = EXPECTED_HOSTS, background = '' } = {}) {
    writeBuildFile('manifest.json', JSON.stringify({
      manifest_version: 3,
      name: 'fixture',
      version: '1.0.0',
      description: 'fixture',
      background: {},
      content_scripts: [],
      action: {},
      permissions,
      host_permissions: hosts
    }))
    writeBuildFile('src/background/background.js', background)
    writeBuildFile('src/content/content-modular.js', '')
    writeBuildFile('src/popup/popup.html', '')
    writeBuildFile('src/popup/popup.js', '')
    for (const size of [16, 48, 128]) {
      writeBuildFile(`assets/icons/icon-${size}.png`, PNG_SIGNATURE)
    }

    const script = path.join(projectDir, 'scripts/validate-build.js')
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, '--prod'], { encoding: 'utf8' })
    const sizeRow = stdout.split('\n').find((line) => line.endsWith(' 檔案大小'))
    return { status, stderr, sizeRow }
  }

  it('應在權限全在白名單、檔案未超標時無警告通過', () => {
    const result = runValidateBuild()

    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.sizeRow).not.toContain('[警告]')
  })

  it('應對白名單外的權限與網域發出警告', () => {
    const result = runValidateBuild({
      permissions: [...EXPECTED_PERMISSIONS, 'history'],
      hosts: [...EXPECTED_HOSTS, '*://*.example.com/*']
    })

    expect(result.stderr).toContain('未預期的權限: history')
    expect(result.stderr).toContain('未預期的主機權限: *://*.example.com/*')
  })

  it('應在檔案超標時於統計表標為警告並以 0 結束', () => {
    const result = runValidateBuild({ background: Buffer.alloc(OVERSIZED_BYTES) })

    expect(result.stderr).toContain('發現較大的檔案')
    expect(result.sizeRow).toBe('[警告] 檔案大小')
    expect(result.status).toBe(0)
  })
})
