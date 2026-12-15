import { useMemo, useRef, useState } from "react"
import { AlertCircle, ArrowUpDown, FileUp, Loader2, Plus, Search, Upload, Users } from "lucide-react"
import { EmptyState } from "@/components/common/empty-state"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useDashboard } from "@/hooks/use-dashboard"
import { formatDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { Lead, LeadImportRow, LeadImportSummary, LeadStatus } from "@/types/relay"

const STATUS_OPTIONS: Array<{ value: "all" | LeadStatus; label: string }> = [
  { value: "all", label: "All" },
  { value: "new", label: "New" },
  { value: "contacted", label: "Contacted" },
  { value: "replied", label: "Replied" },
  { value: "interested", label: "Interested" },
  { value: "unsubscribed", label: "Unsubscribed" },
  { value: "bounced", label: "Bounced" },
]

function statusTone(status: LeadStatus) {
  switch (status) {
    case "interested": return "border-sage/20 bg-sage-soft text-sage-strong"
    case "replied": return "border-gold/20 bg-gold-soft text-gold-strong"
    case "contacted": return "border-line bg-muted text-ink-soft"
    case "new": return "border-line bg-paper text-ink-soft"
    case "unsubscribed": return "border-clay/20 bg-clay-soft text-clay-strong"
    case "bounced": return "border-clay/20 bg-clay-soft text-clay-strong"
  }
}

function parseCsv(text: string): LeadImportRow[] {
  const lines = text.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim()).filter(Boolean)
  if (lines.length === 0) return []
  const split = (line: string) => {
    const out: string[] = []
    let cur = ""; let inQ = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (ch === '"') { if (inQ && line[i + 1] === '"') { cur += '"'; i++; } else inQ = !inQ; continue }
      if (ch === "," && !inQ) { out.push(cur.trim()); cur = ""; continue }
      cur += ch
    }
    out.push(cur.trim())
    return out
  }
  const header = split(lines[0]).map((h) => h.toLowerCase())
  const hasHeader = header.includes("email") || header.includes("name")
  const start = hasHeader ? 1 : 0
  const idx = (name: string) => header.indexOf(name)
  const get = (cols: string[], name: string, fallbackIndex: number) => {
    const i = hasHeader ? idx(name) : fallbackIndex
    return i >= 0 ? (cols[i] ?? "") : ""
  }
  return lines.slice(start).map((line) => {
    const cols = split(line)
    return {
      name: get(cols, "name", 0),
      email: get(cols, "email", 1),
      company: get(cols, "company", 2),
      role: get(cols, "role", 3) || undefined,
      status: (get(cols, "status", 4) as LeadStatus) || undefined,
      source: get(cols, "source", 5) || "CSV import",
    }
  }).filter((r) => r.name || r.email || r.company)
}

type PreviewRow = { row: number; data: LeadImportRow; issues: string[]; duplicate: boolean; suppressed: boolean }

function validateRows(rows: LeadImportRow[], existingLeads: Lead[]): PreviewRow[] {
  const seen = new Set<string>()
  const existing = new Map(existingLeads.map((l) => [l.email.trim().toLowerCase(), l]))
  return rows.map((data, i) => {
    const issues: string[] = []
    const email = (data.email ?? "").trim().toLowerCase()
    const name = (data.name ?? "").trim()
    const company = (data.company ?? "").trim()
    if (!name) issues.push("Missing name")
    if (!email) issues.push("Missing email")
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) issues.push("Invalid email")
    if (!company) issues.push("Missing company")
    const duplicateInFile = !!email && seen.has(email)
    if (duplicateInFile) issues.push("Duplicate in file")
    if (email) seen.add(email)
    const ex = email ? existing.get(email) : undefined
    const suppressed = !!ex && (ex.status === "unsubscribed" || ex.status === "bounced")
    if (ex && !suppressed) issues.push("Already exists (will be skipped)")
    if (suppressed) issues.push(`Suppressed lead (${ex?.status}) - cannot be reactivated by CSV import`)
    return { row: i + 1, data, issues, duplicate: duplicateInFile || (!!ex && !suppressed), suppressed }
  })
}

