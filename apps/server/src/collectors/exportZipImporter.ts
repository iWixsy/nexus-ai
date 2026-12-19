import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { unzipSync } from 'fflate';
import { compute5DCostUsd, matchPricingRule } from '../db/pricingSeed.js';
import type { WorkspacePathResolver } from '../domain/workspaceResolver.js';
import {
  extractFirstMeaningfulTitle,
  loadPricingCatalog,
  normalizeIsoTimestamp,
  recomputeTaskFromTurns,
  resolveSafeProjectId,
} from './collectorUtils.js';

const MAX_ZIP_COMPRESSED_BYTES = 150 * 1024 * 1024; // 150 MB
const MAX_ZIP_UNCOMPRESSED_BYTES = 400 * 1024 * 1024; // 400 MB

interface ChatGptNode {
  id?: string;
  parent?: string | null;
  children?: string[];
  message?: {
    id?: string;
    author?: { role?: string };
    create_time?: number | null;
    content?: {
      parts?: Array<string | Record<string, unknown>>;
      text?: string;
    };
    metadata?: {
      model_slug?: string;
    };
  } | null;
}

interface RawChatGptConversation {
  id?: string;
  conversation_id?: string;
  title?: string;
  create_time?: number | null;
  update_time?: number | null;
  default_model_slug?: string;
  mapping?: Record<string, ChatGptNode>;
}

interface RawClaudeMessage {
  uuid?: string;
  sender?: string;
  text?: string;
  content?: Array<{ type?: string; text?: string }>;
  created_at?: string;
}

interface RawClaudeConversation {
  uuid?: string;
  name?: string;
  model?: string;
  created_at?: string;
  updated_at?: string;
  chat_messages?: RawClaudeMessage[];
}

export interface ZipImportResult {
  batchId: string;
  sourceType: 'chatgpt_export' | 'claude_export';
  fileName: string;
  conversationsImported: number;
  turnsImported: number;
}

function estimateTokensDeterministic(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.max(1, Math.ceil(trimmed.length / 3.8));
}

function unixSecondsToIso(sec: number | null | undefined, fallbackIso: string): string {
  if (typeof sec === 'number' && Number.isFinite(sec) && sec > 946684800) {
    return new Date(sec * 1000).toISOString();
  }
  return fallbackIso;
}

function isZipEntrySafe(entryName: string): boolean {
  if (!entryName) return false;
  if (entryName.includes('\0')) return false;
  if (entryName.startsWith('/') || entryName.startsWith('\\') || entryName.includes(':')) {
    return false;
  }
  const normalized = entryName.replace(/\\/g, '/');
  const segments = normalized.split('/');
  if (segments.some((seg) => seg === '..')) {
    return false;
  }
  return true;
}

import { NexusDomainError } from './ingestAndAgentService.js';

const MAX_ZIP_ENTRIES = 10_000;
const MAX_COMPRESSION_RATIO = 100;

export class ExportZipImporter {
  constructor(
    private readonly getDb: () => Database.Database,
    private readonly resolver: WorkspacePathResolver
  ) {}

