interface Point {
  x: number
  y: number
}

interface Ripple extends Point {
  direction: number
  startedAt: number
}

const lifetime = 720
const spacing = 36
const maxRipples = 10

// Expand the phase offsets once per outline. The angular samples never change.
const outlineSamples = Array.from({ length: 49 }, (_, step) => {
  const angle = (step / 48) * Math.PI * 2
  return {
    x: Math.cos(angle),
    y: 0.56 * Math.sin(angle),
    cosPhase: 0.17 * Math.sin(3 * angle) + 0.09 * Math.cos(5 * angle) + 0.045 * Math.sin(8 * angle),
    sinPhase: 0.17 * Math.cos(3 * angle) + 0.09 * Math.sin(5 * angle) + 0.045 * Math.cos(8 * angle),
  }
})

function outline(ctx: CanvasRenderingContext2D, radius: number, phase: number): void {
  const cos = Math.cos(phase)
  const sin = Math.sin(phase)
  ctx.beginPath()
  for (let step = 0; step < outlineSamples.length; step++) {
    const sample = outlineSamples[step]
    const distance = radius * (1 + sample.cosPhase * cos + sample.sinPhase * sin)
    if (step === 0) ctx.moveTo(distance * sample.x, distance * sample.y)
    else ctx.lineTo(distance * sample.x, distance * sample.y)
  }
  ctx.closePath()
}

function paint(ctx: CanvasRenderingContext2D, point: Ripple, age: number, isLight: boolean): void {
  const radius = isLight ? 69 : 22 + 87 * (1 - (1 - age) ** 2)
  const strength = isLight ? 1 : (1 - age) ** 1.6
  const phase = point.x * 0.033 + point.y * 0.017 + age * 1.7

  ctx.save()
  ctx.translate(point.x, point.y)
  ctx.rotate(point.direction)
  const wash = ctx.createRadialGradient(-radius * 0.17, 0, 0, 0, 0, radius)
  wash.addColorStop(0, "#34efa352")
  wash.addColorStop(0.58, "#00dc8231")
  wash.addColorStop(1, "#00dc8200")
  ctx.globalAlpha = strength * (isLight ? 0.76 : 0.52)
  ctx.fillStyle = wash
  outline(ctx, radius, phase)
  ctx.fill()

  if (!isLight) {
    ctx.globalAlpha = strength * Math.min(1, age * 12)
    ctx.strokeStyle = "#4ce2bd24"
    ctx.lineWidth = 5
    ctx.stroke()
    ctx.strokeStyle = "#9df4d15c"
    ctx.lineWidth = 0.9
    ctx.stroke()
  }
  ctx.restore()
}

export function setupWaterLight(widget: HTMLElement): void {
  const canvas = widget.querySelector<HTMLCanvasElement>(".widget-spotlight")!
  const context = canvas.getContext("2d")
  if (!context) return
  const ctx = context

  const motion = window.matchMedia("(any-hover: hover) and (prefers-reduced-motion: no-preference)")
  let frame: number | undefined
  let pending: Point | undefined
  let cursor: Ripple | undefined
  let lastRipple: Point | undefined
  let ripples: Ripple[] = []

  function schedule(): void {
    frame ??= window.requestAnimationFrame(render)
  }

  function updateCursor(point: Point, now: number): void {
    const bounds = widget.getBoundingClientRect()
    const x = point.x - bounds.left - widget.clientLeft
    const y = point.y - bounds.top - widget.clientTop
    const direction =
      cursor && Math.hypot(x - cursor.x, y - cursor.y) > 2
        ? Math.atan2(y - cursor.y, x - cursor.x)
        : (cursor?.direction ?? -0.3)
    cursor = { x, y, direction, startedAt: now }

    const scale = Math.min(window.devicePixelRatio, 1.5)
    // Allocate in steps so the canvas can grow with the opening panel.
    const width = Math.ceil(widget.clientWidth / 128) * 128
    const height = Math.ceil(widget.clientHeight / 128) * 128
    const pixelWidth = Math.round(width * scale)
    const pixelHeight = Math.round(height * scale)
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth
      canvas.height = pixelHeight
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
    }

    const anchor = lastRipple ?? cursor
    const distance = Math.hypot(x - anchor.x, y - anchor.y)
    if (lastRipple && distance < spacing) return
    const samples = distance > 180 ? 1 : Math.max(1, Math.floor(distance / spacing))
    for (let index = 1; index <= samples; index++) {
      const mix = index / samples
      ripples.push({
        x: anchor.x + (x - anchor.x) * mix,
        y: anchor.y + (y - anchor.y) * mix,
        direction,
        startedAt: now,
      })
    }
    lastRipple = cursor
    if (ripples.length > maxRipples) ripples.splice(0, ripples.length - maxRipples)
  }

  function render(now: number): void {
    frame = undefined
    if (pending) updateCursor(pending, now)
    pending = undefined

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ripples = ripples.filter((ripple) => now - ripple.startedAt < lifetime)
    for (const ripple of ripples) paint(ctx, ripple, (now - ripple.startedAt) / lifetime, false)
    if (cursor) paint(ctx, cursor, 0, true)
    if (ripples.length) schedule()
  }

  function reset(): void {
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    frame = pending = cursor = lastRipple = undefined
    ripples = []
    ctx.clearRect(0, 0, canvas.width, canvas.height)
  }

  widget.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse" || !motion.matches) return
    pending = { x: event.clientX, y: event.clientY }
    schedule()
  })
  widget.addEventListener("pointerleave", () => {
    if (!cursor && !pending) return
    pending = cursor = lastRipple = undefined
    schedule()
  })
  window.addEventListener("blur", reset)
  motion.addEventListener("change", reset)
}
