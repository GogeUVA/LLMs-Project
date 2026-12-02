import { useRef, useState, type FormEvent } from "react";
import DiningArtwork from "./DiningArtwork";
import type { AccountGateway } from "./accountGateway";

export default function Account({
  account,
  recovery = false,
  initialMode = "signin",
  confirmationExpired = false,
  onSignedIn,
  onRecoveryFinished,
}: {
  account: AccountGateway | undefined;
  recovery?: boolean;
  initialMode?: "signin" | "signup";
  confirmationExpired?: boolean;
  onSignedIn: () => void;
  onRecoveryFinished?: () => void;
}) {
  const [mode, setMode] = useState(
    recovery ? "update" : confirmationExpired ? "expired" : initialMode,
  );
  const [showPassword, setShowPassword] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const submitting = useRef(false);
  const title = {
    confirm: "Check your email",
    expired: "Confirmation link expired",
    signin: "Sign in",
    signup: "Create account",
    reset: "Reset password",
    update: "Set a new password",
  }[mode];

  function changeMode(next: string) {
    setMode(next);
    setShowPassword(false);
    setPassword("");
    setPasswordUpdated(false);
    setMessage("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!account || submitting.current) return;
    submitting.current = true;
    setPending(true);
    setMessage("");
    try {
      if (mode === "signin") {
        await account.signIn(email.trim(), password);
        onSignedIn();
      } else if (mode === "signup") {
        const result = await account.signUp(email.trim(), password);
        if (result.needsEmailConfirmation) {
          setPassword("");
          setMode("confirm");
        } else onSignedIn();
      } else if (mode === "expired") {
        await account.resendConfirmation(email.trim());
        setMode("confirm");
      } else if (mode === "reset") {
        await account.requestPasswordReset(email.trim());
        setMessage(
          "If an account exists for that email, you’ll receive a reset link.",
        );
      } else {
        await account.updatePassword(password);
        setPassword("");
        setMessage("Password updated.");
        setPasswordUpdated(true);
      }
    } catch {
      setMessage(
        mode === "signin"
          ? "Couldn’t sign in. Check your email and password."
          : "Couldn’t complete that request. Please try again.",
      );
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  async function resend() {
    if (!account || submitting.current) return;
    submitting.current = true;
    setPending(true);
    setMessage("");
    try {
      await account.resendConfirmation(email.trim());
      setMessage("Check your email for a new confirmation link.");
    } catch {
      setMessage("Couldn’t resend the email. Please try again later.");
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return (
    <section className="account-page">
      <aside className="account-visual" aria-label="About Hoos Eating">
        <p className="entry-eyebrow">A little more you.</p>
        <h2>
          Your next meal,
          <br />
          <em>a little simpler.</em>
        </h2>
        <DiningArtwork />
        <p className="account-visual-caption">
          Food on Grounds. Goals in reach.
        </p>
      </aside>
      <div className="account-content">
        <div className="account-heading">
          <span className="entry-eyebrow">Hoos Eating</span>
          <h1>{title}</h1>
          <p>
            {mode === "signin"
              ? "Welcome back. Let’s find your next meal."
              : mode === "signup"
                ? "A place for your meals, goals, and daily progress."
                : mode === "confirm"
                  ? "One last step, then you’re in."
                  : mode === "expired"
                    ? "Let’s get you a fresh confirmation link."
                    : "Get back to your account."}
          </p>
        </div>
        {!account ? (
          <p>Sign-in is unavailable. Please try again later.</p>
        ) : mode === "confirm" ? (
          <div className="confirmation-panel">
            <p>Open the confirmation link in your email to continue.</p>
            <p className="confirmation-address">{email.trim()}</p>
            <button
              type="button"
              disabled={pending}
              onClick={() => changeMode("signin")}
            >
              Continue to sign in
            </button>
            <div className="account-options">
              <button type="button" disabled={pending} onClick={resend}>
                Resend email
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() => changeMode("signup")}
              >
                Use a different email
              </button>
            </div>
            <p role="status">{message}</p>
          </div>
        ) : (
          <form className="account-form" onSubmit={submit}>
            {mode !== "update" && (
              <label>
                Email
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </label>
            )}
            {mode !== "reset" && mode !== "expired" && (
              <div className="account-password-field">
                <label htmlFor="account-password">
                  {mode === "update" ? "New password" : "Password"}
                </label>
                <div className="account-password-input">
                  <input
                    id="account-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={
                      mode === "signin" ? "current-password" : "new-password"
                    }
                    required
                    minLength={mode === "signin" ? 1 : 8}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-label={
                      showPassword ? "Hide password" : "Show password"
                    }
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword(!showPassword)}
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      aria-hidden="true"
                    >
                      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
                      <circle cx="12" cy="12" r="3" />
                      {showPassword && <path d="m3 3 18 18" />}
                    </svg>
                  </button>
                </div>
                {mode === "signup" && (
                  <span className="password-hint">At least 8 characters</span>
                )}
              </div>
            )}
            <button type="submit" disabled={pending}>
              {pending && <span className="entry-spinner" aria-hidden="true" />}
              {mode === "expired"
                ? "Resend email"
                : mode === "reset"
                  ? "Send reset link"
                  : mode === "update"
                    ? "Update password"
                    : title}
            </button>
            <p role="status">{message}</p>
            {passwordUpdated && (
              <button
                type="button"
                onClick={() => {
                  onRecoveryFinished?.();
                  onSignedIn();
                }}
              >
                Continue to profile
              </button>
            )}
            <div className="account-options">
              {mode !== "signin" && (
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => changeMode("signin")}
                >
                  Back to sign in
                </button>
              )}
              {mode === "signin" && (
                <>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => changeMode("signup")}
                  >
                    Create account
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => changeMode("reset")}
                  >
                    Forgot password?
                  </button>
                </>
              )}
            </div>
          </form>
        )}
      </div>
    </section>
  );
}
