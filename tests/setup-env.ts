/**
 * Runs before every test file. Tests must never touch a real account: point
 * the plan tools and OpenAI endpoints at places that don't exist, unless a
 * test deliberately points them at its own simulated stand-ins.
 */
import os from 'node:os';
import path from 'node:path';

process.env.ROUND_TABLE_CLAUDE_PATH ??= path.join(os.tmpdir(), 'round-table-tests', 'no-claude-here');
process.env.ROUND_TABLE_GROK_PATH ??= path.join(os.tmpdir(), 'round-table-tests', 'no-grok-here');
process.env.ROUND_TABLE_CHATGPT_AUTH_BASE ??= 'http://127.0.0.1:9';
process.env.ROUND_TABLE_CHATGPT_API_BASE ??= 'http://127.0.0.1:9/v1';
