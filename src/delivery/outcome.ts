import type { Stage } from './ports.js';

/** A saved store stage is not evidence that this attempt completed its expected check. */
export function deliveryOutcome(stage: Stage, diagnostics: readonly string[], resume = false,
  previousStage?: Stage): { exitCode: 0 | 1; summary: string } {
  const failures = diagnostics.filter((reason) => /^(?:readback_failed|delivery_failed|readback_skipped|delivery_skipped):/u.test(reason));
  if (failures.length) return { exitCode: 1, summary: `**Check failed** — saved state: **${stage}** (${failures.join('; ')})` };
  const blocked = ['requires_setup', 'needs_readback', 'rejected'].includes(stage);
  return { exitCode: blocked && !(resume && stage === previousStage) ? 1 : 0, summary: `**${stage}**` };
}
