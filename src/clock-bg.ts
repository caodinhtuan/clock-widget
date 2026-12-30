const images = import.meta.glob<string>("./assets/clock-bg/{sleep,awake}/*.webp", {
  eager: true,
  import: "default",
  query: "?url",
})

const scenes = Object.keys(images)
  .filter((path) => path.includes("/sleep/"))
  .sort()
  .flatMap((path) => {
    const awake = images[path.replace("/sleep/", "/awake/")]
    return awake ? [{ sleep: images[path], awake }] : []
  })

const delays = [30_000, 45_000, 60_000] as const

function decodeImage(url: string): Promise<void> {
  const image = new Image()
  image.decoding = "async"
  image.src = url
  return image.decode()
}

export function setupClockBackground(scene: HTMLElement): void {
  const unavailable = new Set<number>()
  let current = 0
  let loading = false
  let timer: number | undefined

  function schedule(): void {
    window.clearTimeout(timer)
    if (loading || document.hidden || unavailable.size >= scenes.length - 1) return
    timer = window.setTimeout(rotate, delays[Math.floor(Math.random() * delays.length)])
  }

  async function rotate(): Promise<void> {
    if (document.hidden) return
    let next = (current + 1) % scenes.length
    while (unavailable.has(next)) next = (next + 1) % scenes.length
    const pair = scenes[next]
    loading = true
    try {
      await Promise.all([decodeImage(pair.sleep), decodeImage(pair.awake)])
      if (document.hidden) return
      scene.style.setProperty("--clock-bg-sleep", `url("${pair.sleep}")`)
      scene.style.setProperty("--clock-bg-awake", `url("${pair.awake}")`)
      current = next
    } catch {
      unavailable.add(next)
    } finally {
      loading = false
      schedule()
    }
  }

  document.addEventListener("visibilitychange", schedule)
  schedule()
}
