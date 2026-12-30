import { invoke } from "@tauri-apps/api/core"

interface Source {
  tokens: number
  available: boolean
  readError: boolean
  model: string | null
  fiveHour: Limit | null
  weekly: Limit | null
}

interface Limit {
  usedPercent: number | null
  resetsAt: number | null
  reached: boolean
}

interface Usage {
  codex: Source
  claude: Source
}

interface ResetEntry {
  label: string
  limit: Limit | null
}

const storageKey = "clock-widget.token-refresh-seconds"
const format = new Intl.NumberFormat()
const percentFormat = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
})
const resetFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
})
const pulseTimers = new WeakMap<HTMLElement, number>()

function setText(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value
}

export function setGrandTotal(
  el: HTMLElement | null,
  formattedValue: string,
  changed?: boolean,
  reduceMotion = false
): void {
  if (!el) return

  const previous = el.textContent
  const isChanged = changed ?? (previous !== null && previous !== formattedValue)
  setText(el, formattedValue)

  if (!isChanged || formattedValue === "—" || reduceMotion) return

  const existingTimer = pulseTimers.get(el)
  if (existingTimer !== undefined) {
    window.clearTimeout(existingTimer)
  }

  el.dataset.pulse = "false"
  void el.offsetWidth
  el.dataset.pulse = "true"

  const timerId = window.setTimeout(() => {
    el.dataset.pulse = "false"
    pulseTimers.delete(el)
  }, 650)
  pulseTimers.set(el, timerId)
}

const quotaLevels = ["unavailable", "normal", "low", "moderate", "warning", "critical"] as const

function quotaState(percent: number | null, reached: boolean): (typeof quotaLevels)[number] {
  if (reached) return "critical"
  if (percent === null) return "unavailable"
  if (percent >= 90) return "critical"
  if (percent >= 75) return "warning"
  if (percent >= 50) return "moderate"
  if (percent >= 25) return "low"
  return "normal"
}

function quotaView(row: HTMLElement) {
  const caption = row.querySelector("dd")!
  const meter = row.querySelector<HTMLElement>('[role="meter"]')!
  const reset = row.querySelector("small")!

  return (limit: Limit | null, now: number) => {
    const expired = limit?.resetsAt != null && limit.resetsAt * 1_000 <= now
    const percent = expired ? null : (limit?.usedPercent ?? null)
    const reached = !expired && limit?.reached
    const state = quotaState(percent, Boolean(reached))
    const percentage = percent === null ? "" : percentFormat.format(percent / 100)
    const used = percentage ? `${percentage} used` : ""
    let reading: string
    if (expired) reading = "Awaiting update"
    else if (reached) reading = "Reached"
    else if (state === "critical") reading = `${percentage} · Near limit`
    else if (state === "warning") reading = `${used} · High`
    else reading = used || "No reading"
    if (row.dataset.state !== state) row.dataset.state = state
    setText(caption, reading)
    const value = reached ? 100 : percent
    meter.hidden = value === null
    if (value !== null) {
      const bounded = String(Math.max(0, Math.min(100, value)))
      if (meter.getAttribute("aria-valuenow") !== bounded) {
        meter.setAttribute("aria-valuenow", bounded)
        meter.style.setProperty("--used", bounded + "%")
      }
      meter.setAttribute("aria-valuetext", reading)
    }
    reset.hidden = expired || limit?.resetsAt == null
    if (!reset.hidden && limit?.resetsAt != null) {
      setText(reset, `Resets ${resetFormat.format(limit.resetsAt * 1_000)}`)
    }
  }
}

function providerView(card: HTMLElement, template: HTMLTemplateElement) {
  card.append(template.content.cloneNode(true))
  const tokens = card.querySelector<HTMLElement>("[data-tokens]")!
  const model = card.querySelector<HTMLElement>("[data-model]")!
  const fiveHour = quotaView(card.querySelector<HTMLElement>("[data-five-hour]")!)
  const weekly = quotaView(card.querySelector<HTMLElement>("[data-weekly]")!)

  return (source: Source | null, now: number) => {
    setText(tokens, source?.available ? format.format(source.tokens) : "—")
    setText(model, source?.model ?? "—")
    fiveHour(source?.fiveHour ?? null, now)
    weekly(source?.weekly ?? null, now)
  }
}

