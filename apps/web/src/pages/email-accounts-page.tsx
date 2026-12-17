import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  disconnectEmailAccount,
  getEmailAccounts,
  getGoogleAuthorizationUrl,
  syncEmailAccount,
} from "@/services/api"
import { API_MODE } from "@/services/http-client"
import { useDashboard } from "@/hooks/use-dashboard"
import type { EmailAccount, GmailSyncRequest, GmailSyncSummary } from "@/types/email-account"

const LATEST_OPTIONS = [1, 5, 10, 25, 50, 100]
const inputClass = "h-8 rounded-md border border-border bg-background px-2 text-meta text-foreground"

export function EmailAccountsPage() {
  const { refresh } = useDashboard()
  const [accounts, setAccounts] = useState<EmailAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [fromDate, setFromDate] = useState("")
  const [toDate, setToDate] = useState("")
  const [latestCount, setLatestCount] = useState(10)
  const [syncMode, setSyncMode] = useState<"latest" | "dateRange">("latest")
  const [syncScope, setSyncScope] = useState<string | null>(null)
  const syncInFlight = useRef(false)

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
    if (syncInFlight.current || busyAccountId !== null) return
    let options: GmailSyncRequest
    if (syncMode === "dateRange") {
      if (!fromDate || !toDate) {
        setError("Select both From and To dates.")
        return
      }
      if (fromDate > toDate) {
        setError("The From date must not be after the To date.")
        return
      }
      options = { mode: "dateRange", from: fromDate, to: toDate }
    } else {
      options = { mode: "latest", limit: latestCount }
    }
    const scope = options.mode === "latest"
      ? `latest ${options.limit} inbox emails`
      : `inbox emails from ${options.from} through ${options.to} (UTC)`
    syncInFlight.current = true
    setBusyAccountId(account.id)
    setSyncScope(scope)
    setError(null)
    setNotice(null)
    try {
      const result: GmailSyncSummary = await syncEmailAccount(account.id, options)
      const summary =
        `${result.failed ? result.failed === result.fetched ? "Sync failed" : "Sync partially failed" : "Sync completed"} (${scope}): ${result.fetched} fetched, ${result.messagesProcessed} processed, ${result.imported} imported, ${result.skipped} skipped, ${result.failed} failed.` +
          (result.fetched === 0 ? " No emails found." : "") +
          (result.failed > 0 ? " Run the sync again to retry." : "") +
          (result.continuationAvailable ? " More matching emails are available." : "") +
          (result.imported > 0 ? " AI processing runs separately." : "")
      await loadAccounts()
      if (result.failed > 0) setError(summary)
      else setNotice(summary)
    } catch (requestError) {
      setError(requestError instanceof Error && "status" in requestError && requestError.status === 408
        ? "The sync request timed out; processing may still be running. Refresh before retrying."
        : requestError instanceof Error ? requestError.message : "Could not sync this account.")
    } finally {
      refresh()
      syncInFlight.current = false
      setBusyAccountId(null)
      setSyncScope(null)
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
          <Button variant="outline" onClick={() => void loadAccounts()} disabled={loading || busyAccountId !== null}>
            {loading ? "Loading…" : "Refresh"}
          </Button>
          <Button onClick={() => void connectGoogle()} disabled={connecting}>
            {connecting ? "Connecting…" : "Connect Gmail"}
          </Button>
        </div>
      </header>

      <p className="text-meta text-ink-soft">
        Google authorization opens in this window. After authorization, return to this page and refresh the list.
        Emails are imported only when you select a scope and click Sync now; syncing does not send email.
      </p>
      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-caption text-destructive" role="alert">{error}</p>}
      {notice && <p className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-caption text-foreground" role="status">{notice}</p>}
      {syncScope && <p className="text-caption text-ink-soft" role="status">Syncing {syncScope}…</p>}

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {loading && accounts.length === 0 ? (
          <p className="p-4 text-caption text-ink-soft" role="status">Loading connected accounts…</p>
        ) : accounts.length ? (
          <ul className="divide-y divide-border">
            {accounts.map((account) => (
              <li key={account.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:flex-wrap sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-caption font-medium text-foreground">{account.displayName || account.email}</p>
                  <p className="truncate text-meta text-ink-soft">{account.email} · {account.googleAccountType} · {account.status}</p>
                  <p className="mt-1 text-meta text-ink-soft">
                    {account.lastSyncedAt ? `Last synced ${new Date(account.lastSyncedAt).toLocaleString()}` : "Not synced yet"}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={busyAccountId !== null || account.status !== "connected"} onClick={() => void syncAccount(account)}>
                    {syncScope && busyAccountId === account.id ? "Syncing…" : "Sync now"}
                  </Button>
                  <Button size="sm" variant="destructive" disabled={busyAccountId !== null} onClick={() => void disconnectAccount(account)}>
                    Disconnect
                  </Button>
                </div>
                {account.status === "connected" && (
                  <div className="flex flex-col gap-2 sm:basis-full">
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="text-meta text-ink-soft" htmlFor={`mode-${account.id}`}>Sync scope</label>
                      <select id={`mode-${account.id}`} className={inputClass} value={syncMode} disabled={busyAccountId !== null} onChange={(event) => setSyncMode(event.target.value === "dateRange" ? "dateRange" : "latest")}>
                        <option value="latest">Latest emails</option>
                        <option value="dateRange">Date range</option>
                      </select>
                      {syncMode === "latest" && (
                        <>
                          <label className="text-meta text-ink-soft" htmlFor={`latest-${account.id}`}>Count</label>
                          <select id={`latest-${account.id}`} className={inputClass} value={latestCount} disabled={busyAccountId !== null} onChange={(event) => setLatestCount(Number(event.target.value))}>
                            {LATEST_OPTIONS.map((count) => <option key={count} value={count}>{count}</option>)}
                          </select>
                        </>
                      )}
                      <label className="text-meta text-ink-soft" htmlFor={`from-${account.id}`}>From</label>
                      <input id={`from-${account.id}`} type="date" className={inputClass} value={fromDate} max={toDate || undefined} disabled={busyAccountId !== null} onChange={(event) => { setFromDate(event.target.value); setSyncMode("dateRange") }} />
                      <label className="text-meta text-ink-soft" htmlFor={`to-${account.id}`}>To</label>
                      <input id={`to-${account.id}`} type="date" className={inputClass} value={toDate} min={fromDate || undefined} disabled={busyAccountId !== null} onChange={(event) => { setToDate(event.target.value); setSyncMode("dateRange") }} />
                    </div>
                    <p className="text-meta text-ink-soft">Choosing dates selects date-range sync (inclusive, UTC).</p>
                  </div>
                )}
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
