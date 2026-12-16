import { useCallback, useEffect, useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  approveKnowledgeSource,
  archiveKnowledgeSource,
  createKnowledgeDocument,
  createKnowledgeFaq,
  getKnowledgeSources,
  rejectKnowledgeSource,
  submitKnowledgeSource,
} from "@/services/api"
import { API_MODE } from "@/services/http-client"
import type { KnowledgeCategory, KnowledgeSource, KnowledgeSourcesPage } from "@/types/knowledge"

const categories: { value: KnowledgeCategory; label: string }[] = [
  { value: "company_intro", label: "Company introduction" },
  { value: "pricing_policy", label: "Pricing policy" },
  { value: "booking_link", label: "Booking link" },
  { value: "tone_guidelines", label: "Tone guidelines" },
  { value: "other", label: "Other" },
]

function categoryLabel(category: KnowledgeCategory): string {
  return categories.find((item) => item.value === category)?.label ?? category
}

export function KnowledgeBasePage() {
  const [page, setPage] = useState<KnowledgeSourcesPage | null>(null)
  const [pageNumber, setPageNumber] = useState(1)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [busySourceId, setBusySourceId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [category, setCategory] = useState<KnowledgeCategory>("other")
  const [question, setQuestion] = useState("")
  const [answer, setAnswer] = useState("")
  const [documentTitle, setDocumentTitle] = useState("")
  const [documentCategory, setDocumentCategory] = useState<KnowledgeCategory>("other")
  const [documentFile, setDocumentFile] = useState<File | null>(null)

  const loadSources = useCallback(async (requestedPage: number) => {
    if (API_MODE !== "backend") return
    setLoading(true)
    setError(null)
    try {
      setPage(await getKnowledgeSources(requestedPage))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not load knowledge sources.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (API_MODE !== "backend") return
    let active = true
    getKnowledgeSources(pageNumber)
      .then((result) => {
        if (active) {
          setPage(result)
          setError(null)
        }
      })
      .catch((requestError: unknown) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : "Could not load knowledge sources.")
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [pageNumber])

  const createFaq = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await createKnowledgeFaq({ title, category, question, answer })
      setTitle("")
      setQuestion("")
      setAnswer("")
      setPageNumber(1)
      setNotice("FAQ saved as a knowledge source. Submit it for review before it is used.")
      await loadSources(1)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not create the FAQ.")
    } finally {
      setBusy(false)
    }
  }

  const uploadDocument = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!documentFile) {
      setError("Choose a PDF, DOCX, or plain-text file.")
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      await createKnowledgeDocument(documentTitle, documentCategory, documentFile)
      setDocumentTitle("")
      setDocumentFile(null)
      setPageNumber(1)
      setNotice("Document uploaded as a knowledge source. Submit it for review before it is used.")
      await loadSources(1)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not upload the document.")
    } finally {
      setBusy(false)
    }
  }

  const runSourceAction = async (
    source: KnowledgeSource,
    action: "submit" | "approve" | "reject" | "archive",
  ) => {
    if (action === "archive" && !window.confirm(`Archive “${source.title}”?`)) return
    setBusySourceId(source.id)
    setError(null)
    setNotice(null)
    try {
      if (action === "submit") await submitKnowledgeSource(source.id)
      if (action === "approve") await approveKnowledgeSource(source.id)
      if (action === "reject") await rejectKnowledgeSource(source.id)
      if (action === "archive") await archiveKnowledgeSource(source.id)
      const actionLabel = {
        submit: "submitted for review",
        approve: "approved",
        reject: "rejected",
        archive: "archived",
      }[action]
      setNotice(action === "approve"
        ? "Knowledge source approved. This does not send an email."
        : `Knowledge source ${actionLabel}.`)
      await loadSources(pageNumber)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update the knowledge source.")
    } finally {
      setBusySourceId(null)
    }
  }

  if (API_MODE === "mock") {
    return (
      <section className="space-y-2">
        <h1 className="text-display font-semibold text-foreground">Knowledge Base</h1>
        <p className="text-body text-ink-soft">
          Knowledge Base is not simulated locally. Configure the backend API to manage tenant knowledge sources.
        </p>
      </section>
    )
  }

  return (
    <section className="space-y-6">
      <header>
        <h1 className="text-display font-semibold tracking-[-0.03em] text-foreground">Knowledge Base</h1>
        <p className="mt-1 text-body text-ink-soft">
          Add approved information used by AI workflows. Approval here does not send email.
        </p>
      </header>

      {error && <p className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-caption text-destructive" role="alert">{error}</p>}
      {notice && <p className="rounded-lg border border-primary/20 bg-primary/5 p-3 text-caption text-foreground" role="status">{notice}</p>}

      <div className="grid gap-4 xl:grid-cols-2">
        <form onSubmit={createFaq} className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h2 className="text-heading font-semibold text-foreground">Add an FAQ</h2>
          <Input aria-label="FAQ title" placeholder="Title" value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={200} />
          <select aria-label="FAQ category" className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-body" value={category} onChange={(event) => setCategory(event.target.value as KnowledgeCategory)}>
            {categories.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <Input aria-label="Question" placeholder="Question" value={question} onChange={(event) => setQuestion(event.target.value)} required maxLength={2000} />
          <textarea aria-label="Answer" className="min-h-24 w-full rounded-lg border border-input bg-background px-2.5 py-2 text-body" placeholder="Answer" value={answer} onChange={(event) => setAnswer(event.target.value)} required maxLength={500000} />
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save FAQ"}</Button>
        </form>

        <form onSubmit={uploadDocument} className="space-y-3 rounded-xl border border-border bg-card p-4">
          <h2 className="text-heading font-semibold text-foreground">Upload a document</h2>
          <Input aria-label="Document title" placeholder="Title" value={documentTitle} onChange={(event) => setDocumentTitle(event.target.value)} required maxLength={200} />
          <select aria-label="Document category" className="h-9 w-full rounded-lg border border-input bg-background px-2.5 text-body" value={documentCategory} onChange={(event) => setDocumentCategory(event.target.value as KnowledgeCategory)}>
            {categories.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <Input aria-label="Document file" type="file" accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" onChange={(event) => setDocumentFile(event.target.files?.[0] ?? null)} required />
          <Button type="submit" disabled={busy}>{busy ? "Uploading…" : "Upload document"}</Button>
        </form>
      </div>

      <div className="rounded-xl border border-border bg-card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4">
          <div>
            <h2 className="text-heading font-semibold text-foreground">Sources</h2>
            <p className="text-caption text-ink-soft">{page?.pagination.total ?? 0} tenant-scoped sources</p>
          </div>
          <Button variant="outline" onClick={() => void loadSources(pageNumber)} disabled={loading}>
            {loading ? "Loading…" : "Refresh"}
          </Button>
        </div>
        {loading && !page ? (
          <p className="p-4 text-caption text-ink-soft" role="status">Loading knowledge sources…</p>
        ) : page?.sources.length ? (
          <ul className="divide-y divide-border">
            {page.sources.map((source) => (
              <li key={source.id} className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-caption font-medium text-foreground">{source.title}</p>
                  <p className="mt-1 text-meta text-ink-soft">
                    {categoryLabel(source.category)} · {source.sourceType.toUpperCase()} · v{source.currentVersion} · {source.approvalStatus}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(source.approvalStatus === "draft" || source.approvalStatus === "rejected") && (
                    <Button size="sm" variant="outline" disabled={busySourceId === source.id} onClick={() => void runSourceAction(source, "submit")}>Submit for review</Button>
                  )}
                  {source.approvalStatus === "pending" && (
                    <>
                      <Button size="sm" disabled={busySourceId === source.id} onClick={() => void runSourceAction(source, "approve")}>Approve</Button>
                      <Button size="sm" variant="outline" disabled={busySourceId === source.id} onClick={() => void runSourceAction(source, "reject")}>Reject</Button>
                    </>
                  )}
                  <Button size="sm" variant="destructive" disabled={busySourceId === source.id} onClick={() => void runSourceAction(source, "archive")}>Archive</Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-4 text-caption text-ink-soft">{error ? "Sources could not be loaded." : "No knowledge sources yet."}</p>
        )}
        {page && page.pagination.totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-border p-4">
            <Button variant="outline" disabled={pageNumber <= 1 || loading} onClick={() => { setLoading(true); setPageNumber((current) => current - 1) }}>Previous</Button>
            <span className="text-meta text-ink-soft">Page {pageNumber} of {page.pagination.totalPages}</span>
            <Button variant="outline" disabled={pageNumber >= page.pagination.totalPages || loading} onClick={() => { setLoading(true); setPageNumber((current) => current + 1) }}>Next</Button>
          </div>
        )}
      </div>
    </section>
  )
}
