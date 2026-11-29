import type { DeliveryState, Journal, ReleaseIdentity, StorePort } from './ports.js';

// Only local error identifiers are diagnostic data; arbitrary response text may contain secrets.
function safeCode(error: unknown): string {
  if (!(error instanceof Error)) return 'error';
  return /^(?:store_http_[1-5]\d{2}|oauth_failed|chrome_upload_failed|edge_not_accepted|invalid_store_response|missing_operation_id|invalid_operation_id)$/u.test(error.message)
    ? error.message : 'error';
}

/** Write the intent before every mutation; an unknown outcome never authorizes replay. */
export async function deliver(release: ReleaseIdentity, store: StorePort, journal: Journal, statusOnly = false,
  note: (reason: string) => void = () => {}): Promise<DeliveryState> {
  let state = await journal.read();
  if (state && (state.version !== release.version || state.sha !== release.sha || state.digest !== release.digest)) throw new Error('release_identity_mismatch');
  const save = async (next: DeliveryState): Promise<DeliveryState> => {
    const checked = { ...next, checkedAt: new Date().toISOString() };
    await journal.write(checked); state = checked; return checked;
  };
  if (state?.stage === 'rejected' || (state?.stage === 'published' && !store.supportsPublishedReadback)) return state;
  if (state && ['uploading', 'submitting'].includes(state.stage)) return save({ ...state, stage: 'needs_readback' });
  if (state?.stage === 'needs_readback' || state?.stage === 'published') {
    // Read-only recovery: a store GET may prove the outcome; a mutation is never replayed.
    // An unproven store status differs from a failed read; diagnostics carry only safe error codes.
    if (!store.ready()) { note('readback_skipped:store_not_configured'); return state; }
    try {
      const observed = await store.status(state);
      if (observed === 'needs_readback') note(`readback_inconclusive:store_status_unproven_for_version_${release.version}`);
      return observed === 'needs_readback' && state.stage === 'needs_readback' ? state : save({ ...state, stage: observed });
    } catch (error) {
      note(`readback_failed:${safeCode(error)}`);
      return state;
    }
  }
  if (!store.ready()) {
    if (state && !['not_started', 'requires_setup'].includes(state.stage)) {
      note('delivery_skipped:store_not_configured');
      return state;
    }
    return save({ ...release, stage: 'requires_setup' });
  }
  if (statusOnly && (!state || ['not_started', 'requires_setup'].includes(state.stage))) return { ...release, stage: 'not_started' };
  let acceptedOutcome: DeliveryState | null = null;
  try {
    if (!state || ['not_started', 'requires_setup'].includes(state.stage)) {
      await save({ ...release, stage: 'uploading' });
      const uploaded = await store.upload();
      acceptedOutcome = { ...release, stage: 'uploaded', uploadId: uploaded.uploadId };
      await save(acceptedOutcome);
      acceptedOutcome = null;
    }
    if (state?.stage === 'uploaded') {
      const validation = await store.uploadStatus(state);
      if (validation === 'rejected') return save({ ...state, stage: 'rejected' });
      if (validation === 'waiting' || statusOnly) return state;
      await save({ ...state, stage: 'submitting' });
      const submitted = await store.submit(state);
      acceptedOutcome = { ...state, ...submitted, stage: 'pending_review' };
      await save(acceptedOutcome);
      acceptedOutcome = null;
    }
    if (state?.stage === 'pending_review') return save({ ...state, stage: await store.status(state) });
    if (!state) throw new Error('missing_delivery_state');
    return state;
  } catch (error) {
    note(`delivery_failed:${state?.stage ?? 'not_started'}:${safeCode(error)}`);
    // The intent was durably saved before this accepted store response. Retry only the
    // existing journal update, retaining its known IDs; never replay the store mutation.
    if (acceptedOutcome) return save(acceptedOutcome);
    if (state?.stage === 'uploading' || state?.stage === 'submitting') return save({ ...state, stage: 'needs_readback' });
    // A failed GET is safe to retry on the next run; preserve the operation identity.
    if (state) return state;
    throw new Error('delivery_failed');
  }
}
