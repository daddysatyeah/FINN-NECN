import './control-motion.css'

const controls = 'a[href],button,summary,[role="button"],[role="tab"],label'
const excluded = ':disabled,[aria-disabled="true"],.skip-link,[inert]'
const nativeFields = 'input:not([type="radio"]):not([type="checkbox"]),textarea,select,[contenteditable="true"]'
const liquidControls = '.capsule,button.report-action:not(.report-action-outline),button.hero-primary,button.account-button[type="submit"]:not(.support-ask button)'

function controlAt(node: EventTarget | null) {
  if (!(node instanceof Element) || node.closest(nativeFields)) return null
  const control = node.closest<HTMLElement>(controls)
  if (!control || control.closest('[inert]') || control.matches(excluded) || control.querySelector(':scope > input:disabled')) return null
  if (control instanceof HTMLLabelElement && !control.control?.matches('input:is([type="checkbox"],[type="radio"]):enabled')) return null
  return control
}

function availableSpace(control: HTMLElement, box: DOMRect) {
  const space = { left: box.left, right: innerWidth - box.right, top: box.top, bottom: innerHeight - box.bottom }
  const group = control.parentElement?.parentElement
  for (const neighbor of group?.querySelectorAll<HTMLElement>(controls) ?? []) {
    if (neighbor === control || control.contains(neighbor) || neighbor.contains(control)) continue
    const rect = neighbor.getBoundingClientRect()
    if (!rect.width || !rect.height) continue
    if (rect.bottom + 9 > box.top && rect.top - 9 < box.bottom) {
      if (rect.right <= box.left) space.left = Math.min(space.left, box.left - rect.right)
      if (rect.left >= box.right) space.right = Math.min(space.right, rect.left - box.right)
    }
    if (rect.right + 15 > box.left && rect.left - 15 < box.right) {
      if (rect.bottom <= box.top) space.top = Math.min(space.top, box.top - rect.bottom)
      if (rect.top >= box.bottom) space.bottom = Math.min(space.bottom, rect.top - box.bottom)
    }
  }
  return space
}

export function enableControlMotion(root: HTMLElement) {
  function start(event: PointerEvent) {
    root.removeEventListener('pointerover', start)
    root.removeEventListener('pointerdown', start)
    installControlMotion(root, event)
  }
  root.addEventListener('pointerover', start)
  root.addEventListener('pointerdown', start, { passive: true })
}

