/** 验证启动编排中的 Broker 自动恢复、失败退避和窗口停止边界 */

import type { ExtensionContext } from 'vscode'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startMcp } from './index'

const mocks = vi.hoisted(() => ({
  ensureBroker: vi.fn(),
  startInstanceServer: vi.fn(),
  registerProvider: vi.fn(),
  refresh: vi.fn(),
  warn: vi.fn(),
  showInformationMessage: vi.fn(),
  showErrorMessage: vi.fn(),
}))

vi.mock('vscode', () => ({
  l10n: { t: (message: string) => message },
  window: {
    showInformationMessage: mocks.showInformationMessage,
    showErrorMessage: mocks.showErrorMessage,
  },
  workspace: {
    getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
  },
}))
vi.mock('../i18n', () => ({ initMcpLocale: vi.fn(), getMcpLocale: () => 'en' }))
vi.mock('../broker/ensure', () => ({ ensureBroker: mocks.ensureBroker }))
vi.mock('../instance/server', () => ({ startInstanceServer: mocks.startInstanceServer }))
vi.mock('../utils/logger', () => ({ logger: { warn: mocks.warn } }))
vi.mock('./provider', () => ({ registerMcpServerProvider: mocks.registerProvider }))

let context: ExtensionContext

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  context = { subscriptions: [] } as unknown as ExtensionContext
  mocks.ensureBroker.mockResolvedValue(9527)
  mocks.startInstanceServer.mockResolvedValue({ dispose: vi.fn() })
  mocks.registerProvider.mockReturnValue({ refresh: mocks.refresh })
})

afterEach(() => {
  for (const subscription of context.subscriptions) subscription.dispose()
  vi.useRealTimers()
})

describe('broker recovery orchestration', () => {
  it('checks the broker after an extension-host stall and keeps the provider endpoint current', async () => {
    await startMcp(context)
    const getPort = mocks.registerProvider.mock.calls[0][1] as () => number
    expect(getPort()).toBe(9527)

    // 模拟宿主停止执行 timer 50 秒后恢复，只运行已经到期的检查
    vi.setSystemTime(Date.now() + 50_000)
    mocks.ensureBroker.mockResolvedValue(9530)
    await vi.advanceTimersByTimeAsync(5_000)

    expect(mocks.ensureBroker).toHaveBeenCalledTimes(2)
    expect(mocks.ensureBroker.mock.calls[1][1]).toMatchObject({ port: 9527, signal: expect.any(AbortSignal) })
    expect(getPort()).toBe(9530)
    expect(mocks.refresh).toHaveBeenCalledTimes(2)
    expect(mocks.showInformationMessage).toHaveBeenCalledTimes(1)
  })

  it('serializes slow recovery, backs off failures, and returns to the normal interval on success', async () => {
    await startMcp(context)
    let rejectRecovery!: (reason: Error) => void
    mocks.ensureBroker.mockImplementationOnce(() =>
      new Promise((_resolve, reject) => {
        rejectRecovery = reject
      }),
    )

    await vi.advanceTimersByTimeAsync(5_000)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mocks.ensureBroker).toHaveBeenCalledTimes(2)

    rejectRecovery(new Error('broker unavailable'))
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.warn).toHaveBeenCalledTimes(1)
    expect(mocks.showErrorMessage).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(9_999)
    expect(mocks.ensureBroker).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.ensureBroker).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(mocks.ensureBroker).toHaveBeenCalledTimes(4)
  })

  it('cancels in-flight recovery and ignores late results after the window stops', async () => {
    await startMcp(context)
    let resolveRecovery!: (port: number) => void
    mocks.ensureBroker.mockImplementationOnce(() =>
      new Promise((resolve) => {
        resolveRecovery = resolve
      }),
    )
    await vi.advanceTimersByTimeAsync(5_000)
    expect(mocks.ensureBroker).toHaveBeenCalledTimes(2)
    const signal = mocks.ensureBroker.mock.calls[1][1].signal as AbortSignal

    for (const subscription of context.subscriptions) {
      subscription.dispose()
      subscription.dispose()
    }
    expect(signal.aborted).toBe(true)
    resolveRecovery(9530)
    await vi.advanceTimersByTimeAsync(120_000)

    const getPort = mocks.registerProvider.mock.calls[0][1] as () => number
    expect(getPort()).toBe(9527)
    expect(mocks.ensureBroker).toHaveBeenCalledTimes(2)
    expect(mocks.refresh).toHaveBeenCalledTimes(1)
    expect(mocks.warn).not.toHaveBeenCalled()
  })
})
