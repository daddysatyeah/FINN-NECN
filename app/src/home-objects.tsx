import { useEffect, useRef } from 'react'
import airpods from './homepage-assets/airpods-pro.webp?inline'
import headphones from './homepage-assets/sony-headphones.webp?inline'
import phone from './homepage-assets/blue-iphone.webp?inline'
import watch from './homepage-assets/silver-smartwatch.webp?inline'
import calculator from './homepage-assets/black-calculator.webp?inline'
import bottle from './homepage-assets/ice-blue-water-bottle.webp?inline'
import './home-objects.css'

const objects = [
  { id: 'airpods', src: airpods, width: 409, height: 386, side: -1, period: 6.2, amplitude: 8, phase: .4 },
  { id: 'headphones', src: headphones, width: 405, height: 473, side: -1, period: 6.6, amplitude: 11, phase: 1.8 },
  { id: 'calculator', src: calculator, width: 307, height: 479, side: -1, period: 6.2, amplitude: 8, phase: 3.1 },
  { id: 'phone', src: phone, width: 396, height: 488, side: 1, period: 6.2, amplitude: 8, phase: 2.4 },
  { id: 'watch', src: watch, width: 393, height: 467, side: 1, period: 6.6, amplitude: 11, phase: 4.2 },
  { id: 'bottle', src: bottle, width: 300, height: 490, side: 1, period: 6.6, amplitude: 11, phase: 5.5 },
] as const
let visited = false
const entranceOrder = [4, 2, 0, 5, 3, 1]
const entranceTravel = [75, 85, 65, 80, 70, 90]

