import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  disconnectEmailAccount,
  getEmailAccounts,
  getGoogleAuthorizationUrl,
  syncEmailAccount,
} from "@/services/api"
import { API_MODE } from "@/services/http-client"
import type { EmailAccount, GmailSyncSummary } from "@/types/email-account"

export function EmailAccountsPage() {
  const [accounts, setAccounts] = useState<EmailAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const loadAccounts = useCallback(async () => {
    if (API_MODE !== "backend") return
    setLoading(true)
    setError(null)
    try {
      setAccounts(await getEmailAccounts())
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not load email accounts.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (API_MODE !== "backend") return
    let active = true
    getEmailAccounts()
      .then((result) => {
        if (active) {
          setAccounts(result)
          setError(null)
        }
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : "Could not load email accounts.")
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const connectGoogle = async () => {
    setConnecting(true)
    setError(null)
    try {
      const authorizationUrl = await getGoogleAuthorizationUrl()
      window.location.assign(authorizationUrl)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not start Google authorization.")
      setConnecting(false)
    }
  }

  const syncAccount = async (account: EmailAccount) => {
    setBusyAccountId(account.id)
    setError(null)
    setNotice(null)
    try {
      const result: GmailSyncSummary = await syncEmailAccount(account.id)
      setNotice(`Sync completed: ${result.messagesProcessed} messages processed across ${result.threadsProcessed} threads.`)
      await loadAccounts()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not sync this account.")
    } finally {
      setBusyAccountId(null)
    }
  }

  const disconnectAccount = async (account: EmailAccount) => {
    if (!window.confirm(`Disconnect ${account.email}?`)) return
    setBusyAccountId(account.id)
    setError(null)
    setNotice(null)
    try {
      await disconnectEmailAccount(account.id)
      setNotice(`${account.email} was disconnected.`)
      await loadAccounts()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not disconnect this account.")
    } finally {
      setBusyAccountId(null)
    }
  }

  if (API_MODE === "mock") {
    return (
      <section className="space-y-2">
        <h1 className="text-display font-semibold text-foreground">Email Accounts</h1>
        <p className="text-body text-ink-soft">
          Gmail account management is not simulated locally. Configure the backend API to connect tenant accounts.
        </p>
      </section>
    )
  }

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-display font-semibold tracking-[-0.03em] text-foreground">Email Accounts</h1>
          <p className="mt-1 text-body text-ink-soft">Manage Gmail accounts connected to this tenant.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void loadAccounts()} disabled={loading}>
            {loading ? "Loading…" : "Refresh"}
          </Button>
          <Button onClick={() => void connectGoogle()} disabled={connecting}>
            {connecting ? "Connecting…" : "Connect Gmail"}
          </Button>
        </div>
      </header>

      <p className="text-meta text-ink-soft">
        Google authorization opens in this window. After authorization, return to this page and refresh the list.
        Syncing imports inbound messages; it does not send email.
      </p>
      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-caption text-destructive" role="alert">{error}</p>}
      {notice && <p className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-caption text-foreground" role="status">{notice}</p>}

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {loading && accounts.length === 0 ? (
          <p className="p-4 text-caption text-ink-soft" role="status">Loading connected accounts…</p>
        ) : accounts.length ? (
          <ul className="divide-y divide-border">
            {accounts.map((account) => (
              <li key={account.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-caption font-medium text-foreground">{account.displayName || account.email}</p>
                  <p className="truncate text-meta text-ink-soft">{account.email} · {account.googleAccountType} · {account.status}</p>
                  <p className="mt-1 text-meta text-ink-soft">
                    {account.lastSyncedAt ? `Last synced ${new Date(account.lastSyncedAt).toLocaleString()}` : "Not synced yet"}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={busyAccountId === account.id || account.status !== "connected"} onClick={() => void syncAccount(account)}>
                    {busyAccountId === account.id ? "Working…" : "Sync now"}
                  </Button>
                  <Button size="sm" variant="destructive" disabled={busyAccountId === account.id} onClick={() => void disconnectAccount(account)}>
                    Disconnect
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-4 text-caption text-ink-soft">
            {error ? "Accounts could not be loaded." : "No Gmail accounts are connected to this tenant."}
          </p>
        )}
      </div>
    </section>
  )
}
