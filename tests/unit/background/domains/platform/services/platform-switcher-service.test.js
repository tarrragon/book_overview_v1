/**
 * PlatformSwitcherService 單元測試（Platform Switcher bundle）
 *
 * 對應 docs/spec/platform/domain-map.md 不變式：
 * 「切換至已註冊平台成功；切換至未註冊平台失敗」
 */

const PlatformSwitcherService = require('src/background/domains/platform/services/platform-switcher-service')

function createEventBusMock () {
  return {
    on: jest.fn(),
    off: jest.fn(),
    emit: jest.fn().mockResolvedValue(undefined)
  }
}

function createRegistryMock (platforms = {}) {
  const adapterCache = new Map()
  return {
    getPlatform: jest.fn((id) => platforms[id] || null),
    getActivePlatforms: jest.fn(() =>
      Object.entries(platforms)
        .filter(([, config]) => config.status === 'active')
        .map(([platformId]) => ({ platformId }))
    ),
    getAdapterCache: jest.fn((id) => adapterCache.get(id) || null),
    setAdapterCache: jest.fn((id, adapter) => adapterCache.set(id, adapter)),
    platformSupportsCapability: jest.fn(() => true)
  }
}

function createSilentLogger () {
  return { info: jest.fn(), error: jest.fn() }
}

describe('PlatformSwitcherService', () => {
  let eventBus
  let registry
  let adapterFactory
  let service

  beforeEach(() => {
    eventBus = createEventBusMock()
    registry = createRegistryMock({
      kobo: { status: 'active' }
    })
    adapterFactory = { createAdapter: jest.fn() }
    service = new PlatformSwitcherService(eventBus, {
      registry,
      adapterFactory,
      logger: createSilentLogger()
    })
    // 停用自動故障轉移：本組聚焦 switchToPlatform 本身的驗證與成功路徑；
    // 故障轉移行為由下方「自動故障轉移」一組以預設值 true 驗證。
    service.switchConfig.autoFallback = false
  })

  test('切換至已註冊且狀態為 active 的平台成功', async () => {
    const adapter = {
      activate: jest.fn().mockResolvedValue(undefined),
      healthCheck: jest.fn().mockResolvedValue({ healthy: true })
    }
    adapterFactory.createAdapter.mockResolvedValue(adapter)

    const result = await service.switchToPlatform('kobo')

    expect(result.success).toBe(true)
    expect(service.getCurrentPlatform()).toBe('kobo')
  })

  test('切換至未註冊平台失敗，並保持當前平台不變', async () => {
    const result = await service.switchToPlatform('unregistered-platform')

    expect(result.success).toBe(false)
    expect(result.error).toContain('未註冊')
    expect(service.getCurrentPlatform()).toBeNull()
  })

  test('切換至已註冊但非 active 狀態的平台失敗', async () => {
    registry.getPlatform.mockReturnValue({ status: 'inactive' })

    const result = await service.switchToPlatform('kobo')

    expect(result.success).toBe(false)
    expect(result.error).toContain('狀態為')
  })
})

