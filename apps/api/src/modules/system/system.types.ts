export interface SystemStatusDto {
  state: "running" | "paused" | "error";
  sendingPaused: boolean;
  pauseReason: string | null;
  updatedAt: string;
}

export interface SystemStatusRepository {
  getStatus(tenantId: string): Promise<SystemStatusDto | null>;
  setPause(
    tenantId: string,
    membershipId: string,
    paused: boolean,
    reason: string | null,
    now: Date,
  ): Promise<SystemStatusDto>;
}
