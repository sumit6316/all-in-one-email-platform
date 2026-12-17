-- Prisma does not express these PostgreSQL-specific indexes and constraints.
CREATE UNIQUE INDEX "Lead_active_tenant_emailNormalized_uidx"
  ON "Lead" ("tenantId", "emailNormalized") WHERE "deletedAt" IS NULL;

CREATE UNIQUE INDEX "SuppressionEntry_active_tenant_email_type_uidx"
  ON "SuppressionEntry" ("tenantId", "emailNormalized", "type") WHERE "active" = true;

CREATE UNIQUE INDEX "HumanTakeover_one_active_per_conversation_uidx"
  ON "HumanTakeover" ("tenantId", "conversationId") WHERE "status" = 'active';

CREATE UNIQUE INDEX "Role_system_name_uidx"
  ON "Role" ("name") WHERE "tenantId" IS NULL AND "systemRole" = true;

CREATE UNIQUE INDEX "OutboundMessage_provider_message_account_uidx"
  ON "OutboundMessage" ("tenantId", "emailAccountId", "providerMessageId")
  WHERE "providerMessageId" IS NOT NULL;

CREATE UNIQUE INDEX "OutboundMessage_provider_submission_account_uidx"
  ON "OutboundMessage" ("tenantId", "emailAccountId", "providerSubmissionId")
  WHERE "providerSubmissionId" IS NOT NULL;

ALTER TABLE "Role" ADD CONSTRAINT "Role_system_scope_check"
  CHECK (("systemRole" AND "tenantId" IS NULL) OR (NOT "systemRole" AND "tenantId" IS NOT NULL));

ALTER TABLE "IntentRule" ADD CONSTRAINT "IntentRule_escalation_check"
  CHECK ("intent" NOT IN ('angry_legal', 'unknown')
    OR ("mode" = 'human_escalation_required' AND "locked"));

ALTER TABLE "KnowledgeBaseEntry" ADD CONSTRAINT "KnowledgeBaseEntry_approval_check"
  CHECK (("approved" AND "approvedAt" IS NOT NULL AND "approvedByMembershipId" IS NOT NULL)
    OR (NOT "approved" AND "approvedAt" IS NULL AND "approvedByMembershipId" IS NULL));

ALTER TABLE "KnowledgeBaseRevision" ADD CONSTRAINT "KnowledgeBaseRevision_version_check"
  CHECK ("version" > 0);
ALTER TABLE "KnowledgeBaseRevision" ADD CONSTRAINT "KnowledgeBaseRevision_approval_check"
  CHECK (("approvalStatus" = 'approved' AND "approvedAt" IS NOT NULL AND "approvedByMembershipId" IS NOT NULL)
    OR ("approvalStatus" <> 'approved' AND "approvedAt" IS NULL AND "approvedByMembershipId" IS NULL));
ALTER TABLE "KnowledgeBaseChunk" ADD CONSTRAINT "KnowledgeBaseChunk_ordinal_check"
  CHECK ("ordinal" >= 0);

ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_hash_check"
  CHECK ("approvedDraftHash" IS NULL OR "approvedDraftHash"::text ~ '^[0-9a-f]{64}$');
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_approved_hash_check"
  CHECK ("status" <> 'approved' OR "approvedDraftHash" IS NOT NULL);

CREATE FUNCTION prevent_draft_version_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'DraftVersion rows are immutable';
END;
$$;

CREATE TRIGGER draft_version_immutable
  BEFORE UPDATE OR DELETE ON "DraftVersion"
  FOR EACH ROW EXECUTE FUNCTION prevent_draft_version_mutation();

CREATE INDEX "KnowledgeBaseChunk_embedding_hnsw_idx"
  ON "KnowledgeBaseChunk" USING hnsw ("embedding" vector_cosine_ops);
CREATE INDEX "KnowledgeBaseChunk_content_fts_idx"
  ON "KnowledgeBaseChunk" USING gin (to_tsvector('english', "content"));
