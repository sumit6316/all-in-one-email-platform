import type { InboundEmailProcessor, InboundThreadResult, TrustedEmailAccountContext } from "../inbound-emails/inbound-email.types.ts";

export interface SimulatorEmailAccount {
  id: string;
  email: string;
}

export interface DevInboundRepository {
  listConnectedAccounts(tenantId: string): Promise<SimulatorEmailAccount[]>;
}

export interface DevInboundResult extends InboundThreadResult {
  accepted: true;
  source: "development_simulator";
}

export interface DevInboundDependencies {
  repository: DevInboundRepository;
  processor: InboundEmailProcessor;
}

export type SimulatorContext = TrustedEmailAccountContext;
