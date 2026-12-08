// Committee-scoped SSE invalidation hub (DEC-03 / FB-01 / AUD-18).
// Emits only minimal opaque invalidation pings — never record payloads — so
// every client performs a fresh authorized, RLS-scoped read.

export function createRealtimeHub({
  maxTotalClients = 200,
  maxPerUser = 5,
  heartbeatMs = 25_000,
  maxHistory = 250,
} = {}) {
  const clients = new Set();
  const history = [];
  let seq = 0;

  function remove(client) {
    if (!clients.has(client)) return;
    clients.delete(client);
    if (client.heartbeat) clearInterval(client.heartbeat);
    client.heartbeat = null;
  }

  function safeWrite(client, payload) {
    if (client.res.writableEnded || client.res.destroyed) {
      remove(client);
      return false;
    }
    try {
      client.res.write(payload);
      if (typeof client.res.flush === "function") client.res.flush();
      return true;
    } catch {
      remove(client);
      return false;
    }
  }

  function isAuthorized(client, entry) {
    return (
      entry.broadcastAll ||
      client.role === "admin" ||
      entry.userIds.has(client.userId) ||
      [...entry.committeeIds].some((cid) => client.committeeIds.has(cid)) ||
      [...entry.taskIds].some((tid) => client.collabTaskIds.has(tid)) ||
      [...entry.eventIds].some((eid) => client.collabEventIds.has(eid))
    );
  }

  function subscribe({
    res,
    userId,
    role,
    committeeIds = [],
    collabTaskIds = [],
    collabEventIds = [],
    lastEventId = "",
  }) {
    const uid = String(userId || "");
    if (!uid) throw new Error("Missing userId for realtime subscription.");

    // Enforce bounded per-user and global connection caps (Render Free Tier friendly).
    const sameUser = [...clients].filter((c) => c.userId === uid);
    while (sameUser.length >= maxPerUser) {
      const oldest = sameUser.shift();
      remove(oldest);
      try { oldest.res.end(); } catch {}
    }
    while (clients.size >= maxTotalClients) {
      const oldest = clients.values().next().value;
      if (!oldest) break;
      remove(oldest);
      try { oldest.res.end(); } catch {}
    }

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") res.flushHeaders();

    const client = {
      res,
      userId: uid,
      role: String(role || "member"),
      committeeIds: new Set(committeeIds.filter(Boolean)),
      collabTaskIds: new Set(collabTaskIds.filter(Boolean)),
      collabEventIds: new Set(collabEventIds.filter(Boolean)),
      heartbeat: null,
    };
    clients.add(client);

    safeWrite(client, `event: ready\ndata: ${JSON.stringify({ connected: true })}\nid: ${seq}\n\n`);

    // Scoped catch-up on reconnect using standard Last-Event-ID header:
    // emits at most one opaque invalidation if this subscriber missed an authorized change.
    const rawLast = String(lastEventId ?? "").trim();
    if (/^\d+$/.test(rawLast)) {
      const lastSeq = Number(rawLast);
      let missed = false;
      if (lastSeq > seq) {
        missed = true;
      } else if (lastSeq < seq) {
        const oldestSeq = history.length ? history[0].seq : seq + 1;
        if (lastSeq < oldestSeq - 1) {
          missed = true;
        } else {
          missed = history.some((entry) => entry.seq > lastSeq && isAuthorized(client, entry));
        }
      }
      if (missed) {
        safeWrite(
          client,
          `event: invalidate\ndata: ${JSON.stringify({ seq, at: new Date().toISOString() })}\nid: ${seq}\n\n`,
        );
      }
    }

    if (heartbeatMs > 0) {
      client.heartbeat = setInterval(() => {
        safeWrite(client, `: ping ${Date.now()}\n\n`);
      }, heartbeatMs);
      if (typeof client.heartbeat.unref === "function") client.heartbeat.unref();
    }

    return () => remove(client);
  }

  function updateUserScope(userId, { role, committeeIds, collabTaskIds, collabEventIds }) {
    const uid = String(userId || "");
    for (const c of clients) {
      if (c.userId !== uid) continue;
      if (role) c.role = role;
      if (Array.isArray(committeeIds)) c.committeeIds = new Set(committeeIds.filter(Boolean));
      if (Array.isArray(collabTaskIds)) c.collabTaskIds = new Set(collabTaskIds.filter(Boolean));
      if (Array.isArray(collabEventIds)) c.collabEventIds = new Set(collabEventIds.filter(Boolean));
    }
  }

  function userIdsInCommittees(committeeIds = []) {
    const target = new Set(committeeIds.filter(Boolean));
    if (!target.size) return [];
    const matched = new Set();
    for (const c of clients) {
      if ([...target].some((cid) => c.committeeIds.has(cid))) {
        matched.add(c.userId);
      }
    }
    return [...matched];
  }

  function revokeUser(userId, reason = "disabled") {
    const uid = String(userId || "");
    const payload = `event: revoked\ndata: ${JSON.stringify({ reason })}\n\n`;
    for (const c of [...clients]) {
      if (c.userId !== uid) continue;
      safeWrite(c, payload);
      remove(c);
      try { c.res.end(); } catch {}
    }
  }

  function publish({
    committeeIds = [],
    userIds = [],
    taskIds = [],
    eventIds = [],
    broadcastAll = false,
  } = {}) {
    const cSet = new Set(committeeIds.filter(Boolean));
    const uSet = new Set(userIds.filter(Boolean));
    const tSet = new Set(taskIds.filter(Boolean));
    const eSet = new Set(eventIds.filter(Boolean));
    if (!broadcastAll && cSet.size === 0 && uSet.size === 0 && tSet.size === 0 && eSet.size === 0) {
      return 0;
    }

    seq += 1;
    const at = new Date().toISOString();
    const entry = {
      seq,
      at,
      committeeIds: cSet,
      userIds: uSet,
      taskIds: tSet,
      eventIds: eSet,
      broadcastAll,
    };
    if (maxHistory > 0) {
      history.push(entry);
      while (history.length > maxHistory) history.shift();
    }

    const frame = `event: invalidate\ndata: ${JSON.stringify({ seq, at })}\nid: ${seq}\n\n`;
    let delivered = 0;
    for (const c of [...clients]) {
      if (!isAuthorized(c, entry)) continue;
      if (safeWrite(c, frame)) delivered += 1;
    }
    return delivered;
  }

  function stats() {
    return {
      clients: clients.size,
      users: new Set([...clients].map((c) => c.userId)).size,
      seq,
    };
  }

  function closeAll() {
    for (const c of [...clients]) {
      remove(c);
      try { c.res.end(); } catch {}
    }
  }

  return {
    subscribe,
    updateUserScope,
    userIdsInCommittees,
    revokeUser,
    publish,
    stats,
    closeAll,
  };
}

