/** 验证窗口停止时，Broker 健康检查与启动重试不会继续拉起进程 */

import type { ExtensionContext } from 'vscode'
import type { BrokerLaunchOptions } from './ensure'
import { spawn } from 'node:child_process'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureBroker } from './ensure'
import { readBrokerState } from './state'

vi.mock('node:child_process', () => ({ spawn: vi.fn() }))
vi.mock('./state', () => ({ BROKER_PROTOCOL_VERSION: 1, readBrokerState: vi.fn() }))

const context = { asAbsolutePath: (path: string) => `/extension/${path}` } as ExtensionContext
const launchOptions: BrokerLaunchOptions = {
  port: 9527,
  corsEnabled: false,
  corsOrigins: '*',
  corsCredentials: false,
  corsExposeHeaders: 'Mcp-Session-Id',
  locale: 'en',
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readBrokerState).mockResolvedValue(undefined)
})

describe('broker startup cancellation', () => {
  it('does not spawn when the window stops during the initial broker lookup', async () => {
    let finishLookup!: () => void
    vi.mocked(readBrokerState).mockImplementationOnce(() =>
      new Promise((resolve) => {
        finishLookup = () => resolve(undefined)
      }),
    )
    const controller = new AbortController()
    const pending = ensureBroker(context, { ...launchOptions, signal: controller.signal })
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })

    controller.abort()
    finishLookup()
    await rejected
    expect(spawn).not.toHaveBeenCalled()
  })

  it('does not retry or terminate a shared child that was already spawned when cancelled', async () => {
    const controller = new AbortController()
    const unref = vi.fn()
    vi.mocked(spawn).mockImplementationOnce(() => {
      controller.abort()
      return { unref } as unknown as ReturnType<typeof spawn>
    })

    await expect(ensureBroker(context, { ...launchOptions, signal: controller.signal }))
      .rejects
      .toMatchObject({ name: 'AbortError' })
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(unref).toHaveBeenCalledTimes(1)
  })
})