  public importZipBuffer(fileName: string, zipBuffer: Buffer): ZipImportResult {
    if (zipBuffer.byteLength === 0) {
      throw new NexusDomainError(400, 'EMPTY_ZIP', 'Yüklenen ZIP dosyası boş.');
    }
    if (zipBuffer.byteLength > MAX_ZIP_COMPRESSED_BYTES) {
      throw new NexusDomainError(413, 'ZIP_TOO_LARGE', 'ZIP dosyası 150 MB güvenlik sınırını aşıyor.');
    }

    let cumulativeUncompressedBytes = 0;
    let entryCount = 0;

    const extracted = unzipSync(new Uint8Array(zipBuffer), {
      filter: (file) => {
        entryCount += 1;
        if (entryCount > MAX_ZIP_ENTRIES) {
          throw new NexusDomainError(400, 'ZIP_TOO_MANY_ENTRIES', 'ZIP arşivi 10.000 dosya güvenlik sınırını aşıyor.');
        }
        if (!isZipEntrySafe(file.name)) {
          throw new NexusDomainError(
            400,
            'ZIP_SLIP_BLOCKED',
            `Güvenlik ihlali: ZIP içinde geçersiz dosya yolu algılandı (${file.name}).`
          );
        }
        const origSize = file.originalSize ?? 0;
        const compSize = Math.max(1, file.size ?? 1);
        if (origSize > 1_048_576 && origSize / compSize > MAX_COMPRESSION_RATIO) {
          throw new NexusDomainError(
            400,
            'ZIP_BOMB_RATIO',
            'Güvenlik ihlali: ZIP sıkıştırma oranı 100:1 güvenlik sınırını aşıyor (Zip Bomb koruması).'
          );
        }
        cumulativeUncompressedBytes += origSize;
        if (cumulativeUncompressedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
          throw new NexusDomainError(
            400,
            'ZIP_BOMB_SIZE',
            'ZIP açılmış boyutu 400 MB güvenlik sınırını aşıyor (Zip Bomb koruması).'
          );
        }
        const normalized = file.name.replace(/\\/g, '/').toLowerCase();
        return normalized === 'conversations.json' || normalized.endsWith('/conversations.json');
      },
    });

    const convKey = Object.keys(extracted).find((k) =>
      k.replace(/\\/g, '/').toLowerCase().endsWith('conversations.json')
    );

    if (!convKey || !extracted[convKey]) {
      throw new NexusDomainError(
        400,
        'MISSING_CONVERSATIONS_JSON',
        'ZIP arşivi içinde resmi conversations.json dosyası bulunamadı.'
      );
    }

    const rawBytes = extracted[convKey]!;
    if (rawBytes.byteLength > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new NexusDomainError(400, 'ZIP_BOMB_SIZE', 'conversations.json boyutu 400 MB sınırını aşıyor.');
    }

    const jsonText = Buffer.from(rawBytes).toString('utf8');
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(jsonText);
    } catch {
      throw new NexusDomainError(400, 'INVALID_EXPORT_JSON', 'conversations.json geçerli bir JSON formatında değil.');
    }

    if (!Array.isArray(parsedJson)) {
      throw new NexusDomainError(400, 'INVALID_EXPORT_ROOT', 'conversations.json kök yapısı dizi (array) olmalıdır.');
    }

    const sampleFirst = parsedJson[0] as Record<string, unknown> | undefined;
    const isClaude =
      sampleFirst !== undefined &&
      sampleFirst !== null &&
      typeof sampleFirst === 'object' &&
      Array.isArray(sampleFirst.chat_messages);

    if (isClaude) {
      return this.persistClaudeConversations(
        fileName,
        parsedJson as RawClaudeConversation[]
      );
    }

