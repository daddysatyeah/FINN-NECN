import type { Server } from 'node:http'

export function registerShutdown(server: Server, close: () => Promise<void>, timeout = 25_000) {
  let stopping: Promise<void> | undefined
  const stop = () => stopping ??= new Promise<void>(resolve => {
    process.removeListener('SIGINT', stop)
    process.removeListener('SIGTERM', stop)
    const deadline = setTimeout(() => server.closeAllConnections(), timeout)
    deadline.unref()
    server.close(() => {
      clearTimeout(deadline)
      void close().catch(() => {
        console.error('FINN database shutdown did not finish normally.')
        process.exitCode = 1
      }).finally(resolve)
    })
    server.closeIdleConnections()
  })
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  return stop
}