describe('PlatformSwitcherService 自動故障轉移（autoFallback 預設 true）', () => {
  // 遞迴失控時的呼叫上限：超過即不再往下呼叫，讓測試以斷言失敗收場而非耗盡記憶體
  const FALLBACK_CALL_CAP = 20
  const PENDING = Symbol('pending')

  let registry
  let adapterFactory
  let service
  let attemptFallbackSpy

  function createAdapter ({ healthy = true } = {}) {
    return {
      activate: jest.fn().mockResolvedValue(undefined),
      healthCheck: jest.fn().mockResolvedValue({ healthy })
    }
  }

  // adapters 未列出的平台，建立適配器時一律失敗（執行階段失敗）
  function setupService (platforms, adapters = {}) {
    registry = createRegistryMock(platforms)
    adapterFactory = {
      createAdapter: jest.fn(async (id) => {
        if (!adapters[id]) throw new Error(`${id} 適配器建立失敗`)
        return adapters[id]
      })
    }
    service = new PlatformSwitcherService(createEventBusMock(), {
      registry,
      adapterFactory,
      logger: createSilentLogger()
    })

    const originalAttemptFallback = service.attemptFallback.bind(service)
    let calls = 0
    attemptFallbackSpy = jest.spyOn(service, 'attemptFallback').mockImplementation(async (...args) => {
      calls++
      if (calls > FALLBACK_CALL_CAP) return
      await originalAttemptFallback(...args)
    })
  }

  // 依賴都是 mock，只產生 microtask；過了一個 macrotask 仍未完成即代表卡在等待名額
  function settleOrPending (promise) {
    return Promise.race([
      promise,
      new Promise(resolve => setTimeout(() => resolve(PENDING), 0))
    ])
  }

  test('驗證失敗且沒有前一個平台、其他平台也全部失敗時，只轉移一次並返回失敗', async () => {
    setupService({ kobo: { status: 'active' }, readmoo: { status: 'active' } })
    registry.getPlatform.mockReturnValue({ status: 'inactive' })

    const result = await settleOrPending(service.switchToPlatform('kobo'))

    expect(attemptFallbackSpy).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ success: false, error: expect.stringContaining('狀態為') })
  })

  test('驗證失敗且前一個平台也無法使用時，只轉移一次並返回失敗', async () => {
    setupService({})
    service.previousPlatform = 'readmoo'

    const result = await settleOrPending(service.switchToPlatform('kobo'))

    expect(attemptFallbackSpy).toHaveBeenCalledTimes(1)
    expect(registry.getPlatform).toHaveBeenLastCalledWith('readmoo')
    expect(result).toMatchObject({ success: false, error: expect.stringContaining('kobo 未註冊') })
  })

  test('執行階段失敗且所有平台皆失敗時，不等待外層名額並返回失敗', async () => {
    setupService({ kobo: { status: 'active' }, readmoo: { status: 'active' } })

    const result = await settleOrPending(service.switchToPlatform('kobo'))

    expect(result).toMatchObject({ success: false, error: 'kobo 適配器建立失敗' })
    expect(adapterFactory.createAdapter).toHaveBeenCalledWith('readmoo')
    expect(attemptFallbackSpy).toHaveBeenCalledTimes(1)
    expect(service.activeSwitches.size).toBe(0)
    expect(service.switchQueue).toHaveLength(0)
  })

  test('執行階段失敗時切換回前一個平台', async () => {
    setupService(
      { kobo: { status: 'active' }, readmoo: { status: 'active' } },
      { kobo: createAdapter({ healthy: false }), readmoo: createAdapter() }
    )
    service.currentPlatform = 'readmoo'

    const result = await settleOrPending(service.switchToPlatform('kobo'))

    expect(result).toMatchObject({ success: false, error: expect.stringContaining('健康檢查失敗') })
    expect(service.getCurrentPlatform()).toBe('readmoo')
  })

  test('沒有前一個平台時轉移到其他可用平台', async () => {
    setupService(
      { kobo: { status: 'active' }, readmoo: { status: 'active' } },
      { readmoo: createAdapter() }
    )

    const result = await settleOrPending(service.switchToPlatform('kobo'))

    expect(result).toMatchObject({ success: false, error: 'kobo 適配器建立失敗' })
    expect(service.getCurrentPlatform()).toBe('readmoo')
  })

  test('故障轉移結束後，排隊中的其他請求取得名額並完成', async () => {
    setupService(
      { kobo: { status: 'active' }, readmoo: { status: 'active' }, books: { status: 'active' } },
      { readmoo: createAdapter(), books: createAdapter() }
    )

    const failing = service.switchToPlatform('kobo')
    const queued = service.switchToPlatform('books')
    const results = await settleOrPending(Promise.all([failing, queued]))

    expect(results).toMatchObject([{ success: false }, { success: true, toPlatform: 'books' }])
    expect(service.activeSwitches.size).toBe(0)
  })

  test('驗證失敗的請求沒有佔用名額，其故障轉移須等進行中的切換結束', async () => {
    let finishActivate
    const slowAdapter = createAdapter()
    slowAdapter.activate.mockReturnValue(new Promise(resolve => { finishActivate = resolve }))
    const fallbackAdapter = createAdapter()
    setupService(
      { kobo: { status: 'active' }, readmoo: { status: 'active' } },
      { kobo: slowAdapter, readmoo: fallbackAdapter }
    )

    const active = service.switchToPlatform('kobo')
    expect(await settleOrPending(active)).toBe(PENDING)

    service.previousPlatform = 'readmoo'
    const invalid = service.switchToPlatform('unregistered-platform')
    expect(await settleOrPending(invalid)).toBe(PENDING)
    expect(fallbackAdapter.activate).not.toHaveBeenCalled()

    finishActivate()
    expect(await active).toMatchObject({ success: true })
    expect(await invalid).toMatchObject({ success: false })
    expect(fallbackAdapter.activate).toHaveBeenCalledTimes(1)
  })

  test('深度達到 maxRetries 時停止轉移，未達時照常轉移', async () => {
    setupService({})
    service.previousPlatform = 'readmoo'
    const { maxRetries } = service.switchConfig
    const switchSpy = jest.spyOn(service, 'switchToPlatform').mockResolvedValue({ success: true })

    await service.attemptFallback('failed-switch', maxRetries)
    expect(switchSpy).not.toHaveBeenCalled()

    await service.attemptFallback('failed-switch', maxRetries - 1)
    expect(switchSpy).toHaveBeenCalledTimes(1)
    expect(switchSpy).toHaveBeenCalledWith('readmoo', expect.objectContaining({ fallbackDepth: maxRetries }))
  })
})
