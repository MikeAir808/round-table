#!/usr/bin/env node
/**
 * SIMULATED Grok Build (`grok agent stdio` speaking the Agent Client
 * Protocol), for tests only. It never contacts xAI.
 *
 * FAKE_GROK_MODE: ok | nologin | expired | limit | slow
 * Every invocation and every interesting protocol step is appended to FAKE_LOG.
 */
import fs from 'node:fs';
import readline from 'node:readline';

const args = process.argv.slice(2);
const mode = process.env.FAKE_GROK_MODE || 'ok';
const log = (extra = {}) => {
  if (!process.env.FAKE_LOG) return;
  const visible = Object.keys(process.env).filter((k) => k.startsWith('XAI_'));
  fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ tool: 'grok', args, cwd: process.cwd(), visible, ...extra }) + '\n');
};

if (args[0] === '--version') {
  log();
  console.log('grok 0.9.4');
  process.exit(0);
}
if (args[0] === 'login' || args[0] === 'logout') {
  log();
  process.exit(0);
}
if (!(args[0] === 'agent' && args[1] === 'stdio')) {
  log({ unknown: true });
  process.exit(2);
}

log();
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
const waiting = new Map();
let nextId = 1000;
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    send({ id, method, params });
  });
let cancelled = null;

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', async (line) => {
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) {
    waiting.get(msg.id)?.(msg);
    waiting.delete(msg.id);
    return;
  }
  const { id, method, params } = msg;
  switch (method) {
    case 'initialize':
      send({
        id,
        result: {
          protocolVersion: 1,
          agentCapabilities: { loadSession: true },
          authMethods: mode === 'nologin' ? [{ id: 'xai.api_key', name: 'xAI API key' }] : [{ id: 'cached_token', name: 'Grok login' }, { id: 'xai.api_key', name: 'xAI API key' }],
        },
      });
      return;
    case 'authenticate':
      log({ event: 'authenticate', methodId: params.methodId });
      if (mode === 'expired') send({ id, error: { code: -32000, message: 'Authentication required: token expired' } });
      else send({ id, result: {} });
      return;
    case 'session/new':
      log({ event: 'session/new', sessionCwd: params.cwd, mcpServers: params.mcpServers });
      send({ id, result: { sessionId: 'sess-1', models: { currentModelId: 'grok-build', availableModels: [{ modelId: 'grok-build', name: 'Grok Build' }] } } });
      return;
    case 'session/cancel':
      log({ event: 'cancel' });
      cancelled?.();
      return;
    case 'session/prompt': {
      const text = params.prompt.map((p) => p.text).join('');
      log({ event: 'prompt', text });
      const perm = await ask('session/request_permission', {
        sessionId: params.sessionId,
        toolCall: { toolCallId: 't1', title: 'Write file notes.md', kind: 'edit' },
        options: [
          { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
          { optionId: 'always', name: 'Always allow', kind: 'allow_always' },
          { optionId: 'no', name: 'Reject', kind: 'reject_once' },
        ],
      });
      log({ event: 'permission', outcome: perm.result?.outcome });
      const read = await ask('fs/read_text_file', { sessionId: params.sessionId, path: '/etc/hosts' });
      log({ event: 'fs', error: read.error?.code ?? null });
      if (mode === 'limit') {
        send({ id, error: { code: -32000, message: 'You have reached your weekly usage limit.' } });
        return;
      }
      const chunk = (t) => send({ method: 'session/update', params: { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t } } } });
      if (mode === 'slow') {
        chunk('Working on it');
        await new Promise((resolve) => {
          cancelled = resolve;
          setTimeout(resolve, 30000);
        });
        send({ id, result: { stopReason: 'cancelled' } });
        return;
      }
      chunk('Hello ');
      send({ id, result: { stopReason: 'end_turn' } });
      // A trailing chunk after the response, as xAI's ACP example warns can happen.
      setTimeout(() => chunk('from Grok.'), 40);
      return;
    }
    default:
      if (id !== undefined) send({ id, error: { code: -32601, message: 'unknown method' } });
  }
});