function installControlMotion(root: HTMLElement, firstEvent: PointerEvent) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce), (forced-colors: active)')
  const fine = matchMedia('(any-pointer: fine)')
  let active: { control: HTMLElement; box: DOMRect; space: ReturnType<typeof availableSpace>; pointer: number; inner: boolean } | null = null
  let frame = 0
  let position = { x: 0, y: 0 }
  const exits = new WeakMap<HTMLElement, number>()

  function move() {
    frame = 0
    if (!active || reduced.matches || !active.control.isConnected || active.control.matches(excluded)) return
    const { control, box, space, inner } = active
    if (!inner && control.dataset.finnMotion !== 'surface') return
    const clamp = (value: number, before: number, after: number, cap: number) =>
      Math.min(Math.max(0, Math.min(after, cap)), Math.max(-Math.max(0, Math.min(before, cap)), value))
    const x = (position.x - box.left - box.width / 2) * Math.min(.42, 30 / box.width)
    const y = (position.y - box.top - box.height / 2) * Math.min(.41, 18 / box.height)
    const horizontal = clamp(x, space.left, space.right, 15)
    // Contiguous icon targets can still respond along the available axis.
    const sidePressure = Math.abs(x - horizontal) * .65 * Math.sign(y || x)
    const vertical = clamp(y + sidePressure, space.top, space.bottom, 9)
    if (inner) control.dataset.magnet = 'active'
    control.style.setProperty(inner ? '--magnet-x' : '--finn-x', `${horizontal.toFixed(2)}px`)
    control.style.setProperty(inner ? '--magnet-y' : '--finn-y', `${vertical.toFixed(2)}px`)
  }

  function reset() {
    if (!active) return
    cancelAnimationFrame(frame)
    frame = 0
    const { control, inner } = active
    active = null
    delete control.dataset.finnActive
    delete control.dataset.liquid
    delete control.dataset.pressed
    delete control.dataset.magnet
    control.style.removeProperty(inner ? '--magnet-x' : '--finn-x')
    control.style.removeProperty(inner ? '--magnet-y' : '--finn-y')
    if (!inner) {
      const cleanup = window.setTimeout(() => {
        delete control.dataset.finnMotion
        delete control.dataset.finnPosition
        exits.delete(control)
      }, 380)
      exits.set(control, cleanup)
    }
  }

  function activate(control: HTMLElement, event: PointerEvent) {
    reset()
    clearTimeout(exits.get(control))
    exits.delete(control)
    const inner = control.matches('.capsule,.profile-link')
    const style = getComputedStyle(control)
    const oldBox = control.getBoundingClientRect()
    const alreadyMoving = control.hasAttribute('data-finn-motion')
    // The hit surface remains at the untransformed box while the face settles.
    const layoutBox = alreadyMoving && style.transform !== 'none' ? (() => {
      const matrix = new DOMMatrixReadOnly(style.transform)
      const width = oldBox.width / matrix.a
      const height = oldBox.height / matrix.d
      return new DOMRect(oldBox.left - matrix.e + (oldBox.width - width) / 2,
        oldBox.top - matrix.f + (oldBox.height - height) / 2, width, height)
    })() : oldBox
    if (!layoutBox.width || !layoutBox.height) return
    const space = event.pointerType === 'mouse' && !reduced.matches
      ? availableSpace(control, layoutBox) : { left: 0, right: 0, top: 0, bottom: 0 }
    active = { control, inner, box: layoutBox, space, pointer: event.pointerId }
    if (!inner) {
      const inline = style.display === 'inline' || style.overflowX !== 'visible' || style.transform !== 'none' && !alreadyMoving
      control.dataset.finnMotion = inline || !('registerProperty' in CSS) ? 'fixed' : 'surface'
      if (style.position === 'static') control.dataset.finnPosition = 'relative'
      control.style.setProperty('--finn-border', [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth]
        .map((value) => `-${value}`).join(' '))
    }
    if (event.pointerType === 'mouse') delete control.dataset.touch
    else control.dataset.touch = 'true'
    control.dataset.finnActive = 'true'
    if (control.matches(liquidControls)) {
      control.style.setProperty('--origin-x', `${event.clientX - layoutBox.left}px`)
      control.style.setProperty('--origin-y', `${event.clientY - layoutBox.top}px`)
      control.dataset.liquid = 'active'
    }
    if (event.pointerType === 'mouse') {
      position = { x: event.clientX, y: event.clientY }
      move()
    } else control.dataset.pressed = 'true'
  }

  function enter(event: PointerEvent) {
    const target = controlAt(event.target)
    if (event.pointerType === 'mouse' && fine.matches && target && active?.control !== target) activate(target, event)
  }

  function press(event: PointerEvent) {
    const target = controlAt(event.target)
    if (event.pointerType !== 'mouse' && event.isPrimary && target) activate(target, event)
  }

  root.addEventListener('pointerover', enter)
  root.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || !active || reduced.matches) return
    position = { x: event.clientX, y: event.clientY }
    if (frame) return
    const queuedAt = performance.now()
    frame = requestAnimationFrame(() => {
      if (performance.now() - queuedAt < 64) move()
      else frame = 0
    })
  }, { passive: true })
  root.addEventListener('pointerout', (event) => {
    if (active?.control === controlAt(event.relatedTarget)) return
    if (active?.pointer === event.pointerId) reset()
  })
  root.addEventListener('pointerdown', press, { passive: true })
  root.addEventListener('pointerup', (event) => { if (event.pointerType !== 'mouse' && active?.pointer === event.pointerId) reset() })
  root.addEventListener('pointercancel', reset)
  root.addEventListener('lostpointercapture', reset)
  window.addEventListener('blur', reset)
  window.addEventListener('scroll', reset, { passive: true, capture: true })
  window.addEventListener('resize', reset, { passive: true })
  reduced.addEventListener('change', reset)
  if (firstEvent.type === 'pointerover') enter(firstEvent)
  else press(firstEvent)
}
