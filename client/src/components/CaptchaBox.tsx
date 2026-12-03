import { useEffect, useRef, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { isCaptchaEnabled, loadTurnstile, TURNSTILE_SITE_KEY, type CaptchaAction } from "../lib/turnstile";

/**
 * The CAPTCHA on the login page (Cloudflare Turnstile). Renders nothing when no
 * site key is configured. Each token works once: the page remounts this box
 * (with a new `key`) after every attempt to get a fresh one.
 */
export function CaptchaBox({
  action,
  dark,
  onToken,
}: {
  action: CaptchaAction;
  dark: boolean;
  onToken: (token: string | null) => void;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const tokenRef = useRef(onToken);
  tokenRef.current = onToken;

  useEffect(() => {
    if (!isCaptchaEnabled || !holder.current) return;
    let widgetId: string | null = null;
    let cancelled = false;
    tokenRef.current(null);
    loadTurnstile()
      .then((api) => {
        if (cancelled || !holder.current) return;
        widgetId = api.render(holder.current, {
          sitekey: TURNSTILE_SITE_KEY,
          action,
          theme: dark ? "dark" : "light",
          appearance: "interaction-only",
          callback: (token) => tokenRef.current(token),
          "expired-callback": () => tokenRef.current(null),
          "error-callback": () => {
            tokenRef.current(null);
            setFailed(true);
          },
        });
      })
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) window.turnstile.remove(widgetId);
    };
  }, [action, dark]);

  if (!isCaptchaEnabled) return null;
  return (
    <div className="auth-captcha">
      <div ref={holder} />
      {failed && (
        <p className="auth-hint">
          <ShieldCheck size={13} /> The security check could not load. Check your connection or turn off ad blockers, then reload the page.
        </p>
      )}
    </div>
  );
}
