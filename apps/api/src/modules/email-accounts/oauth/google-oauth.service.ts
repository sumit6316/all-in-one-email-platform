import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { env } from "../../../config/env.ts";
import { HttpError } from "../../../errors/http-error.ts";
import { getConfiguredPermissions } from "../../../auth/permissions.ts";
import type { Authenticator } from "../../../auth/auth.middleware.ts";
import type { CredentialEncryptionService } from "../security/credential-encryption.service.ts";
import type {
  GoogleIdentity,
  GoogleTokenResponse,
} from "../email-account.types.ts";
import type { OAuthStateStore } from "./oauth-state.types.ts";

export const GOOGLE_GMAIL_READONLY_SCOPE =
  "https://www.googleapis.com/auth/gmail.readonly";
export const GOOGLE_GMAIL_SEND_SCOPE =
  "https://www.googleapis.com/auth/gmail.send";
const GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOCATION_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const GOOGLE_JWKS = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
);
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

export interface GoogleOAuthConfiguration {
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
}

export interface OAuthStartContext {
  tenantId: string;
  sessionId: string;
}

export interface OAuthCallbackParameters {
  state: string;
  code?: string;
  providerError?: string;
}

export interface OAuthCompletion {
  tenantId: string;
  userId: string;
  sessionId: string;
  identity: GoogleIdentity;
  tokens: GoogleTokenResponse;
}

type GoogleIdentityVerifier = (
  idToken: string,
  audience: string,
  expectedNonceHash: string,
) => Promise<GoogleIdentity>;

export class GoogleRefreshFailure extends Error {
  readonly invalidGrant: boolean;

  constructor(invalidGrant: boolean) {
    super("Google access-token refresh failed.");
    this.name = "GoogleRefreshFailure";
    this.invalidGrant = invalidGrant;
  }
}

function hash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function equalHash(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "hex");
  const rightBuffer = Buffer.from(right, "hex");
  return (
    leftBuffer.length === rightBuffer.length &&
    leftBuffer.length > 0 &&
    timingSafeEqual(leftBuffer, rightBuffer)
  );
}

export function classifyGoogleAccountType(
  email: string,
  hostedDomain: unknown,
): GoogleIdentity["accountType"] {
  if (typeof hostedDomain === "string" && hostedDomain.trim().length > 0) {
    return "workspace";
  }
  const domain = email.split("@")[1]?.toLowerCase();
  return domain === "gmail.com" || domain === "googlemail.com"
    ? "consumer"
    : "unknown";
}

async function verifyGoogleIdentity(
  idToken: string,
  audience: string,
  expectedNonceHash: string,
): Promise<GoogleIdentity> {
  try {
    const { payload } = await jwtVerify(idToken, GOOGLE_JWKS, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience,
      algorithms: ["RS256"],
      clockTolerance: 5,
    });
    const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
    const nonce = typeof payload.nonce === "string" ? payload.nonce : "";
    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    const authorizedParty =
      typeof payload.azp === "string" ? payload.azp : undefined;
    if (
      typeof payload.sub !== "string" ||
      payload.sub.length === 0 ||
      !email ||
      payload.email_verified !== true ||
      !nonce ||
      (audiences.length > 1 && authorizedParty !== audience) ||
      (authorizedParty !== undefined && authorizedParty !== audience) ||
      !equalHash(hash(nonce), expectedNonceHash)
    ) {
      throw new Error("Untrusted Google identity claims");
    }

    return {
      subject: payload.sub,
      email,
      name: typeof payload.name === "string" ? payload.name.slice(0, 200) : null,
      accountType: classifyGoogleAccountType(email, payload.hd),
    };
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? error.code
        : null;
    if (
      code === "ERR_JWKS_TIMEOUT" ||
      code === "ERR_JWKS_FETCH_FAILED" ||
      code === "ERR_JWKS_RATE_LIMITED"
    ) {
      throw new HttpError(503, "Google identity verification is temporarily unavailable.", true);
    }
    throw new HttpError(401, "Google identity verification failed.");
  }
}

export class GoogleOAuthService {
  private readonly stateStore: OAuthStateStore;
  private readonly encryption: CredentialEncryptionService;
  private readonly authService: Authenticator;
  private readonly configuration: GoogleOAuthConfiguration;
  private readonly fetchImplementation: typeof fetch;
  private readonly identityVerifier: GoogleIdentityVerifier;
  private readonly now: () => Date;