function setupResetAlarm(reducedMotion: MediaQueryList) {
  const root = document.querySelector<HTMLElement>("[data-reset-alarm-root]")
  const btn = root?.querySelector<HTMLButtonElement>("[data-reset-alarm-btn]")
  const countEl = root?.querySelector<HTMLElement>("[data-reset-alarm-count]")
  const popover = document.querySelector<HTMLElement>("[data-reset-alarm-popover]")
  const list = popover?.querySelector<HTMLUListElement>("[data-reset-alarm-list]")
  const closeBtn = popover?.querySelector<HTMLButtonElement>("[data-reset-alarm-close]")

  if (!root || !btn || !countEl || !popover || !list) return undefined

  const readBtn = popover.querySelector<HTMLButtonElement>("[data-reset-alarm-read]")
  const announcement = document.querySelector<HTMLElement>("[data-reset-alarm-status]")
  // Acknowledge alerts for this widget session. Recheck active limits on launch.
  let seen = new Set<string>()
  let unread: string[] = []
  let isOpen = false
  let lastAlertKey = ""
  let lastItemsHtml = ""

  function positionPopover(): void {
    const btnRect = btn!.getBoundingClientRect()
    const margin = 8
    const popoverWidth = Math.min(352, window.innerWidth - margin * 2)

    popover!.style.width = `${popoverWidth}px`
    popover!.style.left = `${Math.max(margin, Math.min(btnRect.left, window.innerWidth - popoverWidth - margin))}px`

    const estimatedHeight = popover!.offsetHeight || 190
    const belowTop = btnRect.bottom + 6
    const aboveTop = btnRect.top - estimatedHeight - 6
    const top = belowTop + estimatedHeight <= window.innerHeight - margin ? belowTop : Math.max(margin, aboveTop)

    popover!.style.top = `${top}px`
  }

  function setOpen(next: boolean): void {
    isOpen = next
    popover!.dataset.open = next ? "true" : "false"
    btn!.setAttribute("aria-expanded", String(next))
    if (next) {
      requestAnimationFrame(positionPopover)
      if (readBtn && !readBtn.hidden) readBtn.focus()
      else closeBtn?.focus()
    }
  }

  readBtn?.addEventListener("click", () => {
    seen = new Set([...seen, ...unread].slice(-48))
    unread = []
    setOpen(false)
    btn.hidden = true
    btn.dataset.active = "false"
    lastAlertKey = ""
    if (announcement) setText(announcement, "You're all caught up.")
    document.querySelector<HTMLElement>(".token-panel summary")?.focus()
  })

  btn.addEventListener("mousedown", (event) => event.stopPropagation())
  btn.addEventListener("click", (event) => {
    event.stopPropagation()
    setOpen(!isOpen)
  })

  popover.addEventListener("mousedown", (event) => event.stopPropagation())
  closeBtn?.addEventListener("click", (event) => {
    event.stopPropagation()
    setOpen(false)
  })

  document.addEventListener("click", (event) => {
    const target = event.target as Node
    if (isOpen && !root.contains(target) && !popover.contains(target)) {
      setOpen(false)
    }
  })

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen) setOpen(false)
  })

  window.addEventListener("resize", () => {
    if (isOpen) positionPopover()
  })

  window.addEventListener(
    "scroll",
    () => {
      if (isOpen) setOpen(false)
    },
    true
  )

  return (usage: Usage | null, now: number): void => {
    const entries: ResetEntry[] = [
      { label: "Codex · 5h", limit: usage?.codex.fiveHour ?? null },
      { label: "Codex · Weekly", limit: usage?.codex.weekly ?? null },
      { label: "Claude · 5h", limit: usage?.claude.fiveHour ?? null },
      { label: "Claude · Weekly", limit: usage?.claude.weekly ?? null },
    ]

    const alertKeys: string[] = []
    let highestLevel = 0
    let hasAlert = false

    const itemsHtml = entries
      .map(({ label, limit }) => {
        const expired = limit?.resetsAt != null && limit.resetsAt * 1_000 <= now
        const percent = expired ? null : (limit?.usedPercent ?? null)
        const reached = !expired && Boolean(limit?.reached)
        const state = quotaState(percent, reached)
        highestLevel = Math.max(highestLevel, quotaLevels.indexOf(state))
        if (state === "warning" || state === "critical") {
          hasAlert = true
          const key = `${label}:${limit?.resetsAt ?? new Date(now).toDateString()}:${reached ? "reached" : state}`
          if (!seen.has(key)) alertKeys.push(key)
        }

        const timeText = expired
          ? "Awaiting update"
          : limit?.resetsAt != null
            ? resetFormat.format(limit.resetsAt * 1_000)
            : "No reset time"

        const pctText = percent !== null ? percentFormat.format(percent / 100) : reached ? "Reached" : "—"

        const used = reached ? 100 : Math.max(0, Math.min(100, percent ?? 0))
        return `
          <li class="reset-alarm-item" data-state="${state}">
            <span class="truncate font-medium text-ink">${label}</span>
            <span class="reset-pct">${pctText}</span>
            <span class="reset-time col-span-2">${timeText}</span>
            <span aria-hidden="true" class="quota-meter col-span-2 mt-1" style="--used:${used}%" ${state === "unavailable" ? "hidden" : ""}><span></span></span>
          </li>
        `
      })
      .join("")

    unread = alertKeys
    const alertedCount = unread.length
    const description = `${alertedCount} unread quota alert${alertedCount === 1 ? "" : "s"}`
    btn.setAttribute("aria-label", alertedCount ? description : "View quota levels and reset times")
    if (announcement && lastAlertKey !== alertKeys.join("|")) setText(announcement, description)
    setText(countEl, String(alertedCount))
    btn.dataset.state = quotaLevels[highestLevel]
    countEl.hidden = alertedCount === 0
    if (readBtn) readBtn.hidden = alertedCount === 0
    btn.hidden = highestLevel === 0 || (hasAlert && alertedCount === 0)
    btn.dataset.active = String(!btn.hidden)
    if (lastItemsHtml !== itemsHtml) {
      list.innerHTML = itemsHtml
      lastItemsHtml = itemsHtml
      if (isOpen) requestAnimationFrame(positionPopover)
    }

    const nextKey = alertKeys.join("|")
    if (alertedCount > 0 && nextKey !== lastAlertKey) {
      lastAlertKey = nextKey
      if (!reducedMotion.matches) {
        btn.dataset.ring = "false"
        void btn.offsetWidth
        btn.dataset.ring = "true"
      }
    } else if (alertedCount === 0) {
      lastAlertKey = ""
      if (btn.hidden) setOpen(false)
    }
  }
}