export function LeadsPage() {
  const { leads, loadState, errorMessage, retry, importLeads } = useDashboard()
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<"all" | LeadStatus>("all")
  const [sortBy, setSortBy] = useState<"lastActivityAt" | "name" | "company" | "status" | "email">("lastActivityAt")
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc")
  const [open, setOpen] = useState(false)
  const [csvText, setCsvText] = useState("")
  const [parsed, setParsed] = useState<LeadImportRow[]>([])
  const [parseError, setParseError] = useState<string | null>(null)
  const [importing, setImporting] = useState(false)
  const [summary, setSummary] = useState<LeadImportSummary | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const preview = useMemo(() => validateRows(parsed, leads), [parsed, leads])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    let items = leads.filter((l) => {
      if (statusFilter !== "all" && l.status !== statusFilter) return false
      if (!q) return true
      return [l.name, l.email, l.company, l.role ?? "", l.status].some((v) => v.toLowerCase().includes(q))
    })
    items = [...items].sort((a, b) => {
      const dir = sortDir === "asc" ? 1 : -1
      if (sortBy === "lastActivityAt") return (new Date(a.lastActivityAt).getTime() - new Date(b.lastActivityAt).getTime()) * dir
      return a[sortBy].localeCompare(b[sortBy]) * dir
    })
    return items
  }, [leads, query, statusFilter, sortBy, sortDir])

  const toggleSort = (key: typeof sortBy) => {
    if (sortBy === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"))
    else { setSortBy(key); setSortDir(key === "lastActivityAt" ? "desc" : "asc") }
  }

  const onParse = (text: string) => {
    setCsvText(text)
    setParseError(null)
    setSummary(null)
    try {
      const rows = parseCsv(text)
      setParsed(rows)
      if (!rows.length) setParseError("No rows found. Include a header row (name,email,company,role,status) or CSV data.")
    } catch {
      setParseError("Could not parse CSV content.")
      setParsed([])
    }
  }

  const onFile = async (file: File | null) => {
    if (!file) return
    const text = await file.text()
    onParse(text)
  }

  const onImport = async () => {
    const validRows = preview.filter((p) => p.issues.length === 0).map((p) => p.data)
    if (validRows.length === 0) { setParseError("No valid rows to import."); return }
    setImporting(true)
    setParseError(null)
    try {
      const result = await importLeads(validRows)
      setSummary(result)
      // keep preview visible with summary; clear parsed valid imported ones
      setParsed((prev) => prev.filter((_, idx) => preview[idx]?.issues.length > 0))
    } catch (e) {
      setParseError(e instanceof Error ? e.message : "Import failed.")
    } finally {
      setImporting(false)
    }
  }

  const resetModal = () => { setCsvText(""); setParsed([]); setSummary(null); setParseError(null); if (fileRef.current) fileRef.current.value = "" }

  if (loadState === "loading") return <div className="text-body text-ink-soft">Loading leads…</div>
  if (loadState === "error") return <div className="rounded-[10px] border border-line bg-card p-6"><p className="text-body font-medium">Could not load leads</p><p className="mt-1 text-caption text-ink-soft">{errorMessage}</p><Button className="mt-4" onClick={retry}>Try again</Button></div>

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">Workspace module</p>
          <h2 className="mt-2 text-[28px] leading-[1.12] font-medium tracking-[-0.035em] text-foreground sm:text-[31px]">Leads</h2>
          <p className="mt-2 max-w-2xl text-body leading-relaxed text-ink-soft">Manage contacts, import CSV test leads, and keep suppressed addresses protected.</p>
        </div>
        <Button onClick={() => { resetModal(); setOpen(true) }} className="h-9 gap-1.5 bg-ink text-caption text-primary-foreground hover:bg-ink/90"><Plus className="size-4" aria-hidden="true" />Import CSV / Add Test Lead</Button>
      </div>

      <div className="flex flex-col gap-3 rounded-[10px] border border-line bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search leads..." className="border-line bg-paper pl-9" aria-label="Search leads" />
        </div>
        <div className="flex flex-wrap gap-1">
          {STATUS_OPTIONS.map((opt) => (
            <button key={opt.value} type="button" onClick={() => setStatusFilter(opt.value)} className={cn("h-8 rounded-[5px] px-2.5 text-label font-medium", statusFilter === opt.value ? "bg-ink text-primary-foreground" : "text-ink-soft hover:bg-accent hover:text-foreground")}>
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-[10px] border border-line bg-card">
        <div className="overflow-x-auto">
          <table className="min-w-full text-left">
            <thead className="border-b border-line bg-paper/70">
              <tr className="text-meta text-ink-muted">
                {([["name","Name"],["email","Email"],["company","Company"],["status","Status"],["lastActivityAt","Last activity"]] as const).map(([key,label]) => (
                  <th key={key} className="px-4 py-3 font-medium">
                    <button type="button" onClick={() => toggleSort(key)} className="inline-flex items-center gap-1 hover:text-foreground">
                      {label}<ArrowUpDown className="size-3.5" aria-hidden="true" />
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-10"><EmptyState icon={Users} title={leads.length === 0 ? "No leads yet" : "No leads match"} description={leads.length === 0 ? "Import a CSV or add a test lead to get started." : "Try a different search or filter."} /></td></tr>
              ) : filtered.map((lead) => (
                <tr key={lead.id} className="border-b border-line last:border-b-0 hover:bg-accent/20">
                  <td className="px-4 py-3 text-body font-medium text-foreground">{lead.name}{lead.role ? <span className="mt-0.5 block text-meta font-normal text-ink-muted">{lead.role}</span> : null}</td>
                  <td className="px-4 py-3 text-caption text-ink-soft">{lead.email}</td>
                  <td className="px-4 py-3 text-caption text-ink-soft">{lead.company}</td>
                  <td className="px-4 py-3"><span className={cn("inline-flex rounded-[4px] border px-1.5 py-0.5 text-label font-medium capitalize", statusTone(lead.status))}>{lead.status}</span></td>
                  <td className="px-4 py-3 font-mono text-meta text-ink-muted">{formatDateTime(lead.lastActivityAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) resetModal() }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Import CSV / Add Test Lead</DialogTitle>
            <DialogDescription>Upload a CSV file or paste CSV rows. Preview validation before importing. Suppressed/unsubscribed leads cannot be reactivated by import.</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => void onFile(e.target.files?.[0] ?? null)} />
              <Button type="button" variant="outline" className="h-9 gap-1.5 border-line" onClick={() => fileRef.current?.click()}><FileUp className="size-4" aria-hidden="true" />Upload .csv</Button>
              <Button type="button" variant="outline" className="h-9 gap-1.5 border-line" onClick={() => onParse("name,email,company,role,status\nTest Manager,manager@example.com,Example Co,Manager,new")}> <Plus className="size-4" aria-hidden="true" />Add test lead row</Button>
            </div>

            <div>
              <label htmlFor="csv-paste" className="mb-1 block text-meta font-medium text-ink-muted">Paste CSV content</label>
              <Textarea id="csv-paste" value={csvText} onChange={(e) => onParse(e.target.value)} placeholder={"name,email,company,role,status\nJane Doe,jane@example.com,Acme,VP Sales,new"} className="min-h-[120px] border-line bg-paper font-mono text-meta" />
              <p className="mt-1 text-meta text-ink-muted">Expected columns: name, email, company, role (optional), status (optional).</p>
            </div>

            {parseError ? <p className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-caption text-destructive">{parseError}</p> : null}

            {preview.length > 0 ? (
              <div className="rounded-[8px] border border-line">
                <div className="flex items-center justify-between border-b border-line px-3 py-2">
                  <p className="text-caption font-medium text-foreground">Preview ({preview.length} row{preview.length === 1 ? "" : "s"})</p>
                  <p className="text-meta text-ink-muted">{preview.filter((p) => p.issues.length === 0).length} ready · {preview.filter((p) => p.issues.length > 0).length} with issues</p>
                </div>
                <div className="max-h-56 overflow-auto">
                  <table className="min-w-full text-left">
                    <thead className="bg-paper/70 text-meta text-ink-muted"><tr><th className="px-3 py-2 font-medium">Row</th><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Email</th><th className="px-3 py-2 font-medium">Company</th><th className="px-3 py-2 font-medium">Result</th></tr></thead>
                    <tbody>
                      {preview.map((p) => (
                        <tr key={p.row} className="border-t border-line align-top">
                          <td className="px-3 py-2 font-mono text-meta text-ink-muted">{p.row}</td>
                          <td className="px-3 py-2 text-caption text-foreground">{p.data.name || <span className="text-clay-strong">(missing)</span>}</td>
                          <td className="px-3 py-2 text-caption text-ink-soft">{p.data.email || <span className="text-clay-strong">(missing)</span>}</td>
                          <td className="px-3 py-2 text-caption text-ink-soft">{p.data.company || <span className="text-clay-strong">(missing)</span>}</td>
                          <td className="px-3 py-2 text-meta">
                            {p.issues.length === 0 ? <span className="text-sage-strong">Will import</span> : (
                              <div className="space-y-0.5">{p.issues.map((issue) => <div key={issue} className={cn("flex items-start gap-1", p.suppressed || issue.includes("Invalid") || issue.includes("Missing") ? "text-clay-strong" : "text-gold-strong")}><AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden="true" /><span>{issue}</span></div>)}</div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}

            {summary ? (
              <div className="rounded-[8px] border border-sage/20 bg-sage-soft/40 px-3 py-3">
                <p className="text-caption font-medium text-foreground">Import summary</p>
                <p className="mt-1 text-caption text-ink-soft">Imported: {summary.imported} · Skipped: {summary.skipped} · Invalid: {summary.invalid} · Total: {summary.total}</p>
              </div>
            ) : null}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" className="border-line" onClick={() => setOpen(false)}>Close</Button>
            <Button type="button" onClick={() => void onImport()} disabled={importing || preview.filter((p) => p.issues.length === 0).length === 0} className="gap-1.5 bg-ink text-primary-foreground hover:bg-ink/90">
              {importing ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Upload className="size-4" aria-hidden="true" />}
              Import valid rows
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
