const CJK_RE = /[\u2E80-\u9FFF\uF900-\uFAFF\u3040-\u30FF\uAC00-\uD7AF]/g;

/**
 * Estimate token count for streaming text/thinking deltas before the server
 * emits authoritative `metadata.usage.output` on `message_end`.
 */
export function estimateStreamTokens(text: string): number {
  if (!text || !text.trim()) return 0;
  const cjkMatches = text.match(CJK_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const nonCjkCount = Math.max(0, text.length - cjkCount);
  const estimate = Math.round(cjkCount * 0.7 + nonCjkCount * 0.25);
  return Math.max(1, estimate);
}

/**
 * Calculate rounded tokens-per-second rate. Uses a 250ms floor so the very
 * first streaming chunk does not spike to an unrealistic number.
 */
export function calculateTokensPerSecond(tokens: number, elapsedMs: number): number | null {
  if (!Number.isFinite(tokens) || !Number.isFinite(elapsedMs) || tokens <= 0 || elapsedMs <= 0) {
    return null;
  }
  const seconds = Math.max(elapsedMs, 250) / 1000;
  const rate = Math.round(tokens / seconds);
  return rate > 0 ? rate : null;
}

export function formatTokenSpeed(tokensPerSec: number | null | undefined): string {
  if (typeof tokensPerSec !== "number" || !Number.isFinite(tokensPerSec) || tokensPerSec <= 0) {
    return "";
  }
  if (tokensPerSec >= 1000) {
    return `${(tokensPerSec / 1000).toFixed(1)}k token/s`;
  }
  return `${Math.round(tokensPerSec)} token/s`;
}
