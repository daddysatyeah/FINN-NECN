// IPC provides graceful shutdown on Windows, where child.kill(SIGTERM) is termination.
export function workerLifecycle() {
  let running = true
  const stop = () => { running = false }
  const message = (value: unknown) => { if (value === 'finn:stop') stop() }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  process.once('disconnect', stop)
  process.on('message', message)
  process.channel?.unref()
  return {
    get running() { return running },
    close() {
      process.removeListener('SIGINT', stop)
      process.removeListener('SIGTERM', stop)
      process.removeListener('disconnect', stop)
      process.removeListener('message', message)
    },
  }
}
