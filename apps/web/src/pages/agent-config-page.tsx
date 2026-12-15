import { useEffect, useState } from "react"
import { AlertTriangle, BookOpen, Lock, Plus, Save, Trash2 } from "lucide-react"
import { EmptyState } from "@/components/common/empty-state"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { useDashboard } from "@/hooks/use-dashboard"
import { formatDateTime } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { AgentRules, IntentAutonomyMode, KnowledgeBaseCategory, KnowledgeBaseEntry } from "@/types/relay"

const CATEGORY_LABELS: Record<KnowledgeBaseCategory, string> = {
  company_intro: "Company Introduction",
  pricing_policy: "Pricing Policy",
  booking_link: "Booking Link",
  tone_guidelines: "Tone Guidelines",
  other: "Other",
}

const MODE_LABELS: Record<IntentAutonomyMode, string> = {
  human_approval: "Human Approval Required",
  autopilot: "Autopilot (config only)",
  human_escalation_required: "Human Escalation Required",
}

function emptyEntry(): KnowledgeBaseEntry {
  return { id: "", title: "", category: "company_intro", content: "", approved: false, updatedAt: new Date().toISOString() }
}

export function AgentConfigPage() {
  const { agentRules, saveAgentRules, refreshAgentRules } = useDashboard()
  const [draft, setDraft] = useState<AgentRules | null>(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [entryOpen, setEntryOpen] = useState(false)
  const [editing, setEditing] = useState<KnowledgeBaseEntry>(emptyEntry())

  useEffect(() => { if (agentRules && !draft) setDraft(agentRules) }, [agentRules, draft])
  useEffect(() => { void refreshAgentRules() }, [refreshAgentRules])

  const rules = draft ?? agentRules
  if (!rules) return <div className="text-body text-ink-soft">Loading agent configuration…</div>

  const updateRules = (next: AgentRules) => { setDraft(next); setNotice(null); setError(null) }

  const openNew = () => { setEditing(emptyEntry()); setEntryOpen(true) }
  const openEdit = (entry: KnowledgeBaseEntry) => { setEditing({ ...entry }); setEntryOpen(true) }

  const saveEntry = () => {
    if (!editing.title.trim() || !editing.content.trim()) { setError("Knowledge base entry needs a title and content."); return }
    const now = new Date().toISOString()
    const entry: KnowledgeBaseEntry = { ...editing, id: editing.id || `kb-${Date.now()}`, title: editing.title.trim(), content: editing.content.trim(), updatedAt: now }
    const exists = rules.companyFacts.some((f) => f.id === entry.id)
    updateRules({ ...rules, companyFacts: exists ? rules.companyFacts.map((f) => f.id === entry.id ? entry : f) : [entry, ...rules.companyFacts] })
    setEntryOpen(false)
    setError(null)
  }

  const deleteEntry = (id: string) => {
    updateRules({ ...rules, companyFacts: rules.companyFacts.filter((f) => f.id !== id) })
  }

  const setMode = (intent: AgentRules["intentRules"][number]["intent"], mode: IntentAutonomyMode) => {
    updateRules({
      ...rules,
      intentRules: rules.intentRules.map((r) => {
        if (r.intent !== intent) return r
        if (r.locked) return { ...r, mode: "human_escalation_required" } // frontend safety lock
        if (mode === "human_escalation_required") return { ...r, mode: "human_approval" } // not selectable as manual option
        return { ...r, mode }
      }),
    })
  }

  const onSave = async () => {
    setSaving(true); setError(null); setNotice(null)
    try {
      const saved = await saveAgentRules(rules)
      setDraft(saved)
      setNotice("Agent rules saved. Safety locks for angry/legal and unknown remain enforced.")
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save agent rules.")
    } finally { setSaving(false) }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-label uppercase tracking-[0.12em] text-ink-muted">Agent module</p>
          <h2 className="mt-2 text-[28px] leading-[1.12] font-medium tracking-[-0.035em] text-foreground sm:text-[31px]">Agent Configuration</h2>
          <p className="mt-2 max-w-2xl text-body leading-relaxed text-ink-soft">Control approved knowledge and intent-handling policy. Frontend settings are configuration only — backend policy enforcement is required before any real send.</p>
        </div>
        <Button onClick={() => void onSave()} disabled={saving} className="h-9 gap-1.5 bg-ink text-caption text-primary-foreground hover:bg-ink/90">
          {saving ? <Loader2Icon /> : <Save className="size-4" aria-hidden="true" />}
          Save configuration
        </Button>
      </div>

      {error ? <p className="rounded-md border border-destructive/20 bg-destructive/5 px-3 py-2 text-caption text-destructive">{error}</p> : null}
      {notice ? <p className="rounded-md border border-sage/20 bg-sage-soft/50 px-3 py-2 text-caption text-sage-strong">{notice}</p> : null}

      <section className="overflow-hidden rounded-[10px] border border-line bg-card">
        <div className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 className="text-[18px] font-semibold tracking-[-0.01em] text-foreground">Approved Company Facts — Source of Truth</h3>
            <p className="mt-1 text-caption text-ink-soft">Only approved facts should be used by the agent. No product facts are invented by this UI.</p>
          </div>
          <Button variant="outline" className="h-9 gap-1.5 border-line" onClick={openNew}><Plus className="size-4" aria-hidden="true" />Add fact</Button>
        </div>
        {rules.companyFacts.length === 0 ? (
          <EmptyState icon={BookOpen} title="No approved facts yet" description="Add company intro, pricing policy, booking link, or tone guidelines. Leave empty if the source-of-truth fact is not confirmed." />
        ) : (
          <div className="divide-y divide-line">
            {rules.companyFacts.map((fact) => (
              <div key={fact.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-body font-medium text-foreground">{fact.title}</p>
                    <Badge variant="outline" className="border-line bg-paper text-ink-soft">{CATEGORY_LABELS[fact.category]}</Badge>
                    <Badge variant="outline" className={cn("border-line", fact.approved ? "bg-sage-soft text-sage-strong border-sage/20" : "bg-gold-soft text-gold-strong border-gold/20")}>{fact.approved ? "Approved" : "Draft / unapproved"}</Badge>
                  </div>
                  <p className="mt-2 whitespace-pre-line text-caption leading-relaxed text-ink-soft">{fact.content}</p>
                  <p className="mt-2 font-mono text-meta text-ink-muted">Updated {formatDateTime(fact.updatedAt)}</p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" className="border-line" onClick={() => openEdit(fact)}>Edit</Button>
                  <Button variant="outline" size="sm" className="border-line text-clay-strong hover:text-clay-strong" onClick={() => deleteEntry(fact.id)}><Trash2 className="size-3.5" aria-hidden="true" />Delete</Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-[10px] border border-line bg-card">
        <div className="border-b border-line px-5 py-4">
          <h3 className="text-[18px] font-semibold tracking-[-0.01em] text-foreground">Intent Autonomy Matrix</h3>
          <p className="mt-1 text-caption text-ink-soft">Per-intent configuration. <span className="font-medium text-foreground">Autopilot in UI is not authorization to send.</span> Backend policy enforcement must validate before any real email is sent.</p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-left">
            <thead className="border-b border-line bg-paper/70 text-meta text-ink-muted">
              <tr>
                <th className="px-4 py-3 font-medium">Intent</th>
                <th className="px-4 py-3 font-medium">Description</th>
                <th className="px-4 py-3 font-medium">Approval Mode</th>
                <th className="px-4 py-3 font-medium">Autopilot Mode</th>
                <th className="px-4 py-3 font-medium">Current status</th>
              </tr>
            </thead>
            <tbody>
              {rules.intentRules.map((rule) => {
                const isApproval = rule.mode === "human_approval"
                const isAutopilot = rule.mode === "autopilot"
                const isEscalation = rule.mode === "human_escalation_required"
                return (
                  <tr key={rule.intent} className="border-b border-line align-top last:border-b-0">
                    <td className="px-4 py-3 text-caption font-medium text-foreground">
                      <div className="flex items-center gap-2">{rule.label}{rule.locked ? <Lock className="size-3.5 text-clay-strong" aria-label="Locked" /> : null}</div>
                    </td>
                    <td className="px-4 py-3 text-caption text-ink-soft max-w-[280px]">
                      <p>{rule.description}</p>
                      {rule.locked ? <p className="mt-1.5 flex items-start gap-1 text-meta text-clay-strong"><AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" /><span>{rule.reason}</span></p> : null}
                    </td>
                    <td className="px-4 py-3">
                      <label className="inline-flex items-center gap-2 text-caption text-ink-soft">
                        <input type="radio" name={`mode-${rule.intent}`} checked={isApproval} disabled={rule.locked} onChange={() => setMode(rule.intent, "human_approval")} />
                        Approval
                      </label>
                    </td>
                    <td className="px-4 py-3">
                      <label className={cn("inline-flex items-center gap-2 text-caption", rule.locked ? "text-ink-muted" : "text-ink-soft") }>
                        <input type="radio" name={`mode-${rule.intent}`} checked={isAutopilot} disabled={rule.locked} onChange={() => setMode(rule.intent, "autopilot")} />
                        Autopilot
                      </label>
                    </td>
                    <td className="px-4 py-3">
                      <span className={cn("inline-flex rounded-[4px] border px-1.5 py-0.5 text-label font-medium", isEscalation ? "border-clay/20 bg-clay-soft text-clay-strong" : isAutopilot ? "border-gold/20 bg-gold-soft text-gold-strong" : "border-line bg-muted text-ink-soft")}>
                        {MODE_LABELS[rule.mode]}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      <Dialog open={entryOpen} onOpenChange={setEntryOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{editing.id ? "Edit knowledge base entry" : "Add knowledge base entry"}</DialogTitle>
            <DialogDescription>Approved facts only. Do not add unconfirmed product/pricing claims.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div>
              <label htmlFor="kb-title" className="mb-1 block text-meta font-medium text-ink-muted">Title</label>
              <Input id="kb-title" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} className="border-line bg-paper" />
            </div>
            <div>
              <label htmlFor="kb-category" className="mb-1 block text-meta font-medium text-ink-muted">Category</label>
              <select id="kb-category" value={editing.category} onChange={(e) => setEditing({ ...editing, category: e.target.value as KnowledgeBaseCategory })} className="h-9 w-full rounded-md border border-line bg-paper px-3 text-caption text-foreground">
                {Object.entries(CATEGORY_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="kb-content" className="mb-1 block text-meta font-medium text-ink-muted">Content</label>
              <Textarea id="kb-content" value={editing.content} onChange={(e) => setEditing({ ...editing, content: e.target.value })} className="min-h-[140px] border-line bg-paper" />
            </div>
            <label className="inline-flex items-center gap-2 text-caption text-ink-soft">
              <input type="checkbox" checked={editing.approved} onChange={(e) => setEditing({ ...editing, approved: e.target.checked })} />
              Mark as approved source-of-truth fact
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" className="border-line" onClick={() => setEntryOpen(false)}>Cancel</Button>
            <Button className="bg-ink text-primary-foreground hover:bg-ink/90" onClick={saveEntry}>Save entry</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Loader2Icon() {
  return <svg className="size-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity=".25" strokeWidth="4" /><path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" /></svg>
}
