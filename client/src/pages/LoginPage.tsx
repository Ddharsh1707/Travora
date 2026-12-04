import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  MailCheck,
  Moon,
  RotateCcw,
  ShieldCheck,
  Sun,
  UserRound,
  XCircle,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useId, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Logo } from "../components/Logo";

const TerminalScene3D = lazy(() => import("../components/TerminalScene3D"));
import { useTheme } from "../contexts/ThemeContext";
import { getResolvedUrl, login as loginApi, persistAuth, type AuthUser } from "../lib/api";
import { isSupabaseEnabled } from "../lib/supabase";
import { SiteFooter } from "@/components/SiteFooter";
import {
  isGoogleSignInEnabled,
  OPENED_FROM_SSO,
  passwordProblems,
  passwordStrength,
  signedInWithLeakedPassword,
  supabaseFinishSecondStep,
  supabaseFinishSso,
  supabaseResendConfirmation,
  supabaseSendPasswordReset,
  supabaseSignIn,
  supabaseSignInWithGoogle,
  supabaseSignOut,
  supabaseSignUp,
  takeSignedOutNotice,
} from "../lib/supabaseAuth";
import { CaptchaBox } from "../components/CaptchaBox";
import { isCaptchaEnabled } from "../lib/turnstile";
import {
  confirmCode,
  formatSecret,
  qrImageSrc,
  SecondStepNeeded,
  secondStepPending,
  startEnrollment,
  type Enrollment,
  type SecondStepState,
} from "../lib/data/secondStep";

type Mode = "signin" | "signup" | "check-email" | "second-step" | "forgot" | "reset-sent";
type PendingStep = Exclude<SecondStepState, { kind: "none" }>;

const ease = [0.16, 1, 0.3, 1] as const;

/* ------------------------------------------------------------------------- */
/* Background: a live 3D oil and gas terminal. If WebGL is not available,   */
/* a flat plant drawing with product flowing through the pipes is shown.    */
/* ------------------------------------------------------------------------- */

const ROUTES = [
  "M -40 820 H 420 V 540 H 820",
  "M 80 520 H 260 V 420 H 520 C 640 420, 680 300, 820 300",
  "M -60 220 C 220 120, 520 160, 860 90",
];

const TANKS = [
  { x: 668, y: 470, w: 64, h: 70, level: 0.6 },
  { x: 742, y: 490, w: 52, h: 50, level: 0.35 },
];

function AuthScene() {
  const reduce = useReducedMotion();
  const [flat, setFlat] = useState(false);
  const onFail = useCallback(() => setFlat(true), []);
  if (flat) return <AuthBackdrop />;
  return (
    <motion.div className="auth-scene" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1.4, ease }}>
      <Suspense fallback={<AuthBackdrop />}>
        <TerminalScene3D className="auth-scene-canvas" onFail={onFail} reduceMotion={!!reduce} shift={-0.04} />
      </Suspense>
      <div className="auth-scene-shade" />
    </motion.div>
  );
}

