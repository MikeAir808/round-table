/**
 * Browser-side API client. The only place the UI talks to the server.
 */
import type {
  ConnectionId,
  ConnectionStatus,
  Conversation,
  ConversationSummary,
  CouncilSettings,
  Message,
  SettingsResponse,
  TurnEvent,
  TurnRequest,
} from '../types';

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  return body as T;
}

const JSON_HEADERS = { 'content-type': 'application/json' };

export const api = {
  listConversations: () => fetch('/api/conversations').then((r) => json<{ conversations: ConversationSummary[] }>(r)),
  getConversation: (id: string) =>
    fetch(`/api/conversations/${id}`).then((r) => json<{ conversation: Conversation; messages: Message[] }>(r)),
  renameConversation: (id: string, title: string) =>
    fetch(`/api/conversations/${id}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ title }) }).then((r) =>
      json<{ conversation: Conversation }>(r),
    ),
  deleteConversation: (id: string) => fetch(`/api/conversations/${id}`, { method: 'DELETE' }).then((r) => json<{ ok: true }>(r)),
  getSettings: (refresh = false) => fetch(`/api/settings${refresh ? '?refresh=1' : ''}`).then((r) => json<SettingsResponse>(r)),
  getConnections: (refresh = false) =>
    fetch(`/api/connections${refresh ? '?refresh=1' : ''}`).then((r) => json<{ connections: ConnectionStatus[] }>(r)),
  connectionAction: (id: ConnectionId, action: 'signin' | 'cancel' | 'signout' | 'check' | 'ack') =>
    fetch(`/api/connections/${id}/${action}`, { method: 'POST', headers: JSON_HEADERS, body: '{}' }).then((r) =>
      json<{ message: string; url?: string | null; level?: 'info' | 'warning'; attemptId?: string | null; connections: ConnectionStatus[] }>(r),
    ),
  saveSettings: (settings: CouncilSettings) =>
    fetch('/api/settings', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(settings) }).then((r) => json<SettingsResponse>(r)),
  saveKey: (providerId: 'openai' | 'anthropic' | 'xai', key: string | null) =>
    fetch('/api/settings/keys', { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify({ providerId, key }) }).then((r) =>
      json<SettingsResponse>(r),
    ),
  stop: (conversationId: string) =>
    fetch('/api/stop', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ conversationId }) }).then((r) =>
      json<{ stopped: number }>(r),
    ),
};

/**
 * POST a turn and invoke `onEvent` for each NDJSON event as it arrives.
 * Resolves when the server closes the stream.
 */
export async function streamTurn(request: TurnRequest, onEvent: (e: TurnEvent) => void): Promise<void> {
  const res = await fetch('/api/turn', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(request) });
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error ?? `Request failed (${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (line) onEvent(JSON.parse(line) as TurnEvent);
    }
  }
  const rest = buffer.trim();
  if (rest) onEvent(JSON.parse(rest) as TurnEvent);
}
