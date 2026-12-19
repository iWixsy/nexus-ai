import type Database from 'better-sqlite3';
import type {
  BillingMode,
  ConnectorSummaryItem,
  LocalModelRuntimeStatus,
} from '@nexus/shared';
import { safeCloudFetch } from '../security/httpGuards.js';
import type { WindowsDpapiVault } from '../security/vaultCrypto.js';
import { NexusDomainError } from './ingestAndAgentService.js';

type ConnectorId = ConnectorSummaryItem['id'];

const VALID_CONNECTOR_IDS = new Set<string>([
  'openai_admin',
  'anthropic_admin',
  'vercel_api',
  'github_pat',
]);

export class CloudAndRuntimeService {
  private cachedRuntimes: { expiresAt: number; items: LocalModelRuntimeStatus[] } | null = null;

  constructor(
    private readonly getDb: () => Database.Database,
    private readonly vault: WindowsDpapiVault
  ) {}

  public async detectLocalRuntimes(forceRefresh = false): Promise<LocalModelRuntimeStatus[]> {
    if (!forceRefresh && this.cachedRuntimes && Date.now() < this.cachedRuntimes.expiresAt) {
      return this.cachedRuntimes.items;
    }

    const checkedAt = new Date().toISOString();
    const [ollama, lmstudio] = await Promise.all([
      this.probeOllama(checkedAt),
      this.probeLmStudio(checkedAt),
    ]);

    const items = [ollama, lmstudio];
    this.cachedRuntimes = {
      expiresAt: Date.now() + 12_000,
      items,
    };
    return items;
  }

