import {
  NEXUS_CONTROL_HEADER,
  NEXUS_CSRF_HEADER,
  NEXUS_CSRF_VALUE,
  type ApiEnvelope,
  type ApiErrorEnvelope,
} from '@nexus/shared';

const CONTROL_TOKEN_STORAGE_KEY = 'nexus_control_token';

export class NexusApiError extends Error {
  public readonly code: string;
  public readonly status: number;

  constructor(message: string, code = 'API_ERROR', status = 500) {
    super(message);
    this.name = 'NexusApiError';
    this.code = code;
    this.status = status;
  }
}

export function getStoredControlToken(): string {
  try {
    return window.sessionStorage.getItem(CONTROL_TOKEN_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setStoredControlToken(token: string): void {
  try {
    if (token.trim()) {
      window.sessionStorage.setItem(CONTROL_TOKEN_STORAGE_KEY, token.trim());
    } else {
      window.sessionStorage.removeItem(CONTROL_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage restrictions in locked-down browsers
  }
}

export function buildQueryString(
  params: Record<string, string | number | boolean | undefined | null>,
): string {
  const searchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      searchParams.set(key, String(value));
    }
  }
  const encoded = searchParams.toString();
  return encoded ? `?${encoded}` : '';
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  formData?: FormData;
  signal?: AbortSignal;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, formData, signal } = options;

  const headers: Record<string, string> = {
    [NEXUS_CSRF_HEADER]: NEXUS_CSRF_VALUE,
    Accept: 'application/json',
  };

  const controlToken = getStoredControlToken();
  if (controlToken) {
    headers[NEXUS_CONTROL_HEADER] = controlToken;
  }

  let fetchBody: BodyInit | undefined;
  if (formData) {
    fetchBody = formData;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(path, {
      method,
      headers,
      body: fetchBody,
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new NexusApiError(
      'Yerel NEXUS AI telemetri sunucusuna (127.0.0.1:4700) ulaşılamadı. Arka plan servisinin çalıştığından emin olun.',
      'NETWORK_UNREACHABLE',
      0,
    );
  }

  let payload: ApiEnvelope<T> | ApiErrorEnvelope | null = null;
  try {
    payload = (await response.json()) as ApiEnvelope<T> | ApiErrorEnvelope;
  } catch {
    if (!response.ok) {
      throw new NexusApiError(
        `Sunucu beklenmeyen bir yanıt döndürdü (HTTP ${response.status}).`,
        `HTTP_${response.status}`,
        response.status,
      );
    }
    throw new NexusApiError('Sunucu JSON zarfı çözümlenemedi.', 'INVALID_JSON', response.status);
  }

  if (!response.ok || !payload || payload.ok === false) {
    const errorCode =
      payload && payload.ok === false ? payload.error.code : `HTTP_${response.status}`;
    const errorMessage =
      payload && payload.ok === false
        ? payload.error.message
        : `İstek başarısız oldu (HTTP ${response.status}).`;
    throw new NexusApiError(errorMessage, errorCode, response.status);
  }

  return payload.data;
}

export function buildLiveWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/live`;
}
