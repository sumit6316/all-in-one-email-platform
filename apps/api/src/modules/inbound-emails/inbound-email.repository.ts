import { Prisma, type PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../errors/http-error.ts";
import { isRetryableTransactionError } from "./email-deduplication.service.ts";
import { participantEmailsForLead } from "./conversation-matcher.service.ts";
import { classifyEmailDirection } from "./email-normalizer.service.ts";
import { cancelPendingFollowUps } from "../follow-ups/follow-up-cancellation.repository.ts";
import type {
  InboundEmailRepository,
  InboundThreadResult,
  NormalizedEmailInput,
  PersistableEmailMessage,
  TrustedEmailAccountContext,
} from "./inbound-email.types.ts";

interface LockedEmailAccount {
  id: string;
}

function safeProviderMetadata(metadata: Record<string, unknown>): {
  providerEventId: string | null;
  auditMetadata: Prisma.InputJsonObject;
} {
  const providerEventId =
    typeof metadata.providerEventId === "string" &&
    metadata.providerEventId.length <= 255
      ? metadata.providerEventId
      : null;
  const historyId =
    typeof metadata.historyId === "string" && metadata.historyId.length <= 255
      ? metadata.historyId
      : null;
  const labelIds = Array.isArray(metadata.labelIds)
    ? metadata.labelIds
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.slice(0, 100))
        .slice(0, 20)
    : [];
  const auditMetadata: Prisma.InputJsonObject = {
    ...(providerEventId ? { providerEventId } : {}),
    ...(historyId ? { historyId } : {}),
    ...(labelIds.length ? { labelIds } : {}),
  };
  return { providerEventId, auditMetadata };
}

function latestInboundAt(messages: PersistableEmailMessage[]): Date | null {
  return messages.reduce<Date | null>((latest, message) => {
    if (message.direction !== "inbound") return latest;
    return !latest || message.receivedAt > latest ? message.receivedAt : latest;
  }, null);
}

function toPersistableMessages(
  messages: NormalizedEmailInput[],
  accountEmail: string,
): PersistableEmailMessage[] {
  return messages.map((message) => classifyEmailDirection(message, accountEmail));
}