function AuthBackdrop() {
  const reduce = useReducedMotion();
  return (
    <div className="auth-backdrop" aria-hidden="true">
      <svg className="auth-routes" viewBox="0 0 820 900" preserveAspectRatio="xMidYMid slice">
        {TANKS.map((t, i) => (
          <g key={i}>
            <motion.rect
              className="auth-tank-fill"
              x={t.x + 2}
              width={t.w - 4}
              initial={{ y: t.y + t.h, height: 0 }}
              animate={{ y: t.y + t.h - t.h * t.level, height: t.h * t.level }}
              transition={{ duration: reduce ? 0 : 2.4, delay: reduce ? 0 : 0.6 + i * 0.3, ease }}
            />
            <rect className="auth-tank" x={t.x} y={t.y} width={t.w} height={t.h} rx="3" />
            <path className="auth-tank" d={`M${t.x} ${t.y} Q${t.x + t.w / 2} ${t.y - 18} ${t.x + t.w} ${t.y}`} />
          </g>
        ))}
        <circle className="auth-tank" cx="735" cy="330" r="38" />
        <path className="auth-tank-line" d="M708 357 L700 420 M762 357 L770 420" />
        {ROUTES.map((d, i) => (
          <g key={d}>
            <path d={d} className="auth-route-base" />
            <motion.path
              d={d}
              className="auth-route-live"
              initial={{ pathLength: 0, opacity: 0 }}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={{ duration: reduce ? 0 : 2.4, delay: reduce ? 0 : 0.4 + i * 0.35, ease: "easeInOut" }}
            />
            {!reduce && (
              <circle r="3.5" className="auth-route-dot">
                <animateMotion dur={`${10 + i * 4}s`} begin={`${i * 1.5}s`} repeatCount="indefinite" path={d} />
              </circle>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* Form pieces                                                                */
/* ------------------------------------------------------------------------- */

function Field({
  label,
  icon,
  children,
  hint,
}: {
  label: string;
  icon: ReactNode;
  children: (id: string) => ReactNode;
  hint?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="auth-field">
      <label htmlFor={id}>{label}</label>
      <div className="auth-input">
        <span className="auth-input-icon">{icon}</span>
        {children(id)}
      </div>
      {hint}
    </div>
  );
}

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  placeholder,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  placeholder: string;
}) {
  const [show, setShow] = useState(false);
  return (
    <>
      <input
        id={id}
        type={show ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        required
      />
      <button
        type="button"
        className="auth-input-action"
        aria-label={show ? "Hide password" : "Show password"}
        onClick={() => setShow((s) => !s)}
      >
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </>
  );
}

const STRENGTH_LABELS = ["Too weak", "Weak", "Fair", "Good", "Strong"];

function StrengthMeter({ password }: { password: string }) {
  const score = passwordStrength(password);
  const missing = passwordProblems(password);
  if (!password) return <p className="auth-hint">Use 12+ characters with upper and lower case letters and a number.</p>;
  return (
    <div className="auth-strength" aria-live="polite">
      <div className="auth-strength-bars">
        {[0, 1, 2, 3].map((i) => (
          <motion.span
            key={i}
            className={`auth-strength-bar s${score}`}
            initial={false}
            animate={{ scaleX: i < score ? 1 : 0.0001, opacity: i < score ? 1 : 0.4 }}
            transition={{ duration: 0.35, ease }}
          />
        ))}
      </div>
      <p className="auth-hint">
        <strong className={`s${score}`}>{STRENGTH_LABELS[score]}</strong>
        {missing.length > 0 && <> · needs {missing.join(", ")}</>}
      </p>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <motion.div
      role="alert"
      className="auth-error"
      initial={{ opacity: 0, y: -6, height: 0 }}
      animate={{ opacity: 1, y: 0, height: "auto" }}
      exit={{ opacity: 0, y: -6, height: 0 }}
      transition={{ duration: 0.25, ease }}
    >
      <XCircle size={15} className="shrink-0" />
      <span>{message}</span>
    </motion.div>
  );
}

function SubmitButton({ loading, label, loadingLabel }: { loading: boolean; label: string; loadingLabel: string }) {
  return (
    <motion.button
      type="submit"
      className="auth-submit"
      disabled={loading}
      whileHover={loading ? undefined : { y: -1 }}
      whileTap={loading ? undefined : { scale: 0.985 }}
    >
      <AnimatePresence mode="wait" initial={false}>
        {loading ? (
          <motion.span key="l" className="auth-submit-inner" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
            <RotateCcw size={16} className="animate-spin" /> {loadingLabel}
          </motion.span>
        ) : (
          <motion.span key="i" className="auth-submit-inner" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>
            {label} <ArrowRight size={16} className="auth-submit-arrow" />
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}

/** Google's "G", drawn in its own four colours (as Google's sign-in guidelines ask). */
function GoogleMark() {
  return (
    <svg width="17" height="17" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}

/* ------------------------------------------------------------------------- */
/* Page                                                                       */
/* ------------------------------------------------------------------------- */

export function LoginPage({
  onAuthenticated,
  onBackToHome,
}: {
  onAuthenticated: (user: AuthUser) => void;
  onBackToHome?: () => void;
}) {
  const { theme, toggleTheme } = useTheme();
  const reduce = useReducedMotion();
  // Self sign-up is hidden unless VITE_ENABLE_SIGNUP=true is set at build time.
  const canSignUp = isSupabaseEnabled && import.meta.env.VITE_ENABLE_SIGNUP === "true";

  const [mode, setMode] = useState<Mode>(() => {
    if (typeof window === "undefined") return "signin";
    return canSignUp && new URLSearchParams(window.location.search).get("mode") === "signup" ? "signup" : "signin";
  });
  const [confirmed] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("confirmed"));

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [slowLoading, setSlowLoading] = useState(false);
  const [error, setError] = useState("");
  const [resendIn, setResendIn] = useState(0);
  // CAPTCHA (Cloudflare Turnstile): one token per attempt; a new round remounts the box.
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaRound, setCaptchaRound] = useState(0);
  const newCaptcha = () => setCaptchaRound((r) => r + 1);
  // Second sign-in step (Director / Travel Desk): authenticator app code.
  const [step, setStep] = useState<PendingStep | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState("");
  const captchaMissing = isCaptchaEnabled && !captchaToken;
  const CAPTCHA_WAIT = "Please wait a moment for the security check to finish, then try again.";

  useEffect(() => {
    if (!isSupabaseEnabled) return;
    // Signed out automatically because their access changed (left, new role).
    const notice = takeSignedOutNotice();
    if (notice) setError(notice);
    // Back from Google: finish the sign-in.
    if (OPENED_FROM_SSO) {
      setLoading(true);
      supabaseFinishSso()
        .then(onAuthenticated)
        .catch((err) => {
          if (err instanceof SecondStepNeeded) openSecondStep(err.state);
          else setError(err instanceof Error ? err.message : "Google sign-in did not finish. Please try again.");
        })
        .finally(() => setLoading(false));
    } else {
      // Signed in with a password earlier but the authenticator code is still owed.
      void secondStepPending().then((pending) => {
        if (pending) openSecondStep(pending);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openSecondStep(next: PendingStep) {
    setError("");
    setCode("");
    setStep(next);
    setMode("second-step");
    setEnrollment(null);
    if (next.kind === "enroll") {
      startEnrollment()
        .then(setEnrollment)
        .catch((err) => setError(err instanceof Error ? err.message : "Could not start setting up the authenticator app."));
    }
  }

  async function handleSecondStep(e: React.FormEvent) {
    e.preventDefault();
    if (!step) return;
    const factorId = step.kind === "verify" ? step.factorId : enrollment?.factorId;
    if (!factorId) {
      setError("Please wait for the QR code to appear, then try again.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      await confirmCode(factorId, code);
      if (step.kind === "enroll") toast.success("Authenticator app is set up. You'll be asked for a code each time you sign in.");
      onAuthenticated(await supabaseFinishSecondStep());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not check the code. Please try again.");
      setCode("");
    } finally {
      setLoading(false);
    }
  }

  async function signInAsSomeoneElse() {
    await supabaseSignOut();
    setStep(null);
    setEnrollment(null);
    switchMode("signin");
  }

  async function handleGoogle() {
    setError("");
    setLoading(true);
    try {
      await supabaseSignInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open Google sign-in.");
      setLoading(false);
    }
  }

  useEffect(() => {
    // Legacy backend sleeps when idle; wake it early.
    if (!isSupabaseEnabled) fetch(getResolvedUrl("/api/health")).catch(() => {});
  }, []);

  useEffect(() => {
    if (!loading) return setSlowLoading(false);
    const t = setTimeout(() => setSlowLoading(true), 3500);
    return () => clearTimeout(t);
  }, [loading]);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const switchMode = (next: Mode) => {
    setError("");
    setPassword("");
    setConfirmPassword("");
    setMode(next);
    newCaptcha();
  };

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    if (isSupabaseEnabled && captchaMissing) {
      setError(CAPTCHA_WAIT);
      return;
    }
    setLoading(true);
    setError("");
    try {
      if (isSupabaseEnabled) {
        const signedIn = await supabaseSignIn(email, password, captchaToken);
        if (signedInWithLeakedPassword()) {
          toast.warning("Your password has appeared in a known data breach. Please change it soon: ask the Travel Desk for a password reset.", { duration: 12000 });
        }
        onAuthenticated(signedIn);
      } else {
        const data = await loginApi({ username: email.trim(), password });
        persistAuth(data);
        onAuthenticated(data);
      }
    } catch (err) {
      if (err instanceof SecondStepNeeded) {
        setPassword("");
        openSecondStep(err.state);
        return;
      }
      const msg = err instanceof Error ? err.message : "";
      setError(
        msg.includes("401") || msg.toLowerCase().includes("unauthorized")
          ? "Invalid username or password. Please check your details."
          : msg || "Unable to sign in. Please check your connection."
      );
      if (isSupabaseEnabled) newCaptcha();
    } finally {
      setLoading(false);
    }
  }

  async function handleSignUp(e: React.FormEvent) {
    e.preventDefault();
    if (captchaMissing) {
      setError(CAPTCHA_WAIT);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await supabaseSignUp({ fullName, email, password, confirmPassword }, captchaToken);
      if (result.user) {
        onAuthenticated(result.user);
      } else {
        setPassword("");
        setConfirmPassword("");
        setResendIn(60);
        setMode("check-email");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create your account.");
      newCaptcha();
    } finally {
      setLoading(false);
    }
  }

  async function handleForgot(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (captchaMissing) {
      toast(CAPTCHA_WAIT);
      return;
    }
    setLoading(true);
    try {
      await supabaseSendPasswordReset(email, captchaToken);
      switchMode("reset-sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the reset email. Please try again.");
    } finally {
      newCaptcha();
      setLoading(false);
    }
  }

  async function resend() {
    if (captchaMissing) {
      toast(CAPTCHA_WAIT);
      return;
    }
    setResendIn(60);
    await supabaseResendConfirmation(email, captchaToken);
    newCaptcha();
    toast.success("Confirmation email sent again.");
  }

  const rise = (delay: number) => ({
    initial: reduce ? false : { opacity: 0, y: 18 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.7, delay, ease },
  });

  const panel = {
    initial: reduce ? false : { opacity: 0, x: 24, filter: "blur(4px)" },
    animate: { opacity: 1, x: 0, filter: "blur(0px)" },
    exit: reduce ? { opacity: 0 } : { opacity: 0, x: -24, filter: "blur(4px)" },
    transition: { duration: 0.35, ease },
  } as const;

  const title: Record<Mode, string> = {
    signin: "Welcome back",
    signup: "Create your account",
    "check-email": "Check your inbox",
    forgot: "Reset your password",
    "reset-sent": "Check your inbox",
    "second-step": step?.kind === "enroll" ? "Set up your authenticator app" : "Enter your sign-in code",
  };
  const subtitle: Record<Mode, string> = {
    signin: isSupabaseEnabled ? "Sign in with your work email to open your travel workspace." : "Sign in with your employee login to open your travel workspace.",
    signup: "It takes a minute. You'll start with employee access; an admin can add more.",
    "check-email": `We sent a confirmation link to ${email || "your email"}. Click it, then sign in here.`,
    forgot: "Enter your work email. We'll send you a link to choose a new password.",
    "reset-sent": `If ${email || "that email"} has a Trapple login, a reset link is on its way.`,
    "second-step":
      step?.kind === "enroll"
        ? "Director and Travel Desk sign-ins need a second step: a 6-digit code from an app on your phone. It takes a minute to set up, once."
        : "Open the authenticator app on your phone and enter the 6-digit code it shows for Trapple.",
  };

  return (
    <>
    <div className="auth-page">
      <AuthScene />

      <header className="auth-header">
        <motion.button
          type="button"
          onClick={onBackToHome}
          className="auth-brand"
          title="Back to the Trapple home page"
          {...rise(0)}
        >
          <Logo />
          <span className="auth-brand-org">Oil &amp; gas EPC · Hyderabad</span>
        </motion.button>
        <motion.div className="auth-header-actions" {...rise(0.05)}>
          {onBackToHome && (
            <button type="button" onClick={onBackToHome} className="auth-chip-button">
              <ArrowLeft size={14} /> Website
            </button>
          )}
          <button
            type="button"
            className="auth-icon-button"
            aria-label={`Switch to ${theme === "light" ? "dark" : "light"} mode`}
            onClick={toggleTheme}
          >
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={theme}
                initial={{ rotate: -90, opacity: 0 }}
                animate={{ rotate: 0, opacity: 1 }}
                exit={{ rotate: 90, opacity: 0 }}
                transition={{ duration: 0.25 }}
                style={{ display: "grid" }}
              >
                {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
              </motion.span>
            </AnimatePresence>
          </button>
        </motion.div>
      </header>

      <main className="auth-layout">
        <section className="auth-story">
          <motion.span className="auth-kicker" {...rise(0.1)}>
            Mahathi Infra Services · Travel desk
          </motion.span>
          <motion.h1 {...rise(0.18)}>
            Site teams move.
            <br />
            Projects keep
            <br />
            <span className="auth-gradient-text">flowing.</span>
          </motion.h1>
          <motion.p {...rise(0.26)}>
            Request a trip to any terminal, port or pipeline site, get one clear decision from the Director and Travel Desk, and keep
            every booking and claim in one place.
          </motion.p>
          <motion.ul className="auth-trust" {...rise(0.34)}>
            {[
              { icon: <ShieldCheck size={14} />, text: "Role-based access" },
              { icon: <RotateCcw size={14} />, text: "Live sync" },
              { icon: <Lock size={14} />, text: "Full audit trail" },
            ].map((t, i) => (
              <motion.li
                key={t.text}
                initial={reduce ? false : { opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                transition={{ delay: 0.45 + i * 0.08, duration: 0.4, ease }}
                whileHover={reduce ? undefined : { y: -2 }}
              >
                {t.icon} {t.text}
              </motion.li>
            ))}
          </motion.ul>
        </section>

        <motion.section
          className="auth-card"
          initial={reduce ? false : { opacity: 0, y: 28, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.8, delay: 0.15, ease }}
          aria-labelledby="auth-title"
        >
          {canSignUp && (mode === "signin" || mode === "signup") && (
            <div className="auth-tabs" role="tablist" aria-label="Sign in or create account">
              {(["signin", "signup"] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  role="tab"
                  aria-selected={mode === m}
                  className={mode === m ? "active" : ""}
                  onClick={() => switchMode(m)}
                >
                  {mode === m && <motion.span layoutId="auth-tab-pill" className="auth-tab-pill" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
                  <span className="auth-tab-label">{m === "signin" ? "Sign in" : "Create account"}</span>
                </button>
              ))}
            </div>
          )}

          <AnimatePresence>
            {confirmed && mode === "signin" && (
              <motion.div className="auth-success" initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }}>
                <CheckCircle2 size={15} /> Email confirmed. You can sign in now.
              </motion.div>
            )}
          </AnimatePresence>

          <motion.div layout={!reduce} transition={{ duration: 0.35, ease }} className="auth-card-body">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={mode} {...panel}>
                <h2 id="auth-title">{title[mode]}</h2>
                <p className="auth-sub">{subtitle[mode]}</p>

                {mode === "signin" && (
                  <form onSubmit={handleSignIn} className="auth-form" noValidate={false}>
                    <Field label={isSupabaseEnabled ? "Work email" : "Username / Login ID"} icon={isSupabaseEnabled ? <Mail size={16} /> : <UserRound size={16} />}>
                      {(id) => (
                        <input
                          id={id}
                          type={isSupabaseEnabled ? "email" : "text"}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          autoComplete={isSupabaseEnabled ? "email" : "username"}
                          placeholder={isSupabaseEnabled ? "name@company.com" : "e.g. MISPL0001"}
                          required
                        />
                      )}
                    </Field>
                    <Field label="Password" icon={<Lock size={16} />}>
                      {(id) => <PasswordInput id={id} value={password} onChange={setPassword} autoComplete="current-password" placeholder="Your password" />}
                    </Field>
                    <div className="auth-row">
                      <span className="auth-muted">
                        <ShieldCheck size={13} /> Encrypted sign-in
                      </span>
                      <button
                        type="button"
                        className="auth-link"
                        onClick={() => (isSupabaseEnabled ? switchMode("forgot") : toast("Contact your administrator or IT helpdesk to reset your password."))}
                      >
                        Forgot password?
                      </button>
                    </div>
                    {isSupabaseEnabled && <CaptchaBox key={`signin-${captchaRound}`} action="sign_in" dark={theme === "dark"} onToken={setCaptchaToken} />}
                    <AnimatePresence>{error && <ErrorBox message={error} />}</AnimatePresence>
                    <SubmitButton loading={loading} label="Sign in" loadingLabel={slowLoading ? "Waking up the server…" : "Signing in…"} />
                    {isGoogleSignInEnabled && (
                      <>
                        <div className="auth-or" aria-hidden="true">
                          <span>or</span>
                        </div>
                        <button type="button" className="auth-sso-button" onClick={handleGoogle} disabled={loading}>
                          <GoogleMark /> Continue with Google
                        </button>
                      </>
                    )}
                    {canSignUp && (
                      <p className="auth-switch">
                        New here?{" "}
                        <button type="button" className="auth-link" onClick={() => switchMode("signup")}>
                          Create an account
                        </button>
                      </p>
                    )}
                  </form>
                )}

                {mode === "signup" && (
                  <form onSubmit={handleSignUp} className="auth-form">
                    <Field label="Full name" icon={<UserRound size={16} />}>
                      {(id) => (
                        <input id={id} value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" placeholder="Arun Kumar" maxLength={120} required />
                      )}
                    </Field>
                    <Field label="Work email" icon={<Mail size={16} />}>
                      {(id) => (
                        <input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="name@company.com" required />
                      )}
                    </Field>
                    <Field label="Password" icon={<Lock size={16} />} hint={<StrengthMeter password={password} />}>
                      {(id) => <PasswordInput id={id} value={password} onChange={setPassword} autoComplete="new-password" placeholder="Create a password" />}
                    </Field>
                    <Field label="Confirm password" icon={<Lock size={16} />}>
                      {(id) => <PasswordInput id={id} value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" placeholder="Type it again" />}
                    </Field>
                    <CaptchaBox key={`signup-${captchaRound}`} action="sign_up" dark={theme === "dark"} onToken={setCaptchaToken} />
                    <AnimatePresence>{error && <ErrorBox message={error} />}</AnimatePresence>
                    <SubmitButton loading={loading} label="Create account" loadingLabel="Creating your account…" />
                    <p className="auth-switch">
                      Already have an account?{" "}
                      <button type="button" className="auth-link" onClick={() => switchMode("signin")}>
                        Sign in
                      </button>
                    </p>
                  </form>
                )}

                {mode === "forgot" && (
                  <form onSubmit={handleForgot} className="auth-form">
                    <Field label="Work email" icon={<Mail size={16} />}>
                      {(id) => (
                        <input
                          id={id}
                          type="email"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          autoComplete="email"
                          placeholder="name@company.com"
                          required
                        />
                      )}
                    </Field>
                    <CaptchaBox key={`reset-${captchaRound}`} action="reset" dark={theme === "dark"} onToken={setCaptchaToken} />
                    <AnimatePresence>{error && <ErrorBox message={error} />}</AnimatePresence>
                    <SubmitButton loading={loading} label="Send reset link" loadingLabel="Sending…" />
                    <p className="auth-switch">
                      Remembered it?{" "}
                      <button type="button" className="auth-link" onClick={() => switchMode("signin")}>
                        Back to sign in
                      </button>
                    </p>
                  </form>
                )}

                {mode === "reset-sent" && (
                  <div className="auth-check">
                    <motion.div
                      className="auth-check-icon"
                      initial={reduce ? false : { scale: 0.4, rotate: -12, opacity: 0 }}
                      animate={{ scale: 1, rotate: 0, opacity: 1 }}
                      transition={{ type: "spring", stiffness: 260, damping: 16, delay: 0.1 }}
                    >
                      <MailCheck size={30} />
                    </motion.div>
                    <ol className="auth-steps">
                      <li>Open the email from Trapple (check spam too).</li>
                      <li>Click <strong>Reset password</strong>, on this device and in this browser.</li>
                      <li>Choose your new password, then sign in with it.</li>
                    </ol>
                    <button type="button" className="auth-submit" onClick={() => switchMode("signin")}>
                      <span className="auth-submit-inner">
                        Back to sign in <ArrowRight size={16} />
                      </span>
                    </button>
                  </div>
                )}

                {mode === "check-email" && (
                  <div className="auth-check">
                    <motion.div
                      className="auth-check-icon"
                      initial={reduce ? false : { scale: 0.4, rotate: -12, opacity: 0 }}
                      animate={{ scale: 1, rotate: 0, opacity: 1 }}
                      transition={{ type: "spring", stiffness: 260, damping: 16, delay: 0.1 }}
                    >
                      <MailCheck size={30} />
                    </motion.div>
                    <ol className="auth-steps">
                      <li>Open the email from Trapple (check spam too).</li>
                      <li>Click <strong>Confirm your email</strong>.</li>
                      <li>Come back here and sign in.</li>
                    </ol>
                    <button type="button" className="auth-submit" onClick={() => switchMode("signin")}>
                      <span className="auth-submit-inner">
                        Go to sign in <ArrowRight size={16} />
                      </span>
                    </button>
                    <CaptchaBox key={`resend-${captchaRound}`} action="resend" dark={theme === "dark"} onToken={setCaptchaToken} />
                    <p className="auth-switch">
                      Didn't get it?{" "}
                      <button type="button" className="auth-link" disabled={resendIn > 0} onClick={resend}>
                        {resendIn > 0 ? `Resend in ${resendIn}s` : "Resend email"}
                      </button>
                    </p>
                  </div>
                )}

                {mode === "second-step" && step && (
                  <form onSubmit={handleSecondStep} className="auth-form">
                    {step.kind === "enroll" && (
                      <>
                        <ol className="auth-steps">
                          <li>Install an authenticator app on your phone, such as <strong>Google Authenticator</strong> or <strong>Microsoft Authenticator</strong>.</li>
                          <li>In the app, tap <strong>+</strong> and scan this QR code.</li>
                          <li>Type the 6-digit code the app shows for Trapple.</li>
                        </ol>
                        <div className="second-step-qr">
                          {enrollment && qrImageSrc(enrollment.qrCode) ? (
                            <img src={qrImageSrc(enrollment.qrCode)} alt="QR code to add Trapple to your authenticator app" width={176} height={176} />
                          ) : (
                            <RotateCcw size={18} className="animate-spin" aria-label="Loading the QR code" />
                          )}
                        </div>
                        {enrollment && (
                          <p className="second-step-key">
                            Can't scan it? In the app choose "Enter a setup key" and type: <code>{formatSecret(enrollment.secret)}</code>
                          </p>
                        )}
                      </>
                    )}
                    <Field label="6-digit code" icon={<KeyRound size={16} />}>
                      {(id) => (
                        <input
                          id={id}
                          value={code}
                          onChange={(e) => setCode(e.target.value)}
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          placeholder="123456"
                          maxLength={7}
                          autoFocus
                          required
                        />
                      )}
                    </Field>
                    <AnimatePresence>{error && <ErrorBox message={error} />}</AnimatePresence>
                    <SubmitButton loading={loading} label={step.kind === "enroll" ? "Turn on and sign in" : "Verify and sign in"} loadingLabel="Checking the code…" />
                    {step.kind === "verify" && (
                      <p className="auth-sub">Lost or changed your phone? Ask the Director to reset your authenticator app.</p>
                    )}
                    <p className="auth-switch">
                      Not you?{" "}
                      <button type="button" className="auth-link" onClick={signInAsSomeoneElse}>
                        Use a different account
                      </button>
                    </p>
                  </form>
                )}

              </motion.div>
            </AnimatePresence>
          </motion.div>
        </motion.section>
      </main>
    </div>
    <SiteFooter />
    </>
  );
}
