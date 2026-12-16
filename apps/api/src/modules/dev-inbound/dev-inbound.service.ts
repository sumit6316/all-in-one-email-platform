import { randomUUID } from "node:crypto";
import { HttpError } from "../../errors/http-error.ts";
import type { DevInboundDependencies, DevInboundResult } from "./dev-inbound.types.ts";
import { simulateInboundSchema } from "./dev-inbound.validation.ts";

export class DevInboundService {
  private readonly dependencies: DevInboundDependencies;
  private readonly clock: () => Date;
  private readonly createId: () => string;

  constructor(
    dependencies: DevInboundDependencies,
    clock: () => Date = () => new Date(),
    createId: () => string = randomUUID,
  ) {
    this.dependencies = dependencies;
    this.clock = clock;
    this.createId = createId;
  }

  async simulate(tenantId: string, input: unknown): Promise<DevInboundResult> {
    const parsed = simulateInboundSchema.safeParse(input);
    if (!parsed.success) throw new HttpError(400, "Invalid simulated inbound message.");
    const accounts = await this.dependencies.repository.listConnectedAccounts(tenantId);
    if (accounts.length !== 1) {
      throw new HttpError(
        409,
        accounts.length === 0
          ? "Connect an email account before using the development simulator."
          : "The simulator requires exactly one connected email account in this tenant.",
      );
    }
    const account = accounts[0]!;
    const messageId = `dev-sim-${this.createId()}`;
    const threadId = `dev-sim-thread-${this.createId()}`;
    const result = await this.dependencies.processor.processThread(
      { tenantId, emailAccountId: account.id },
      [{
        providerMessageId: messageId,
        providerThreadId: threadId,
        from: parsed.data.fromEmail,
        to: [account.email],
        cc: [],
        subject: parsed.data.subject,
        bodyText: parsed.data.body,
        bodyHtmlRef: null,
        receivedAt: this.clock(),
        providerMetadata: { source: "development_simulator" },
      }],
    );
    return { accepted: true, source: "development_simulator", ...result };
  }
}
