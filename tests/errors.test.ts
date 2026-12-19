import { describe, expect, it } from 'vitest';
import { ER, ER_HTTP_STATUS, ER_USER_MESSAGE, shouldAutoRetry, userMessageOf, classifySelection } from '@er/shared';

describe('error codes contract', () => {
  it('all codes have user message and http mapping', () => {
    for (const code of Object.values(ER)) {
      expect(ER_USER_MESSAGE[code], `message ${code}`).toBeTruthy();
      expect(typeof ER_HTTP_STATUS[code], `status ${code}`).toBe('number');
    }
  });
  it('AI business errors map to HTTP 200', () => {
    for (const code of [ER.AI_NOT_CONFIGURED, ER.AI_QUOTA_EXCEEDED, ER.AI_UPSTREAM_ERROR, ER.AI_TIMEOUT]) {
      expect(ER_HTTP_STATUS[code]).toBe(200);
    }
  });
  it('version unsupported is 426, validation 422, unauthorized 401', () => {
    expect(ER_HTTP_STATUS[ER.VERSION_UNSUPPORTED]).toBe(426);
    expect(ER_HTTP_STATUS[ER.VALIDATION_FAILED]).toBe(422);
    expect(ER_HTTP_STATUS[ER.UNAUTHORIZED]).toBe(401);
  });
  it('retry policy only retries retryable AI failures', () => {
    expect(shouldAutoRetry({ status: 'failed', retryable: true, errorCode: ER.AI_TIMEOUT })).toBe(true);
    expect(shouldAutoRetry({ status: 'failed', retryable: true, errorCode: ER.AI_UPSTREAM_ERROR })).toBe(true);
    expect(shouldAutoRetry({ status: 'failed', retryable: false, errorCode: ER.AI_NOT_CONFIGURED })).toBe(false);
    expect(shouldAutoRetry({ status: 'failed', retryable: true, errorCode: ER.AI_QUOTA_EXCEEDED })).toBe(false);
    expect(shouldAutoRetry({ status: 'done' })).toBe(false);
  });
  it('unknown code falls back to generic message', () => {
    expect(userMessageOf('ER-9999')).toBeTruthy();
  });
});

describe('selection classification', () => {
  it('word / phrase / sentence / empty', () => {
    expect(classifySelection('ubiquitous').kind).toBe('word');
    expect(classifySelection('take into account').kind).toBe('phrase');
    expect(classifySelection('This is a much longer sentence with many words that should count as a sentence rather than a phrase.').kind === 'sentence').toBe(true);
    expect(classifySelection('   ').kind).toBe('empty');
  });
  it('numeric mixed selections are not storable as words', () => {
    const r = classifySelection('2026 GDP');
    expect(['numeric_mixed', 'sentence', 'phrase']).toContain(r.kind);
  });
});