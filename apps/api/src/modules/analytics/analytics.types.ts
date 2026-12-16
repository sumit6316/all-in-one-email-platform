export interface AnalyticsQuery {
  from?: Date;
  to?: Date;
}

export interface AnalyticsMetrics {
  totalLeads: number;
  outboundMessagesSubmitted: number;
  inboundReplies: number;
  interestedLeads: number;
  pendingApprovals: number;
  blockedActions: number;
}

export interface AnalyticsRepository {
  getMetrics(
    tenantId: string,
    range: { from: Date; to: Date },
  ): Promise<AnalyticsMetrics>;
}
