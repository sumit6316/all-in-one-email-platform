import { useState, type FormEvent } from "react"
import { Eye, EyeOff, LoaderCircle } from "lucide-react"
import { BrandMark } from "@/components/common/brand"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/providers/auth-context"

type AuthMode = "login" | "register"

export function AuthPage() {
  const auth = useAuth()
  const [mode, setMode] = useState<AuthMode>("login")
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [tenantName, setTenantName] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const isRegistering = mode === "register"

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    const normalizedEmail = email.trim().toLowerCase()
    if (!normalizedEmail) {
      setFormError("Enter your email address.")
      return
    }
    if (isRegistering && (!name.trim() || !tenantName.trim())) {
      setFormError("Enter your name and workspace name.")
      return
    }

    const passwordBytes = new TextEncoder().encode(password).length
    if (
      !password ||
      password.length > 128 ||
      passwordBytes > 72 ||
      (isRegistering && password.length < 12)
    ) {
      setFormError(
        isRegistering
          ? "Use a password of 12–128 characters and no more than 72 UTF-8 bytes."
          : "Enter a valid password (maximum 128 characters and 72 UTF-8 bytes).",
      )
      return
    }

    setIsSubmitting(true)
    try {
      if (isRegistering) {
        await auth.register({
          name: name.trim(),
          email: normalizedEmail,
          password,
          tenantName: tenantName.trim(),
        })
      } else {
        await auth.login({ email: normalizedEmail, password })
      }
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : "Authentication failed. Please try again.",
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-svh items-center justify-center bg-background px-4 py-10">
      <section className="w-full max-w-[440px]">
        <div className="mb-7 flex items-center justify-center gap-2.5">
          <BrandMark />
          <span className="text-[20px] font-semibold tracking-[-0.03em] text-foreground">Relay</span>
        </div>

        <div className="rounded-2xl border border-line bg-card p-6 shadow-[0_12px_40px_rgba(36,37,34,0.07)] sm:p-8">
          <div className="mb-6">
            <p className="mb-2 font-mono text-label uppercase tracking-[0.12em] text-ink-muted">
              Workspace access
            </p>
            <h1 className="text-display font-semibold tracking-[-0.03em] text-foreground">
              {isRegistering ? "Create your workspace" : "Welcome back"}
            </h1>
            <p className="mt-2 text-body text-ink-soft">
              {isRegistering
                ? "Set up your account to start using Relay."
                : "Sign in to continue to your email workspace."}
            </p>
          </div>

          {auth.error ? (
            <div className="mb-4 rounded-lg border border-gold/50 bg-gold-soft/60 p-3 text-caption text-foreground" role="status">
              <p>{auth.error}</p>
              <Button
                type="button"
                variant="link"
                className="mt-1 h-auto p-0 text-caption"
                onClick={() => void auth.retryRestore()}
              >
                Try restoring the session
              </Button>
            </div>
          ) : null}
          {auth.notice ? (
            <p className="mb-4 rounded-lg border border-gold/50 bg-gold-soft/60 p-3 text-caption text-foreground" role="status">
              {auth.notice}
            </p>
          ) : null}
          {formError ? (
            <p className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-caption text-destructive" role="alert">
              {formError}
            </p>
          ) : null}

          <form onSubmit={(event) => void submit(event)} className="space-y-4">
            {isRegistering ? (
              <>
                <label className="block space-y-1.5 text-caption font-medium text-foreground">
                  Your name
                  <Input
                    autoComplete="name"
                    maxLength={200}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    required
                  />
                </label>
                <label className="block space-y-1.5 text-caption font-medium text-foreground">
                  Workspace name
                  <Input
                    autoComplete="organization"
                    maxLength={200}
                    value={tenantName}
                    onChange={(event) => setTenantName(event.target.value)}
                    required
                  />
                </label>
              </>
            ) : null}

            <label className="block space-y-1.5 text-caption font-medium text-foreground">
              Email
              <Input
                type="email"
                autoComplete="email"
                maxLength={320}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
              />
            </label>

            <label className="block space-y-1.5 text-caption font-medium text-foreground">
              Password
              <span className="relative block">
                <Input
                  type={showPassword ? "text" : "password"}
                  autoComplete={isRegistering ? "new-password" : "current-password"}
                  maxLength={128}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="pr-11"
                  required
                />
                <button
                  type="button"
                  className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-lg text-ink-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  aria-pressed={showPassword}
                  onClick={() => setShowPassword((visible) => !visible)}
                >
                  {showPassword ? (
                    <EyeOff className="size-4" aria-hidden="true" />
                  ) : (
                    <Eye className="size-4" aria-hidden="true" />
                  )}
                </button>
              </span>
              {isRegistering ? (
                <span className="block text-meta font-normal text-ink-muted">
                  Use at least 12 characters; passwords over 72 UTF-8 bytes are not accepted.
                </span>
              ) : null}
            </label>

            <Button type="submit" className="mt-2 h-10 w-full" disabled={isSubmitting}>
              {isSubmitting ? (
                <>
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                  {isRegistering ? "Creating workspace…" : "Signing in…"}
                </>
              ) : isRegistering ? (
                "Create account"
              ) : (
                "Sign in"
              )}
            </Button>
          </form>

          <p className="mt-6 text-center text-caption text-ink-soft">
            {isRegistering ? "Already have an account?" : "New to Relay?"}{" "}
            <button
              type="button"
              className="font-medium text-clay-strong underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                setMode(isRegistering ? "login" : "register")
                setFormError(null)
              }}
            >
              {isRegistering ? "Sign in" : "Create an account"}
            </button>
          </p>
        </div>
      </section>
    </main>
  )
}
