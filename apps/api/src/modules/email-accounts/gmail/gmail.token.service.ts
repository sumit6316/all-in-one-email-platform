import type { TokenRefreshService } from "../security/token-refresh.service.ts";

export class GmailTokenService {
  private readonly tokenRefreshService: TokenRefreshService;

  constructor(tokenRefreshService: TokenRefreshService) {
    this.tokenRefreshService = tokenRefreshService;
  }

  getAccessToken(
    tenantId: string,
    accountId: string,
    rejectedAccessToken?: string,
  ): Promise<string> {
    return this.tokenRefreshService.getAccessToken(
      tenantId,
      accountId,
      rejectedAccessToken,
    );
  }

  getAccessTokenWithScopes(
    tenantId: string,
    accountId: string,
    rejectedAccessToken?: string,
  ): Promise<{ accessToken: string; scope: string }> {
    return this.tokenRefreshService.getAccessTokenWithScopes(
      tenantId,
      accountId,
      rejectedAccessToken,
    );
  }
}
