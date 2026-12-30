import { isTauri } from "@tauri-apps/api/core"
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window"
import { setupTokenUsage } from "./token-usage"
import { setupWaterLight } from "./water-light"
import { setupClockBackground } from "./clock-bg"

const clockScene = document.querySelector<HTMLElement>(".clock-container")
if (clockScene) setupClockBackground(clockScene)

const clock = document.querySelector<HTMLElement>("#clock")!
const widget = document.querySelector<HTMLElement>(".widget")!
const period = document.querySelector<HTMLElement>("#ampm")!
const date = document.querySelector<HTMLElement>("#date-text")!
const dateFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
})

let lastDay = 0
let lastPeriod = ""

let clockTimer: number | undefined
const pad = (value: number) => String(value).padStart(2, "0")

function tick(): void {
  window.clearTimeout(clockTimer)
  if (document.hidden) return
  const now = new Date()
  const hour = now.getHours()
  const ampm = hour < 12 ? "AM" : "PM"

  clock.textContent = `${pad(hour % 12 || 12)}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
  if (ampm !== lastPeriod) {
    period.textContent = ampm
    lastPeriod = ampm
  }
  const day = now.getFullYear() * 10_000 + (now.getMonth() + 1) * 100 + now.getDate()
  if (day !== lastDay) {
    date.textContent = dateFormat.format(now)
    lastDay = day
  }
  clockTimer = window.setTimeout(tick, 1_000 - (Date.now() % 1_000))
}

document.addEventListener("visibilitychange", tick)
tick()

setupWaterLight(widget)

const desktop = isTauri()
setupTokenUsage(desktop)

if (desktop) {
  document.documentElement.classList.add("[scrollbar-width:none]")
  const appWindow = getCurrentWindow()
  const panel = widget.querySelector<HTMLElement>(".token-panel")!
  document.querySelector("[data-clock-drag]")?.addEventListener("mousedown", (event) => {
    if (event instanceof MouseEvent && event.button === 0) {
      void appWindow.startDragging().catch(console.warn)
    }
  })

  let appliedHeight = 0
  let resizing = false

  async function resizeWindow(): Promise<void> {
    if (resizing || panel.dataset.collapsing !== undefined) return
    resizing = true
    try {
      let height = Math.ceil(widget.getBoundingClientRect().height)
      while (height !== appliedHeight) {
        await appWindow.setSize(new LogicalSize(520, height))
        appliedHeight = height
        height = Math.ceil(widget.getBoundingClientRect().height)
      }
    } catch (error) {
      console.warn("Could not resize the widget", error)
    } finally {
      resizing = false
    }
  }

  new ResizeObserver(() => void resizeWindow()).observe(widget)
  // Keep the WebKit surface steady until the closing animation has finished.
  new MutationObserver(() => void resizeWindow()).observe(panel, {
    attributes: true,
    attributeFilter: ["data-collapsing"],
  })
}
