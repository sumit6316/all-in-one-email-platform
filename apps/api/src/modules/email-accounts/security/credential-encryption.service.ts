import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "../../../config/env.ts";
import { HttpError } from "../../../errors/http-error.ts";

export interface EncryptionConfiguration {
  key?: string;
  keyVersion?: string;
}

export interface EncryptedValue {
  ciphertext: string;
  keyVersion: string;
}

export class CredentialEncryptionService {
  private readonly configuration: EncryptionConfiguration;

  constructor(configuration: EncryptionConfiguration = {}) {
    this.configuration = {
      key: configuration.key ?? env.TOKEN_ENCRYPTION_KEY,
      keyVersion: configuration.keyVersion ?? env.TOKEN_ENCRYPTION_KEY_VERSION,
    };
  }

  encrypt(plaintext: string, associatedData: string): EncryptedValue {
    const { key, keyVersion } = this.requireConfiguration();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from(associatedData, "utf8"));
    const encrypted = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();
    return {
      ciphertext: Buffer.concat([iv, tag, encrypted]).toString("base64"),
      keyVersion,
    };
  }

  decrypt(ciphertext: string, keyVersion: string, associatedData: string): string {
    const { key, keyVersion: configuredVersion } = this.requireConfiguration();
    if (keyVersion !== configuredVersion) {
      throw new HttpError(503, "Credential encryption key version is unavailable.");
    }

    try {
      const payload = Buffer.from(ciphertext, "base64");
      if (payload.length < 29) throw new Error("Invalid encrypted payload");
      const iv = payload.subarray(0, 12);
      const tag = payload.subarray(12, 28);
      const encrypted = payload.subarray(28);
      const decipher = createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAAD(Buffer.from(associatedData, "utf8"));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
    } catch {
      throw new HttpError(503, "Stored credentials could not be decrypted.");
    }
  }

  encryptJson(value: unknown, associatedData: string): EncryptedValue {
    return this.encrypt(JSON.stringify(value), associatedData);
  }

  decryptJson<T>(ciphertext: string, keyVersion: string, associatedData: string): T {
    try {
      return JSON.parse(this.decrypt(ciphertext, keyVersion, associatedData)) as T;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, "Stored credentials could not be read.");
    }
  }

  private requireConfiguration(): { key: Buffer; keyVersion: string } {
    const encodedKey = this.configuration.key;
    const keyVersion = this.configuration.keyVersion;
    if (!encodedKey || !keyVersion) {
      throw new HttpError(503, "Google credential encryption is not configured.", true);
    }
    const key = Buffer.from(encodedKey, "base64");
    if (key.length !== 32 || key.toString("base64") !== encodedKey) {
      throw new HttpError(503, "Google credential encryption configuration is invalid.", true);
    }
    return { key, keyVersion };
  }
}

export function credentialAssociatedData(tenantId: string, identityKey: string): string {
  return `email-account:${tenantId}:${identityKey}`;
}
