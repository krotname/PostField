import { describe, expect, it, vi } from 'vitest';
import { GitHubJournal, parseState } from '../../src/delivery/github-journal.js';
describe('public delivery journal validation', () => {
  it('accepts only a bounded release identity and known stages', () => {
    const state = { version: '0.1.0', sha: 'a'.repeat(40), digest: 'b'.repeat(64), stage: 'uploaded', uploadId: 'operation' };
    expect(parseState(JSON.stringify(state))).toEqual(state);
    expect(() => parseState(JSON.stringify({ ...state, stage: 'success' }))).toThrow('invalid_journal');
    expect(() => parseState(JSON.stringify({ ...state, uploadId: 'https://evil.example/?token=secret' }))).toThrow('invalid_journal');
    expect(() => parseState(JSON.stringify({ ...state, secret: 'private' }))).toThrow('invalid_journal');
  });
  it.each(['\n', '\r\n'])('reads a saved delivery after a %j newline edit without losing its operation IDs', async (newline) => {
    const state = { version: '0.5.1', sha: 'a'.repeat(40), digest: 'b'.repeat(64), stage: 'published', uploadId: 'up', submissionId: 'sub' };
    const body = ['Delivery of v0.5.1 to edge: **published**.', '', '```json', JSON.stringify(state, null, 2), '```', ''].join('\n').replaceAll('\n', newline);
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify([
      { number: 43, title: '[delivery] v0.5.1 / edge', body, user: { login: 'github-actions[bot]' } },
    ])));
    const journal = new GitHubJournal('owner/PostField', 'test-token', 'v0.5.1', 'edge', fetcher);
    expect(await journal.read()).toEqual(state);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls[0]?.[1]?.method).toBeUndefined();
  });
});
