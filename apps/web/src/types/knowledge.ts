export type KnowledgeCategory =
  | "company_intro"
  | "pricing_policy"
  | "booking_link"
  | "tone_guidelines"
  | "other"

export type KnowledgeSourceType = "manual" | "faq" | "pdf" | "docx" | "txt" | "website"
export type KnowledgeApprovalStatus = "draft" | "pending" | "approved" | "rejected"

export interface KnowledgeSource {
  id: string
  title: string
  category: KnowledgeCategory
  sourceType: KnowledgeSourceType
  sourceUrl: string | null
  currentVersion: number
  approvalStatus: KnowledgeApprovalStatus
  approved: boolean
  createdAt: string
  updatedAt: string
}

export interface KnowledgeSourcesPage {
  sources: KnowledgeSource[]
  pagination: {
    page: number
    limit: number
    total: number
    totalPages: number
  }
}
