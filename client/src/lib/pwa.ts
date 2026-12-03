/**
 * Installable app (PWA) helpers: service worker, "Install Trapple" prompt and
 * device checks. No Supabase here, so lib/supabase.ts can import it.
 */

/** True when Trapple was opened from the home-screen icon, not a browser tab. */
export function isInstalledApp(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
    if (window.matchMedia?.("(display-mode: fullscreen)").matches) return true;
  } catch {
    // older browsers without matchMedia
  }
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** iPhone or iPad (iPadOS reports itself as a Mac with touch). */
export function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent)
    || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

/** Whether this browser can receive push notifications at all right now. */
export function pushSupported(): boolean {
  return typeof window !== "undefined"
    && "serviceWorker" in navigator
    && "PushManager" in window
    && "Notification" in window;
}

/**
 * On iPhone, web push only works once Trapple is added to the home screen
 * (iOS 16.4+). In Safari it is "supported" but cannot be switched on.
 */
export function pushNeedsInstallFirst(): boolean {
  return isIos() && !isInstalledApp();
}

export function registerServiceWorker(): void {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
  if (!import.meta.env.PROD) return; // the dev server reloads too often for a worker
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
      // The site works the same without it; only install and push need it.
    });
  });
}

// ---------------------------------------------------------------------------
// "Install Trapple" (Android / desktop Chrome and Edge). iPhone has no prompt:
// people use Share -> Add to Home Screen.
// ---------------------------------------------------------------------------
type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

let deferredPrompt: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredPrompt = event as InstallPromptEvent;
    listeners.forEach((fn) => fn());
  });
  window.addEventListener("appinstalled", () => {
    deferredPrompt = null;
    listeners.forEach((fn) => fn());
  });
}

export function canPromptInstall(): boolean {
  return deferredPrompt !== null && !isInstalledApp();
}

export function onInstallAvailabilityChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Shows the browser's install dialog. Returns true if the person installed it. */
export async function promptInstall(): Promise<boolean> {
  const event = deferredPrompt;
  if (!event) return false;
  deferredPrompt = null;
  await event.prompt();
  const choice = await event.userChoice.catch(() => ({ outcome: "dismissed" }));
  listeners.forEach((fn) => fn());
  return choice.outcome === "accepted";
}
