import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

// Only the CLI constructs the worker command. There is no environment-controlled executable.
export async function supervise(command, args, { cwd, env, once = false, delays = [5000, 15000, 30000],
  grace = 100_000, launch = spawn, wait = sleep, signals = process } = {}) {
  let child, timer, stopping = false
  const cancellation = new AbortController()
  const stop = () => {
    if (stopping) return
    stopping = true
    cancellation.abort()
    if (child) {
      if (child.connected) child.send('finn:stop', () => {})
      else child.kill('SIGTERM')
      timer = setTimeout(() => child?.kill('SIGKILL'), grace)
    }
  }
  signals.once('SIGINT', stop)
  signals.once('SIGTERM', stop)
  try {
    for (let attempt = 0; ; attempt++) {
      if (stopping) return 0
      const result = await new Promise(resolve => {
        child = launch(command, args, { cwd, env, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] })
        child.on('message', message => {
          if (message === 'finn:ready' && child?.connected) child.send(stopping ? 'finn:stop' : 'finn:run', () => {})
        })
        child.once('error', () => resolve(1))
        child.once('exit', code => resolve(code ?? 1))
      })
      child = undefined
      clearTimeout(timer)
      if (stopping) return 0
      if (result === 0 || once || attempt >= delays.length) return result
      console.error(`Worker stopped; bounded restart ${attempt + 1}/${delays.length} after ${delays[attempt] / 1000}s.`)
      try { await wait(delays[attempt], undefined, { signal: cancellation.signal }) } catch {
        if (!stopping) throw new Error('Worker restart interrupted.')
      }
    }
  } finally {
    clearTimeout(timer)
    signals.removeListener('SIGINT', stop)
    signals.removeListener('SIGTERM', stop)
  }
}
