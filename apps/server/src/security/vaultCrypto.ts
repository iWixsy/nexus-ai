import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type VaultBackendType = 'windows-dpapi' | 'posix-0600-aes256gcm';

export interface EncryptedVaultRecord {
  ciphertextB64: string;
  ivB64: string;
  authTagB64: string;
  wrappedDekB64: string;
  dekIvB64: string;
  dekTagB64: string;
  maskedHint: string;
}

export interface VaultOptions {
  forcePosixFallback?: boolean;
}

/**
 * Cross-platform envelope secret vault:
 * - Windows: 256-bit Master KEK sealed by Windows DPAPI (CurrentUser) + per-row AES-256-GCM DEK with AAD.
 * - macOS / Linux: 256-bit Master KEK protected in a 0600 keyfile + HKDF machine/user binding + per-row AES-256-GCM DEK with AAD.
 */
export class NexusSecretVault {
  private readonly bridgeScriptPath: string;
  private readonly masterKekBlobPath: string;
  private readonly posixKeyPath: string;
  private readonly useWindowsDpapi: boolean;
  private cachedKek: Buffer | null = null;

  constructor(repoRoot: string, dataDir: string, options?: VaultOptions) {
    this.bridgeScriptPath = path.join(repoRoot, 'scripts', 'win', 'dpapi-bridge.ps1');
    this.masterKekBlobPath = path.join(dataDir, 'vault-kek.dpapi');
    this.posixKeyPath = path.join(dataDir, 'vault-kek.key');
    this.useWindowsDpapi =
      process.platform === 'win32' &&
      !options?.forcePosixFallback &&
      fs.existsSync(this.bridgeScriptPath);
  }

  public getBackendLabel(): VaultBackendType {
    return this.useWindowsDpapi ? 'windows-dpapi' : 'posix-0600-aes256gcm';
  }