export class PrismaInboundEmailRepository implements InboundEmailRepository {
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient) {
    this.prisma = prisma;
  }

  async processThread(
    context: TrustedEmailAccountContext,
    messages: NormalizedEmailInput[],
  ): Promise<InboundThreadResult> {
    if (messages.length === 0) {
      return { createdCount: 0, duplicateCount: 0, conversationId: null };
    }

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (transaction) => {
          const firstMessage = messages[0];
          if (!firstMessage) {
            return { createdCount: 0, duplicateCount: 0, conversationId: null };
          }
          const threadId = firstMessage.providerThreadId;
          const lockKey = `${context.tenantId}:${context.emailAccountId}:${threadId}`;

          const lockedAccounts = await transaction.$queryRaw<LockedEmailAccount[]>`
            SELECT "id"
            FROM "EmailAccount"
            WHERE "id" = ${context.emailAccountId}::uuid
              AND "tenantId" = ${context.tenantId}::uuid
            FOR SHARE
          `;
          if (lockedAccounts.length === 0) {
            throw new HttpError(404, "Email account not found.");
          }

          await transaction.$executeRaw`
            SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))
          `;

          const account = await transaction.emailAccount.findFirst({
            where: {
              id: context.emailAccountId,
              tenantId: context.tenantId,
            },
            select: {
              id: true,
              emailNormalized: true,
              externalAccountId: true,
              provider: true,
              status: true,
            },
          });
          if (!account) throw new HttpError(404, "Email account not found.");
          if (account.status !== "connected") {
            throw new HttpError(409, "Email account is not connected.");
          }

          const persistableMessages = toPersistableMessages(
            messages,
            account.emailNormalized,
          );
          const seenIds = new Set<string>();
          const uniqueInputs = persistableMessages.filter((message) => {
            if (seenIds.has(message.providerMessageId)) return false;
            seenIds.add(message.providerMessageId);
            return true;
          });
          const existingMessages = await transaction.emailMessage.findMany({
            where: {
              tenantId: context.tenantId,
              emailAccountId: context.emailAccountId,
              providerMessageId: { in: uniqueInputs.map((message) => message.providerMessageId) },
            },
            select: {
              id: true,
              conversationId: true,
              providerMessageId: true,
              providerThreadId: true,
            },
          });
          const existingById = new Map(
            existingMessages.map((message) => [message.providerMessageId, message]),
          );
          for (const existing of existingMessages) {
            if (existing.providerThreadId !== threadId) {
              throw new HttpError(409, "Provider message is already associated with another thread.");
            }
          }
          const newMessages = uniqueInputs.filter(
            (message) => !existingById.has(message.providerMessageId),
          );
          const duplicateCount = messages.length - newMessages.length;
          if (newMessages.length === 0) {
            return {
              createdCount: 0,
              duplicateCount,
              conversationId: existingMessages[0]?.conversationId ?? null,
            };
          }

          let conversation = await transaction.conversation.findFirst({
            where: {
              tenantId: context.tenantId,
              emailAccountId: context.emailAccountId,
              providerThreadId: threadId,
            },
            select: {
              id: true,
              leadId: true,
              lastInboundAt: true,
            },
          });
          if (!conversation) {
            const legacyMessage = await transaction.emailMessage.findFirst({
              where: {
                tenantId: context.tenantId,
                emailAccountId: context.emailAccountId,
                providerThreadId: threadId,
              },
              select: { conversationId: true },
            });
            if (legacyMessage) {
              conversation = await transaction.conversation.findFirst({
                where: {
                  id: legacyMessage.conversationId,
                  tenantId: context.tenantId,
                  emailAccountId: context.emailAccountId,
                },
                select: {
                  id: true,
                  leadId: true,
                  lastInboundAt: true,
                },
              });
              if (conversation) {
                await transaction.conversation.updateMany({
                  where: {
                    id: conversation.id,
                    tenantId: context.tenantId,
                    emailAccountId: context.emailAccountId,
                    providerThreadId: null,
                  },
                  data: { providerThreadId: threadId },
                });
              }
            }
          }

          const participants = [
            ...new Set(
              newMessages.flatMap((message) =>
                participantEmailsForLead(
                  message.from,
                  [...message.to, ...message.cc],
                  account.emailNormalized,
                ),
              ),
            ),
          ];
          const lead = participants.length
            ? await transaction.lead.findFirst({
                where: {
                  tenantId: context.tenantId,
                  deletedAt: null,
                  emailNormalized: { in: participants },
                },
                orderBy: { id: "asc" },
                select: { id: true },
              })
            : null;

          const mostRecentInboundAt = latestInboundAt(newMessages);
          if (!conversation) {
            conversation = await transaction.conversation.create({
              data: {
                tenantId: context.tenantId,
                leadId: lead?.id ?? null,
                emailAccountId: context.emailAccountId,
                providerThreadId: threadId,
                subject: newMessages.find((message) => message.subject)?.subject ?? "(no subject)",
                status: "open",
                reviewStatus: "needs_review",
                intent: "unknown",
                urgency: "normal",
                humanTakeover: false,
                lastInboundAt: mostRecentInboundAt,
              },
              select: {
                id: true,
                leadId: true,
                lastInboundAt: true,
              },
            });
          } else {
            const lockedConversation = await transaction.$queryRaw<LockedEmailAccount[]>`
              SELECT "id"
              FROM "Conversation"
              WHERE "id" = ${conversation.id}::uuid
                AND "tenantId" = ${context.tenantId}::uuid
              FOR UPDATE
            `;
            if (lockedConversation.length !== 1) {
              throw new HttpError(404, "Conversation not found.");
            }
            const conversationData: {
              leadId?: string;
              lastInboundAt?: Date;
            } = {};
            if (!conversation.leadId && lead) conversationData.leadId = lead.id;
            if (
              mostRecentInboundAt &&
              (!conversation.lastInboundAt ||
                mostRecentInboundAt > conversation.lastInboundAt)
            ) {
              conversationData.lastInboundAt = mostRecentInboundAt;
            }
            if (Object.keys(conversationData).length) {
              await transaction.conversation.updateMany({
                where: {
                  id: conversation.id,
                  tenantId: context.tenantId,
                  emailAccountId: context.emailAccountId,
                },
                data: conversationData,
              });
            }
          }

          const createdInboundMessageIds = new Set<string>();
          for (const message of newMessages) {
            const metadata = safeProviderMetadata(message.providerMetadata);
            const savedMessage = await transaction.emailMessage.create({
              data: {
                tenantId: context.tenantId,
                conversationId: conversation.id,
                emailAccountId: context.emailAccountId,
                direction: message.direction,
                fromEmailNormalized: message.from,
                toEmailNormalized: message.to[0] ?? account.emailNormalized,
                subject: message.subject,
                bodyText: message.bodyText,
                bodyHtmlRef: message.bodyHtmlRef,
                status: message.status,
                providerMessageId: message.providerMessageId,
                providerThreadId: message.providerThreadId,
                providerEventId: metadata.providerEventId,
                untrustedContent: true,
                sentAt: message.direction === "outbound" ? message.receivedAt : null,
                receivedAt: message.direction === "inbound" ? message.receivedAt : null,
              },
              select: { id: true },
            });
            if (message.direction === "inbound") {
              createdInboundMessageIds.add(savedMessage.id);
            }
            await transaction.auditLog.create({
              data: {
                tenantId: context.tenantId,
                actorType: "provider",
                actorExternalId: account.externalAccountId ?? context.emailAccountId,
                leadId: conversation.leadId,
                conversationId: conversation.id,
                event:
                  message.direction === "inbound"
                    ? "email.inbound.received"
                    : "email.outbound.synced",
                outcome: "Updated",
                source: "provider",
                details: "Email message persisted during provider synchronization.",
                afterMetadata: {
                  provider: account.provider,
                  providerMessageId: message.providerMessageId,
                  providerThreadId: message.providerThreadId,
                  messageRecordId: savedMessage.id,
                  direction: message.direction,
                  ...metadata.auditMetadata,
                },
                timestamp: new Date(),
              },
            });
          }

          const latestInbound = createdInboundMessageIds.size > 0
            ? await transaction.emailMessage.findFirst({
                where: {
                  tenantId: context.tenantId,
                  conversationId: conversation.id,
                  direction: "inbound",
                },
                orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
                select: { id: true, receivedAt: true, subject: true },
              })
            : null;
          if (
            latestInbound &&
            createdInboundMessageIds.has(latestInbound.id)
          ) {
            const occurredAt = latestInbound.receivedAt ?? new Date();
            const persistedAt = new Date();
            await transaction.automationEventOutbox.upsert({
              where: {
                tenantId_triggerType_sourceEventId: {
                  tenantId: context.tenantId,
                  triggerType: "inbound_message_received",
                  sourceEventId: latestInbound.id,
                },
              },
              create: {
                tenantId: context.tenantId,
                triggerType: "inbound_message_received",
                sourceEventId: latestInbound.id,
                payload: {
                  version: 1,
                  type: "inbound_message.received",
                  tenantId: context.tenantId,
                  sourceEventId: latestInbound.id,
                  messageId: latestInbound.id,
                  conversationId: conversation.id,
                  occurredAt: occurredAt.toISOString(),
                  message: {
                    receivedAt: occurredAt.toISOString(),
                    hasSubject: Boolean(latestInbound.subject?.trim()),
                  },
                  conversation: {
                    hasLead: Boolean(conversation.leadId ?? lead?.id),
                  },
                },
                createdAt: persistedAt,
                updatedAt: persistedAt,
              },
              update: {},
            });
          }
          if (createdInboundMessageIds.size > 0) {
            await cancelPendingFollowUps(
              transaction,
              context.tenantId,
              new Date(),
              "customer_replied",
              { conversationId: conversation.id },
            );
          }
          return {
            createdCount: newMessages.length,
            duplicateCount,
            conversationId: conversation.id,
            newLatestInboundMessageId:
              latestInbound && createdInboundMessageIds.has(latestInbound.id)
                ? latestInbound.id
                : null,
          };
        });
      } catch (error) {
        if (isRetryableTransactionError(error) && attempt < 2) continue;
        if (isRetryableTransactionError(error)) {
          throw new HttpError(
            503,
            "Email message processing could not be completed. Retry synchronization.",
          );
        }
        throw error;
      }
    }

    throw new HttpError(503, "Email message processing could not be completed.");
  }
}
