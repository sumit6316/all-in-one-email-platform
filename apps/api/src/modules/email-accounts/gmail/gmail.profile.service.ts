import type { GmailClient } from "./gmail.client.ts";
import type { GmailProfile } from "./gmail.types.ts";

export class GmailProfileService {
  private readonly client: GmailClient;

  constructor(client: GmailClient) {
    this.client = client;
  }

  getProfile(accessToken: string): Promise<GmailProfile> {
    return this.client.getProfile(accessToken);
  }
}
