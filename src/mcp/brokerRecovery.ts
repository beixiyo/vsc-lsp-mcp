// 管理共享 Broker 的周期性恢复检查、失败退避与停止后的取消
const CHECK_INTERVAL_MS = 5_000
const MAX_RETRY_INTERVAL_MS = 60_000

/** 启动串行恢复检查；停止时取消待执行和进行中的检查，不关闭共享 Broker */
export function startBrokerRecovery(options: BrokerRecoveryOptions): BrokerRecoveryHandle {
  const controller = new AbortController()
  let retryInterval = CHECK_INTERVAL_MS
  let timer: ReturnType<typeof setTimeout>

  const schedule = () => {
    if (controller.signal.aborted)
      return
    timer = setTimeout(() => void check(), retryInterval)
    timer.unref()
  }

  const check = async () => {
    try {
      await options.ensure(controller.signal)
      retryInterval = CHECK_INTERVAL_MS
    }
    catch (error) {
      if (controller.signal.aborted)
        return
      retryInterval = Math.min(retryInterval * 2, MAX_RETRY_INTERVAL_MS)
      options.onError(error)
    }
    schedule()
  }

  schedule()

  return {
    dispose() {
      controller.abort()
      clearTimeout(timer)
    },
  }
}

/** 恢复检查的依赖，由 MCP 启动编排层提供 */
export interface BrokerRecoveryOptions {
  /** 确保 Broker 存活；必须遵守取消信号，停止后不得继续启动进程或回写状态 */
  ensure: (signal: AbortSignal) => Promise<void>
  /** 报告恢复失败；不弹出周期性通知 */
  onError: (error: unknown) => void
}

/** 周期性恢复检查的幂等停止句柄 */
export interface BrokerRecoveryHandle {
  /** 停止恢复检查，不影响其他窗口正在使用的共享 Broker */
  dispose: () => void
}
