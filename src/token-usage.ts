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
const percentFormat = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const resetFormat = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const intervals = ["1", "3", "5", "10", "30"];

function setText(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

function quotaView(row: HTMLElement) {
  const caption = row.querySelector<HTMLElement>("dd span")!;
  const meter = row.querySelector("meter")!;
  const reset = row.querySelector("small")!;

  return (limit: Limit | null, now: number) => {
    const expired = limit?.resetsAt != null && limit.resetsAt * 1_000 <= now;
    const percent = expired ? null : limit?.usedPercent ?? null;
    const reading = expired ? "Awaiting update" :
      limit?.reached ? "Reached" :
      percent !== null ? `${percentFormat.format(percent / 100)} used` : "No reading";
    setText(caption, reading);
    meter.hidden = percent === null;
    if (percent !== null && meter.value !== Math.min(100, percent)) meter.value = Math.min(100, percent);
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
  const fiveHour = quotaView(card.querySelector<HTMLElement>("[data-five-hour]")!);
  const weekly = quotaView(card.querySelector<HTMLElement>("[data-weekly]")!);

  return (source: Source | null, now: number) => {
    setText(tokens, source?.available ? format.format(source.tokens) : "—");
    setText(model, source?.model ?? "—");
    fiveHour(source?.fiveHour ?? null, now);
    weekly(source?.weekly ?? null, now);
  };
}

export function setupTokenUsage(desktop: boolean): void {
  const interval = document.querySelector<HTMLSelectElement>("#token-interval")!;
  const total = document.querySelector<HTMLElement>("#token-total")!;
  const status = document.querySelector<HTMLElement>("#token-status")!;
  const panel = document.querySelector<HTMLDetailsElement>(".token-panel")!;
  const template = document.querySelector<HTMLTemplateElement>("#provider-metrics")!;
  const codex = providerView(document.querySelector<HTMLElement>("#codex-usage")!, template);
  const claude = providerView(document.querySelector<HTMLElement>("#claude-usage")!, template);
  let latest: Usage | null = null;

  function renderProviders(): void {
    if (!panel.open) return;
    const now = Date.now();
    codex(latest?.codex ?? null, now);
    claude(latest?.claude ?? null, now);
  }

  panel.addEventListener("toggle", renderProviders);
  const savedInterval = localStorage.getItem(storageKey);
  if (savedInterval && intervals.includes(savedInterval)) interval.value = savedInterval;
  if (!desktop) {
    interval.disabled = true;
    setText(status, "Open the desktop widget to read local usage.");
    return;
  }

  let pending = false;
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
      const usage = await invoke<Usage>("token_usage", { startMs, endMs: end.getTime() });
      if (Date.now() < startMs || Date.now() >= end.getTime()) return;

      const available = usage.codex.available || usage.claude.available;
      const partial = usage.codex.readError || usage.claude.readError;
      latest = usage;
      setText(total, available ? format.format(usage.codex.tokens + usage.claude.tokens) : "—");
      renderProviders();
      setText(status, partial ? "Some local logs could not be read." :
        available ? "Usage from local logs" : "No Codex or Claude Code logs found.");
    } catch {
      setText(status, "Could not refresh local usage. Retrying automatically.");
    } finally {
      pending = false;
      timer = window.setTimeout(refresh, Number(interval.value) * 1_000);
    }
  }

  interval.addEventListener("change", () => {
    localStorage.setItem(storageKey, interval.value);
    void refresh();
  });
  void refresh();
}