// Determines which committees/users/shared resources must be invalidated after an applied sync op.
// Never includes sensitive record content; used purely for routing opaque pings.
export function invalidationScopeFor(op, hint = {}) {
  const committeeIds = new Set(hint.committeeIds || []);
  const userIds = new Set(hint.userIds || []);
  const taskIds = new Set(hint.taskIds || []);
  const eventIds = new Set(hint.eventIds || []);
  let broadcastAll = false;
  let revokedUserId = "";
  const refreshScopeUserIds = new Set(hint.refreshScopeUserIds || []);
  const refreshScopeCommittees = new Set(hint.refreshScopeCommittees || []);

  const c = op?.command;
  if (!c) {
    return {
      committeeIds: [],
      userIds: [],
      taskIds: [],
      eventIds: [],
      broadcastAll,
      revokedUserId,
      refreshScopeUserIds: [],
      refreshScopeCommittees: [],
    };
  }

  if (op.actorId) userIds.add(op.actorId);

  if (c.type === "task.create") {
    if (c.task?.id) taskIds.add(c.task.id);
    if (c.task?.committeeId) committeeIds.add(c.task.committeeId);
    if (c.task?.assignedTo) userIds.add(c.task.assignedTo);
  } else if (c.type.startsWith("task.")) {
    if (c.id) taskIds.add(c.id);
    if (c.type === "task.update" && c.assignedTo) userIds.add(c.assignedTo);
  } else if (c.type === "event.create") {
    if (c.event?.id) eventIds.add(c.event.id);
    if (c.event?.committeeId) committeeIds.add(c.event.committeeId);
  } else if (c.type.startsWith("event.")) {
    if (c.id) eventIds.add(c.id);
  } else if (c.type === "attendance.create") {
    if (c.record?.eventId) eventIds.add(c.record.eventId);
    if (c.offlineEvent?.committeeId) committeeIds.add(c.offlineEvent.committeeId);
    if (c.record?.userId) userIds.add(c.record.userId);
  } else if (c.type === "membership") {
    if (c.committeeId) committeeIds.add(c.committeeId);
    if (c.userId) {
      userIds.add(c.userId);
      refreshScopeUserIds.add(c.userId);
    }
  } else if (c.type === "committee.create") {
    if (c.committee?.id) committeeIds.add(c.committee.id);
    if (c.committee?.headId) {
      userIds.add(c.committee.headId);
      refreshScopeUserIds.add(c.committee.headId);
    }
    broadcastAll = true;
  } else if (c.type === "committee.update" || c.type === "committee.delete") {
    if (c.id) committeeIds.add(c.id);
  } else if (c.type === "user.save") {
    if (c.user?.id) {
      userIds.add(c.user.id);
      if (!c.user.active) revokedUserId = c.user.id;
      else refreshScopeUserIds.add(c.user.id);
    }
    broadcastAll = true;
  } else if (c.type === "user.delete") {
    if (c.id) revokedUserId = c.id;
    broadcastAll = true;
  } else if (c.type === "collaboration.request") {
    if (c.collaboration?.ownerCommitteeId) committeeIds.add(c.collaboration.ownerCommitteeId);
    if (c.collaboration?.partnerCommitteeId) {
      committeeIds.add(c.collaboration.partnerCommitteeId);
      refreshScopeCommittees.add(c.collaboration.partnerCommitteeId);
    }
  } else if (c.type === "collaboration.respond") {
    // hint carries owner/partner committee IDs and refreshScopeCommittees
  }

  return {
    committeeIds: [...committeeIds],
    userIds: [...userIds],
    taskIds: [...taskIds],
    eventIds: [...eventIds],
    broadcastAll,
    revokedUserId,
    refreshScopeUserIds: [...refreshScopeUserIds],
    refreshScopeCommittees: [...refreshScopeCommittees],
  };
}