export function setupTokenUsage(desktop: boolean): void {
  const interval = document.querySelector<HTMLFieldSetElement>("#token-interval")!
  const refreshNow = interval.querySelector<HTMLButtonElement>(".refresh-now")!
  const total = document.querySelector<HTMLElement>("#token-total")!
  const status = document.querySelector<HTMLElement>("#token-status")!
  const panel = document.querySelector<HTMLDetailsElement>(".token-panel")!
  const template = document.querySelector<HTMLTemplateElement>("#provider-metrics")!
  const codex = providerView(document.querySelector<HTMLElement>("#codex-usage")!, template)
  const claude = providerView(document.querySelector<HTMLElement>("#claude-usage")!, template)
  let latest: Usage | null = null

  const summary = panel.querySelector("summary")!
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)")
  const updateResetAlarm = setupResetAlarm(reducedMotion)

  function renderProviders(): void {
    const now = Date.now()
    updateResetAlarm?.(latest, now)
    if (!panel.open) return
    codex(latest?.codex ?? null, now)
    claude(latest?.claude ?? null, now)
  }

  panel.addEventListener("toggle", renderProviders)

  let refreshFeedback: Animation | undefined
  let expanded = panel.open
  let disclosure: Animation | undefined

  function acknowledgeRefresh(control: Element): void {
    if (reducedMotion.matches) return
    refreshFeedback?.cancel()
    refreshFeedback = control.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(0.97)", filter: "brightness(1.15)", offset: 0.4 },
        { transform: "scale(1)" },
      ],
      { duration: 190, easing: "ease-out" }
    )
  }

  function settleDisclosure(): void {
    panel.open = expanded
    delete panel.dataset.collapsing
    disclosure?.cancel()
    disclosure = undefined
  }

  summary.addEventListener("click", (event) => {
    event.preventDefault()
    const from = panel.getBoundingClientRect().height
    disclosure?.cancel()
    expanded = !expanded
    panel.toggleAttribute("data-collapsing", !expanded)

    if (reducedMotion.matches) {
      settleDisclosure()
      return
    }

    panel.open = true
    renderProviders()
    const to = expanded
      ? panel.getBoundingClientRect().height
      : summary.getBoundingClientRect().height + (panel.offsetHeight - panel.clientHeight)
    disclosure = panel.animate([{ height: `${from}px` }, { height: `${to}px` }], {
      duration: 320,
      easing: "cubic-bezier(0.3, 0.1, 0.2, 1)",
      fill: "both",
    })
    disclosure.onfinish = settleDisclosure
  })

  reducedMotion.addEventListener("change", () => {
    refreshFeedback?.cancel()
    settleDisclosure()
  })

  const options = Array.from(interval.querySelectorAll<HTMLInputElement>("input"))
  const savedInterval = localStorage.getItem(storageKey)
  const selectedOption =
    options.find((option) => option.value === savedInterval) ?? options.find((option) => option.checked)!
  selectedOption.checked = true
  let refreshMs = Number(selectedOption.value) * 1_000
  if (!desktop) {
    interval.disabled = true
    setText(status, "Open the desktop widget to read local usage.")
    return
  }

  let pending = false
  let refreshRequested = false
  let timer: number | undefined
  let lastDay: number | undefined

  async function refresh(): Promise<void> {
    if (pending || document.hidden) return
    window.clearTimeout(timer)
    pending = true

    const start = new Date()
    start.setHours(0, 0, 0, 0)
    const startMs = start.getTime()
    const end = new Date(start)
    end.setDate(end.getDate() + 1)
    if (lastDay !== startMs) {
      setGrandTotal(total, "—", false, reducedMotion.matches)
      latest = null
      renderProviders()
      setText(status, "Reading local usage…")
      lastDay = startMs
    }

    try {
      const usage = await invoke<Usage>("token_usage", {
        startMs,
        endMs: end.getTime(),
      })
      if (Date.now() < startMs || Date.now() >= end.getTime()) return

      const available = usage.codex.available || usage.claude.available
      const partial = usage.codex.readError || usage.claude.readError
      latest = usage
      const nextTotal = available ? format.format(usage.codex.tokens + usage.claude.tokens) : "—"
      setGrandTotal(total, nextTotal, undefined, reducedMotion.matches)
      renderProviders()

      let statusMessage: string
      if (partial) {
        statusMessage = "Some local logs could not be read."
      } else if (available) {
        statusMessage = "Usage from local logs"
      } else {
        statusMessage = "No Codex or Claude Code logs found."
      }
      setText(status, statusMessage)
    } catch {
      setText(status, "Could not refresh local usage. Retrying automatically.")
    } finally {
      pending = false
      if (refreshRequested && !document.hidden) {
        refreshRequested = false
        void refresh()
      } else {
        refreshNow.removeAttribute("aria-busy")
        refreshRequested = false
        if (!document.hidden) timer = window.setTimeout(refresh, refreshMs)
      }
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) window.clearTimeout(timer)
    else if (!pending) void refresh()
    else refreshRequested = true
  })

  interval.addEventListener("change", ({ target }) => {
    if (!(target instanceof HTMLInputElement) || !target.checked) return
    if (target.nextElementSibling) acknowledgeRefresh(target.nextElementSibling)
    refreshMs = Number(target.value) * 1_000
    localStorage.setItem(storageKey, target.value)
    void refresh()
  })

  refreshNow.addEventListener("click", () => {
    acknowledgeRefresh(refreshNow)
    refreshNow.setAttribute("aria-busy", "true")
    if (pending) refreshRequested = true
    else void refresh()
  })

  void refresh()
}
