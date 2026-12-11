"use client";

import { LIMITS, credentialsSchema } from "@grounded/shared";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { ApiError, api, describeError } from "@/lib/api";

type Mode = "login" | "signup";

const COPY = {
  login: {
    heading: "Sign in",
    submit: "Sign in",
    busy: "Signing in…",
    switchPrompt: "No account yet?",
    switchLabel: "Create one",
    switchHref: "/signup",
  },
  signup: {
    heading: "Create your account",
    submit: "Create account",
    busy: "Creating account…",
    switchPrompt: "Already have an account?",
    switchLabel: "Sign in",
    switchHref: "/login",
  },
} as const;

function describeFailure(mode: Mode, error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === "email_taken") return "An account with this email already exists. Sign in instead.";
    // A malformed login is told the same thing as a wrong one: neither reveals which part was off.
    if (mode === "login" && (error.code === "invalid_credentials" || error.code === "bad_request")) {
      return "That email and password do not match.";
    }
  }
  return describeError(error);
}

function findSignupProblem(email: string, password: string): string | null {
  const result = credentialsSchema.safeParse({ email, password });
  if (result.success) return null;
  return result.error.issues[0]?.path[0] === "password"
    ? `Use a password of ${LIMITS.passwordMin} to ${LIMITS.passwordMax} characters.`
    : "Enter a valid email address.";
}

const INPUT_CLASS =
  "mt-1.5 block h-10 w-full rounded-md border border-rule-strong bg-surface px-3 text-[0.9375rem] text-ink placeholder:text-ink-faint";

export function AuthForm({ mode }: { mode: Mode }) {
  const router = useRouter();
  const copy = COPY[mode];
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = mode === "signup" ? findSignupProblem(email, password) : null;
    if (problem) {
      setError(problem);
      return;
    }

    setIsBusy(true);
    setError(null);
    try {
      const credentials = { email: email.trim(), password };
      await (mode === "signup" ? api.signup(credentials) : api.login(credentials));
      router.replace("/");
    } catch (cause) {
      setError(describeFailure(mode, cause));
      setIsBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <h1 className="font-serif text-2xl">{copy.heading}</h1>

      <label className="block text-sm font-medium">
        Email
        <input
          type="email"
          name="email"
          autoComplete="email"
          required
          autoFocus
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          className={INPUT_CLASS}
        />
      </label>

      <label className="block text-sm font-medium">
        Password
        <input
          type="password"
          name="password"
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          required
          minLength={mode === "signup" ? LIMITS.passwordMin : undefined}
          maxLength={LIMITS.passwordMax}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          className={INPUT_CLASS}
        />
        {mode === "signup" && (
          <span className="mt-1.5 block text-xs font-normal text-ink-faint">
            At least {LIMITS.passwordMin} characters.
          </span>
        )}
      </label>

      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <Button type="submit" variant="primary" disabled={isBusy} className="h-10 w-full">
        {isBusy ? copy.busy : copy.submit}
      </Button>

      <p className="text-sm text-ink-soft">
        {copy.switchPrompt}{" "}
        <Link href={copy.switchHref} className="font-medium text-accent underline underline-offset-4">
          {copy.switchLabel}
        </Link>
      </p>
    </form>
  );
}
