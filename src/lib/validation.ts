/**
 * Request validation for API routes (zod). Every body from the browser is
 * parsed here before it reaches orchestration or persistence.
 */
import { z } from 'zod';

const id = z.string().min(1).max(100);
const text = z.string().min(1).max(100_000);

const action = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('synthesize') }),
  z.object({ kind: z.literal('verdict') }),
  z.object({ kind: z.literal('consensus') }),
  z.object({ kind: z.literal('debate') }),
  z.object({
    kind: z.literal('redteam'),
    target: z.enum(['idea', 'message', 'answers']),
    messageId: id.optional(),
    participantIds: z.array(id).max(20).optional(),
    critiques: z.boolean().optional(),
    coverage: z.enum(['complete', 'separate', 'partial']).optional(),
    questionId: id.optional(),
  }),
  z.object({ kind: z.literal('critique'), messageId: id, participantIds: z.array(id).min(1).max(20) }),
  z.object({ kind: z.literal('chairman_review'), messageId: id }),
]);

export const turnRequestSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('message'),
    conversationId: id.optional(),
    text,
    parentMessageId: id.nullable().optional(),
    referencedMessageIds: z.array(id).max(20).optional(),
    newRound: z.boolean().optional(),
  }),
  z.object({ type: z.literal('action'), conversationId: id, action }),
  z.object({ type: z.literal('retry'), conversationId: id, messageId: id, coverage: z.literal('partial').optional() }),
]);

const effort = z.enum(['none', 'low', 'medium', 'high', 'xhigh', 'max']);

export const participantSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,40}$/),
  providerId: z.enum(['openai', 'anthropic', 'xai', 'mock']),
  modelId: z.string().trim().min(1).max(120).regex(/^[\w.:/-]+$/, 'Model id may only contain letters, digits, . : / - _'),
  displayName: z.string().trim().min(1).max(40),
  handles: z.array(z.string().trim().min(1).max(40)).max(10),
  enabled: z.boolean(),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  role: z.string().max(40).optional(),
  params: z.object({
    temperature: z.number().min(0).max(2).optional(),
    maxOutputTokens: z.number().int().min(256).max(200_000).optional(),
    reasoningEffort: effort.optional(),
  }),
  billing: z.enum(['plan', 'api']),
  planModel: z
    .string()
    .trim()
    .max(120)
    .regex(/^[\w.:/-]*$/, 'Plan model may only contain letters, digits, . : / - _')
    .optional(),
});

export const settingsSchema = z.object({
  version: z.literal(1),
  participants: z.array(participantSchema).min(1).max(12),
  chairmanId: id,
  experimental: z.object({ grokBuild: z.boolean().optional() }).optional(),
});

export const keyUpdateSchema = z.object({
  providerId: z.enum(['openai', 'anthropic', 'xai']),
  // Printable ASCII only: keys go into HTTP headers, so whitespace or control characters are always a paste error.
  key: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(/^[\x21-\x7E]+$/, 'API keys may not contain spaces or special characters.')
    .nullable(),
});

export const renameSchema = z.object({ title: z.string().trim().min(1).max(120) });
