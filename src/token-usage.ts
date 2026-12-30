import { invoke } from "@tauri-apps/api/core";

interface Source {
  tokens: number;
  available: boolean;
  readError: boolean;
  model: string | null;
  fiveHour: Limit | null;
  weekly: Limit | null;
}

interface Limit {
  usedPercent: number | null;
  resetsAt: number | null;
  reached: boolean;
}

interface Usage {
  codex: Source;
  claude: Source;
}

const storageKey = "clock-widget.token-refresh-seconds";
const format = new Intl.NumberFormat();
const percentFormat = new Intl.NumberFormat(undefined, {
  style: "percent",
  maximumFractionDigits: 1,
});
const resetFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function setText(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

function quotaView(row: HTMLElement) {
  const caption = row.querySelector("dd")!;
  const meter = row.querySelector("meter")!;
  const reset = row.querySelector("small")!;

  return (limit: Limit | null, now: number) => {
    const expired = limit?.resetsAt != null && limit.resetsAt * 1_000 <= now;
    const percent = expired ? null : (limit?.usedPercent ?? null);
    const reached = !expired && limit?.reached;
    let state: "critical" | "warning" | "normal" | "unavailable";
    if (reached || (percent !== null && percent >= 90)) state = "critical";
    else if (percent !== null && percent >= 75) state = "warning";
    else if (percent !== null) state = "normal";
    else state = "unavailable";
    const percentage =
      percent === null ? "" : percentFormat.format(percent / 100);
    const used = percentage ? `${percentage} used` : "";
    let reading: string;
    if (expired) reading = "Awaiting update";
    else if (reached) reading = "Reached";
    else if (state === "critical") reading = `${percentage} · Near limit`;
    else if (state === "warning") reading = `${used} · High`;
    else reading = used || "No reading";
    if (row.dataset.state !== state) row.dataset.state = state;
    setText(caption, reading);
    meter.hidden = percent === null;
    if (percent !== null && meter.value !== Math.min(100, percent))
      meter.value = Math.min(100, percent);
    reset.hidden = expired || limit?.resetsAt == null;
    if (!reset.hidden && limit?.resetsAt != null) {
      setText(reset, `Resets ${resetFormat.format(limit.resetsAt * 1_000)}`);
    }
  };
}

function providerView(card: HTMLElement, template: HTMLTemplateElement) {
  card.append(template.content.cloneNode(true));
  const tokens = card.querySelector<HTMLElement>("[data-tokens]")!;
  const model = card.querySelector<HTMLElement>("[data-model]")!;
  const fiveHour = quotaView(
    card.querySelector<HTMLElement>("[data-five-hour]")!,
  );
  const weekly = quotaView(card.querySelector<HTMLElement>("[data-weekly]")!);

  return (source: Source | null, now: number) => {
    setText(tokens, source?.available ? format.format(source.tokens) : "—");
    setText(model, source?.model ?? "—");
    fiveHour(source?.fiveHour ?? null, now);
    weekly(source?.weekly ?? null, now);
  };
}

export function setupTokenUsage(desktop: boolean): void {
  const interval =
    document.querySelector<HTMLFieldSetElement>("#token-interval")!;
  const refreshNow = interval.querySelector<HTMLButtonElement>(".refresh-now")!;
  const total = document.querySelector<HTMLElement>("#token-total")!;
  const status = document.querySelector<HTMLElement>("#token-status")!;
  const panel = document.querySelector<HTMLDetailsElement>(".token-panel")!;
  const template =
    document.querySelector<HTMLTemplateElement>("#provider-metrics")!;
  const codex = providerView(
    document.querySelector<HTMLElement>("#codex-usage")!,
    template,
  );
  const claude = providerView(
    document.querySelector<HTMLElement>("#claude-usage")!,
    template,
  );
  let latest: Usage | null = null;

  function renderProviders(): void {
    if (!panel.open) return;
    const now = Date.now();
    codex(latest?.codex ?? null, now);
    claude(latest?.claude ?? null, now);
  }

  panel.addEventListener("toggle", renderProviders);

  const summary = panel.querySelector("summary")!;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let refreshFeedback: Animation | undefined;
  let expanded = panel.open;
  let disclosure: Animation | undefined;

  function acknowledgeRefresh(control: Element): void {
    if (reducedMotion.matches) return;
    refreshFeedback?.cancel();
    refreshFeedback = control.animate(
      [
        { transform: "scale(1)" },
        { transform: "scale(0.97)", filter: "brightness(1.15)", offset: 0.4 },
        { transform: "scale(1)" },
      ],
      { duration: 190, easing: "ease-out" },
    );
  }

  function settleDisclosure(): void {
    panel.open = expanded;
    delete panel.dataset.collapsing;
    disclosure?.cancel();
    disclosure = undefined;
  }

  summary.addEventListener("click", (event) => {
    event.preventDefault();
    const from = panel.getBoundingClientRect().height;
    disclosure?.cancel();
    expanded = !expanded;
    panel.toggleAttribute("data-collapsing", !expanded);

    if (reducedMotion.matches) {
      settleDisclosure();
      return;
    }

    panel.open = true;
    renderProviders();
    const to = expanded
      ? panel.getBoundingClientRect().height
      : summary.getBoundingClientRect().height +
        (panel.offsetHeight - panel.clientHeight);
    disclosure = panel.animate(
      [{ height: `${from}px` }, { height: `${to}px` }],
      {
        duration: 320,
        easing: "cubic-bezier(0.3, 0.1, 0.2, 1)",
        fill: "both",
      },
    );
    disclosure.onfinish = settleDisclosure;
  });
  reducedMotion.addEventListener("change", () => {
    refreshFeedback?.cancel();
    settleDisclosure();
  });

  const options = Array.from(
    interval.querySelectorAll<HTMLInputElement>("input"),
  );
  const savedInterval = localStorage.getItem(storageKey);
  const selectedOption =
    options.find((option) => option.value === savedInterval) ??
    options.find((option) => option.checked)!;
  selectedOption.checked = true;
  let refreshMs = Number(selectedOption.value) * 1_000;
  if (!desktop) {
    interval.disabled = true;
    setText(status, "Open the desktop widget to read local usage.");
    return;
  }

  let pending = false;
  let refreshRequested = false;
  let timer: number | undefined;
  let lastDay: number | undefined;

  async function refresh(): Promise<void> {
    if (pending) return;
    window.clearTimeout(timer);
    pending = true;

    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const startMs = start.getTime();
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    if (lastDay !== startMs) {
      setText(total, "—");
      latest = null;
      renderProviders();
      setText(status, "Reading local usage…");
      lastDay = startMs;
    }

    try {
      const usage = await invoke<Usage>("token_usage", {
        startMs,
        endMs: end.getTime(),
      });
      if (Date.now() < startMs || Date.now() >= end.getTime()) return;

      const available = usage.codex.available || usage.claude.available;
      const partial = usage.codex.readError || usage.claude.readError;
      latest = usage;
      setText(
        total,
        available
          ? format.format(usage.codex.tokens + usage.claude.tokens)
          : "—",
      );
      renderProviders();
      let statusMessage: string;
      if (partial) {
        statusMessage = "Some local logs could not be read.";
      } else if (available) {
        statusMessage = "Usage from local logs";
      } else {
        statusMessage = "No Codex or Claude Code logs found.";
      }
      setText(status, statusMessage);
    } catch {
      setText(status, "Could not refresh local usage. Retrying automatically.");
    } finally {
      pending = false;
      if (refreshRequested) {
        refreshRequested = false;
        void refresh();
      } else {
        refreshNow.removeAttribute("aria-busy");
        timer = window.setTimeout(refresh, refreshMs);
      }
    }
  }

  interval.addEventListener("change", ({ target }) => {
    if (!(target instanceof HTMLInputElement) || !target.checked) return;
    if (target.nextElementSibling)
      acknowledgeRefresh(target.nextElementSibling);
    refreshMs = Number(target.value) * 1_000;
    localStorage.setItem(storageKey, target.value);
    void refresh();
  });
  refreshNow.addEventListener("click", () => {
    acknowledgeRefresh(refreshNow);
    refreshNow.setAttribute("aria-busy", "true");
    if (pending) refreshRequested = true;
    else void refresh();
  });
  void refresh();
}
