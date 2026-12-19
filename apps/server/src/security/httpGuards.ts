import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  ALLOWED_CLOUD_HOSTS,
  NEXUS_CONTROL_HEADER,
  NEXUS_CSRF_HEADER,
  NEXUS_CSRF_VALUE,
  type AllowedCloudHost,
} from '@nexus/shared';

const ALLOWED_HOST_SET = new Set<string>(ALLOWED_CLOUD_HOSTS);
const MAX_CLOUD_RESPONSE_BYTES = 5_000_000;

export function timingSafeTokenEqual(candidate: unknown, expected: string): boolean {
  if (typeof candidate !== 'string' || candidate.length === 0) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function registerSecurityHooks(
  app: FastifyInstance,
  controlToken: string,
  boundPort = 4700
): void {
  const isDev = process.env.NODE_ENV === 'development';
  const allowedLocalOrigins = new Set<string>([
    `http://127.0.0.1:${boundPort}`,
    `http://localhost:${boundPort}`,
    ...(isDev ? ['http://127.0.0.1:5173', 'http://localhost:5173'] : []),
  ]);
  const allowedHostRegex = isDev
    ? new RegExp(`^(127\\.0\\.0\\.1|localhost)(:(${boundPort}|5173))?$`)
    : new RegExp(`^(127\\.0\\.0\\.1|localhost)(:${boundPort})?$`);

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header(
      'Content-Security-Policy',
      `default-src 'self'; img-src 'self' data: https://3dicons.sgp1.cdn.digitaloceanspaces.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; connect-src 'self' ws://127.0.0.1:${boundPort} ws://localhost:${boundPort} http://127.0.0.1:${boundPort}; frame-ancestors 'none'`
    );
    return payload;
  });

  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    // 1. DNS Rebinding protection: require and strictly match Host header
    const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim().toLowerCase() : '';
    if (!hostHeader || !allowedHostRegex.test(hostHeader)) {
      return reply.code(403).send({
        ok: false,
        error: {
          code: 'DNS_REBINDING_BLOCKED',
          message: 'Host header rejected by NEXUS localhost security policy.',
        },
        timestamp: new Date().toISOString(),
      });
    }

    // 2. Origin & Sec-Fetch-Site protection for browser requests & WS upgrades
    const origin = req.headers.origin;
    if (origin && !allowedLocalOrigins.has(origin)) {
      return reply.code(403).send({
        ok: false,
        error: {
          code: 'CSRF_ORIGIN_BLOCKED',
          message: 'Cross-origin request rejected.',
        },
        timestamp: new Date().toISOString(),
      });
    }

    const secFetchSite = req.headers['sec-fetch-site'];
    if (secFetchSite === 'cross-site') {
      return reply.code(403).send({
        ok: false,
        error: {
          code: 'CSRF_FETCH_SITE_BLOCKED',
          message: 'Cross-site browser request rejected.',
        },
        timestamp: new Date().toISOString(),
      });
    }

    // 3. State-changing API mutations require CSRF header or local control token
    // Exception: POST /api/v1/ingest allows local CLI/bot telemetry when JSON & non-cross-origin
    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
    const urlPath = req.url.split('?')[0] ?? '';
    if (isMutating && urlPath.startsWith('/api/') && urlPath !== '/api/v1/ingest') {
      const csrfVal = req.headers[NEXUS_CSRF_HEADER];
      const validControl = timingSafeTokenEqual(req.headers[NEXUS_CONTROL_HEADER], controlToken);

      if (csrfVal !== NEXUS_CSRF_VALUE && !validControl) {
        return reply.code(403).send({
          ok: false,
          error: {
            code: 'CSRF_HEADER_REQUIRED',
            message: 'State-changing request requires verified NEXUS Flight Deck header or control token.',
          },
          timestamp: new Date().toISOString(),
        });
      }
    }
  });
}

function isPrivateIpv4Octets(a: number, b: number): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking 198.18.0.0/15
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    return isPrivateIpv4Octets(parts[0] ?? 0, parts[1] ?? 0);
  }
  const normalized = ip.toLowerCase().split('%')[0] ?? '';
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true; // ULA fc00::/7
  if (/^fe[89ab][0-9a-f]:/.test(normalized)) return true; // Link-local fe80::/10
  if (normalized.startsWith('ff')) return true; // Multicast ff00::/8

  // IPv4-mapped IPv6 dotted form: ::ffff:a.b.c.d
  if (normalized.startsWith('::ffff:')) {
    const tail = normalized.slice(7);
    if (net.isIPv4(tail)) {
      const parts = tail.split('.').map(Number);
      return isPrivateIpv4Octets(parts[0] ?? 0, parts[1] ?? 0);
    }
    // Hex IPv4-mapped form: ::ffff:7f00:0001
    const hexMatch = tail.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1]!, 16);
      const a = (hi >> 8) & 0xff;
      const b = hi & 0xff;
      return isPrivateIpv4Octets(a, b);
    }
    return true;
  }
  return false;
}

async function readTextWithByteLimit(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error('Cloud response exceeded 5MB safety limit.');
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total).toString('utf8');
}

/**
 * Strict SSRF-hardened HTTPS outbound client limited to the 4 approved cloud provider hosts.
 */
export async function safeCloudFetch(
  urlStr: string,
  options: { method?: 'GET' | 'POST'; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}
): Promise<{ status: number; ok: boolean; json: unknown }> {
  const parsed = new URL(urlStr);
  if (parsed.protocol !== 'https:') {
    throw new Error('Only HTTPS protocol is allowed for cloud connectors.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Non-standard HTTPS port is blocked.');
  }
  if (!ALLOWED_HOST_SET.has(parsed.hostname as AllowedCloudHost)) {
    throw new Error(`Outbound host "${parsed.hostname}" is not in the NEXUS security allowlist.`);
  }

  const resolved = await dns.lookup(parsed.hostname, { all: true });
  if (resolved.length === 0) {
    throw new Error(`Unable to resolve host ${parsed.hostname}`);
  }
  for (const addr of resolved) {
    if (isPrivateOrReservedIp(addr.address)) {
      throw new Error(`SSRF Guard: ${parsed.hostname} resolved to restricted address ${addr.address}`);
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 12_000);
  try {
    const res = await fetch(parsed.toString(), {
      method: options.method ?? 'GET',
      headers: options.headers,
      body: options.body,
      redirect: 'manual',
      signal: controller.signal,
    });
    const text = await readTextWithByteLimit(res, MAX_CLOUD_RESPONSE_BYTES);
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { rawPreview: text.slice(0, 240) };
    }
    return { status: res.status, ok: res.ok, json };
  } finally {
    clearTimeout(timer);
  }
}
