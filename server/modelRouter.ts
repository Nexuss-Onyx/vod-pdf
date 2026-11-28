import { ThinkingLevel } from '@google/genai';

export interface ModelSpec {
  id: string;
  label: string;
  tier: '500_rpd' | 'fallback_latest';
  rpdLimit: number;
  rpmLimit: number;
  supportsThinkingLevel: boolean;
  defaultThinkingLevel?: ThinkingLevel;
}

/**
 * Ordered priority list derived from Gemini rate limits:
 * 1) 500 RPD high-quota Flash Lite models (newest first)
 * 2) Latest Gemini 4 / 3.8 / 3.6 / 3 / 2.5 fallback models (newest first)
 */
export const GEMINI_MODEL_PRIORITY: readonly ModelSpec[] = [
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    tier: '500_rpd',
    rpdLimit: 500,
    rpmLimit: 15,
    supportsThinkingLevel: true,
    defaultThinkingLevel: ThinkingLevel.MEDIUM,
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    tier: '500_rpd',
    rpdLimit: 500,
    rpmLimit: 15,
    supportsThinkingLevel: true,
    defaultThinkingLevel: ThinkingLevel.MEDIUM,
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    tier: 'fallback_latest',
    rpdLimit: 20,
    rpmLimit: 5,
    supportsThinkingLevel: true,
    defaultThinkingLevel: ThinkingLevel.HIGH,
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    tier: 'fallback_latest',
    rpdLimit: 20,
    rpmLimit: 5,
    supportsThinkingLevel: true,
    defaultThinkingLevel: ThinkingLevel.HIGH,
  },
  {
    id: 'gemini-3.6-flash',
    label: 'Gemini 3.6 Flash',
    tier: 'fallback_latest',
    rpdLimit: 20,
    rpmLimit: 5,
    supportsThinkingLevel: true,
    defaultThinkingLevel: ThinkingLevel.HIGH,
  },
  {
    id: 'gemini-3-flash-preview',
    label: 'Gemini 3 Flash',
    tier: 'fallback_latest',
    rpdLimit: 20,
    rpmLimit: 5,
    supportsThinkingLevel: true,
    defaultThinkingLevel: ThinkingLevel.HIGH,
  },
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    tier: 'fallback_latest',
    rpdLimit: 20,
    rpmLimit: 5,
    supportsThinkingLevel: false,
  },
  {
    id: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash Lite',
    tier: 'fallback_latest',
    rpdLimit: 20,
    rpmLimit: 10,
    supportsThinkingLevel: false,
  },
] as const;

export type ModelErrorDisposition =
  | { action: 'fail_immediately'; reason: string }
  | { action: 'retry_without_thinking'; reason: string }
  | { action: 'fallback'; cooldownMs: number; reason: string };

function extractErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const anyErr = err as Record<string, unknown>;
  if (typeof anyErr.status === 'number') return anyErr.status;
  if (typeof anyErr.statusCode === 'number') return anyErr.statusCode;
  if (typeof anyErr.code === 'number') return anyErr.code;
  const message = typeof anyErr.message === 'string' ? anyErr.message : '';
  const match = message.match(/\b(400|401|403|404|429|500|502|503|504)\b/);
  return match ? Number(match[1]) : undefined;
}

export function extractErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  try {
    return JSON.stringify(err);
  } catch {
    return 'Unknown Gemini API error';
  }
}

export function classifyModelError(err: unknown, usedThinkingConfig: boolean): ModelErrorDisposition {
  const status = extractErrorStatus(err);
  const msg = extractErrorMessage(err);
  const upper = msg.toUpperCase();

  if (
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID') ||
    status === 401 ||
    (status === 403 && upper.includes('PERMISSION_DENIED') && upper.includes('API_KEY'))
  ) {
    return { action: 'fail_immediately', reason: msg };
  }

  if (
    usedThinkingConfig &&
    status === 400 &&
    (upper.includes('THINKING') || upper.includes('INCLUDETHOUGHTS') || upper.includes('THINKINGLEVEL'))
  ) {
    return { action: 'retry_without_thinking', reason: msg };
  }

  if (status === 429 || upper.includes('RESOURCE_EXHAUSTED') || upper.includes('QUOTA') || upper.includes('RATE LIMIT')) {
    return { action: 'fallback', cooldownMs: 60_000, reason: msg };
  }

  if (status === 404 || upper.includes('NOT_FOUND') || upper.includes('NOT FOUND') || upper.includes('IS NOT SUPPORTED')) {
    return { action: 'fallback', cooldownMs: 5 * 60_000, reason: msg };
  }

  if (status === 400 || upper.includes('INVALID_ARGUMENT')) {
    return { action: 'fallback', cooldownMs: 5 * 60_000, reason: msg };
  }

  if (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('OVERLOADED') ||
    upper.includes('DEADLINE_EXCEEDED') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('ECONNRESET') ||
    upper.includes('FETCH FAILED')
  ) {
    return { action: 'fallback', cooldownMs: 15_000, reason: msg };
  }

  if (status === 403) {
    return { action: 'fallback', cooldownMs: 5 * 60_000, reason: msg };
  }

  return { action: 'fallback', cooldownMs: 15_000, reason: msg };
}

export class ModelCooldownTracker {
  private readonly cooldownUntil = new Map<string, number>();
  private readonly nowFn: () => number;

  constructor(nowFn: () => number = () => Date.now()) {
    this.nowFn = nowFn;
  }

  markCooldown(modelId: string, cooldownMs: number): void {
    if (cooldownMs <= 0) return;
    this.cooldownUntil.set(modelId, this.nowFn() + cooldownMs);
  }

  clearCooldown(modelId: string): void {
    this.cooldownUntil.delete(modelId);
  }

  isCoolingDown(modelId: string): boolean {
    const until = this.cooldownUntil.get(modelId);
    if (!until) return false;
    if (this.nowFn() >= until) {
      this.cooldownUntil.delete(modelId);
      return false;
    }
    return true;
  }

  getOrderedCandidates(models: readonly ModelSpec[] = GEMINI_MODEL_PRIORITY): ModelSpec[] {
    const ready: ModelSpec[] = [];
    const cooling: ModelSpec[] = [];

    for (const model of models) {
      if (this.isCoolingDown(model.id)) {
        cooling.push(model);
      } else {
        ready.push(model);
      }
    }

    // Always try healthy models (500 RPD first, then latest fallbacks);
    // if every model is cooling down, append cooling models in priority order as a last-resort recovery.
    return [...ready, ...cooling];
  }
}

export function buildThinkingConfigForModel(model: ModelSpec):
  | { thinkingLevel: ThinkingLevel; includeThoughts: boolean }
  | undefined {
  if (!model.supportsThinkingLevel || !model.defaultThinkingLevel) {
    return undefined;
  }
  return {
    thinkingLevel: model.defaultThinkingLevel,
    includeThoughts: true,
  };
}
