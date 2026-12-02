export function createWriteQueue({request, isDeleted, onSaveError}) {
  const timers = new Map();
  const pending = new Map();
  const active = new Map();
  const activeBodies = new Map();
  const revisions = new Map();
  let revision = 0;
  let activeReads = 0;
  const queuedOperations = new Set();
  let serial = Promise.resolve();

  function clearTimer(itemId) {
    clearTimeout(timers.get(itemId));
    timers.delete(itemId);
  }

  function save(itemId) {
    clearTimer(itemId);
    const inFlight = active.get(itemId);
    if (inFlight) return inFlight.then(() => save(itemId));

    const body = pending.get(itemId);
    if (!body) return;
    pending.delete(itemId);
    activeBodies.set(itemId, body);
    const operation = Promise.resolve().then(() => request('/api/items/' + encodeURIComponent(itemId), {
      method: 'PATCH',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    })).then((response) => {
      if (!response.ok) throw new Error('保存失败，改动只在本页');
    }).catch((error) => {
      if (!isDeleted(itemId)) {
        pending.set(itemId, {...body, ...pending.get(itemId)});
      }
      throw error;
    }).finally(() => {
      active.delete(itemId);
      activeBodies.delete(itemId);
    });

    active.set(itemId, operation);
    return operation;
  }

  function recordChange(itemId, fields) {
    if (!activeReads) return;
    const changed = revisions.get(itemId) || new Map();
    for (const field of fields) changed.set(field, ++revision);
    revisions.set(itemId, changed);
  }

  function schedulePatch(itemId, patch) {
    if (isDeleted(itemId)) return;
    recordChange(itemId, Object.keys(patch));
    pending.set(itemId, {...pending.get(itemId), ...patch});
    clearTimer(itemId);
    timers.set(itemId, setTimeout(() => {
      save(itemId)?.catch(onSaveError);
    }, 600));
  }

  function discardPending(itemId) {
    clearTimer(itemId);
    pending.delete(itemId);
    revisions.delete(itemId);
  }

  function enqueue(operation) {
    const operationResult = serial.then(operation);
    let tracked;
    tracked = operationResult.finally(() => queuedOperations.delete(tracked));
    queuedOperations.add(tracked);
    serial = tracked.catch(() => {});
    return tracked;
  }

  async function flushPendingWrites() {
    while (true) {
      const itemIds = new Set([...pending.keys(), ...active.keys()]);
      if (!itemIds.size && !queuedOperations.size) return;
      const results = await Promise.allSettled([...itemIds].map(save).concat([...queuedOperations]));
      const failed = results.find(result => result.status === 'rejected');
      if (failed) throw failed.reason;
    }
  }

  function hasPendingField(itemId, field) {
    return Object.hasOwn(pending.get(itemId) || {}, field) || Object.hasOwn(activeBodies.get(itemId) || {}, field);
  }

  function preserveDuringRead() {
    const startedAt = revision;
    const dirty = new Map();
    for (const itemId of new Set([...pending.keys(), ...activeBodies.keys()])) {
      dirty.set(itemId, {...activeBodies.get(itemId), ...pending.get(itemId)});
    }
    activeReads++;
    let finished = false;
    return {
      shouldPreserve(itemId, field) {
        return Object.hasOwn(dirty.get(itemId) || {}, field) ||
          hasPendingField(itemId, field) ||
          (revisions.get(itemId)?.get(field) ?? 0) > startedAt;
      },
      finish() {
        if (finished) return;
        finished = true;
        activeReads--;
        if (!activeReads) revisions.clear();
      },
    };
  }

  return Object.freeze({
    discardPending,
    enqueue,
    flushPendingWrites,
    hasPendingField,
    preserveDuringRead,
    recordChange,
    save,
    schedulePatch,
  });
}
