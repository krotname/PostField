import { describe, expect, it, vi } from 'vitest';
import { deliver } from '../../src/delivery/runner.js';
import type { DeliveryState, StorePort } from '../../src/delivery/ports.js';

const release = { version: '0.1.0', sha: 'a'.repeat(40), digest: 'b'.repeat(64) };
function setup(initial: DeliveryState | null = null) {
  let state = initial;
  const journal = { read: async () => state, write: vi.fn(async (value: DeliveryState) => { state = value; }) };
  const store: StorePort = { ready: () => true, upload: vi.fn(async () => ({ uploadId: 'up' })),
    uploadStatus: vi.fn(async () => 'ready' as const), submit: vi.fn(async () => ({ submissionId: 'sub' })),
    status: vi.fn(async () => 'pending_review' as const) };
  return { store, journal };
}
describe('durable delivery', () => {
  it.each(['uploaded', 'pending_review'] as const)('preserves %s operation IDs across a temporary credential outage', async (stage) => {
    const initial: DeliveryState = { ...release, stage, uploadId: 'up', submissionId: 'sub' };
    const { store, journal } = setup(initial);
    store.ready = () => false;
    expect(await deliver(release, store, journal)).toEqual(initial);
    expect(journal.write).not.toHaveBeenCalled();
    store.ready = () => true;
    await deliver(release, store, journal);
    expect(store.upload).not.toHaveBeenCalled();
    expect(store.submit).toHaveBeenCalledTimes(stage === 'uploaded' ? 1 : 0);
  });
  it('does not report moderation acceptance as publication', async () => {
    const { store, journal } = setup();
    expect((await deliver(release, store, journal)).stage).toBe('pending_review');
    expect(store.upload).toHaveBeenCalledOnce();
    expect(journal.write.mock.calls[0]?.[0].stage).toBe('uploading');
    expect(store.submit).toHaveBeenCalledOnce();
  });
  it('does not repeat a mutation after a lost upload response', async () => {
    const { store, journal } = setup();
    vi.mocked(store.upload).mockRejectedValueOnce(new Error('private server body'));
    vi.mocked(store.status).mockResolvedValue('needs_readback');
    expect((await deliver(release, store, journal)).stage).toBe('needs_readback');
    expect((await deliver(release, store, journal)).stage).toBe('needs_readback');
    expect(store.upload).toHaveBeenCalledOnce();
    expect(JSON.stringify(journal.write.mock.calls)).not.toContain('private server body');
  });
  it.each([
    ['uploaded', false], ['uploaded', true], ['pending_review', false], ['pending_review', true],
  ] as const)('retains an accepted %s result when its journal write times out (persisted=%s)', async (savedStage, persisted) => {
    const initial: DeliveryState | null = savedStage === 'uploaded' ? null : { ...release, stage: 'uploaded', uploadId: 'up' };
    const { store, journal } = setup(initial);
    const write = journal.write.getMockImplementation()!;
    let failed = false;
    journal.write.mockImplementation(async (value) => {
      if (value.stage === savedStage && !failed) {
        failed = true;
        if (persisted) await write(value);
        throw new Error('store_http_503');
      }
      await write(value);
    });
    const result = await deliver(release, store, journal);
    expect(result).toMatchObject({ ...release, stage: savedStage, uploadId: 'up' });
    if (savedStage === 'pending_review') expect(result.submissionId).toBe('sub');
    expect(await journal.read()).toEqual(result);
    await deliver(release, store, journal);
    expect(store.upload).toHaveBeenCalledTimes(savedStage === 'uploaded' ? 1 : 0);
    expect(store.submit).toHaveBeenCalledOnce();
  });
  it.each([false, true])('does not retry a first journal create with an unknown outcome (persisted=%s)', async (persisted) => {
    const { store, journal } = setup();
    const write = journal.write.getMockImplementation()!;
    journal.write.mockImplementation(async (value) => {
      if (persisted) await write(value);
      throw new Error('store_http_503');
    });
    await expect(deliver(release, store, journal)).rejects.toThrow('delivery_failed');
    expect(journal.write).toHaveBeenCalledOnce();
    expect(store.upload).not.toHaveBeenCalled();
    expect(store.submit).not.toHaveBeenCalled();
  });
  it('does not confuse an unknown submission outcome with its previously saved upload result', async () => {
    const { store, journal } = setup();
    vi.mocked(store.submit).mockRejectedValueOnce(new Error('store_http_503'));
    vi.mocked(store.status).mockResolvedValue('needs_readback');
    expect(await deliver(release, store, journal)).toMatchObject({ stage: 'needs_readback', uploadId: 'up' });
    await deliver(release, store, journal);
    expect(store.upload).toHaveBeenCalledOnce();
    expect(store.submit).toHaveBeenCalledOnce();
  });
  it('reports the failed operation and safe HTTP code without replaying an uncertain submission', async () => {
    const { store, journal } = setup({ ...release, stage: 'uploaded', uploadId: 'up' });
    vi.mocked(store.submit).mockRejectedValueOnce(new Error('store_http_400'));
    const notes: string[] = [];
    expect((await deliver(release, store, journal, false, (reason) => notes.push(reason))).stage).toBe('needs_readback');
    expect(notes).toEqual(['delivery_failed:submitting:store_http_400']);
    expect(store.upload).not.toHaveBeenCalled();
    expect(store.submit).toHaveBeenCalledOnce();
  });
  it('reports a failed status read while preserving its operation and redacting arbitrary errors', async () => {
    const initial: DeliveryState = { ...release, stage: 'pending_review', uploadId: 'up', submissionId: 'sub' };
    const { store, journal } = setup(initial);
    vi.mocked(store.status).mockRejectedValueOnce(new Error('store_http_503')).mockRejectedValueOnce(new Error('private-token-without-spaces'));
    const notes: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) expect(await deliver(release, store, journal, false, (reason) => notes.push(reason))).toEqual(initial);
    expect(notes).toEqual(['delivery_failed:pending_review:store_http_503', 'delivery_failed:pending_review:error']);
    expect(journal.write).not.toHaveBeenCalled();
    expect(store.submit).not.toHaveBeenCalled();
  });
  it('resumes from a persisted upload operation and only reads existing submission', async () => {
    const { store, journal } = setup({ ...release, stage: 'uploaded', uploadId: 'up' });
    await deliver(release, store, journal);
    await deliver(release, store, journal);
    expect(store.upload).not.toHaveBeenCalled();
    expect(store.submit).toHaveBeenCalledOnce();
  });
  it('refuses changed bytes and missing store setup', async () => {
    const { store, journal } = setup({ ...release, digest: 'c'.repeat(64), stage: 'uploaded', uploadId: 'up' });
    await expect(deliver(release, store, journal)).rejects.toThrow('release_identity_mismatch');
    const fresh = setup(); fresh.store.ready = () => false;
    expect((await deliver(release, fresh.store, fresh.journal)).stage).toBe('requires_setup');
    expect(fresh.store.upload).not.toHaveBeenCalled();
  });
  it('reads back an uncertain outcome without replaying the mutation', async () => {
    const initial: DeliveryState = { ...release, stage: 'needs_readback', uploadId: 'up' };
    const { store, journal } = setup(initial);
    expect((await deliver(release, store, journal, true)).stage).toBe('pending_review');
    expect(store.status).toHaveBeenCalledOnce();
    expect(store.upload).not.toHaveBeenCalled();
    expect(store.submit).not.toHaveBeenCalled();
    expect(journal.write.mock.calls[0]?.[0]).toMatchObject({ stage: 'pending_review', uploadId: 'up' });
  });
  it('keeps an unproven outcome unchanged when readback is unavailable or inconclusive', async () => {
    const initial: DeliveryState = { ...release, stage: 'needs_readback', uploadId: 'up' };
    const notes: string[] = [];
    const note = (reason: string) => notes.push(reason);
    const failing = setup(initial);
    vi.mocked(failing.store.status).mockRejectedValueOnce(new Error('store_http_401'));
    expect(await deliver(release, failing.store, failing.journal, false, note)).toEqual(initial);
    const leaky = setup(initial);
    vi.mocked(leaky.store.status).mockRejectedValueOnce(new Error('private server body with spaces'));
    expect(await deliver(release, leaky.store, leaky.journal, false, note)).toEqual(initial);
    const unknown = setup(initial);
    vi.mocked(unknown.store.status).mockResolvedValueOnce('needs_readback');
    expect(await deliver(release, unknown.store, unknown.journal, false, note)).toEqual(initial);
    const offline = setup(initial);
    offline.store.ready = () => false;
    expect(await deliver(release, offline.store, offline.journal, false, note)).toEqual(initial);
    expect(notes).toEqual(['readback_failed:store_http_401', 'readback_failed:error',
      `readback_inconclusive:store_status_unproven_for_version_${release.version}`, 'readback_skipped:store_not_configured']);
    expect(offline.store.status).not.toHaveBeenCalled();
    for (const { store, journal } of [failing, leaky, unknown, offline]) {
      expect(journal.write).not.toHaveBeenCalled();
      expect(store.upload).not.toHaveBeenCalled();
      expect(store.submit).not.toHaveBeenCalled();
    }
  });
  it('status-only polling cannot create a new submission', async () => {
    const { store, journal } = setup();
    expect((await deliver(release, store, journal, true)).stage).toBe('not_started');
    expect(store.upload).not.toHaveBeenCalled();
  });
  it.each(['needs_readback', 'rejected'] as const)('detects a later %s on a store with published readback without uploading again', async (observed) => {
    const initial: DeliveryState = { ...release, stage: 'published', uploadId: 'up' };
    const { store, journal } = setup(initial);
    store.supportsPublishedReadback = true;
    vi.mocked(store.status).mockResolvedValueOnce(observed);
    expect((await deliver(release, store, journal, true)).stage).toBe(observed);
    expect(store.status).toHaveBeenCalledOnce();
    expect(store.upload).not.toHaveBeenCalled();
    expect(store.submit).not.toHaveBeenCalled();
  });
  it('recovers a cleared publication warning only by reading back the existing version', async () => {
    const { store, journal } = setup({ ...release, stage: 'published', uploadId: 'up' });
    store.supportsPublishedReadback = true;
    vi.mocked(store.status).mockResolvedValueOnce('needs_readback').mockResolvedValueOnce('published');
    expect((await deliver(release, store, journal, true)).stage).toBe('needs_readback');
    expect((await deliver(release, store, journal, true)).stage).toBe('published');
    expect(store.status).toHaveBeenCalledTimes(2);
    expect(store.upload).not.toHaveBeenCalled();
    expect(store.submit).not.toHaveBeenCalled();
  });
  it('preserves a published journal when the store cannot read public versions or has a temporary outage', async () => {
    const initial: DeliveryState = { ...release, stage: 'published', uploadId: 'up', submissionId: 'sub' };
    const unsupported = setup(initial);
    expect(await deliver(release, unsupported.store, unsupported.journal, true)).toEqual(initial);
    expect(unsupported.store.status).not.toHaveBeenCalled();
    const unavailable = setup(initial);
    unavailable.store.supportsPublishedReadback = true;
    vi.mocked(unavailable.store.status).mockRejectedValueOnce(new Error('store_http_503'));
    const notes: string[] = [];
    expect(await deliver(release, unavailable.store, unavailable.journal, true, (reason) => notes.push(reason))).toEqual(initial);
    expect(notes).toEqual(['readback_failed:store_http_503']);
    expect(unavailable.journal.write).not.toHaveBeenCalled();
  });
  it('reports missing credentials for an expected pending-review check without changing its saved state', async () => {
    const initial: DeliveryState = { ...release, stage: 'pending_review', uploadId: 'up', submissionId: 'sub' };
    const { store, journal } = setup(initial);
    store.ready = () => false;
    const notes: string[] = [];
    expect(await deliver(release, store, journal, false, (reason) => notes.push(reason))).toEqual(initial);
    expect(notes).toEqual(['delivery_skipped:store_not_configured']);
    expect(store.status).not.toHaveBeenCalled();
    expect(journal.write).not.toHaveBeenCalled();
  });
});