  private invokeDpapi(mode: 'protect' | 'unprotect', payload: Buffer): Buffer {
    const reqJson =
      JSON.stringify({
        mode,
        payloadB64: payload.toString('base64'),
      }) + '\n';
    const proc = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', this.bridgeScriptPath],
      {
        input: reqJson,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 8000,
      }
    );
    if (proc.error) {
      throw new Error(`DPAPI bridge execution failed: ${proc.error.message}`);
    }
    if (proc.status !== 0) {
      throw new Error(`DPAPI bridge returned non-zero status (${proc.status}): ${(proc.stderr || '').trim()}`);
    }
    const parsed = JSON.parse(proc.stdout.trim()) as { ok: boolean; resultB64: string };
    if (!parsed.ok || !parsed.resultB64) {
      throw new Error('DPAPI bridge returned malformed response');
    }
    return Buffer.from(parsed.resultB64, 'base64');
  }

  public ensureInitialized(): boolean {
    try {
      const kek = this.getOrCreateKek();
      return kek.length === 32;
    } catch {
      return false;
    }
  }

  private derivePosixKek(rawSeed: Buffer): Buffer {
    let userName = 'local-user';
    try {
      userName = os.userInfo().username || 'local-user';
    } catch {
      userName = process.env.USER || process.env.USERNAME || 'local-user';
    }
    const info = Buffer.from(`nexus-ai-kek:${os.hostname()}:${userName}`, 'utf8');
    const salt = Buffer.from('NEXUS-AI-POSIX-VAULT-V1', 'utf8');
    const derived = crypto.hkdfSync('sha256', rawSeed, salt, info, 32);
    return Buffer.from(derived);
  }

  private getOrCreateKek(): Buffer {
    if (this.cachedKek && this.cachedKek.length === 32) {
      return this.cachedKek;
    }

    if (this.useWindowsDpapi) {
      if (fs.existsSync(this.masterKekBlobPath)) {
        const protectedBlob = fs.readFileSync(this.masterKekBlobPath);
        const unwrapped = this.invokeDpapi('unprotect', protectedBlob);
        if (unwrapped.length !== 32) {
          unwrapped.fill(0);
          throw new Error('Corrupted DPAPI KEK length');
        }
        this.cachedKek = unwrapped;
        return this.cachedKek;
      }

      fs.mkdirSync(path.dirname(this.masterKekBlobPath), { recursive: true });
      const freshKek = crypto.randomBytes(32);
      const protectedBlob = this.invokeDpapi('protect', freshKek);
      fs.writeFileSync(this.masterKekBlobPath, protectedBlob, { mode: 0o600 });
      this.cachedKek = freshKek;
      return this.cachedKek;
    }

    // POSIX (macOS / Linux) 0600 file-sealed KEK with machine/user HKDF binding
    fs.mkdirSync(path.dirname(this.posixKeyPath), { recursive: true });
    let rawSeed: Buffer;
    if (fs.existsSync(this.posixKeyPath)) {
      rawSeed = fs.readFileSync(this.posixKeyPath);
      if (rawSeed.length < 32) {
        rawSeed.fill(0);
        throw new Error('Corrupted POSIX vault key seed length');
      }
    } else {
      rawSeed = crypto.randomBytes(32);
      fs.writeFileSync(this.posixKeyPath, rawSeed, { mode: 0o600 });
      try {
        fs.chmodSync(this.posixKeyPath, 0o600);
      } catch {
        // Ignore chmod on platforms where POSIX mode bits are advisory
      }
    }

    try {
      this.cachedKek = this.derivePosixKek(rawSeed);
      return this.cachedKek;
    } finally {
      rawSeed.fill(0);
    }
  }

  public static maskSecret(secret: string): string {
    const trimmed = secret.trim();
    if (trimmed.length <= 4) {
      return '••••••••';
    }
    const last4 = trimmed.slice(-4);
    return `••••••••••••${last4}`;
  }

  public encryptSecret(connectorId: string, secretPlaintext: string): EncryptedVaultRecord {
    const kek = this.getOrCreateKek();
    const dek = crypto.randomBytes(32);
    const plainBuf = Buffer.from(secretPlaintext.trim(), 'utf8');

    try {
      const secretIv = crypto.randomBytes(12);
      const secretCipher = crypto.createCipheriv('aes-256-gcm', dek, secretIv);
      secretCipher.setAAD(Buffer.from(`nexus-secret:${connectorId}`, 'utf8'));
      const ciphertext = Buffer.concat([secretCipher.update(plainBuf), secretCipher.final()]);
      const authTag = secretCipher.getAuthTag();

      const dekIv = crypto.randomBytes(12);
      const dekCipher = crypto.createCipheriv('aes-256-gcm', kek, dekIv);
      dekCipher.setAAD(Buffer.from(`nexus-dek:${connectorId}`, 'utf8'));
      const wrappedDek = Buffer.concat([dekCipher.update(dek), dekCipher.final()]);
      const dekTag = dekCipher.getAuthTag();

      return {
        ciphertextB64: ciphertext.toString('base64'),
        ivB64: secretIv.toString('base64'),
        authTagB64: authTag.toString('base64'),
        wrappedDekB64: wrappedDek.toString('base64'),
        dekIvB64: dekIv.toString('base64'),
        dekTagB64: dekTag.toString('base64'),
        maskedHint: NexusSecretVault.maskSecret(secretPlaintext),
      };
    } finally {
      dek.fill(0);
      plainBuf.fill(0);
    }
  }

  public decryptSecret(
    connectorId: string,
    record: Omit<EncryptedVaultRecord, 'maskedHint'>
  ): string {
    const kek = this.getOrCreateKek();
    const dekDecipher = crypto.createDecipheriv(
      'aes-256-gcm',
      kek,
      Buffer.from(record.dekIvB64, 'base64')
    );
    dekDecipher.setAAD(Buffer.from(`nexus-dek:${connectorId}`, 'utf8'));
    dekDecipher.setAuthTag(Buffer.from(record.dekTagB64, 'base64'));
    const dek = Buffer.concat([
      dekDecipher.update(Buffer.from(record.wrappedDekB64, 'base64')),
      dekDecipher.final(),
    ]);

    try {
      const secretDecipher = crypto.createDecipheriv(
        'aes-256-gcm',
        dek,
        Buffer.from(record.ivB64, 'base64')
      );
      secretDecipher.setAAD(Buffer.from(`nexus-secret:${connectorId}`, 'utf8'));
      secretDecipher.setAuthTag(Buffer.from(record.authTagB64, 'base64'));
      const plainBuf = Buffer.concat([
        secretDecipher.update(Buffer.from(record.ciphertextB64, 'base64')),
        secretDecipher.final(),
      ]);
      try {
        return plainBuf.toString('utf8');
      } finally {
        plainBuf.fill(0);
      }
    } finally {
      dek.fill(0);
    }
  }

  public dispose(): void {
    if (this.cachedKek) {
      this.cachedKek.fill(0);
      this.cachedKek = null;
    }
  }
}

export { NexusSecretVault as WindowsDpapiVault };