export function HomeObjects() {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const scene = root.current
    const home = scene?.parentElement
    if (!scene || !home) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const fine = matchMedia('(hover: hover) and (pointer: fine)')
    let opening = document.querySelector('.opening')
    const startup = new URL(performance.getEntriesByType('navigation')[0]?.name ?? location.href).pathname === '/'
    const entering = ((!visited && startup) || !!opening?.classList.contains('brand-reveal')) && !reduced.matches
    visited = true
    const nodes = Array.from(scene.children) as HTMLElement[]
    let curtainHeight = opening?.getBoundingClientRect().height ?? 0
    let waitingForReplay = false
    let target: number | null = null
    const states = objects.map((_, i) => ({ x: 0, y: 0, vx: 0, vy: 0, cx: 0, cy: 0, w: 0, h: 0, dx: 0, dy: 0, entryAt: entering ? null as number | null : 0,
      p: entering ? 0 : 1, active: true, node: nodes[i], face: nodes[i].firstElementChild as HTMLElement }))
    let frame = 0, last = 0, elapsed = 0
    let entranceAt: number | null = entering ? null : 0
    let protectedBoxes: DOMRect[] = []
    let pointer: { x: number; y: number } | null = null
    let onscreen = true, disposed = false
    const measure = () => {
      const bounds = scene.getBoundingClientRect()
      const hero = Array.from(home.querySelectorAll('.home-content > *'), node => node.getBoundingClientRect())
      const headers = document.querySelector('.site-header')?.getBoundingClientRect()
      const mobileLink = home.querySelector('.mobile-heroes')?.getBoundingClientRect()
      protectedBoxes = [...hero, ...(headers ? [headers] : []), ...(mobileLink?.height ? [mobileLink] : [])]
      states.forEach(state => {
        const { node } = state
        // offset coordinates are unaffected by transforms from the animation.
        state.cx = bounds.left + node.offsetLeft
        state.cy = bounds.top + node.offsetTop
        state.w = node.offsetWidth; state.h = node.offsetHeight
        const pad = innerWidth < 768 ? 14 : 38
        const halfW = node.offsetWidth / 2 + pad, halfH = node.offsetHeight / 2 + pad
        const intersects = (box: DOMRect | undefined) => !!box && box.height > 0 &&
          state.cx + halfW > box.left - 32 && state.cx - halfW < box.right + 32 &&
          state.cy + halfH > box.top - 32 && state.cy - halfH < box.bottom + 32
        state.active = getComputedStyle(node).display !== 'none' && !hero.some(intersects) && !intersects(headers) && !intersects(mobileLink) &&
          state.cx - halfW >= 0 && state.cx + halfW <= innerWidth && state.cy + halfH <= bounds.bottom
        node.style.visibility = state.active ? 'visible' : 'hidden'
      })
    }
    const move = (event: PointerEvent) => { pointer = fine.matches && event.pointerType !== 'touch' ? { x: event.clientX, y: event.clientY } : null }
    const leave = () => { pointer = null }
    const render = (now: number) => {
      frame = 0
      if (disposed || document.hidden || !onscreen) { last = 0; return }
      const dt = Math.min(last ? (now - last) / 1000 : 1 / 60, 1 / 30)
      last = now
      elapsed += dt
      if (waitingForReplay) {
        opening = document.querySelector('.brand-reveal')
        if (opening) {
          curtainHeight = opening.getBoundingClientRect().height
          waitingForReplay = false
        }
      }
      // Read the compositor transform only while the startup curtain exists.
      // Rows begin moving when its actual lower edge uncovers their artwork.
      const curtainBottom = opening?.isConnected
        ? curtainHeight + new DOMMatrixReadOnly(getComputedStyle(opening).transform).m42 : -Infinity
      if (!waitingForReplay && entranceAt === null && curtainBottom < Math.max(...states.filter(s => s.active).map(s => s.cy + s.h / 2))) entranceAt = elapsed
      const previousTarget = target
      if (!pointer || !fine.matches || reduced.matches || states.some(s => s.active && s.p < 1)) target = null
      else {
        const cursor = pointer
        const distances = states.map(s => s.active ? Math.hypot(cursor.x - s.cx, cursor.y - s.cy) : Infinity)
        const nearest = distances.indexOf(Math.min(...distances))
        if (target === null || distances[target] > 290) target = distances[nearest] < 260 ? nearest : null
        else if (distances[nearest] < 260 && distances[nearest] + 28 < distances[target]) target = nearest
      }
      if (target !== previousTarget) {
        if (previousTarget !== null) states[previousTarget].node.removeAttribute('data-attracted')
        if (target !== null) states[target].node.setAttribute('data-attracted', 'true')
      }
      states.forEach((state, i) => {
        if (!state.active) return
        const spec = objects[i], staticMode = reduced.matches
        if (staticMode) { state.p = 1; state.x = state.y = state.vx = state.vy = 0 }
        else {
          // Bottom-to-top, alternating sides: actual curtain exit starts the
          // sequence, then each object follows at an 80ms interval.
          if (state.entryAt === null && entranceAt !== null) state.entryAt = entranceAt + entranceOrder[i] * .08
          if (state.entryAt !== null && elapsed >= state.entryAt) {
            const u = Math.min(1, (elapsed - state.entryAt) / .72)
            // Closed-form critically damped spring, normalized to settle at
            // 720ms rather than an imperceptibly long asymptotic tail.
            state.p = (1 - (1 + 6 * u) * Math.exp(-6 * u)) / (1 - 7 * Math.exp(-6))
          }
        }
        let tx = 0, ty = 0
        if (!staticMode && pointer && i === target) {
          const dx = pointer.x - state.cx, dy = pointer.y - state.cy, distance = Math.hypot(dx, dy)
          if (distance > 0 && distance < 260) {
            const edge = Math.max(0, (distance - 150) / 110)
            const force = Math.min(44, distance * .45) * (1 - edge * edge * (3 - 2 * edge))
            tx = dx / distance * force; ty = dy / distance * force
          }
        }
        state.vx += (320 * (tx - state.x) - 32 * state.vx) * dt
        state.vy += (320 * (ty - state.y) - 32 * state.vy) * dt
        state.x += state.vx * dt; state.y += state.vy * dt
        const phase = elapsed * Math.PI * 2 / spec.period + spec.phase
        const amplitude = staticMode ? 0 : spec.amplitude * (fine.matches ? 1 : .45)
        let dx = state.x + Math.sin(phase * .7) * amplitude * .35
        let dy = state.y + Math.sin(phase) * amplitude
        const safe = (x: number, y: number) => {
          const left = state.cx + x - state.w / 2 - 5, right = state.cx + x + state.w / 2 + 5
          const top = state.cy + y - state.h / 2 - 5, bottom = state.cy + y + state.h / 2 + 5
          return left >= 0 && right <= innerWidth && !protectedBoxes.some(b =>
            left < b.right + 24 && right > b.left - 24 && top < b.bottom + 24 && bottom > b.top - 24) &&
            !states.some(other => other !== state && other.active &&
              left < other.cx + other.dx + other.w / 2 + 8 && right > other.cx + other.dx - other.w / 2 - 8 &&
              top < other.cy + other.dy + other.h / 2 + 8 && bottom > other.cy + other.dy - other.h / 2 - 8)
        }
        // Limit only the motion envelope, preserving the approved resting layout.
        if (!safe(dx, dy)) {
          let scale = .9
          while (scale > .01 && !safe(dx * scale, dy * scale)) scale *= .8
          dx *= scale; dy *= scale
        }
        state.dx = dx; state.dy = dy
        const p = Math.max(0, Math.min(1.02, state.p))
        state.node.style.opacity = String(Math.min(1, p))
        state.node.style.transform = `translate(-50%,-50%) translateX(${spec.side * entranceTravel[i] * (1 - p)}px) rotate(${spec.side * 18 * (1 - p)}deg) scale(${.78 + .22 * p})`
        state.face.style.transform = `perspective(700px) translate3d(${dx}px,${dy}px,0) rotateX(${-state.y / 40 * 10}deg) rotateY(${state.x / 40 * 10}deg)`
      })
      if (!reduced.matches) frame = requestAnimationFrame(render)
    }
    const resume = () => {
      leave(); last = 0
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      if (!document.hidden && onscreen) frame = requestAnimationFrame(render)
    }
    const replay = () => {
      if (reduced.matches) return
      waitingForReplay = true
      opening = null
      entranceAt = null
      elapsed = 0
      target = null
      for (const state of states) {
        state.p = 0; state.entryAt = null
        state.x = state.y = state.vx = state.vy = state.dx = state.dy = 0
        state.node.style.opacity = '0'
        state.node.removeAttribute('data-attracted')
        state.face.style.transform = 'translate3d(0,0,0)'
      }
      resume()
    }
    const pointerOut = (event: PointerEvent) => { if (!event.relatedTarget) leave() }
    const layout = new ResizeObserver(() => { measure(); resume() })
    layout.observe(home)
    const observer = new IntersectionObserver(([entry]) => { onscreen = entry.isIntersecting; resume() })
    observer.observe(scene)
    window.addEventListener('pointermove', move, { passive: true })
    window.addEventListener('pointerout', pointerOut)
    window.addEventListener('blur', leave)
    window.addEventListener('finn:brand-reveal', replay)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, { passive: true })
    document.addEventListener('visibilitychange', resume)
    reduced.addEventListener('change', resume)
    fine.addEventListener('change', resume)
    void document.fonts.ready.then(() => { if (!disposed) { measure(); resume() } })
    measure(); resume()
    return () => {
      disposed = true; cancelAnimationFrame(frame); layout.disconnect(); observer.disconnect()
      window.removeEventListener('pointermove', move); window.removeEventListener('pointerout', pointerOut)
      window.removeEventListener('blur', leave); window.removeEventListener('resize', measure)
      window.removeEventListener('finn:brand-reveal', replay)
      window.removeEventListener('scroll', measure); document.removeEventListener('visibilitychange', resume)
      reduced.removeEventListener('change', resume); fine.removeEventListener('change', resume)
    }
  }, [])
  return <div ref={root} className="home-objects" aria-hidden="true">
    {objects.map(item => <div key={item.id} className={`home-object object-${item.id}`}>
      <div className="home-object-motion"><img src={item.src} width={item.width} height={item.height} alt="" decoding="async" draggable="false" /></div>
    </div>)}
  </div>
}