  private async probeOllama(checkedAt: string): Promise<LocalModelRuntimeStatus> {
    const endpoint = 'http://127.0.0.1:11434/api/tags';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 750);
    try {
      const res = await fetch(endpoint, { method: 'GET', redirect: 'manual', signal: controller.signal });
      if (!res.ok) {
        return { id: 'ollama', name: 'Ollama Local Runtime', endpoint, detected: false, models: [], checkedAt };
      }
      const data = (await res.json()) as { models?: Array<{ name?: string }> };
      const models = Array.isArray(data.models)
        ? data.models
            .map((m) => m.name)
            .filter((n): n is string => typeof n === 'string' && n.length > 0)
        : [];
      return {
        id: 'ollama',
        name: 'Ollama Local Runtime',
        endpoint,
        detected: true,
        models,
        checkedAt,
      };
    } catch {
      return {
        id: 'ollama',
        name: 'Ollama Local Runtime',
        endpoint,
        detected: false,
        models: [],
        checkedAt,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async probeLmStudio(checkedAt: string): Promise<LocalModelRuntimeStatus> {
    const endpoint = 'http://127.0.0.1:1234/v1/models';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 750);
    try {
      const res = await fetch(endpoint, { method: 'GET', redirect: 'manual', signal: controller.signal });
      if (!res.ok) {
        return { id: 'lmstudio', name: 'LM Studio OpenAI Server', endpoint, detected: false, models: [], checkedAt };
      }
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = Array.isArray(data.data)
        ? data.data
            .map((m) => m.id)
            .filter((n): n is string => typeof n === 'string' && n.length > 0)
        : [];
      return {
        id: 'lmstudio',
        name: 'LM Studio OpenAI Server',
        endpoint,
        detected: true,
        models,
        checkedAt,
      };
    } catch {
      return {
        id: 'lmstudio',
        name: 'LM Studio OpenAI Server',
        endpoint,
        detected: false,
        models: [],
        checkedAt,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public listConnectors(): ConnectorSummaryItem[] {
    const rows = this.getDb()
      .prepare(
        `
        SELECT
          c.id,
          c.name,
          c.allowed_host AS allowedHost,
          c.billing_mode AS billingMode,
          c.enabled,
          c.sync_interval_minutes AS syncIntervalMinutes,
          c.endpoint_path AS endpointPath,
          c.organization_filter AS organizationFilter,
          c.notes,
          c.last_synced_at AS lastSyncedAt,
          c.last_status AS lastStatus,
          c.last_error AS lastError,
          v.masked_hint AS maskedKeyHint
        FROM connector_configs c
        LEFT JOIN vault_credentials v ON v.connector_id = c.id
        ORDER BY c.id ASC
        `
      )
      .all() as Array<{
      id: ConnectorId;
      name: string;
      allowedHost: string;
      billingMode: BillingMode;
      enabled: number;
      syncIntervalMinutes: number;
      endpointPath: string;
      organizationFilter: string;
      notes: string;
      lastSyncedAt: string | null;
      lastStatus: string;
      lastError: string | null;
      maskedKeyHint: string | null;
    }>;

    return rows.map((r) => {
      const hasVaultKey = Boolean(r.maskedKeyHint);
      let normalizedStatus: ConnectorSummaryItem['lastStatus'] = 'unconfigured';
      if (r.lastStatus === 'healthy' || r.lastStatus === 'error' || r.lastStatus === 'ready') {
        normalizedStatus = r.lastStatus;
      } else if (hasVaultKey) {
        normalizedStatus = 'ready';
      }

      return {
        id: r.id,
        name: r.name,
        allowedHost: r.allowedHost,
        billingMode: r.billingMode,
        enabled: Boolean(r.enabled),
        hasVaultKey,
        maskedKeyHint: r.maskedKeyHint ?? null,
        syncIntervalMinutes: r.syncIntervalMinutes,
        endpointPath: r.endpointPath,
        organizationFilter: r.organizationFilter,
        notes: r.notes,
        lastSyncedAt: r.lastSyncedAt,
        lastStatus: normalizedStatus,
        lastError: r.lastError,
      };
    });
  }

  public upsertVaultCredential(input: {
    connectorId: ConnectorId;
    label: string;
    secretValue: string;
  }): ConnectorSummaryItem {
    if (!VALID_CONNECTOR_IDS.has(input.connectorId)) {
      throw new NexusDomainError(400, 'INVALID_CONNECTOR_ID', 'Geçersiz bulut bağlayıcı kimliği.');
    }

    const encrypted = this.vault.encryptSecret(input.connectorId, input.secretValue);
    const now = new Date().toISOString();
    const sqlite = this.getDb();

    const tx = sqlite.transaction(() => {
      sqlite
        .prepare(
          `
          INSERT INTO vault_credentials (
            connector_id, label, ciphertext_b64, iv_b64, auth_tag_b64,
            wrapped_dek_b64, dek_iv_b64, dek_tag_b64, masked_hint, created_at, updated_at
          ) VALUES (
            @connectorId, @label, @ciphertextB64, @ivB64, @authTagB64,
            @wrappedDekB64, @dekIvB64, @dekTagB64, @maskedHint, @now, @now
          )
          ON CONFLICT(connector_id) DO UPDATE SET
            label = excluded.label,
            ciphertext_b64 = excluded.ciphertext_b64,
            iv_b64 = excluded.iv_b64,
            auth_tag_b64 = excluded.auth_tag_b64,
            wrapped_dek_b64 = excluded.wrapped_dek_b64,
            dek_iv_b64 = excluded.dek_iv_b64,
            dek_tag_b64 = excluded.dek_tag_b64,
            masked_hint = excluded.masked_hint,
            updated_at = excluded.updated_at
          `
        )
        .run({
          connectorId: input.connectorId,
          label: input.label.trim(),
          ...encrypted,
          now,
        });

      sqlite
        .prepare(
          `
          UPDATE connector_configs SET
            last_status = 'ready',
            last_error = NULL,
            updated_at = ?
          WHERE id = ?
          `
        )
        .run(now, input.connectorId);
    });

    tx();
    const updated = this.listConnectors().find((c) => c.id === input.connectorId);
    if (!updated) {
      throw new NexusDomainError(404, 'CONNECTOR_NOT_FOUND', 'Bağlayıcı kaydı bulunamadı.');
    }
    return updated;
  }

  public deleteVaultCredential(connectorId: string): ConnectorSummaryItem {
    if (!VALID_CONNECTOR_IDS.has(connectorId)) {
      throw new NexusDomainError(400, 'INVALID_CONNECTOR_ID', 'Geçersiz bulut bağlayıcı kimliği.');
    }

    const sqlite = this.getDb();
    const now = new Date().toISOString();
    const tx = sqlite.transaction(() => {
      sqlite.prepare('DELETE FROM vault_credentials WHERE connector_id = ?').run(connectorId);
      sqlite
        .prepare(
          `
          UPDATE connector_configs SET
            enabled = 0,
            last_status = 'unconfigured',
            last_error = NULL,
            updated_at = ?
          WHERE id = ?
          `
        )
        .run(now, connectorId);
    });
    tx();

    const updated = this.listConnectors().find((c) => c.id === connectorId);
    if (!updated) {
      throw new NexusDomainError(404, 'CONNECTOR_NOT_FOUND', 'Bağlayıcı kaydı bulunamadı.');
    }
    return updated;
  }

  public updateConnectorConfig(
    connectorId: string,
    input: {
      enabled: boolean;
      syncIntervalMinutes: number;
      endpointPath?: string;
      organizationFilter?: string;
      notes?: string;
    }
  ): ConnectorSummaryItem {
    if (!VALID_CONNECTOR_IDS.has(connectorId)) {
      throw new NexusDomainError(400, 'INVALID_CONNECTOR_ID', 'Geçersiz bulut bağlayıcı kimliği.');
    }

    if (input.endpointPath !== undefined) {
      const ep = input.endpointPath.trim();
      if (!ep.startsWith('/') || ep.includes('..') || ep.includes('://') || ep.startsWith('//')) {
        throw new NexusDomainError(
          400,
          'INVALID_ENDPOINT_PATH',
          'Endpoint yolu "/" ile başlamalı ve protokol veya üst dizin içermemelidir.'
        );
      }
    }

    const sqlite = this.getDb();
    const now = new Date().toISOString();
    sqlite
      .prepare(
        `
        UPDATE connector_configs SET
          enabled = ?,
          sync_interval_minutes = ?,
          endpoint_path = COALESCE(?, endpoint_path),
          organization_filter = COALESCE(?, organization_filter),
          notes = COALESCE(?, notes),
          updated_at = ?
        WHERE id = ?
        `
      )
      .run(
        input.enabled ? 1 : 0,
        input.syncIntervalMinutes,
        input.endpointPath?.trim() ?? null,
        input.organizationFilter ?? null,
        input.notes ?? null,
        now,
        connectorId
      );

    const updated = this.listConnectors().find((c) => c.id === connectorId);
    if (!updated) {
      throw new NexusDomainError(404, 'CONNECTOR_NOT_FOUND', 'Bağlayıcı kaydı bulunamadı.');
    }
    return updated;
  }

  public async testConnector(connectorId: string): Promise<{
    connector: ConnectorSummaryItem;
    httpStatus: number;
    ok: boolean;
  }> {
    if (!VALID_CONNECTOR_IDS.has(connectorId)) {
      throw new NexusDomainError(400, 'INVALID_CONNECTOR_ID', 'Geçersiz bulut bağlayıcı kimliği.');
    }

    const sqlite = this.getDb();
    const config = sqlite
      .prepare(
        `
        SELECT
          id,
          allowed_host AS allowedHost,
          endpoint_path AS endpointPath,
          organization_filter AS organizationFilter
        FROM connector_configs
        WHERE id = ?
        `
      )
      .get(connectorId) as
      | {
          id: ConnectorId;
          allowedHost: string;
          endpointPath: string;
          organizationFilter: string;
        }
      | undefined;

    if (!config) {
      throw new NexusDomainError(404, 'CONNECTOR_NOT_FOUND', 'Bağlayıcı bulunamadı.');
    }

    const vaultRow = sqlite
      .prepare(
        `
        SELECT
          ciphertext_b64 AS ciphertextB64,
          iv_b64 AS ivB64,
          auth_tag_b64 AS authTagB64,
          wrapped_dek_b64 AS wrappedDekB64,
          dek_iv_b64 AS dekIvB64,
          dek_tag_b64 AS dekTagB64
        FROM vault_credentials
        WHERE connector_id = ?
        `
      )
      .get(connectorId) as
      | {
          ciphertextB64: string;
          ivB64: string;
          authTagB64: string;
          wrappedDekB64: string;
          dekIvB64: string;
          dekTagB64: string;
        }
      | undefined;

    if (!vaultRow) {
      throw new NexusDomainError(
        400,
        'VAULT_KEY_MISSING',
        'Bu bağlayıcı için DPAPI kasasında kayıtlı bir API anahtarı bulunamadı.'
      );
    }

    const secret = this.vault.decryptSecret(connectorId, vaultRow);
    const now = new Date().toISOString();
    const targetUrl = `https://${config.allowedHost}${config.endpointPath}`;

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'User-Agent': 'NEXUS-AI-FlightDeck/1.0',
    };

    if (connectorId === 'anthropic_admin') {
      headers['x-api-key'] = secret;
      headers['anthropic-version'] = '2023-06-01';
    } else {
      headers['Authorization'] = `Bearer ${secret}`;
      if (connectorId === 'openai_admin' && config.organizationFilter.trim()) {
        headers['OpenAI-Organization'] = config.organizationFilter.trim();
      }
      if (connectorId === 'github_pat') {
        headers['Accept'] = 'application/vnd.github+json';
      }
    }

    try {
      const response = await safeCloudFetch(targetUrl, {
        method: 'GET',
        headers,
        timeoutMs: 10_000,
      });

      const statusLabel = response.ok ? 'healthy' : 'error';
      const errLabel = response.ok ? null : `HTTP ${response.status} yanıtı alındı`;

      sqlite
        .prepare(
          `
          UPDATE connector_configs SET
            last_synced_at = ?,
            last_status = ?,
            last_error = ?,
            updated_at = ?
          WHERE id = ?
          `
        )
        .run(now, statusLabel, errLabel, now, connectorId);

      if (response.ok && connectorId === 'vercel_api') {
        this.ingestVercelDeploymentsPreview(response.json, now);
      }

      const updated = this.listConnectors().find((c) => c.id === connectorId)!;
      return {
        connector: updated,
        httpStatus: response.status,
        ok: response.ok,
      };
    } catch (err) {
      // Scrub secret just in case any error message echoed headers
      const rawMsg = err instanceof Error ? err.message : 'Bağlantı testi başarısız oldu';
      const sanitizedMsg = rawMsg.split(secret).join('[REDACTED]').slice(0, 220);

      sqlite
        .prepare(
          `
          UPDATE connector_configs SET
            last_synced_at = ?,
            last_status = 'error',
            last_error = ?,
            updated_at = ?
          WHERE id = ?
          `
        )
        .run(now, sanitizedMsg, now, connectorId);

      const updated = this.listConnectors().find((c) => c.id === connectorId)!;
      return {
        connector: updated,
        httpStatus: 0,
        ok: false,
      };
    }
  }

  private ingestVercelDeploymentsPreview(payload: unknown, fallbackIso: string): void {
    if (!payload || typeof payload !== 'object') return;
    const deployments = (payload as { deployments?: Array<Record<string, unknown>> }).deployments;
    if (!Array.isArray(deployments)) return;

    const sqlite = this.getDb();
    const stmt = sqlite.prepare(
      `
      INSERT INTO activity_events (
        id, external_id, event_type, platform, title, subtitle,
        project_id, agent_id, task_id, model, billing_mode, token_accuracy,
        uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        real_api_cost_usd, shadow_api_value_usd, duration_ms, occurred_at
      ) VALUES (
        ?, ?, 'deploy', 'vercel', ?, ?,
        NULL, NULL, NULL, NULL, 'LOCAL_FREE', 'NOT_APPLICABLE',
        NULL, NULL, NULL, NULL, NULL,
        0, 0, NULL, ?
      )
      ON CONFLICT(platform, external_id) DO NOTHING
      `
    );

    const tx = sqlite.transaction(() => {
      for (const dep of deployments.slice(0, 25)) {
        const uid = typeof dep.uid === 'string' ? dep.uid : null;
        const name = typeof dep.name === 'string' ? dep.name : 'vercel-app';
        const state = typeof dep.state === 'string' ? dep.state : 'READY';
        const createdMs = typeof dep.created === 'number' ? dep.created : null;
        if (!uid) continue;
        const occurredAt = createdMs ? new Date(createdMs).toISOString() : fallbackIso;
        stmt.run(
          `act-vercel-${uid.slice(0, 32)}`,
          uid,
          `Vercel Dağıtımı · ${name}`,
          `Durum: ${state}`,
          occurredAt
        );
      }
    });
    tx();
  }
}
