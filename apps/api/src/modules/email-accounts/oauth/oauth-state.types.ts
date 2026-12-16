export interface CreateOAuthStateInput {
  stateHash: string;
  tenantId: string;
  sessionId: string;
  nonceHash: string;
  codeVerifierCiphertext: string;
  encryptionKeyVersion: string;
  expiresAt: Date;
}

export interface ConsumedOAuthState {
  id: string;
  tenantId: string;
  sessionId: string;
  userId: string;
  nonceHash: string;
  codeVerifierCiphertext: string;
  encryptionKeyVersion: string;
  expiresAt: Date;
}

export interface OAuthStateStore {
  create(input: CreateOAuthStateInput): Promise<void>;
  consume(stateHash: string, now: Date): Promise<ConsumedOAuthState | null>;
}
