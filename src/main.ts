import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { setupTokenUsage } from "./token-usage";

const clock = document.querySelector<HTMLElement>("#clock")!;
const period = document.querySelector<HTMLElement>("#ampm")!;
const date = document.querySelector<HTMLElement>("#date-text")!;
const dateFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
});

let lastDay = 0;
let lastPeriod = "";

function tick(): void {
  const now = new Date();
  const hour = now.getHours();
  const ampm = hour < 12 ? "AM" : "PM";
  const pad = (value: number) => String(value).padStart(2, "0");

  clock.textContent = `${pad(hour % 12 || 12)}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
  if (ampm !== lastPeriod) {
    period.textContent = ampm;
    lastPeriod = ampm;
  }
  const day = now.getFullYear() * 10_000 + (now.getMonth() + 1) * 100 + now.getDate();
  if (day !== lastDay) {
    date.textContent = dateFormat.format(now);
    lastDay = day;
  }
  window.setTimeout(tick, 1_000 - (Date.now() % 1_000));
}

tick();

const desktop = isTauri();
setupTokenUsage(desktop);

if (desktop) {
  const appWindow = getCurrentWindow();
  document.querySelector("[data-clock-drag]")?.addEventListener("mousedown", (event) => {
    if (event instanceof MouseEvent && event.button === 0) {
      void appWindow.startDragging().catch(console.warn);
    }
  });

  const widget = document.querySelector<HTMLElement>(".widget")!;
  let appliedHeight = 0;
  let resizing = false;

  async function resizeWindow(): Promise<void> {
    if (resizing) return;
    resizing = true;
    try {
      let height = Math.ceil(widget.getBoundingClientRect().height);
      while (height !== appliedHeight) {
        await appWindow.setSize(new LogicalSize(520, height));
        appliedHeight = height;
        height = Math.ceil(widget.getBoundingClientRect().height);
      }
    } catch (error) {
      console.warn("Could not resize the widget", error);
    } finally {
      resizing = false;
    }
  }

  new ResizeObserver(() => void resizeWindow()).observe(widget);
}
