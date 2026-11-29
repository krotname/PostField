import { describe, expect, it } from 'vitest';
import { deliveryOutcome } from '../../src/delivery/outcome.js';

describe('delivery attempt outcome', () => {
  it.each([
    ['published', 'readback_failed:store_http_503'],
    ['published', 'readback_skipped:store_not_configured'],
    ['pending_review', 'delivery_failed:pending_review:store_http_503'],
    ['pending_review', 'delivery_skipped:store_not_configured'],
    ['needs_readback', 'readback_failed:store_http_401'],
  ] as const)('fails the current %s check for %s while reporting the saved state separately', (stage, diagnostic) => {
    const result = deliveryOutcome(stage, [diagnostic], true, stage);
    expect(result.exitCode).toBe(1);
    expect(result.summary).toContain('**Check failed**');
    expect(result.summary).toContain(`saved state: **${stage}**`);
    expect(result.summary).toContain(diagnostic);
  });
  it('does not fail an unchanged uncertain readback with no request failure', () => {
    expect(deliveryOutcome('needs_readback', ['readback_inconclusive:store_status_unproven_for_version_0.5.1'], true, 'needs_readback'))
      .toEqual({ exitCode: 0, summary: '**needs_readback**' });
  });
  it('accepts pending review and a successful published readback without claiming they are equivalent', () => {
    expect(deliveryOutcome('pending_review', [], true, 'pending_review')).toEqual({ exitCode: 0, summary: '**pending_review**' });
    expect(deliveryOutcome('published', [], true, 'published')).toEqual({ exitCode: 0, summary: '**published**' });
  });
  it('still fails a new blocked outcome while an unchanged scheduled state is not a new failure', () => {
    expect(deliveryOutcome('needs_readback', [], true, 'published').exitCode).toBe(1);
    expect(deliveryOutcome('requires_setup', []).exitCode).toBe(1);
    expect(deliveryOutcome('rejected', [], true, 'pending_review').exitCode).toBe(1);
    expect(deliveryOutcome('rejected', [], true, 'rejected').exitCode).toBe(0);
  });
});
