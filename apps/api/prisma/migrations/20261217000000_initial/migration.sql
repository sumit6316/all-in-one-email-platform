-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- Required by KnowledgeBaseChunk.embedding.
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('active', 'suspended', 'deleted');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('active', 'disabled', 'deleted');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('active', 'invited', 'disabled');

-- CreateEnum
CREATE TYPE "SystemControlState" AS ENUM ('running', 'paused', 'error');

-- CreateEnum
CREATE TYPE "LeadStatus" AS ENUM ('new', 'contacted', 'replied', 'interested', 'unsubscribed', 'bounced');

-- CreateEnum
CREATE TYPE "LeadImportSourceType" AS ENUM ('csv', 'json', 'api');

-- CreateEnum
CREATE TYPE "LeadImportStatus" AS ENUM ('processing', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "LeadImportRowStatus" AS ENUM ('imported', 'skipped', 'invalid');

-- CreateEnum
CREATE TYPE "EmailProvider" AS ENUM ('gmail', 'outlook', 'smtp', 'other');

-- CreateEnum
CREATE TYPE "EmailAccountStatus" AS ENUM ('connected', 'disconnected', 'error', 'disabled');

-- CreateEnum
CREATE TYPE "GoogleAccountType" AS ENUM ('consumer', 'workspace', 'unknown');

-- CreateEnum
CREATE TYPE "ProviderWebhookProcessingStatus" AS ENUM ('received', 'processing', 'accepted', 'rejected', 'retry_pending', 'failed', 'dead_lettered');

-- CreateEnum
CREATE TYPE "ConversationStatus" AS ENUM ('open', 'closed', 'needs_review');

-- CreateEnum
CREATE TYPE "ConversationReviewStatus" AS ENUM ('needs_review', 'approved', 'dismissed', 'taken_over');

-- CreateEnum
CREATE TYPE "IntentCategory" AS ENUM ('interested', 'meeting_request', 'pricing_question', 'faq', 'objection', 'not_now', 'unsubscribe', 'bounce', 'wrong_person', 'neutral', 'angry_legal', 'unknown');

-- CreateEnum
CREATE TYPE "ConversationUrgency" AS ENUM ('low', 'normal', 'high', 'urgent');

-- CreateEnum
CREATE TYPE "EmailMessageDirection" AS ENUM ('inbound', 'outbound');

-- CreateEnum
CREATE TYPE "EmailMessageStatus" AS ENUM ('draft', 'received', 'sent', 'blocked', 'failed');

-- CreateEnum
CREATE TYPE "DraftSource" AS ENUM ('ai', 'human_edit', 'template');

-- CreateEnum
CREATE TYPE "OutboundMessageStatus" AS ENUM ('draft', 'pending_approval', 'approved', 'blocked', 'sending', 'submission_unknown', 'retry_pending', 'provider_submitted', 'delivered', 'failed', 'cancelled');

-- CreateEnum
CREATE TYPE "ApprovalRequestStatus" AS ENUM ('pending', 'approved', 'rejected', 'cancelled', 'expired');

-- CreateEnum
CREATE TYPE "ApprovalAction" AS ENUM ('approve', 'edit', 'dismiss');

-- CreateEnum
CREATE TYPE "AlertStatus" AS ENUM ('pending', 'approved', 'dismissed', 'taken_over');

-- CreateEnum
CREATE TYPE "HumanTakeoverStatus" AS ENUM ('active', 'ended');

-- CreateEnum
CREATE TYPE "SuppressionType" AS ENUM ('unsubscribe', 'bounce', 'complaint', 'manual', 'legal_hold');

-- CreateEnum
CREATE TYPE "SuppressionCheckResult" AS ENUM ('allowed', 'blocked');

-- CreateEnum
CREATE TYPE "IntentAutonomyMode" AS ENUM ('human_approval', 'autopilot', 'human_escalation_required');

-- CreateEnum
CREATE TYPE "KnowledgeBaseCategory" AS ENUM ('company_intro', 'pricing_policy', 'booking_link', 'tone_guidelines', 'other');

-- CreateEnum
CREATE TYPE "KnowledgeSourceType" AS ENUM ('manual', 'faq', 'pdf', 'docx', 'txt', 'website');

-- CreateEnum
CREATE TYPE "KnowledgeApprovalStatus" AS ENUM ('draft', 'pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "AiExecutionStatus" AS ENUM ('queued', 'running', 'succeeded', 'failed', 'blocked', 'cancelled');

-- CreateEnum
CREATE TYPE "PipelineEventStatus" AS ENUM ('pending', 'running', 'success', 'warning', 'error', 'blocked');

-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('scheduled', 'queued', 'processing', 'awaiting_approval', 'sending', 'sent', 'cancelled', 'failed', 'suppressed', 'retry_pending', 'submission_unknown');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('user', 'system', 'provider', 'api', 'worker');

-- CreateEnum
CREATE TYPE "AuditOutcome" AS ENUM ('Sent', 'Held_for_approval', 'Blocked', 'Taken_Over', 'Dismissed', 'Updated', 'Failed', 'Cancelled');

-- CreateEnum
CREATE TYPE "AuditSource" AS ENUM ('mock', 'backend', 'user', 'provider', 'worker');

-- CreateEnum
CREATE TYPE "AutomationRuleStatus" AS ENUM ('draft', 'active', 'disabled');

-- CreateEnum
CREATE TYPE "AutomationTriggerType" AS ENUM ('inbound_message_received', 'ai_intelligence_completed');

-- CreateEnum
CREATE TYPE "AutomationEventOutboxStatus" AS ENUM ('pending', 'processing', 'completed', 'failed');

-- CreateEnum
CREATE TYPE "AutomationRuleExecutionStatus" AS ENUM ('succeeded', 'skipped', 'blocked', 'failed');

-- CreateTable
CREATE TABLE "Tenant" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "status" "TenantStatus" NOT NULL,
    "defaultTimeZone" VARCHAR(100) NOT NULL DEFAULT 'UTC',
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Tenant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" UUID NOT NULL,
    "emailNormalized" VARCHAR(320) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "passwordHash" VARCHAR(60),
    "status" "UserStatus" NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Role" (
    "id" UUID NOT NULL,
    "tenantId" UUID,
    "name" VARCHAR(100) NOT NULL,
    "systemRole" BOOLEAN NOT NULL DEFAULT false,
    "permissions" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    "status" "MembershipStatus" NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RefreshSession" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "tokenHash" CHAR(64) NOT NULL,
    "csrfTokenHash" CHAR(64) NOT NULL,
    "familyId" UUID NOT NULL,
    "activeTenantId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "revokedAt" TIMESTAMPTZ,
    "replacedBySessionId" UUID,

    CONSTRAINT "RefreshSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemControl" (
    "tenantId" UUID NOT NULL,
    "state" "SystemControlState" NOT NULL,
    "sendingPaused" BOOLEAN NOT NULL DEFAULT false,
    "pauseReason" TEXT,
    "updatedByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "SystemControl_pkey" PRIMARY KEY ("tenantId")
);

-- CreateTable
CREATE TABLE "Lead" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "emailNormalized" VARCHAR(320) NOT NULL,
    "company" VARCHAR(200) NOT NULL,
    "role" VARCHAR(150),
    "status" "LeadStatus" NOT NULL,
    "source" VARCHAR(100),
    "lastActivityAt" TIMESTAMPTZ NOT NULL,
    "deletedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Lead_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadImport" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "importedByUserId" UUID,
    "sourceName" VARCHAR(255),
    "sourceType" "LeadImportSourceType" NOT NULL,
    "status" "LeadImportStatus" NOT NULL,
    "totalRows" INTEGER NOT NULL,
    "importedRows" INTEGER NOT NULL DEFAULT 0,
    "skippedRows" INTEGER NOT NULL DEFAULT 0,
    "invalidRows" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,
    "completedAt" TIMESTAMPTZ,

    CONSTRAINT "LeadImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadImportRow" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "leadImportId" UUID NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "rawEmail" VARCHAR(320),
    "normalizedEmail" VARCHAR(320),
    "status" "LeadImportRowStatus" NOT NULL,
    "reason" VARCHAR(500),
    "leadId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadImportRow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailAccount" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "provider" "EmailProvider" NOT NULL,
    "emailNormalized" VARCHAR(320) NOT NULL,
    "displayName" VARCHAR(200),
    "externalAccountId" VARCHAR(255),
    "secretRef" VARCHAR(500),
    "googleAccountType" "GoogleAccountType" NOT NULL DEFAULT 'unknown',
    "oauthCredentialsCiphertext" TEXT,
    "oauthCredentialKeyVersion" VARCHAR(64),
    "oauthTokenExpiresAt" TIMESTAMPTZ,
    "oauthRefreshLeaseId" UUID,
    "oauthRefreshLeaseUntil" TIMESTAMPTZ,
    "status" "EmailAccountStatus" NOT NULL,
    "syncCursor" TEXT,
    "lastSyncedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "EmailAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OAuthState" (
    "id" UUID NOT NULL,
    "stateHash" CHAR(64) NOT NULL,
    "tenantId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "nonceHash" CHAR(64) NOT NULL,
    "codeVerifierCiphertext" TEXT NOT NULL,
    "encryptionKeyVersion" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ NOT NULL,
    "consumedAt" TIMESTAMPTZ,

    CONSTRAINT "OAuthState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderWebhookReceipt" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "emailAccountId" UUID,
    "provider" VARCHAR(50) NOT NULL,
    "providerEventId" VARCHAR(255) NOT NULL,
    "signatureValid" BOOLEAN,
    "receivedAt" TIMESTAMPTZ NOT NULL,
    "firstAttemptAt" TIMESTAMPTZ,
    "nextRetryAt" TIMESTAMPTZ,
    "leaseOwner" VARCHAR(100),
    "leaseUntil" TIMESTAMPTZ,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL,
    "processingStatus" "ProviderWebhookProcessingStatus" NOT NULL,
    "processedAt" TIMESTAMPTZ,
    "lastErrorCode" VARCHAR(100),
    "lastErrorAt" TIMESTAMPTZ,
    "payloadHash" CHAR(64) NOT NULL,
    "payloadRef" VARCHAR(500),

    CONSTRAINT "ProviderWebhookReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "leadId" UUID,
    "emailAccountId" UUID,
    "assignedMembershipId" UUID,
    "providerThreadId" VARCHAR(255),
    "subject" VARCHAR(998) NOT NULL,
    "status" "ConversationStatus" NOT NULL,
    "reviewStatus" "ConversationReviewStatus" NOT NULL,
    "intent" "IntentCategory" NOT NULL,
    "intentConfidence" DECIMAL(5,4),
    "urgency" "ConversationUrgency" NOT NULL,
    "reason" TEXT,
    "summary" TEXT,
    "suggestedReply" TEXT,
    "humanTakeover" BOOLEAN NOT NULL DEFAULT false,
    "lastInboundAt" TIMESTAMPTZ,
    "closedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailMessage" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "emailAccountId" UUID,
    "direction" "EmailMessageDirection" NOT NULL,
    "fromEmailNormalized" VARCHAR(320) NOT NULL,
    "toEmailNormalized" VARCHAR(320) NOT NULL,
    "subject" VARCHAR(998) NOT NULL,
    "bodyText" TEXT,
    "bodyHtmlRef" VARCHAR(500),
    "status" "EmailMessageStatus" NOT NULL,
    "providerMessageId" VARCHAR(255),
    "providerThreadId" VARCHAR(255),
    "providerEventId" VARCHAR(255),
    "untrustedContent" BOOLEAN NOT NULL DEFAULT true,
    "sentAt" TIMESTAMPTZ,
    "receivedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "EmailMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DraftVersion" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "sourceMessageId" UUID,
    "versionNumber" INTEGER NOT NULL,
    "bodyText" TEXT NOT NULL,
    "bodyHtmlRef" VARCHAR(500),
    "subject" VARCHAR(998) NOT NULL,
    "draftHash" CHAR(64) NOT NULL,
    "source" "DraftSource" NOT NULL,
    "createdByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DraftVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OutboundMessage" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "emailMessageId" UUID NOT NULL,
    "draftVersionId" UUID NOT NULL,
    "emailAccountId" UUID NOT NULL,
    "recipientEmailNormalized" VARCHAR(320) NOT NULL,
    "status" "OutboundMessageStatus" NOT NULL,
    "providerMessageId" VARCHAR(255),
    "providerSubmissionId" VARCHAR(255),
    "idempotencyKey" VARCHAR(255) NOT NULL,
    "submittedAt" TIMESTAMPTZ,
    "deliveredAt" TIMESTAMPTZ,
    "lastProviderResponseCode" VARCHAR(100),
    "submissionUnknownAt" TIMESTAMPTZ,
    "retryPendingAt" TIMESTAMPTZ,
    "nextRetryAt" TIMESTAMPTZ,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "blockedReason" VARCHAR(100),
    "cancelledAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "OutboundMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApprovalRequest" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "outboundMessageId" UUID NOT NULL,
    "draftVersionId" UUID NOT NULL,
    "status" "ApprovalRequestStatus" NOT NULL,
    "action" "ApprovalAction",
    "approvedDraftHash" CHAR(64),
    "requestedByMembershipId" UUID,
    "decidedByMembershipId" UUID,
    "decidedAt" TIMESTAMPTZ,
    "expiresAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "ApprovalRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Alert" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "leadId" UUID,
    "status" "AlertStatus" NOT NULL,
    "intent" "IntentCategory" NOT NULL,
    "confidence" DECIMAL(5,4),
    "urgency" "ConversationUrgency" NOT NULL,
    "reason" TEXT NOT NULL,
    "preview" VARCHAR(500),
    "draft" TEXT,
    "receivedAt" TIMESTAMPTZ NOT NULL,
    "resolvedAt" TIMESTAMPTZ,
    "resolvedByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "Alert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HumanTakeover" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "ownerMembershipId" UUID,
    "status" "HumanTakeoverStatus" NOT NULL,
    "startedAt" TIMESTAMPTZ NOT NULL,
    "endedAt" TIMESTAMPTZ,
    "reason" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "HumanTakeover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuppressionEntry" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "leadId" UUID,
    "emailNormalized" VARCHAR(320) NOT NULL,
    "type" "SuppressionType" NOT NULL,
    "reason" TEXT,
    "source" VARCHAR(100),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdByMembershipId" UUID,
    "expiresAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "SuppressionEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SuppressionCheck" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "outboundMessageId" UUID NOT NULL,
    "emailNormalized" VARCHAR(320) NOT NULL,
    "result" "SuppressionCheckResult" NOT NULL,
    "matchedSuppressionEntryId" UUID,
    "checkedAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuppressionCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntentRule" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "intent" "IntentCategory" NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "description" TEXT NOT NULL,
    "mode" "IntentAutonomyMode" NOT NULL,
    "locked" BOOLEAN NOT NULL,
    "reason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "IntentRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeBaseEntry" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "category" "KnowledgeBaseCategory" NOT NULL,
    "content" TEXT NOT NULL,
    "currentVersion" INTEGER NOT NULL DEFAULT 1,
    "approved" BOOLEAN NOT NULL,
    "approvedByMembershipId" UUID,
    "approvedAt" TIMESTAMPTZ,
    "updatedByMembershipId" UUID,
    "deletedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "KnowledgeBaseEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeBaseRevision" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "entryId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "category" "KnowledgeBaseCategory" NOT NULL,
    "content" TEXT NOT NULL,
    "sourceType" "KnowledgeSourceType" NOT NULL,
    "sourceUrl" VARCHAR(2048),
    "sourceChecksum" CHAR(64),
    "embeddingModel" VARCHAR(200),
    "approvalStatus" "KnowledgeApprovalStatus" NOT NULL DEFAULT 'draft',
    "approvedByMembershipId" UUID,
    "approvedAt" TIMESTAMPTZ,
    "createdByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeBaseRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeBaseChunk" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "revisionId" UUID NOT NULL,
    "ordinal" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "sourceLocator" VARCHAR(255),
    "embedding" vector(1536),
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeBaseChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiExecution" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "conversationId" UUID,
    "leadId" UUID,
    "emailMessageId" UUID,
    "correlationId" UUID NOT NULL,
    "model" VARCHAR(100) NOT NULL,
    "status" "AiExecutionStatus" NOT NULL,
    "inputRef" VARCHAR(500),
    "outputRef" VARCHAR(500),
    "hash" CHAR(64),
    "startedAt" TIMESTAMPTZ NOT NULL,
    "completedAt" TIMESTAMPTZ,
    "safeErrorCode" VARCHAR(100),
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiExecution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PipelineEvent" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "aiExecutionId" UUID NOT NULL,
    "conversationId" UUID,
    "leadId" UUID,
    "step" VARCHAR(100) NOT NULL,
    "label" VARCHAR(200) NOT NULL,
    "status" "PipelineEventStatus" NOT NULL,
    "safeMessage" TEXT,
    "metadata" JSONB,
    "occurredAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "PipelineEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowUpSequence" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "createdByMembershipId" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 1,
    "maxFollowUps" INTEGER NOT NULL,
    "steps" JSONB NOT NULL,
    "conditions" JSONB,
    "businessHours" JSONB,
    "timeZoneOverride" VARCHAR(100),
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "FollowUpSequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FollowUp" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "leadId" UUID NOT NULL,
    "emailAccountId" UUID NOT NULL,
    "outboundMessageId" UUID,
    "sourceOutboundMessageId" UUID,
    "sequenceId" UUID,
    "sequenceVersion" INTEGER,
    "sequenceStep" INTEGER,
    "draftVersionId" UUID,
    "status" "FollowUpStatus" NOT NULL,
    "scheduledFor" TIMESTAMPTZ NOT NULL,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "leaseOwner" VARCHAR(100),
    "leaseUntil" TIMESTAMPTZ,
    "lastErrorCode" VARCHAR(100),
    "cancellationReason" VARCHAR(100),
    "cancelledAt" TIMESTAMPTZ,
    "queuedAt" TIMESTAMPTZ,
    "sentAt" TIMESTAMPTZ,
    "idempotencyKey" VARCHAR(255) NOT NULL,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "FollowUp_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorMembershipId" UUID,
    "actorExternalId" VARCHAR(255),
    "leadId" UUID,
    "conversationId" UUID,
    "outboundMessageId" UUID,
    "draftVersionId" UUID,
    "event" VARCHAR(150) NOT NULL,
    "classification" VARCHAR(100),
    "confidence" DECIMAL(5,4),
    "ruleApplied" VARCHAR(150),
    "outcome" "AuditOutcome" NOT NULL,
    "source" "AuditSource" NOT NULL,
    "details" TEXT,
    "beforeMetadata" JSONB,
    "afterMetadata" JSONB,
    "ipAddress" INET,
    "userAgent" TEXT,
    "correlationId" UUID,
    "timestamp" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRule" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "status" "AutomationRuleStatus" NOT NULL DEFAULT 'draft',
    "triggerType" VARCHAR(100) NOT NULL,
    "conditions" JSONB NOT NULL,
    "actions" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdByMembershipId" UUID,
    "updatedByMembershipId" UUID,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "AutomationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationEventOutbox" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "triggerType" "AutomationTriggerType" NOT NULL,
    "sourceEventId" UUID NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "AutomationEventOutboxStatus" NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMPTZ,
    "lockedBy" VARCHAR(100),
    "completedAt" TIMESTAMPTZ,
    "safeErrorCode" VARCHAR(100),
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "AutomationEventOutbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRuleExecution" (
    "id" UUID NOT NULL,
    "tenantId" UUID NOT NULL,
    "automationRuleId" UUID NOT NULL,
    "outboxEventId" UUID NOT NULL,
    "ruleVersion" INTEGER NOT NULL,
    "status" "AutomationRuleExecutionStatus" NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "safeErrorCode" VARCHAR(100),
    "resultMetadata" JSONB,
    "startedAt" TIMESTAMPTZ,
    "completedAt" TIMESTAMPTZ,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "AutomationRuleExecution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Tenant_slug_key" ON "Tenant"("slug");

-- CreateIndex
CREATE INDEX "Tenant_status_createdAt_idx" ON "Tenant"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "User_emailNormalized_key" ON "User"("emailNormalized");

-- CreateIndex
CREATE INDEX "Role_tenantId_idx" ON "Role"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "Role_tenantId_id_key" ON "Role"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Role_tenantId_name_key" ON "Role"("tenantId", "name");

-- CreateIndex
CREATE INDEX "Membership_tenantId_roleId_idx" ON "Membership"("tenantId", "roleId");

-- CreateIndex
CREATE INDEX "Membership_tenantId_status_idx" ON "Membership"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_tenantId_userId_key" ON "Membership"("tenantId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_tenantId_id_key" ON "Membership"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshSession_tokenHash_key" ON "RefreshSession"("tokenHash");

-- CreateIndex
CREATE UNIQUE INDEX "RefreshSession_replacedBySessionId_key" ON "RefreshSession"("replacedBySessionId");

-- CreateIndex
CREATE INDEX "RefreshSession_userId_revokedAt_expiresAt_idx" ON "RefreshSession"("userId", "revokedAt", "expiresAt");

-- CreateIndex
CREATE INDEX "RefreshSession_familyId_revokedAt_idx" ON "RefreshSession"("familyId", "revokedAt");

-- CreateIndex
CREATE INDEX "RefreshSession_activeTenantId_idx" ON "RefreshSession"("activeTenantId");

-- CreateIndex
CREATE INDEX "Lead_tenantId_status_lastActivityAt_idx" ON "Lead"("tenantId", "status", "lastActivityAt");

-- CreateIndex
CREATE INDEX "Lead_tenantId_company_idx" ON "Lead"("tenantId", "company");

-- CreateIndex
CREATE INDEX "Lead_tenantId_deletedAt_idx" ON "Lead"("tenantId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_tenantId_id_key" ON "Lead"("tenantId", "id");

-- CreateIndex
CREATE INDEX "LeadImport_tenantId_createdAt_idx" ON "LeadImport"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "LeadImport_tenantId_status_idx" ON "LeadImport"("tenantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "LeadImport_tenantId_id_key" ON "LeadImport"("tenantId", "id");

-- CreateIndex
CREATE INDEX "LeadImportRow_tenantId_leadImportId_idx" ON "LeadImportRow"("tenantId", "leadImportId");

-- CreateIndex
CREATE INDEX "LeadImportRow_tenantId_normalizedEmail_idx" ON "LeadImportRow"("tenantId", "normalizedEmail");

-- CreateIndex
CREATE UNIQUE INDEX "LeadImportRow_leadImportId_rowNumber_key" ON "LeadImportRow"("leadImportId", "rowNumber");

-- CreateIndex
CREATE INDEX "EmailAccount_tenantId_status_idx" ON "EmailAccount"("tenantId", "status");

-- CreateIndex
CREATE INDEX "EmailAccount_tenantId_provider_externalAccountId_idx" ON "EmailAccount"("tenantId", "provider", "externalAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "EmailAccount_tenantId_id_key" ON "EmailAccount"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "EmailAccount_tenantId_provider_emailNormalized_key" ON "EmailAccount"("tenantId", "provider", "emailNormalized");

-- CreateIndex
CREATE UNIQUE INDEX "OAuthState_stateHash_key" ON "OAuthState"("stateHash");

-- CreateIndex
CREATE INDEX "OAuthState_tenantId_expiresAt_idx" ON "OAuthState"("tenantId", "expiresAt");

-- CreateIndex
CREATE INDEX "OAuthState_sessionId_expiresAt_idx" ON "OAuthState"("sessionId", "expiresAt");

-- CreateIndex
CREATE INDEX "ProviderWebhookReceipt_tenantId_processingStatus_nextRetryA_idx" ON "ProviderWebhookReceipt"("tenantId", "processingStatus", "nextRetryAt");

-- CreateIndex
CREATE INDEX "ProviderWebhookReceipt_tenantId_leaseUntil_idx" ON "ProviderWebhookReceipt"("tenantId", "leaseUntil");

-- CreateIndex
CREATE INDEX "ProviderWebhookReceipt_tenantId_receivedAt_idx" ON "ProviderWebhookReceipt"("tenantId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderWebhookReceipt_tenantId_id_key" ON "ProviderWebhookReceipt"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderWebhookReceipt_tenantId_provider_providerEventId_key" ON "ProviderWebhookReceipt"("tenantId", "provider", "providerEventId");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_assignedMembershipId_updatedAt_idx" ON "Conversation"("tenantId", "assignedMembershipId", "updatedAt");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_status_updatedAt_idx" ON "Conversation"("tenantId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_reviewStatus_updatedAt_idx" ON "Conversation"("tenantId", "reviewStatus", "updatedAt");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_humanTakeover_updatedAt_idx" ON "Conversation"("tenantId", "humanTakeover", "updatedAt");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_leadId_updatedAt_idx" ON "Conversation"("tenantId", "leadId", "updatedAt");

-- CreateIndex
CREATE INDEX "Conversation_tenantId_intent_urgency_updatedAt_idx" ON "Conversation"("tenantId", "intent", "urgency", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_tenantId_id_key" ON "Conversation"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_tenantId_emailAccountId_providerThreadId_key" ON "Conversation"("tenantId", "emailAccountId", "providerThreadId");

-- CreateIndex
CREATE INDEX "EmailMessage_tenantId_conversationId_createdAt_idx" ON "EmailMessage"("tenantId", "conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "EmailMessage_tenantId_providerMessageId_idx" ON "EmailMessage"("tenantId", "providerMessageId");

-- CreateIndex
CREATE INDEX "EmailMessage_tenantId_providerEventId_idx" ON "EmailMessage"("tenantId", "providerEventId");

-- CreateIndex
CREATE INDEX "EmailMessage_tenantId_direction_status_createdAt_idx" ON "EmailMessage"("tenantId", "direction", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmailMessage_tenantId_id_key" ON "EmailMessage"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "EmailMessage_account_providerMessageId_key" ON "EmailMessage"("tenantId", "emailAccountId", "providerMessageId");

-- CreateIndex
CREATE INDEX "DraftVersion_tenantId_conversationId_createdAt_idx" ON "DraftVersion"("tenantId", "conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "DraftVersion_tenantId_sourceMessageId_createdAt_idx" ON "DraftVersion"("tenantId", "sourceMessageId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DraftVersion_tenantId_id_key" ON "DraftVersion"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DraftVersion_tenantId_conversationId_versionNumber_key" ON "DraftVersion"("tenantId", "conversationId", "versionNumber");

-- CreateIndex
CREATE UNIQUE INDEX "DraftVersion_tenantId_conversationId_sourceMessageId_draftH_key" ON "DraftVersion"("tenantId", "conversationId", "sourceMessageId", "draftHash");

-- CreateIndex
CREATE INDEX "OutboundMessage_tenantId_status_createdAt_idx" ON "OutboundMessage"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "OutboundMessage_tenantId_conversationId_status_idx" ON "OutboundMessage"("tenantId", "conversationId", "status");

-- CreateIndex
CREATE INDEX "OutboundMessage_tenantId_emailAccountId_status_idx" ON "OutboundMessage"("tenantId", "emailAccountId", "status");

-- CreateIndex
CREATE INDEX "OutboundMessage_tenantId_status_nextRetryAt_idx" ON "OutboundMessage"("tenantId", "status", "nextRetryAt");

-- CreateIndex
CREATE INDEX "OutboundMessage_tenantId_recipientEmailNormalized_status_idx" ON "OutboundMessage"("tenantId", "recipientEmailNormalized", "status");

-- CreateIndex
CREATE INDEX "OutboundMessage_tenantId_providerMessageId_idx" ON "OutboundMessage"("tenantId", "providerMessageId");

-- CreateIndex
CREATE INDEX "OutboundMessage_tenantId_providerSubmissionId_idx" ON "OutboundMessage"("tenantId", "providerSubmissionId");

-- CreateIndex
CREATE UNIQUE INDEX "OutboundMessage_tenantId_id_key" ON "OutboundMessage"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "OutboundMessage_tenantId_id_draftVersionId_key" ON "OutboundMessage"("tenantId", "id", "draftVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "OutboundMessage_tenantId_draftVersionId_key" ON "OutboundMessage"("tenantId", "draftVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "OutboundMessage_tenantId_idempotencyKey_key" ON "OutboundMessage"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ApprovalRequest_tenantId_status_createdAt_idx" ON "ApprovalRequest"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ApprovalRequest_tenantId_conversationId_createdAt_idx" ON "ApprovalRequest"("tenantId", "conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "ApprovalRequest_tenantId_status_conversationId_createdAt_idx" ON "ApprovalRequest"("tenantId", "status", "conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalRequest_tenantId_id_key" ON "ApprovalRequest"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalRequest_tenantId_outboundMessageId_draftVersionId_key" ON "ApprovalRequest"("tenantId", "outboundMessageId", "draftVersionId");

-- CreateIndex
CREATE UNIQUE INDEX "ApprovalRequest_tenantId_draftVersionId_key" ON "ApprovalRequest"("tenantId", "draftVersionId");

-- CreateIndex
CREATE INDEX "Alert_tenantId_status_urgency_receivedAt_idx" ON "Alert"("tenantId", "status", "urgency", "receivedAt");

-- CreateIndex
CREATE INDEX "Alert_tenantId_status_intent_receivedAt_idx" ON "Alert"("tenantId", "status", "intent", "receivedAt");

-- CreateIndex
CREATE INDEX "Alert_tenantId_conversationId_status_receivedAt_idx" ON "Alert"("tenantId", "conversationId", "status", "receivedAt");

-- CreateIndex
CREATE INDEX "Alert_tenantId_leadId_receivedAt_idx" ON "Alert"("tenantId", "leadId", "receivedAt");

-- CreateIndex
CREATE INDEX "Alert_tenantId_createdAt_idx" ON "Alert"("tenantId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Alert_tenantId_id_key" ON "Alert"("tenantId", "id");

-- CreateIndex
CREATE INDEX "HumanTakeover_tenantId_conversationId_status_idx" ON "HumanTakeover"("tenantId", "conversationId", "status");

-- CreateIndex
CREATE INDEX "HumanTakeover_tenantId_status_startedAt_idx" ON "HumanTakeover"("tenantId", "status", "startedAt");

-- CreateIndex
CREATE INDEX "HumanTakeover_tenantId_ownerMembershipId_status_idx" ON "HumanTakeover"("tenantId", "ownerMembershipId", "status");

-- CreateIndex
CREATE INDEX "HumanTakeover_tenantId_conversationId_startedAt_idx" ON "HumanTakeover"("tenantId", "conversationId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "HumanTakeover_tenantId_id_key" ON "HumanTakeover"("tenantId", "id");

-- CreateIndex
CREATE INDEX "SuppressionEntry_tenantId_emailNormalized_idx" ON "SuppressionEntry"("tenantId", "emailNormalized");

-- CreateIndex
CREATE INDEX "SuppressionEntry_tenantId_active_idx" ON "SuppressionEntry"("tenantId", "active");

-- CreateIndex
CREATE INDEX "SuppressionEntry_tenantId_emailNormalized_active_idx" ON "SuppressionEntry"("tenantId", "emailNormalized", "active");

-- CreateIndex
CREATE INDEX "SuppressionEntry_tenantId_leadId_active_idx" ON "SuppressionEntry"("tenantId", "leadId", "active");

-- CreateIndex
CREATE INDEX "SuppressionEntry_tenantId_expiresAt_idx" ON "SuppressionEntry"("tenantId", "expiresAt");

-- CreateIndex
CREATE INDEX "SuppressionEntry_tenantId_type_active_idx" ON "SuppressionEntry"("tenantId", "type", "active");

-- CreateIndex
CREATE UNIQUE INDEX "SuppressionEntry_tenantId_id_key" ON "SuppressionEntry"("tenantId", "id");

-- CreateIndex
CREATE INDEX "SuppressionCheck_tenantId_outboundMessageId_checkedAt_idx" ON "SuppressionCheck"("tenantId", "outboundMessageId", "checkedAt");

-- CreateIndex
CREATE INDEX "SuppressionCheck_tenantId_emailNormalized_checkedAt_idx" ON "SuppressionCheck"("tenantId", "emailNormalized", "checkedAt");

-- CreateIndex
CREATE INDEX "SuppressionCheck_tenantId_result_checkedAt_idx" ON "SuppressionCheck"("tenantId", "result", "checkedAt");

-- CreateIndex
CREATE INDEX "SuppressionCheck_tenantId_matchedSuppressionEntryId_checked_idx" ON "SuppressionCheck"("tenantId", "matchedSuppressionEntryId", "checkedAt");

-- CreateIndex
CREATE INDEX "SuppressionCheck_tenantId_checkedAt_idx" ON "SuppressionCheck"("tenantId", "checkedAt");

-- CreateIndex
CREATE UNIQUE INDEX "SuppressionCheck_tenantId_id_key" ON "SuppressionCheck"("tenantId", "id");

-- CreateIndex
CREATE INDEX "IntentRule_tenantId_locked_intent_idx" ON "IntentRule"("tenantId", "locked", "intent");

-- CreateIndex
CREATE UNIQUE INDEX "IntentRule_tenantId_id_key" ON "IntentRule"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "IntentRule_tenantId_intent_key" ON "IntentRule"("tenantId", "intent");

-- CreateIndex
CREATE INDEX "KnowledgeBaseEntry_tenantId_approved_category_idx" ON "KnowledgeBaseEntry"("tenantId", "approved", "category");

-- CreateIndex
CREATE INDEX "KnowledgeBaseEntry_tenantId_category_updatedAt_idx" ON "KnowledgeBaseEntry"("tenantId", "category", "updatedAt");

-- CreateIndex
CREATE INDEX "KnowledgeBaseEntry_tenantId_deletedAt_idx" ON "KnowledgeBaseEntry"("tenantId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeBaseEntry_tenantId_id_key" ON "KnowledgeBaseEntry"("tenantId", "id");

-- CreateIndex
CREATE INDEX "KnowledgeBaseRevision_tenantId_entryId_approvalStatus_versi_idx" ON "KnowledgeBaseRevision"("tenantId", "entryId", "approvalStatus", "version");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeBaseRevision_tenantId_id_key" ON "KnowledgeBaseRevision"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeBaseRevision_tenantId_entryId_version_key" ON "KnowledgeBaseRevision"("tenantId", "entryId", "version");

-- CreateIndex
CREATE INDEX "KnowledgeBaseChunk_tenantId_revisionId_idx" ON "KnowledgeBaseChunk"("tenantId", "revisionId");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeBaseChunk_tenantId_id_key" ON "KnowledgeBaseChunk"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeBaseChunk_tenantId_revisionId_ordinal_key" ON "KnowledgeBaseChunk"("tenantId", "revisionId", "ordinal");

-- CreateIndex
CREATE INDEX "AiExecution_tenantId_conversationId_createdAt_idx" ON "AiExecution"("tenantId", "conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "AiExecution_tenantId_leadId_createdAt_idx" ON "AiExecution"("tenantId", "leadId", "createdAt");

-- CreateIndex
CREATE INDEX "AiExecution_tenantId_emailMessageId_createdAt_idx" ON "AiExecution"("tenantId", "emailMessageId", "createdAt");

-- CreateIndex
CREATE INDEX "AiExecution_tenantId_status_createdAt_idx" ON "AiExecution"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "AiExecution_tenantId_startedAt_idx" ON "AiExecution"("tenantId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiExecution_tenantId_id_key" ON "AiExecution"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AiExecution_tenantId_correlationId_key" ON "AiExecution"("tenantId", "correlationId");

-- CreateIndex
CREATE INDEX "PipelineEvent_tenantId_aiExecutionId_occurredAt_idx" ON "PipelineEvent"("tenantId", "aiExecutionId", "occurredAt");

-- CreateIndex
CREATE INDEX "PipelineEvent_tenantId_conversationId_occurredAt_idx" ON "PipelineEvent"("tenantId", "conversationId", "occurredAt");

-- CreateIndex
CREATE INDEX "PipelineEvent_tenantId_leadId_occurredAt_idx" ON "PipelineEvent"("tenantId", "leadId", "occurredAt");

-- CreateIndex
CREATE INDEX "PipelineEvent_tenantId_occurredAt_idx" ON "PipelineEvent"("tenantId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "PipelineEvent_tenantId_id_key" ON "PipelineEvent"("tenantId", "id");

-- CreateIndex
CREATE INDEX "FollowUpSequence_tenantId_active_updatedAt_idx" ON "FollowUpSequence"("tenantId", "active", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FollowUpSequence_tenantId_id_key" ON "FollowUpSequence"("tenantId", "id");

-- CreateIndex
CREATE INDEX "FollowUp_tenantId_status_scheduledFor_leaseUntil_idx" ON "FollowUp"("tenantId", "status", "scheduledFor", "leaseUntil");

-- CreateIndex
CREATE INDEX "FollowUp_tenantId_conversationId_status_scheduledFor_idx" ON "FollowUp"("tenantId", "conversationId", "status", "scheduledFor");

-- CreateIndex
CREATE INDEX "FollowUp_tenantId_leadId_status_scheduledFor_idx" ON "FollowUp"("tenantId", "leadId", "status", "scheduledFor");

-- CreateIndex
CREATE UNIQUE INDEX "FollowUp_tenantId_id_key" ON "FollowUp"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FollowUp_tenantId_idempotencyKey_key" ON "FollowUp"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "FollowUp_tenantId_sourceOutboundMessageId_sequenceId_sequen_key" ON "FollowUp"("tenantId", "sourceOutboundMessageId", "sequenceId", "sequenceStep");

-- CreateIndex
CREATE INDEX "AuditLog_tenantId_timestamp_idx" ON "AuditLog"("tenantId", "timestamp");

-- CreateIndex
CREATE INDEX "AuditLog_tenantId_leadId_timestamp_idx" ON "AuditLog"("tenantId", "leadId", "timestamp");

-- CreateIndex
CREATE INDEX "AuditLog_tenantId_conversationId_timestamp_idx" ON "AuditLog"("tenantId", "conversationId", "timestamp");

-- CreateIndex
CREATE INDEX "AuditLog_tenantId_outcome_timestamp_idx" ON "AuditLog"("tenantId", "outcome", "timestamp");

-- CreateIndex
CREATE INDEX "AuditLog_tenantId_correlationId_idx" ON "AuditLog"("tenantId", "correlationId");

-- CreateIndex
CREATE UNIQUE INDEX "AuditLog_tenantId_id_key" ON "AuditLog"("tenantId", "id");

-- CreateIndex
CREATE INDEX "AutomationRule_tenantId_status_updatedAt_idx" ON "AutomationRule"("tenantId", "status", "updatedAt");

-- CreateIndex
CREATE INDEX "AutomationRule_tenantId_triggerType_status_idx" ON "AutomationRule"("tenantId", "triggerType", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRule_tenantId_id_key" ON "AutomationRule"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRule_tenantId_name_key" ON "AutomationRule"("tenantId", "name");

-- CreateIndex
CREATE INDEX "AutomationEventOutbox_status_availableAt_createdAt_idx" ON "AutomationEventOutbox"("status", "availableAt", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationEventOutbox_status_lockedAt_attempts_idx" ON "AutomationEventOutbox"("status", "lockedAt", "attempts");

-- CreateIndex
CREATE INDEX "AutomationEventOutbox_tenantId_status_availableAt_idx" ON "AutomationEventOutbox"("tenantId", "status", "availableAt");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationEventOutbox_tenantId_id_key" ON "AutomationEventOutbox"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationEventOutbox_tenantId_triggerType_sourceEventId_key" ON "AutomationEventOutbox"("tenantId", "triggerType", "sourceEventId");

-- CreateIndex
CREATE INDEX "AutomationRuleExecution_tenantId_status_createdAt_idx" ON "AutomationRuleExecution"("tenantId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationRuleExecution_tenantId_automationRuleId_createdAt_idx" ON "AutomationRuleExecution"("tenantId", "automationRuleId", "createdAt");

-- CreateIndex
CREATE INDEX "AutomationRuleExecution_tenantId_outboxEventId_status_idx" ON "AutomationRuleExecution"("tenantId", "outboxEventId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRuleExecution_tenantId_id_key" ON "AutomationRuleExecution"("tenantId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRuleExecution_tenantId_automationRuleId_outboxEve_key" ON "AutomationRuleExecution"("tenantId", "automationRuleId", "outboxEventId");

-- AddForeignKey
ALTER TABLE "Role" ADD CONSTRAINT "Role_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_tenantId_roleId_fkey" FOREIGN KEY ("tenantId", "roleId") REFERENCES "Role"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshSession" ADD CONSTRAINT "RefreshSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshSession" ADD CONSTRAINT "RefreshSession_activeTenantId_fkey" FOREIGN KEY ("activeTenantId") REFERENCES "Tenant"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RefreshSession" ADD CONSTRAINT "RefreshSession_replacedBySessionId_fkey" FOREIGN KEY ("replacedBySessionId") REFERENCES "RefreshSession"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SystemControl" ADD CONSTRAINT "SystemControl_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SystemControl" ADD CONSTRAINT "SystemControl_tenantId_updatedByMembershipId_fkey" FOREIGN KEY ("tenantId", "updatedByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadImport" ADD CONSTRAINT "LeadImport_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadImport" ADD CONSTRAINT "LeadImport_importedByUserId_fkey" FOREIGN KEY ("importedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadImportRow" ADD CONSTRAINT "LeadImportRow_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadImportRow" ADD CONSTRAINT "LeadImportRow_tenantId_leadImportId_fkey" FOREIGN KEY ("tenantId", "leadImportId") REFERENCES "LeadImport"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadImportRow" ADD CONSTRAINT "LeadImportRow_tenantId_leadId_fkey" FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailAccount" ADD CONSTRAINT "EmailAccount_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OAuthState" ADD CONSTRAINT "OAuthState_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OAuthState" ADD CONSTRAINT "OAuthState_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "RefreshSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderWebhookReceipt" ADD CONSTRAINT "ProviderWebhookReceipt_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProviderWebhookReceipt" ADD CONSTRAINT "ProviderWebhookReceipt_tenantId_emailAccountId_fkey" FOREIGN KEY ("tenantId", "emailAccountId") REFERENCES "EmailAccount"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_tenantId_leadId_fkey" FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_tenantId_emailAccountId_fkey" FOREIGN KEY ("tenantId", "emailAccountId") REFERENCES "EmailAccount"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_tenantId_assignedMembershipId_fkey" FOREIGN KEY ("tenantId", "assignedMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_tenantId_conversationId_fkey" FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailMessage" ADD CONSTRAINT "EmailMessage_tenantId_emailAccountId_fkey" FOREIGN KEY ("tenantId", "emailAccountId") REFERENCES "EmailAccount"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DraftVersion" ADD CONSTRAINT "DraftVersion_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DraftVersion" ADD CONSTRAINT "DraftVersion_tenantId_conversationId_fkey" FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DraftVersion" ADD CONSTRAINT "DraftVersion_tenantId_sourceMessageId_fkey" FOREIGN KEY ("tenantId", "sourceMessageId") REFERENCES "EmailMessage"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DraftVersion" ADD CONSTRAINT "DraftVersion_tenantId_createdByMembershipId_fkey" FOREIGN KEY ("tenantId", "createdByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundMessage" ADD CONSTRAINT "OutboundMessage_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundMessage" ADD CONSTRAINT "OutboundMessage_tenantId_conversationId_fkey" FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundMessage" ADD CONSTRAINT "OutboundMessage_tenantId_emailMessageId_fkey" FOREIGN KEY ("tenantId", "emailMessageId") REFERENCES "EmailMessage"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundMessage" ADD CONSTRAINT "OutboundMessage_tenantId_draftVersionId_fkey" FOREIGN KEY ("tenantId", "draftVersionId") REFERENCES "DraftVersion"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OutboundMessage" ADD CONSTRAINT "OutboundMessage_tenantId_emailAccountId_fkey" FOREIGN KEY ("tenantId", "emailAccountId") REFERENCES "EmailAccount"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_tenantId_conversationId_fkey" FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_tenantId_outboundMessageId_draftVersionId_fkey" FOREIGN KEY ("tenantId", "outboundMessageId", "draftVersionId") REFERENCES "OutboundMessage"("tenantId", "id", "draftVersionId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_tenantId_draftVersionId_fkey" FOREIGN KEY ("tenantId", "draftVersionId") REFERENCES "DraftVersion"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_tenantId_requestedByMembershipId_fkey" FOREIGN KEY ("tenantId", "requestedByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_tenantId_decidedByMembershipId_fkey" FOREIGN KEY ("tenantId", "decidedByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_tenantId_conversationId_fkey" FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_tenantId_leadId_fkey" FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Alert" ADD CONSTRAINT "Alert_tenantId_resolvedByMembershipId_fkey" FOREIGN KEY ("tenantId", "resolvedByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HumanTakeover" ADD CONSTRAINT "HumanTakeover_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HumanTakeover" ADD CONSTRAINT "HumanTakeover_tenantId_conversationId_fkey" FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HumanTakeover" ADD CONSTRAINT "HumanTakeover_tenantId_ownerMembershipId_fkey" FOREIGN KEY ("tenantId", "ownerMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuppressionEntry" ADD CONSTRAINT "SuppressionEntry_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuppressionEntry" ADD CONSTRAINT "SuppressionEntry_tenantId_leadId_fkey" FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuppressionEntry" ADD CONSTRAINT "SuppressionEntry_tenantId_createdByMembershipId_fkey" FOREIGN KEY ("tenantId", "createdByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuppressionCheck" ADD CONSTRAINT "SuppressionCheck_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuppressionCheck" ADD CONSTRAINT "SuppressionCheck_tenantId_outboundMessageId_fkey" FOREIGN KEY ("tenantId", "outboundMessageId") REFERENCES "OutboundMessage"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SuppressionCheck" ADD CONSTRAINT "SuppressionCheck_tenantId_matchedSuppressionEntryId_fkey" FOREIGN KEY ("tenantId", "matchedSuppressionEntryId") REFERENCES "SuppressionEntry"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntentRule" ADD CONSTRAINT "IntentRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntentRule" ADD CONSTRAINT "IntentRule_tenantId_updatedByMembershipId_fkey" FOREIGN KEY ("tenantId", "updatedByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeBaseEntry" ADD CONSTRAINT "KnowledgeBaseEntry_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeBaseEntry" ADD CONSTRAINT "KnowledgeBaseEntry_tenantId_approvedByMembershipId_fkey" FOREIGN KEY ("tenantId", "approvedByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeBaseEntry" ADD CONSTRAINT "KnowledgeBaseEntry_tenantId_updatedByMembershipId_fkey" FOREIGN KEY ("tenantId", "updatedByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeBaseRevision" ADD CONSTRAINT "KnowledgeBaseRevision_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeBaseRevision" ADD CONSTRAINT "KnowledgeBaseRevision_tenantId_entryId_fkey" FOREIGN KEY ("tenantId", "entryId") REFERENCES "KnowledgeBaseEntry"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeBaseRevision" ADD CONSTRAINT "KnowledgeBaseRevision_tenantId_approvedByMembershipId_fkey" FOREIGN KEY ("tenantId", "approvedByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeBaseRevision" ADD CONSTRAINT "KnowledgeBaseRevision_tenantId_createdByMembershipId_fkey" FOREIGN KEY ("tenantId", "createdByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeBaseChunk" ADD CONSTRAINT "KnowledgeBaseChunk_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeBaseChunk" ADD CONSTRAINT "KnowledgeBaseChunk_tenantId_revisionId_fkey" FOREIGN KEY ("tenantId", "revisionId") REFERENCES "KnowledgeBaseRevision"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiExecution" ADD CONSTRAINT "AiExecution_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiExecution" ADD CONSTRAINT "AiExecution_tenantId_conversationId_fkey" FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiExecution" ADD CONSTRAINT "AiExecution_tenantId_leadId_fkey" FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiExecution" ADD CONSTRAINT "AiExecution_tenantId_emailMessageId_fkey" FOREIGN KEY ("tenantId", "emailMessageId") REFERENCES "EmailMessage"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelineEvent" ADD CONSTRAINT "PipelineEvent_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelineEvent" ADD CONSTRAINT "PipelineEvent_tenantId_aiExecutionId_fkey" FOREIGN KEY ("tenantId", "aiExecutionId") REFERENCES "AiExecution"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelineEvent" ADD CONSTRAINT "PipelineEvent_tenantId_conversationId_fkey" FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelineEvent" ADD CONSTRAINT "PipelineEvent_tenantId_leadId_fkey" FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUpSequence" ADD CONSTRAINT "FollowUpSequence_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUpSequence" ADD CONSTRAINT "FollowUpSequence_tenantId_createdByMembershipId_fkey" FOREIGN KEY ("tenantId", "createdByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_tenantId_conversationId_fkey" FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_tenantId_leadId_fkey" FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_tenantId_emailAccountId_fkey" FOREIGN KEY ("tenantId", "emailAccountId") REFERENCES "EmailAccount"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_tenantId_outboundMessageId_fkey" FOREIGN KEY ("tenantId", "outboundMessageId") REFERENCES "OutboundMessage"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_tenantId_sourceOutboundMessageId_fkey" FOREIGN KEY ("tenantId", "sourceOutboundMessageId") REFERENCES "OutboundMessage"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_tenantId_sequenceId_fkey" FOREIGN KEY ("tenantId", "sequenceId") REFERENCES "FollowUpSequence"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FollowUp" ADD CONSTRAINT "FollowUp_tenantId_draftVersionId_fkey" FOREIGN KEY ("tenantId", "draftVersionId") REFERENCES "DraftVersion"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_tenantId_actorMembershipId_fkey" FOREIGN KEY ("tenantId", "actorMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_tenantId_leadId_fkey" FOREIGN KEY ("tenantId", "leadId") REFERENCES "Lead"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_tenantId_conversationId_fkey" FOREIGN KEY ("tenantId", "conversationId") REFERENCES "Conversation"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_tenantId_outboundMessageId_fkey" FOREIGN KEY ("tenantId", "outboundMessageId") REFERENCES "OutboundMessage"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_tenantId_draftVersionId_fkey" FOREIGN KEY ("tenantId", "draftVersionId") REFERENCES "DraftVersion"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_tenantId_createdByMembershipId_fkey" FOREIGN KEY ("tenantId", "createdByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_tenantId_updatedByMembershipId_fkey" FOREIGN KEY ("tenantId", "updatedByMembershipId") REFERENCES "Membership"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationEventOutbox" ADD CONSTRAINT "AutomationEventOutbox_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRuleExecution" ADD CONSTRAINT "AutomationRuleExecution_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRuleExecution" ADD CONSTRAINT "AutomationRuleExecution_tenantId_automationRuleId_fkey" FOREIGN KEY ("tenantId", "automationRuleId") REFERENCES "AutomationRule"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRuleExecution" ADD CONSTRAINT "AutomationRuleExecution_tenantId_outboxEventId_fkey" FOREIGN KEY ("tenantId", "outboxEventId") REFERENCES "AutomationEventOutbox"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
