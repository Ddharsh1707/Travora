/**
 * Cloudflare Turnstile: the CAPTCHA on sign-in, sign-up and the password
 * emails. It is usually invisible: Cloudflare checks the browser in the
 * background and only shows a tick box when something looks automated.
 *
 * Switched on by VITE_TURNSTILE_SITE_KEY (the public "site key"; the secret key
 * lives only in Supabase > Authentication > Attack Protection). With no site key
 * the login page works exactly as before, so the build stays usable until the
 * keys are set up (docs/SIGNIN_SECURITY.md).
 *
 * Supabase Auth checks the token itself once CAPTCHA protection is on there.
 */

const env = ((typeof import.meta !== "undefined" && import.meta.env) || {}) as Record<string, string | undefined>;

export const TURNSTILE_SITE_KEY: string = (env.VITE_TURNSTILE_SITE_KEY ?? "").trim();
export const isCaptchaEnabled = TURNSTILE_SITE_KEY.length > 0;

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type RenderOptions = {
  sitekey: string;
  action?: string;
  theme?: "light" | "dark" | "auto";
  appearance?: "always" | "execute" | "interaction-only";
  callback?: (token: string) => void;
  "expired-callback"?: () => void;
  "error-callback"?: () => void;
};

type TurnstileApi = {
  render: (el: HTMLElement, options: RenderOptions) => string;
  reset: (id: string) => void;
  remove: (id: string) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

/** Loads Cloudflare's script once (allowed by the site's Content Security Policy). */
export function loadTurnstile(): Promise<TurnstileApi> {
  if (typeof window === "undefined") return Promise.reject(new Error("No browser"));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (loading) return loading;
  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("Turnstile did not start")));
    script.onerror = () => reject(new Error("Could not load the security check"));
    document.head.appendChild(script);
  });
  loading.catch(() => (loading = null));
  return loading;
}

/** Actions shown in Cloudflare's dashboard: letters, digits, _ and - only, up to 32. */
export type CaptchaAction = "sign_in" | "sign_up" | "resend" | "reset";
