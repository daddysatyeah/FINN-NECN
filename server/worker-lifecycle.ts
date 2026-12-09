// IPC provides graceful shutdown on Windows, where child.kill(SIGTERM) is termination.
export function workerLifecycle() {
  let running = true
  let deadline: ReturnType<typeof setTimeout> | undefined
  let acknowledge!: () => void
  const ready = new Promise<void>(resolve => { acknowledge = resolve })
  const finishStartup = () => { clearTimeout(deadline); process.channel?.unref(); acknowledge() }
  const stop = () => { running = false; finishStartup() }
  const message = (value: unknown) => {
    if (value === 'finn:stop') stop()
    else if (value === 'finn:run') finishStartup()
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  process.once('disconnect', stop)
  process.on('message', message)
  if (typeof process.send === 'function') {
    if (!process.connected) stop()
    else {
      deadline = setTimeout(() => {
        console.error('Worker startup acknowledgment timed out.')
        process.exitCode = 1
        stop()
      }, 10_000)
      process.send('finn:ready', error => { if (error) stop() })
    }
  } else finishStartup()
  return {
    ready,
    get running() { return running },
    close() {
      stop()
      process.removeListener('SIGINT', stop)
      process.removeListener('SIGTERM', stop)
      process.removeListener('disconnect', stop)
      process.removeListener('message', message)
    },
  }
}