    return this.persistChatGptConversations(
      fileName,
      parsedJson as RawChatGptConversation[]
    );
  }

  private ensureExportAgent(
    sqlite: Database.Database,
    agentId: string,
    name: string,
    platform: string,
    defaultModel: string,
    now: string
  ): void {
    sqlite
      .prepare(
        `
        INSERT INTO agents (
          id, name, role_title, agent_class, status, platform, default_model, created_at, updated_at
        ) VALUES (?, ?, 'Official Web Export Archive', 'OBSERVABLE_AGENT', 'Completed', ?, ?, ?, ?)
        ON CONFLICT(id) DO NOTHING
        `
      )
      .run(agentId, name, platform, defaultModel, now, now);
  }

  private persistChatGptConversations(
    fileName: string,
    conversations: RawChatGptConversation[]
  ): ZipImportResult {
    const sqlite = this.getDb();
    const now = new Date().toISOString();
    const pricingCatalog = loadPricingCatalog(sqlite);
    const agentId = 'chatgpt-web-export';
    this.ensureExportAgent(sqlite, agentId, 'ChatGPT Web (Official Export)', 'chatgpt_export', 'gpt-4o', now);

    let conversationsImported = 0;
    let turnsImported = 0;

    const upsertTaskStmt = sqlite.prepare(
      `
      INSERT INTO tasks (
        id, external_id, platform, title, summary, status, project_id, agent_id,
        primary_model, billing_mode, token_accuracy,
        uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        turn_count, real_api_cost_usd, shadow_api_value_usd, duration_ms, source_file, started_at, updated_at
      ) VALUES (
        @id, @externalId, 'chatgpt_export', @title, @summary, 'completed', @projectId, @agentId,
        @primaryModel, 'SUBSCRIPTION_QUOTA', 'ESTIMATED_TOKENIZER',
        0, 0, 0, 0, 0,
        0, 0, 0, 0, @sourceFile, @startedAt, @updatedAt
      )
      ON CONFLICT(platform, external_id) DO UPDATE SET
        title = excluded.title,
        summary = excluded.summary,
        updated_at = excluded.updated_at
      `
    );

    const insertTurnStmt = sqlite.prepare(
      `
      INSERT INTO task_turns (
        id, task_id, turn_index, external_turn_id, platform, project_id, agent_id,
        model, billing_mode, token_accuracy,
        uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        cache_hit_ratio, real_api_cost_usd, shadow_api_value_usd, duration_ms,
        tool_calls_json, summary, occurred_at
      ) VALUES (
        @id, @taskId, @turnIndex, @externalTurnId, 'chatgpt_export', @projectId, @agentId,
        @model, 'SUBSCRIPTION_QUOTA', 'ESTIMATED_TOKENIZER',
        @uncachedInputTokens, 0, 0, @outputTokens, 0,
        0, 0, @shadowApiValueUsd, 0,
        '[]', @summary, @occurredAt
      )
      ON CONFLICT(task_id, external_turn_id) DO UPDATE SET
        uncached_input_tokens = excluded.uncached_input_tokens,
        output_tokens = excluded.output_tokens,
        shadow_api_value_usd = excluded.shadow_api_value_usd
      `
    );

    const batchId = `imp-${crypto.randomUUID()}`;

    const tx = sqlite.transaction(() => {
      for (let cIdx = 0; cIdx < conversations.length; cIdx++) {
        const conv = conversations[cIdx]!;
        if (!conv || typeof conv !== 'object' || !conv.mapping) continue;

        const externalId =
          conv.id ||
          conv.conversation_id ||
          crypto
            .createHash('sha256')
            .update(`${conv.title ?? 'conv'}-${conv.create_time ?? cIdx}`)
            .digest('hex');

        const startedAt = unixSecondsToIso(conv.create_time, now);
        const updatedAt = unixSecondsToIso(conv.update_time, startedAt);
        const defaultModel = conv.default_model_slug || 'gpt-4o';

        const orderedMessages = Object.values(conv.mapping)
          .map((n) => n?.message)
          .filter((m): m is NonNullable<ChatGptNode['message']> => Boolean(m && m.author?.role))
          .sort((a, b) => (a.create_time ?? 0) - (b.create_time ?? 0));

        if (orderedMessages.length === 0) continue;

        let pendingUserText = '';
        const pairedTurns: Array<{
          extTurnId: string;
          model: string;
          inputTok: number;
          outputTok: number;
          summary: string;
          occurredAt: string;
        }> = [];

        for (let mIdx = 0; mIdx < orderedMessages.length; mIdx++) {
          const msg = orderedMessages[mIdx]!;
          const role = msg.author?.role ?? '';
          const partsText = Array.isArray(msg.content?.parts)
            ? msg.content.parts
                .map((p) => (typeof p === 'string' ? p : ''))
                .join('\n')
                .trim()
            : (msg.content?.text ?? '').trim();

          if (!partsText) continue;

          if (role === 'user') {
            pendingUserText = pendingUserText ? `${pendingUserText}\n${partsText}` : partsText;
          } else if (role === 'assistant') {
            const inputTok = Math.max(1, estimateTokensDeterministic(pendingUserText || conv.title || 'prompt'));
            const outputTok = Math.max(1, estimateTokensDeterministic(partsText));
            const model = msg.metadata?.model_slug || defaultModel;
            const occurredAt = unixSecondsToIso(msg.create_time, updatedAt);

            pairedTurns.push({
              extTurnId: msg.id || `msg-${mIdx}`,
              model,
              inputTok,
              outputTok,
              summary: partsText.slice(0, 220),
              occurredAt,
            });
            pendingUserText = '';
          }
        }

        if (pairedTurns.length === 0) continue;

        const title = extractFirstMeaningfulTitle(
          conv.title || pairedTurns[0]?.summary || 'ChatGPT Sohbeti',
          'ChatGPT Sohbeti'
        );
        const projectId = resolveSafeProjectId(this.resolver, [conv.title, pairedTurns[0]?.summary]);
        const taskId = `cgpt-task-${externalId.slice(0, 36)}`;

        upsertTaskStmt.run({
          id: taskId,
          externalId,
          title,
          summary: pairedTurns[0]!.summary,
          projectId,
          agentId,
          primaryModel: pairedTurns[0]!.model,
          sourceFile: fileName,
          startedAt,
          updatedAt,
        });

        for (let tIdx = 0; tIdx < pairedTurns.length; tIdx++) {
          const pt = pairedTurns[tIdx]!;
          const rule = matchPricingRule(pricingCatalog, pt.model, pt.occurredAt);
          const cost5D = compute5DCostUsd(rule, {
            uncachedInputTokens: pt.inputTok,
            cachedInputTokens: 0,
            cacheWriteTokens: 0,
            outputTokens: pt.outputTok,
            reasoningTokens: 0,
          });

          insertTurnStmt.run({
            id: `cgpt-turn-${externalId.slice(0, 16)}-${tIdx}`,
            taskId,
            turnIndex: tIdx,
            externalTurnId: pt.extTurnId,
            projectId,
            agentId,
            model: pt.model,
            uncachedInputTokens: pt.inputTok,
            outputTokens: pt.outputTok,
            shadowApiValueUsd: cost5D.actualUsd,
            summary: pt.summary,
            occurredAt: pt.occurredAt,
          });
          turnsImported += 1;
        }

        recomputeTaskFromTurns(sqlite, taskId);
        conversationsImported += 1;
      }

      sqlite
        .prepare(
          `
          INSERT INTO import_batches (
            id, source_type, file_name, conversations_imported, turns_imported, imported_at
          ) VALUES (?, 'chatgpt_export', ?, ?, ?, ?)
          `
        )
        .run(batchId, fileName.slice(0, 200), conversationsImported, turnsImported, now);

      sqlite
        .prepare(
          `
          INSERT INTO activity_events (
            id, external_id, event_type, platform, title, subtitle,
            project_id, agent_id, task_id, model, billing_mode, token_accuracy,
            uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
            real_api_cost_usd, shadow_api_value_usd, duration_ms, occurred_at
          ) VALUES (
            ?, ?, 'import', 'chatgpt_export', ?, ?,
            NULL, ?, NULL, 'gpt-4o', 'SUBSCRIPTION_QUOTA', 'NOT_APPLICABLE',
            NULL, NULL, NULL, NULL, NULL,
            0, 0, NULL, ?
          )
          `
        )
        .run(
          `act-${batchId}`,
          batchId,
          `ChatGPT Resmi Dışa Aktarım Yüklendi (${conversationsImported} sohbet)`,
          `${fileName} · ${turnsImported} tur ESTIMATED_TOKENIZER olarak işlendi`,
          agentId,
          now
        );
    });

    tx();

    return {
      batchId,
      sourceType: 'chatgpt_export',
      fileName,
      conversationsImported,
      turnsImported,
    };
  }

  private persistClaudeConversations(
    fileName: string,
    conversations: RawClaudeConversation[]
  ): ZipImportResult {
    const sqlite = this.getDb();
    const now = new Date().toISOString();
    const pricingCatalog = loadPricingCatalog(sqlite);
    const agentId = 'claude-web-export';
    this.ensureExportAgent(
      sqlite,
      agentId,
      'Claude Web (Official Export)',
      'claude_export',
      'claude-sonnet-4',
      now
    );

    let conversationsImported = 0;
    let turnsImported = 0;

    const upsertTaskStmt = sqlite.prepare(
      `
      INSERT INTO tasks (
        id, external_id, platform, title, summary, status, project_id, agent_id,
        primary_model, billing_mode, token_accuracy,
        uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        turn_count, real_api_cost_usd, shadow_api_value_usd, duration_ms, source_file, started_at, updated_at
      ) VALUES (
        @id, @externalId, 'claude_export', @title, @summary, 'completed', @projectId, @agentId,
        @primaryModel, 'SUBSCRIPTION_QUOTA', 'ESTIMATED_TOKENIZER',
        0, 0, 0, 0, 0,
        0, 0, 0, 0, @sourceFile, @startedAt, @updatedAt
      )
      ON CONFLICT(platform, external_id) DO UPDATE SET
        title = excluded.title,
        summary = excluded.summary,
        updated_at = excluded.updated_at
      `
    );

    const insertTurnStmt = sqlite.prepare(
      `
      INSERT INTO task_turns (
        id, task_id, turn_index, external_turn_id, platform, project_id, agent_id,
        model, billing_mode, token_accuracy,
        uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
        cache_hit_ratio, real_api_cost_usd, shadow_api_value_usd, duration_ms,
        tool_calls_json, summary, occurred_at
      ) VALUES (
        @id, @taskId, @turnIndex, @externalTurnId, 'claude_export', @projectId, @agentId,
        @model, 'SUBSCRIPTION_QUOTA', 'ESTIMATED_TOKENIZER',
        @uncachedInputTokens, 0, 0, @outputTokens, 0,
        0, 0, @shadowApiValueUsd, 0,
        '[]', @summary, @occurredAt
      )
      ON CONFLICT(task_id, external_turn_id) DO UPDATE SET
        uncached_input_tokens = excluded.uncached_input_tokens,
        output_tokens = excluded.output_tokens,
        shadow_api_value_usd = excluded.shadow_api_value_usd
      `
    );

    const batchId = `imp-${crypto.randomUUID()}`;

    const tx = sqlite.transaction(() => {
      for (let cIdx = 0; cIdx < conversations.length; cIdx++) {
        const conv = conversations[cIdx]!;
        if (!conv || !Array.isArray(conv.chat_messages) || conv.chat_messages.length === 0) {
          continue;
        }

        const externalId =
          conv.uuid ||
          crypto
            .createHash('sha256')
            .update(`${conv.name ?? 'claude'}-${conv.created_at ?? cIdx}`)
            .digest('hex');

        const startedAt = normalizeIsoTimestamp(conv.created_at, now);
        const updatedAt = normalizeIsoTimestamp(conv.updated_at, startedAt);
        const model = conv.model || 'claude-sonnet-4';

        let pendingHuman = '';
        const pairedTurns: Array<{
          extTurnId: string;
          inputTok: number;
          outputTok: number;
          summary: string;
          occurredAt: string;
        }> = [];

        for (let mIdx = 0; mIdx < conv.chat_messages.length; mIdx++) {
          const msg = conv.chat_messages[mIdx]!;
          const bodyText =
            (typeof msg.text === 'string' && msg.text.trim()) ||
            (Array.isArray(msg.content)
              ? msg.content
                  .map((c) => c?.text ?? '')
                  .join('\n')
                  .trim()
              : '');

          if (!bodyText) continue;

          if (msg.sender === 'human' || msg.sender === 'user') {
            pendingHuman = pendingHuman ? `${pendingHuman}\n${bodyText}` : bodyText;
          } else if (msg.sender === 'assistant') {
            pairedTurns.push({
              extTurnId: msg.uuid || `cl-msg-${mIdx}`,
              inputTok: Math.max(1, estimateTokensDeterministic(pendingHuman || conv.name || 'prompt')),
              outputTok: Math.max(1, estimateTokensDeterministic(bodyText)),
              summary: bodyText.slice(0, 220),
              occurredAt: normalizeIsoTimestamp(msg.created_at, updatedAt),
            });
            pendingHuman = '';
          }
        }

        if (pairedTurns.length === 0) continue;

        const title = extractFirstMeaningfulTitle(
          conv.name || pairedTurns[0]!.summary,
          'Claude Sohbeti'
        );
        const projectId = resolveSafeProjectId(this.resolver, [conv.name, pairedTurns[0]!.summary]);
        const taskId = `claude-task-${externalId.slice(0, 36)}`;

        upsertTaskStmt.run({
          id: taskId,
          externalId,
          title,
          summary: pairedTurns[0]!.summary,
          projectId,
          agentId,
          primaryModel: model,
          sourceFile: fileName,
          startedAt,
          updatedAt,
        });

        for (let tIdx = 0; tIdx < pairedTurns.length; tIdx++) {
          const pt = pairedTurns[tIdx]!;
          const rule = matchPricingRule(pricingCatalog, model, pt.occurredAt);
          const cost5D = compute5DCostUsd(rule, {
            uncachedInputTokens: pt.inputTok,
            cachedInputTokens: 0,
            cacheWriteTokens: 0,
            outputTokens: pt.outputTok,
            reasoningTokens: 0,
          });

          insertTurnStmt.run({
            id: `claude-turn-${externalId.slice(0, 16)}-${tIdx}`,
            taskId,
            turnIndex: tIdx,
            externalTurnId: pt.extTurnId,
            projectId,
            agentId,
            model,
            uncachedInputTokens: pt.inputTok,
            outputTokens: pt.outputTok,
            shadowApiValueUsd: cost5D.actualUsd,
            summary: pt.summary,
            occurredAt: pt.occurredAt,
          });
          turnsImported += 1;
        }

        recomputeTaskFromTurns(sqlite, taskId);
        conversationsImported += 1;
      }

      sqlite
        .prepare(
          `
          INSERT INTO import_batches (
            id, source_type, file_name, conversations_imported, turns_imported, imported_at
          ) VALUES (?, 'claude_export', ?, ?, ?, ?)
          `
        )
        .run(batchId, fileName.slice(0, 200), conversationsImported, turnsImported, now);

      sqlite
        .prepare(
          `
          INSERT INTO activity_events (
            id, external_id, event_type, platform, title, subtitle,
            project_id, agent_id, task_id, model, billing_mode, token_accuracy,
            uncached_input_tokens, cached_input_tokens, cache_write_tokens, output_tokens, reasoning_tokens,
            real_api_cost_usd, shadow_api_value_usd, duration_ms, occurred_at
          ) VALUES (
            ?, ?, 'import', 'claude_export', ?, ?,
            NULL, ?, NULL, 'claude-sonnet-4', 'SUBSCRIPTION_QUOTA', 'NOT_APPLICABLE',
            NULL, NULL, NULL, NULL, NULL,
            0, 0, NULL, ?
          )
          `
        )
        .run(
          `act-${batchId}`,
          batchId,
          `Claude Resmi Dışa Aktarım Yüklendi (${conversationsImported} sohbet)`,
          `${fileName} · ${turnsImported} tur ESTIMATED_TOKENIZER olarak işlendi`,
          agentId,
          now
        );
    });

    tx();

    return {
      batchId,
      sourceType: 'claude_export',
      fileName,
      conversationsImported,
      turnsImported,
    };
  }
}