  constructor(
    stateStore: OAuthStateStore,
    encryption: CredentialEncryptionService,
    authService: Authenticator,
    dependencies: {
      configuration?: GoogleOAuthConfiguration;
      fetchImplementation?: typeof fetch;
      identityVerifier?: GoogleIdentityVerifier;
      now?: () => Date;
    } = {},
  ) {
    this.stateStore = stateStore;
    this.encryption = encryption;
    this.authService = authService;
    this.configuration = dependencies.configuration ?? {
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.GOOGLE_REDIRECT_URI,
    };
    this.fetchImplementation = dependencies.fetchImplementation ?? fetch;
    this.identityVerifier = dependencies.identityVerifier ?? verifyGoogleIdentity;
    this.now = dependencies.now ?? (() => new Date());
  }

  async authorizationUrl(context: OAuthStartContext): Promise<string> {
    const config = this.requireAuthorizationConfiguration();
    const state = randomBytes(32).toString("base64url");
    const nonce = randomBytes(32).toString("base64url");
    const codeVerifier = randomBytes(32).toString("base64url");
    const encryptedVerifier = this.encryption.encrypt(
      codeVerifier,
      `oauth-state:${context.tenantId}:${context.sessionId}:${hash(state)}`,
    );
    const expiresAt = new Date(this.now().getTime() + OAUTH_STATE_TTL_MS);

    await this.stateStore.create({
      stateHash: hash(state),
      tenantId: context.tenantId,
      sessionId: context.sessionId,
      nonceHash: hash(nonce),
      codeVerifierCiphertext: encryptedVerifier.ciphertext,
      encryptionKeyVersion: encryptedVerifier.keyVersion,
      expiresAt,
    });

    const challenge = createHash("sha256")
      .update(codeVerifier, "utf8")
      .digest("base64url");
    const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
    url.search = new URLSearchParams({
      client_id: config.clientId,
      redirect_uri: config.redirectUri,
      response_type: "code",
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      scope: `openid email profile ${GOOGLE_GMAIL_READONLY_SCOPE} ${GOOGLE_GMAIL_SEND_SCOPE}`,
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    return url.toString();
  }

  async complete(
    parameters: OAuthCallbackParameters,
    authService: Authenticator = this.authService,
  ): Promise<OAuthCompletion> {
    if (!/^[A-Za-z0-9_-]{40,100}$/.test(parameters.state)) {
      throw new HttpError(400, "Invalid or expired Google authorization state.");
    }
    const consumed = await this.stateStore.consume(hash(parameters.state), this.now());
    if (!consumed) {
      throw new HttpError(400, "Invalid or expired Google authorization state.");
    }

    await authService.authenticateSession(consumed.userId, consumed.sessionId);
    const membership = await authService.activeMembership(
      consumed.userId,
      consumed.tenantId,
    );
    const permissions = getConfiguredPermissions(membership.role.permissions);
    if (
      membership.role.systemRole ||
      membership.role.tenantId !== consumed.tenantId ||
      !permissions.includes("email-accounts:connect")
    ) {
      throw new HttpError(403, "Permission denied.");
    }

    if (parameters.providerError) {
      if (parameters.providerError === "access_denied") {
        throw new HttpError(400, "Google authorization was denied.");
      }
      if (
        parameters.providerError === "admin_policy_enforced" ||
        parameters.providerError === "org_internal"
      ) {
        throw new HttpError(403, "Google Workspace administrator policy denied access.");
      }
      throw new HttpError(400, "Google authorization could not be completed.");
    }
    if (!parameters.code || parameters.code.length > 4096) {
      throw new HttpError(400, "Google authorization code is missing or invalid.");
    }

    const config = this.requireAuthorizationConfiguration();
    const codeVerifier = this.encryption.decrypt(
      consumed.codeVerifierCiphertext,
      consumed.encryptionKeyVersion,
      `oauth-state:${consumed.tenantId}:${consumed.sessionId}:${hash(parameters.state)}`,
    );
    const tokenBody = await this.exchangeAuthorizationCode(
      config,
      parameters.code,
      codeVerifier,
    );
    const idToken = typeof tokenBody.id_token === "string" ? tokenBody.id_token : null;
    const accessToken =
      typeof tokenBody.access_token === "string" ? tokenBody.access_token : null;
    if (!idToken || !accessToken) {
      throw new HttpError(502, "Google returned an incomplete authorization response.");
    }
    const identity = await this.identityVerifier(
      idToken,
      config.clientId,
      consumed.nonceHash,
    );
    const scope = typeof tokenBody.scope === "string" ? tokenBody.scope : "";
    if (!scope.split(/\s+/).includes(GOOGLE_GMAIL_READONLY_SCOPE)) {
      throw new HttpError(403, "Google did not grant the required read-only Gmail access.");
    }
    if (
      typeof tokenBody.expires_in !== "number" ||
      !Number.isFinite(tokenBody.expires_in) ||
      tokenBody.expires_in <= 0
    ) {
      throw new HttpError(502, "Google returned an invalid token expiry.");
    }

    return {
      tenantId: consumed.tenantId,
      userId: consumed.userId,
      sessionId: consumed.sessionId,
      identity,
      tokens: {
        accessToken,
        ...(typeof tokenBody.refresh_token === "string"
          ? { refreshToken: tokenBody.refresh_token }
          : {}),
        expiresAt: new Date(this.now().getTime() + tokenBody.expires_in * 1000),
        scope,
        idToken,
      },
    };
  }

  async refreshAccessToken(refreshToken: string): Promise<GoogleTokenResponse> {
    const config = this.requireClientCredentials();
    let response: Response;
    try {
      response = await this.fetchImplementation(GOOGLE_TOKEN_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          grant_type: "refresh_token",
          refresh_token: refreshToken,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new HttpError(503, "Google token refresh is temporarily unavailable.", true);
    }
    const body = await this.readTokenResponse(response);
    if (!response.ok) {
      if (body.error === "invalid_grant") throw new GoogleRefreshFailure(true);
      if (response.status === 429 || response.status >= 500) {
        throw new HttpError(503, "Google token refresh is temporarily unavailable.", true);
      }
      throw new HttpError(502, "Google token refresh could not be completed.", true);
    }
    if (typeof body.access_token !== "string") {
      throw new HttpError(502, "Google returned an invalid token response.");
    }
    const expiresIn = typeof body.expires_in === "number" ? body.expires_in : 0;
    if (!Number.isFinite(expiresIn) || expiresIn <= 0) {
      throw new GoogleRefreshFailure(false);
    }
    return {
      accessToken: body.access_token,
      ...(typeof body.refresh_token === "string"
        ? { refreshToken: body.refresh_token }
        : {}),
      expiresAt: new Date(this.now().getTime() + expiresIn * 1000),
      scope: typeof body.scope === "string" ? body.scope : "",
    };
  }

  async revokeToken(token: string): Promise<void> {
    const response = await this.fetchImplementation(GOOGLE_REVOCATION_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok && response.status !== 400) {
      throw new HttpError(502, "Google could not confirm token revocation.");
    }
  }

  private requireClientCredentials(): {
    clientId: string;
    clientSecret: string;
  } {
    const config = {
      clientId: this.configuration.clientId,
      clientSecret: this.configuration.clientSecret,
    };
    if (!config.clientId || !config.clientSecret) {
      throw new HttpError(503, "Google OAuth is not configured.", true);
    }
    return {
      clientId: config.clientId,
      clientSecret: config.clientSecret,
    };
  }

  private requireAuthorizationConfiguration(): {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  } {
    const credentials = this.requireClientCredentials();
    const redirectUri = this.configuration.redirectUri;
    if (!redirectUri) {
      throw new HttpError(503, "Google OAuth is not configured.", true);
    }
    return { ...credentials, redirectUri };
  }

  private async exchangeAuthorizationCode(
    config: { clientId: string; clientSecret: string; redirectUri: string },
    code: string,
    codeVerifier: string,
  ): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await this.fetchImplementation(GOOGLE_TOKEN_ENDPOINT, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: config.redirectUri,
          grant_type: "authorization_code",
          code_verifier: codeVerifier,
        }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new HttpError(503, "Google token exchange is temporarily unavailable.", true);
    }
    const body = await this.readTokenResponse(response);
    if (!response.ok) {
      throw new HttpError(400, "Google authorization could not be completed.");
    }
    return body;
  }

  private async readTokenResponse(
    response: Response,
  ): Promise<Record<string, unknown>> {
    try {
      const body: unknown = await response.json();
      return typeof body === "object" && body !== null
        ? (body as Record<string, unknown>)
        : {};
    } catch {
      throw new HttpError(502, "Google returned an invalid token response.");
    }
  }
}
