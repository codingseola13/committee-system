import { Injectable, computed, effect, inject, signal } from "@angular/core";
import { Router } from "@angular/router";
import { Storage } from "@ionic/storage";
import type {
  AppState,
  Dataset,
  Command,
  Operation,
  Task,
  User,
  Event,
  Attendance,
} from "./models";
import { uid } from "./models";
import type { OfflineQrPayload } from "./qr-payload";
import { LiveSyncController } from "./realtime";
import { PersistQueue, SessionReadGuard } from "./session-reads";
import {
  OFFLINE_SESSION_TTL_MS,
  applyAccountDeactivation,
  applyCommand,
  applyLiveRefreshState,
  applyLogoutState,
  canCommittee,
  canEvent,
  canTask,
  committeeRole,
  emptyDataset,
  hasApprovedCollaboration,
  isAnyHead,
  isAnyMember,
  isHeadOf,
  isMemberOf,
  openEvent,
  resolveRestoredSessionId,
  sanitizePersistedState,
  scopeDataset,
} from "./domain";

const KEY = "committee-prototype-v1";

// The API runs on port 8101 and also serves the built app. During `ionic serve`
// (port 8100) the app calls the API directly. A different address can be saved
// in localStorage under "committee-api" (for example when testing on a phone).
const API =
  localStorage.getItem("committee-api") ||
  (location.port === "8100" ? "http://localhost:8101" : "");

class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// A request that takes longer than this is treated like no connection, so a weak
// signal falls back to saving on the device instead of hanging. Safe to resend:
// the server ignores operation ids it has already applied.
const REQUEST_TIMEOUT_MS = 12000;
// Interactive login gets a longer timeout to absorb free-tier cold starts.
const LOGIN_TIMEOUT_MS = 35000;
// Background retry while work is waiting: 5 s, 10 s, 20 s, ... up to 60 s.
const RETRY_MIN_MS = 5000;
const RETRY_MAX_MS = 60000;

async function api<T>(
  path: string,
  token: string,
  body?: unknown,
  timeoutMs = REQUEST_TIMEOUT_MS,
  externalSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  let json: any;
  try {
    response = await fetch(API + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    json = await response.json().catch(() => ({}));
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  }
  if (!response.ok)
    throw new HttpError(json.error || "The server returned an error.", response.status);
  return json as T;
}

// Offline sign-in check: a salted SHA-256 of the password saved at the last online sign-in.
async function offlineVerifier(userId: string, password: string): Promise<string> {
  const bytes = new TextEncoder().encode(`committee:${userId}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
export interface Analytics {
  committees: string[];
  status: { status: string; tasks: number }[];
  attendance: { month: string; rate: number }[];
  backlog: { committee: string; overdue: number; awaiting_review: number }[];
  run: { run_id: number; finished_at: string; facts_task: number; facts_attendance: number } | null;
}
export interface AdminTaskRow {
  id: string;
  title: string;
  status: string;
  review: string;
  due: string;
  committee: string;
  schoolYear: string;
  assignee: string | null;
}
export interface AdminTasksPage {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  committees: string[];
  summary: { pending: number; ongoing: number; done: number };
  items: AdminTaskRow[];
}
interface SyncResult {
  id: string;
  state: "applied" | "review" | "failed";
  error?: string;
  deferred?: boolean;
}
@Injectable({ providedIn: "root" })
export class Store {
  private router = inject(Router);
  private storage = new Storage({
    name: "committee_prototype",
    storeName: "workspace",
  });
  readonly state = signal<AppState>({
    version: 1,
    server: emptyDataset(),
    caches: {},
    queue: [],
    lastSync: {},
    logins: {},
  });
  readonly sessionId = signal(
    sessionStorage.getItem("committee-session") || "",
  );
  // Reusable API tokens stay in sessionStorage only — never persisted in IndexedDB or localStorage.
  private tokenSig = signal(sessionStorage.getItem("committee-token") || "");
  readonly hasToken = computed(() => !!this.tokenSig());
  readonly forcedOffline = signal(
    sessionStorage.getItem("committee-demo-offline") === "true",
  );
  readonly network = signal(navigator.onLine);
  readonly serverUnavailable = signal(false);
  readonly syncing = signal(false);
  readonly saving = signal(false);
  readonly liveConnected = signal(false);
  readonly liveVersion = signal(0);
  readonly message = signal("");
  private refreshing = false;
  private pendingRefresh = false;
  private loggingOut = false;
  private readonly reads = new SessionReadGuard();
  private readonly persist = new PersistQueue();
  private live: LiveSyncController;
  readonly online = computed(() => this.network() && !this.forcedOffline());
  readonly reachable = computed(
    () => this.online() && !this.serverUnavailable(),
  );
  readonly user = computed(() => {
    const id = this.sessionId();
    if (!id) return null;
    return (
      this.state().caches[id]?.users.find((u) => u.id === id) ||
      this.state().server.users.find((u) => u.id === id) ||
      null
    );
  });
  readonly needsOnlineSignIn = computed(
    () => !!this.user() && this.user()?.role !== "admin" && !this.hasToken(),
  );
  readonly adminOfflineLocked = computed(
    () => this.user()?.role === "admin" && !this.reachable(),
  );
  readonly data = computed(() => {
    if (this.adminOfflineLocked()) return emptyDataset();
    return (
      this.state().caches[this.sessionId()] ||
      scopeDataset(this.state().server, this.user())
    );
  });
  readonly queue = computed(() =>
    this.state().queue.filter((o) => o.actorId === this.sessionId()),
  );
  readonly pending = computed(() =>
    this.queue().filter((o) => o.state === "pending" || o.state === "failed"),
  );
  readonly lastSync = computed(
    () => this.state().lastSync[this.sessionId()] || "",
  );
  readonly committees = computed(() =>
    this.data().committees.filter(
      (c) => this.user() && canCommittee(this.user()!, this.data(), c.id),
    ),
  );
  readonly isAnyHead = computed(
    () => !!this.user() && isAnyHead(this.user()!, this.data()),
  );
  readonly isAnyMember = computed(
    () => !!this.user() && isAnyMember(this.user()!, this.data()),
  );
  readonly headedCommittees = computed(() =>
    this.committees().filter((c) => this.isHeadOf(c.id)),
  );
  readonly memberCommittees = computed(() =>
    this.committees().filter((c) => this.isMemberOf(c.id)),
  );
  readonly collaborations = computed(() => this.data().collaborations || []);
  readonly committeeDirectory = computed(
    () =>
      this.data().committeeDirectory ||
      this.committees().map((c) => ({ id: c.id, name: c.name, color: c.color })),
  );
  readonly tasks = computed(() =>
    this.data().tasks.filter(
      (t) => this.user() && canTask(this.user()!, this.data(), t),
    ),
  );
  readonly events = computed(() =>
    this.data()
      .events.filter(
        (e) => this.user() && canEvent(this.user()!, this.data(), e),
      )
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start)),
  );
  readonly attendance = computed(() =>
    this.data().attendance.filter((a) => {
      if (a.userId === this.sessionId()) return true;
      if (this.user()?.role === "admin" || this.isAnyHead()) {
        return this.events().some((e) => e.id === a.eventId);
      }
      return false;
    }),
  );
  readonly pendingOfflineAttendance = computed(() =>
    (this.data().pendingAttendance || []).filter(
      (p) =>
        p.userId === this.sessionId() ||
        this.user()?.role === "admin" ||
        this.isHeadOf(p.committeeId),
    ),
  );

  constructor() {
    this.live = new LiveSyncController({
      streamUrl: () => API + "/api/stream",
      getToken: () => this.tokenSig(),
      canConnect: () =>
        !this.loggingOut &&
        !!this.user() &&
        this.hasToken() &&
        this.online() &&
        (typeof document === "undefined" || document.visibilityState === "visible"),
      onInvalidate: () => void this.handleLiveRefresh(),
      onPoll: () => void this.handleLiveRefresh(),
      onAuthError: (status, _reason, token) => {
        if (!token || token !== this.tokenSig()) return;
        const id = this.sessionId();
        if (!id) return;
        const epoch = this.reads.currentSessionEpoch();
        if (status === 403) {
          void this.handleAccountDisabled(id, epoch);
          this.toast(
            "Account disabled. Pending records are preserved; contact your administrator.",
          );
        } else {
          this.setToken("");
        }
      },
      onConnectedChange: (connected) => this.liveConnected.set(connected),
    });
    effect(() => {
      sessionStorage.setItem(
        "committee-demo-offline",
        String(this.forcedOffline()),
      );
    });
    effect(() => {
      const uid = this.sessionId();
      const token = this.tokenSig();
      const canLive = !this.loggingOut && !!this.user() && !!uid && !!token && this.online();
      if (canLive && (typeof document === "undefined" || document.visibilityState === "visible")) {
        this.live.syncSession(token);
      } else {
        this.live.stop();
      }
    });
  }

  private setToken(value: string): void {
    this.tokenSig.set(value);
    if (value) sessionStorage.setItem("committee-token", value);
    else sessionStorage.removeItem("committee-token");
  }

  async init(): Promise<void> {
    await this.storage.create();
    const saved = await this.storage.get(KEY);
    if (saved?.version === 1) {
      const restoredId = resolveRestoredSessionId(saved, this.sessionId());
      const sanitized = sanitizePersistedState(saved, restoredId);
      if (restoredId && !this.sessionId()) {
        this.sessionId.set(restoredId);
        sessionStorage.setItem("committee-session", restoredId);
      }
      this.state.set(sanitized);
      if (JSON.stringify(sanitized) !== JSON.stringify(saved)) {
        await this.storage.set(KEY, sanitized).catch(() => undefined);
      }
    }
    if (
      this.sessionId() &&
      (
        !this.user()?.active ||
        this.expired(this.sessionId()) ||
        (this.user()?.role === "admin" && (!this.online() || !this.hasToken()))
      )
    ) {
      this.reads.invalidateSession();
      this.clearSession();
      this.setToken("");
      await this.persist
        .run(async () => {
          const cleaned = sanitizePersistedState(this.state(), "");
          await this.commitLocked(cleaned);
        })
        .catch(() => this.state.set(sanitizePersistedState(this.state(), "")));
    }
    window.addEventListener("online", () => {
      this.network.set(true);
      if (this.hasToken()) void this.sync(true);
    });
    window.addEventListener("offline", () => this.network.set(false));
    // Coming back to the app (unlocking the phone, switching tabs) is a good moment to retry.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        if (!this.loggingOut && this.user() && this.hasToken() && this.online()) {
          this.live.syncSession(this.tokenSig());
        }
        if (this.needsRetry()) void this.sync(true);
        else if (!this.loggingOut && this.user() && this.hasToken() && this.online()) {
          void this.handleLiveRefresh();
        }
      } else {
        this.live.stop();
      }
    });
    if (this.sessionId() && this.reachable() && this.hasToken()) void this.sync();
  }
  private async handleLiveRefresh(): Promise<void> {
    if (this.loggingOut || !this.user() || !this.online() || !this.hasToken()) return;
    if (this.saving() || this.syncing() || this.refreshing) {
      this.pendingRefresh = true;
      return;
    }
    if (this.queue().some((o) => o.state === "pending")) {
      const beforeEpoch = this.reads.currentSessionEpoch();
      await this.sync(true);
      if (this.reads.currentSessionEpoch() === beforeEpoch && this.user() && this.hasToken()) {
        this.liveVersion.update((v) => v + 1);
      }
      return;
    }
    const id = this.sessionId();
    const token = this.tokenSig();
    if (!id || !token) return;
    const scope = this.reads.beginRefreshRead(id, token);
    this.refreshing = true;
    try {
      const res = await api<{ user: User; data: Dataset }>(
        "/api/data",
        token,
        undefined,
        REQUEST_TIMEOUT_MS,
        scope.controller.signal,
      );
      if (!this.reads.isRefreshCurrent(scope, this.sessionId(), this.tokenSig())) return;
      this.serverUnavailable.set(false);
      if (!res.user?.active) {
        await this.handleAccountDisabled(id, scope.sessionEpoch);
        this.toast("Account disabled. Pending records are preserved; contact your administrator.");
        return;
      }
      if (res.user.id !== id) return;
      let committed = false;
      await this.persist.run(async () => {
        if (!this.reads.isRefreshCurrent(scope, this.sessionId(), this.tokenSig())) return;
        const next = applyLiveRefreshState(this.state(), id, res.user, res.data);
        await this.commitLocked(next);
        committed = true;
      });
      if (committed && this.reads.isRefreshCurrent(scope, this.sessionId(), this.tokenSig())) {
        this.liveVersion.update((v) => v + 1);
      }
    } catch (e) {
      if (
        scope.controller.signal.aborted ||
        !this.reads.isSessionCurrent(scope, this.sessionId(), this.tokenSig())
      ) {
        return;
      }
      if (e instanceof HttpError && e.status === 401) {
        this.setToken("");
      } else if (e instanceof HttpError && e.status === 403) {
        await this.handleAccountDisabled(id, scope.sessionEpoch);
        this.toast("Account disabled. Pending records are preserved; contact your administrator.");
      } else if (
        !(e instanceof HttpError) &&
        this.reads.isRefreshCurrent(scope, this.sessionId(), this.tokenSig())
      ) {
        this.serverUnavailable.set(true);
      }
    } finally {
      this.reads.endRead(scope);
      this.refreshing = false;
      if (this.pendingRefresh) {
        this.pendingRefresh = false;
        if (
          !this.loggingOut &&
          this.reads.currentSessionEpoch() === scope.sessionEpoch &&
          this.user() &&
          this.hasToken() &&
          this.online()
        ) {
          void this.handleLiveRefresh();
        }
      }
    }
  }
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay = RETRY_MIN_MS;
  private needsRetry(): boolean {
    // Only unsent work or a lost connection while an online token is held;
    // operations rejected by the server or awaiting re-authentication wait for the user.
    return !!this.user() && this.hasToken() &&
      (this.serverUnavailable() || this.queue().some((o) => o.state === "pending"));
  }
  // Keeps trying in the background while there is unsent work or the server could not be reached.
  private scheduleRetry(): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    if (!this.needsRetry()) {
      this.retryDelay = RETRY_MIN_MS;
      return;
    }
    const delay = this.retryDelay;
    this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS);
    this.retryTimer = setTimeout(() => {
      if (this.online()) void this.sync(true);
      else this.scheduleRetry();
    }, delay);
  }
  private async commitLocked(next: AppState): Promise<void> {
    await this.storage.set(KEY, next);
    this.state.set(next);
  }
  private expired(id: string): boolean {
    return (
      !this.state().logins[id] ||
      Date.now() - Date.parse(this.state().logins[id]) > OFFLINE_SESSION_TTL_MS
    );
  }
  toast(message: string): void {
    this.message.set("");
    queueMicrotask(() => this.message.set(message));
  }
  async login(id: string, password: string): Promise<boolean> {
    if (this.loggingOut || this.saving() || this.syncing()) {
      this.toast("Finish syncing before switching accounts.");
      return false;
    }
    this.reads.invalidateSession();
    this.pendingRefresh = false;
    this.live.stop();
    let user: User | undefined;
    let onlineToken = "";
    let onlineData: Dataset | null = null;
    let verifier = "";
    const now = Date.now();
    if (this.online()) {
      try {
        const res = await api<{ token: string; user: User; data: Dataset }>(
          "/api/login",
          "",
          { studentId: id.trim(), password },
          LOGIN_TIMEOUT_MS,
        );
        user = res.user;
        onlineToken = res.token;
        onlineData = res.data;
        verifier = await offlineVerifier(user.id, password);
        this.serverUnavailable.set(false);
      } catch (e) {
        if (e instanceof HttpError) {
          if (e.status === 403) {
            const matched = Object.values(this.state().caches)
              .flatMap((d) => d.users)
              .find((u) => u.studentId.toLowerCase() === id.trim().toLowerCase());
            if (matched) await this.handleAccountDisabled(matched.id);
            this.toast(
              "Account disabled. Pending records are preserved; contact your administrator.",
            );
            return false;
          }
          this.toast(e.message);
          return false;
        }
        this.serverUnavailable.set(true);
      }
    }
    if (!user) {
      // Offline: only accounts that signed in online on this device before.
      const cached = Object.values(this.state().caches)
        .flatMap((d) => d.users)
        .find(
          (u) => u.studentId.toLowerCase() === id.trim().toLowerCase() && u.active,
        );
      if (
        !cached ||
        cached.role === "admin" ||
        this.expired(cached.id) ||
        !this.state().caches[cached.id] ||
        this.state().verifiers?.[cached.id] !==
          (await offlineVerifier(cached.id, password))
      ) {
        this.toast(
          cached?.role === "admin"
            ? "The administrator dashboard requires a connection."
            : "Cannot reach the server. Offline sign-in only works for accounts that signed in here before, with the same password.",
        );
        return false;
      }
      user = cached;
    }
    try {
      const signedIn = user;
      await this.persist.run(async () => {
        const next = structuredClone(this.state());
        next.verifiers ||= {};
        if (onlineData) {
          next.server = scopeDataset(onlineData, signedIn);
          next.logins[signedIn.id] = new Date(now).toISOString();
          next.verifiers[signedIn.id] = verifier;
          if (signedIn.role === "admin") {
            delete next.offlineSession;
          } else {
            next.offlineSession = {
              userId: signedIn.id,
              expiresAt: new Date(now + OFFLINE_SESSION_TTL_MS).toISOString(),
            };
          }
          if (
            !next.caches[signedIn.id] ||
            !next.queue.some((q) => q.actorId === signedIn.id && q.state !== "review")
          ) {
            next.caches[signedIn.id] = next.server;
          }
          next.lastSync[signedIn.id] = new Date(now).toISOString();
        } else {
          next.server = scopeDataset(next.caches[signedIn.id], signedIn);
          next.caches[signedIn.id] = next.server;
          const loginAt = Date.parse(next.logins[signedIn.id]);
          next.offlineSession = {
            userId: signedIn.id,
            expiresAt: new Date(loginAt + OFFLINE_SESSION_TTL_MS).toISOString(),
          };
        }
        await this.commitLocked(next);
      });
      this.reads.invalidateSession();
      this.setToken(onlineToken);
      this.sessionId.set(signedIn.id);
      sessionStorage.setItem("committee-session", signedIn.id);
      return true;
    } catch {
      this.toast(
        "Device storage is unavailable. Enable browser storage and try again.",
      );
      return false;
    }
  }
  private clearSession(): void {
    this.sessionId.set("");
    sessionStorage.removeItem("committee-session");
  }
  private async handleAccountDisabled(userId: string, expectedEpoch?: number): Promise<void> {
    if (expectedEpoch !== undefined && this.reads.currentSessionEpoch() !== expectedEpoch) {
      return;
    }
    this.reads.invalidateSession();
    this.pendingRefresh = false;
    this.live.stop();
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    if (!this.sessionId() || this.sessionId() === userId) {
      this.setToken("");
      this.clearSession();
    }
    try {
      await this.persist.run(async () => {
        const next = applyAccountDeactivation(this.state(), userId);
        await this.commitLocked(next);
      });
    } catch {
      this.state.set(applyAccountDeactivation(this.state(), userId));
    }
    void this.router.navigateByUrl("/login", { replaceUrl: true });
  }
  // Obtains a fresh sessionStorage-only API token after an offline reopen without
  // discarding pending work. Applies server-confirmed deactivation immediately.
  async reauthenticate(password: string): Promise<boolean> {
    const current = this.user();
    if (!current || this.loggingOut || this.saving() || this.syncing()) return false;
    if (!this.online()) {
      this.toast("You are offline. Reconnect before signing in to sync.");
      return false;
    }
    const startEpoch = this.reads.currentSessionEpoch();
    const id = current.id;
    this.reads.invalidateWrites();
    try {
      const res = await api<{ token: string; user: User; data: Dataset }>(
        "/api/login",
        "",
        { studentId: current.studentId, password },
        LOGIN_TIMEOUT_MS,
      );
      if (this.reads.currentSessionEpoch() !== startEpoch || this.sessionId() !== id) {
        return false;
      }
      if (!res.user?.active) {
        await this.handleAccountDisabled(id, startEpoch);
        this.toast(
          "Account disabled. Pending records are preserved; contact your administrator.",
        );
        return false;
      }
      const verifier = await offlineVerifier(res.user.id, password);
      const now = Date.now();
      let committed = false;
      await this.persist.run(async () => {
        if (this.reads.currentSessionEpoch() !== startEpoch || this.sessionId() !== id) return;
        const next = structuredClone(this.state());
        next.verifiers ||= {};
        next.logins[res.user.id] = new Date(now).toISOString();
        next.verifiers[res.user.id] = verifier;
        if (res.user.role === "admin") {
          delete next.offlineSession;
        } else {
          next.offlineSession = {
            userId: res.user.id,
            expiresAt: new Date(now + OFFLINE_SESSION_TTL_MS).toISOString(),
          };
        }
        await this.commitLocked(next);
        committed = true;
      });
      if (!committed || this.reads.currentSessionEpoch() !== startEpoch || this.sessionId() !== id) {
        return false;
      }
      this.setToken(res.token);
      this.serverUnavailable.set(false);
      await this.sync();
      return true;
    } catch (e) {
      if (this.reads.currentSessionEpoch() !== startEpoch || this.sessionId() !== id) {
        return false;
      }
      if (e instanceof HttpError) {
        if (e.status === 403) {
          await this.handleAccountDisabled(id, startEpoch);
          this.toast(
            "Account disabled. Pending records are preserved; contact your administrator.",
          );
          return false;
        }
        this.toast(e.message);
        return false;
      }
      this.serverUnavailable.set(true);
      this.toast("Cannot reach the server. Your pending work stays saved on this device.");
      return false;
    }
  }
  async logout(): Promise<boolean> {
    if (this.loggingOut || this.pending().length || this.saving() || this.syncing()) {
      this.toast(
        "Sync your pending work before signing out. Open Sync center to continue.",
      );
      return false;
    }
    const id = this.sessionId();
    const token = this.tokenSig();
    this.loggingOut = true;
    this.reads.invalidateSession();
    this.pendingRefresh = false;
    this.live.stop();
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.setToken("");
    try {
      if (token && this.online()) {
        await api("/api/logout", token, {}).catch(() => undefined);
      }
      await this.persist.run(async () => {
        const next = applyLogoutState(this.state(), id);
        await this.commitLocked(next);
      });
      this.clearSession();
      this.serverUnavailable.set(false);
      return true;
    } catch {
      this.toast("Unable to clear cached data. Please try again.");
      return false;
    } finally {
      this.loggingOut = false;
    }
  }
  async act(command: Command): Promise<boolean> {
    if (!this.user() || this.loggingOut || this.saving() || this.syncing()) return false;
    if (this.expired(this.sessionId())) {
      this.toast(
        "Your session expired. Sign in again before continuing.",
      );
      return false;
    }
    const onlineOnly =
      [
        "membership",
        "collaboration.respond",
        "event.update",
        "event.delete",
        "task.update",
        "task.delete",
        "committee.create",
        "committee.update",
        "committee.delete",
        "user.save",
        "user.delete",
        "flag.acknowledge",
      ].includes(command.type) || this.user()!.role === "admin";
    if (onlineOnly && (!this.reachable() || !this.hasToken())) {
      this.toast(
        this.online() && !this.hasToken()
          ? "Sign in online in Sync center before making this management change. Your form is preserved."
          : "This management action needs a connection. Your form is preserved.",
      );
      return false;
    }
    if (command.type === "user.delete" &&
      this.state().queue.some((op) => op.actorId === command.id)) {
      this.toast("This account still has outstanding sync records. Resolve them before deleting it.");
      return false;
    }
    const id = this.sessionId();
    const startEpoch = this.reads.currentSessionEpoch();
    this.saving.set(true);
    this.reads.invalidateWrites();
    try {
      let committed = false;
      await this.persist.run(async () => {
        if (this.reads.currentSessionEpoch() !== startEpoch || this.sessionId() !== id) return;
        const next = structuredClone(this.state());
        const op: Operation = {
          id: uid("op"),
          actorId: id,
          command,
          time: new Date().toISOString(),
          state: "pending",
        };
        next.caches[id] = applyCommand(this.data(), op);
        next.queue.push(op);
        await this.commitLocked(next);
        committed = true;
      });
      if (!committed) return false;
      this.toast(
        this.reachable() && this.hasToken()
          ? "Saved. Applying your changes…"
          : "Saved on this device. Waiting to sync.",
      );
      return true;
    } catch (e) {
      this.toast(
        e instanceof Error
          ? e.message
          : "Could not save. Device storage may be full.",
      );
      return false;
    } finally {
      this.saving.set(false);
      if (this.reads.currentSessionEpoch() === startEpoch && this.sessionId() === id) {
        if (this.reachable() && this.hasToken()) void this.sync();
        else this.scheduleRetry();
      }
    }
  }
  // quiet = background retry: no toast when the connection is still down.
  async sync(quiet = false): Promise<void> {
    if (!this.user() || this.loggingOut || this.syncing() || this.saving()) return;
    if (!this.online()) {
      if (!quiet) this.toast("You are offline. Your work is still saved.");
      this.scheduleRetry();
      return;
    }
    const id = this.sessionId();
    const token = this.tokenSig();
    // Even if the last attempt failed, try again: the server may be back.
    this.syncing.set(true);
    this.reads.invalidateWrites();
    const scope = this.reads.beginSessionRead(id, token);
    let networkError = false;
    try {
      if (!token)
        throw new Error("Sign in online again to sync. Your pending work is saved.");
      const outgoing = this.state().queue.filter(
        (o) => o.actorId === id && o.state !== "review",
      );
      let res: { results: SyncResult[]; user: User; data: Dataset };
      try {
        res = await api(
          "/api/sync",
          token,
          { operations: outgoing },
          REQUEST_TIMEOUT_MS,
          scope.controller.signal,
        );
        if (!this.reads.isSessionCurrent(scope, this.sessionId(), this.tokenSig())) return;
        this.serverUnavailable.set(false);
      } catch (e) {
        if (
          scope.controller.signal.aborted ||
          !this.reads.isSessionCurrent(scope, this.sessionId(), this.tokenSig())
        ) {
          return;
        }
        if (e instanceof HttpError && e.status === 401) {
          this.setToken("");
          throw new Error("Session expired. Sign in again to sync; pending work is preserved.");
        }
        if (e instanceof HttpError && e.status === 403) {
          await this.handleAccountDisabled(id, scope.sessionEpoch);
          throw new Error(
            "Account disabled. Pending records are preserved; contact your administrator.",
          );
        }
        if (!(e instanceof HttpError)) {
          this.serverUnavailable.set(true);
          networkError = true;
        }
        throw e instanceof HttpError ? e : new Error("Cannot reach the server. Your work is still saved on this device.");
      }
      const actor = res.user;
      if (!actor?.active) {
        await this.handleAccountDisabled(id, scope.sessionEpoch);
        throw new Error(
          "Account disabled. Pending records are preserved; contact your administrator.",
        );
      }
      let committed = false;
      await this.persist.run(async () => {
        if (!this.reads.isSessionCurrent(scope, this.sessionId(), this.tokenSig())) return;
        const next = structuredClone(this.state());
        for (const r of res.results) {
          const op = next.queue.find((o) => o.id === r.id);
          if (!op) continue;
          if (r.state === "applied") next.queue = next.queue.filter((o) => o.id !== r.id);
          else {
            op.state = r.state;
            op.error = r.error;
          }
        }
        const scoped = scopeDataset(res.data, actor);
        next.server = scoped;
        let cache = scoped;
        for (const op of next.queue.filter(
          (o) => o.actorId === id && o.state !== "review",
        )) {
          try {
            cache = applyCommand(cache, op);
          } catch {
            /* retain unsuccessful operation for inspection */
          }
        }
        next.caches[id] = cache;
        next.lastSync[id] = new Date().toISOString();
        // Deleted accounts should not retain cached records (only the admin sees every account).
        if (actor.role === "admin") {
          const existingIds = new Set(next.server.users.map((user) => user.id));
          for (const userId of Object.keys(next.caches)) {
            if (!existingIds.has(userId)) delete next.caches[userId];
          }
          for (const userId of Object.keys(next.logins)) {
            if (!existingIds.has(userId)) delete next.logins[userId];
          }
        }
        await this.commitLocked(next);
        committed = true;
      });
      if (committed) this.retryDelay = RETRY_MIN_MS;
    } catch (e) {
      if (
        !scope.controller.signal.aborted &&
        !(quiet && networkError)
      ) {
        this.toast(
          e instanceof Error
            ? e.message
            : "Sync failed. Your pending records are preserved.",
        );
      }
    } finally {
      this.reads.endRead(scope);
      this.syncing.set(false);
      // Retry only for connection problems; a rejected operation waits for the user.
      if (!this.loggingOut && this.reads.currentSessionEpoch() === scope.sessionEpoch) {
        this.scheduleRetry();
        if (this.pendingRefresh) {
          this.pendingRefresh = false;
          void this.handleLiveRefresh();
        }
      }
    }
  }
  async dismissQueued(opId: string): Promise<boolean> {
    const id = this.sessionId();
    const actor = this.user();
    if (!id || !actor || this.loggingOut || this.saving() || this.syncing()) return false;
    const target = this.state().queue.find(
      (o) => o.id === opId && o.actorId === id && o.state !== "pending",
    );
    if (!target) return false;
    const startEpoch = this.reads.currentSessionEpoch();
    this.saving.set(true);
    try {
      let committed = false;
      await this.persist.run(async () => {
        if (this.reads.currentSessionEpoch() !== startEpoch || this.sessionId() !== id) return;
        const next = structuredClone(this.state());
        next.queue = next.queue.filter(
          (o) => !(o.id === opId && o.actorId === id && o.state !== "pending"),
        );
        let cache = scopeDataset(next.server, actor);
        for (const op of next.queue.filter((o) => o.actorId === id && o.state !== "review")) {
          try {
            cache = applyCommand(cache, op);
          } catch {
            /* keep remaining queued items inspectable */
          }
        }
        next.caches[id] = cache;
        await this.commitLocked(next);
        committed = true;
      });
      if (committed) this.toast("Removed rejected item from device queue.");
      return committed;
    } finally {
      this.saving.set(false);
    }
  }
  setOffline(value: boolean): void {
    this.forcedOffline.set(value);
    sessionStorage.setItem("committee-demo-offline", String(value));
  }
  toggleOffline(): void {
    this.setOffline(!this.forcedOffline());
    if (this.reachable() && this.hasToken()) void this.sync();
  }
  async simulateConflict(): Promise<void> {
    if (this.saving() || this.syncing()) {
      this.toast("Finish the current save or sync first.");
      return;
    }
    const op = this.queue().find(
      (q) => q.command.type === "task.review" && q.state === "pending",
    );
    if (!op || op.command.type !== "task.review") {
      this.toast(
        "Go offline and review a submitted task first, then try this scenario.",
      );
      return;
    }
    // Send a competing approval straight to the server, as if another device got there first.
    const competing: Operation = {
      ...structuredClone(op),
      id: uid("op"),
      time: new Date().toISOString(),
      command: { ...op.command, decision: "Approved", reason: "" },
    };
    try {
      const res = await api<{ results: SyncResult[] }>("/api/sync", this.tokenSig(), {
        operations: [competing],
      });
      if (res.results[0]?.state !== "applied")
        throw new Error(res.results[0]?.error || "The competing approval was not accepted.");
      this.toast(
        "Another approval was saved first on the server. Restore the connection to see the conflict.",
      );
    } catch (e) {
      this.toast(
        e instanceof Error ? e.message : "The server is needed for this scenario.",
      );
    }
  }
  async reset(): Promise<void> {
    if (this.loggingOut || this.saving() || this.syncing()) {
      throw new Error("Finish saving or syncing before resetting records.");
    }
    const token = this.tokenSig();
    this.reads.invalidateSession();
    this.pendingRefresh = false;
    this.live.stop();
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.setToken("");
    // Clears this device only. Server records are reset with: node backend/seed.mjs
    if (token && this.reachable())
      await api("/api/logout", token, {}).catch(() => undefined);
    const next: AppState = {
      version: 1,
      server: emptyDataset(),
      caches: {},
      queue: [],
      lastSync: {},
      logins: {},
      verifiers: {},
    };
    await this.persist.run(async () => {
      await this.commitLocked(next);
    });
    this.clearSession();
    this.setOffline(false);
    this.serverUnavailable.set(false);
  }
  // Administrator analytics, read live from the data warehouse (committee_dw).
  async analytics(committee = ""): Promise<Analytics> {
    if (!this.reachable()) throw new Error("The analytics dashboard needs a connection.");
    const query = committee ? `?committee=${encodeURIComponent(committee)}` : "";
    const id = this.sessionId();
    const token = this.tokenSig();
    const scope = this.reads.beginSessionRead(id, token);
    try {
      return await api<Analytics>(
        `/api/analytics${query}`,
        token,
        undefined,
        REQUEST_TIMEOUT_MS,
        scope.controller.signal,
      );
    } catch (e) {
      if (
        !scope.controller.signal.aborted &&
        this.reads.isSessionCurrent(scope, this.sessionId(), this.tokenSig()) &&
        e instanceof HttpError &&
        e.status === 403 &&
        /disabled/i.test(e.message)
      ) {
        await this.handleAccountDisabled(id, scope.sessionEpoch);
      }
      throw e;
    } finally {
      this.reads.endRead(scope);
    }
  }
  // Administrator paginated browser for all historical + current tasks (15,000+ rows).
  async adminTasks(params: {
    q?: string;
    status?: string;
    committee?: string;
    page?: number;
    pageSize?: number;
  } = {}): Promise<AdminTasksPage> {
    if (!this.reachable()) throw new Error("Browsing all task records needs a connection.");
    const qs = new URLSearchParams();
    if (params.q) qs.set("q", params.q);
    if (params.status && params.status !== "All") qs.set("status", params.status);
    if (params.committee) qs.set("committee", params.committee);
    if (params.page) qs.set("page", String(params.page));
    if (params.pageSize) qs.set("pageSize", String(params.pageSize));
    const q = qs.toString();
    const id = this.sessionId();
    const token = this.tokenSig();
    const scope = this.reads.beginSessionRead(id, token);
    try {
      return await api<AdminTasksPage>(
        `/api/admin/tasks${q ? "?" + q : ""}`,
        token,
        undefined,
        REQUEST_TIMEOUT_MS,
        scope.controller.signal,
      );
    } catch (e) {
      if (
        !scope.controller.signal.aborted &&
        this.reads.isSessionCurrent(scope, this.sessionId(), this.tokenSig()) &&
        e instanceof HttpError &&
        e.status === 403 &&
        /disabled/i.test(e.message)
      ) {
        await this.handleAccountDisabled(id, scope.sessionEpoch);
      }
      throw e;
    } finally {
      this.reads.endRead(scope);
    }
  }
  task(id: string): Task | undefined {
    return this.tasks().find((t) => t.id === id);
  }
  event(id: string): Event | undefined {
    return this.events().find((e) => e.id === id);
  }
  person(id: string): string {
    return (
      this.data().users.find((u) => u.id === id)?.name || "Unknown account"
    );
  }
  committee(id: string): string {
    return (
      this.data().committees.find((c) => c.id === id)?.name ||
      this.committeeDirectory().find((c) => c.id === id)?.name ||
      "Committee"
    );
  }
  committeeRole(committeeId: string) {
    const u = this.user();
    return u ? committeeRole(u, this.data(), committeeId) : null;
  }
  isHeadOf(committeeId: string): boolean {
    const u = this.user();
    return !!u && isHeadOf(u, this.data(), committeeId);
  }
  isMemberOf(committeeId: string): boolean {
    const u = this.user();
    return !!u && isMemberOf(u, this.data(), committeeId);
  }
  isSharedCollaboration(resourceType: "task" | "event", resourceId: string): boolean {
    const u = this.user();
    if (!u || u.role === "admin") return false;
    return hasApprovedCollaboration(u, this.data(), resourceType, resourceId);
  }
  pendingTask(id: string): boolean {
    return this.pending().some(
      (o) =>
        ("id" in o.command && o.command.id === id) ||
        ("task" in o.command && o.command.task.id === id),
    );
  }
  pendingEvent(id: string): boolean {
    return this.pending().some(
      (o) =>
        (o.command.type === "event.create" && o.command.event.id === id) ||
        ((o.command.type === "event.update" ||
          o.command.type === "event.delete") &&
          o.command.id === id),
    );
  }
  pendingAttendance(id: string): boolean {
    return this.pending().some(
      (o) =>
        o.command.type === "attendance.create" && o.command.record.id === id,
    );
  }
  async attend(
    event: Event,
    userId: string,
    method: Attendance["method"],
    token?: string,
  ): Promise<boolean> {
    return this.act({
      type: "attendance.create",
      record: {
        id: uid("attendance"),
        eventId: event.id,
        userId,
        timeIn: new Date().toISOString(),
        method,
        enteredBy: this.sessionId(),
        validation: "accepted",
      },
      token,
    });
  }
  async attendProvisional(payload: OfflineQrPayload): Promise<boolean> {
    return this.act({
      type: "attendance.create",
      record: {
        id: uid("attendance"),
        eventId: payload.eventId,
        userId: this.sessionId(),
        timeIn: new Date().toISOString(),
        method: "QR",
        enteredBy: this.sessionId(),
        validation: "accepted",
      },
      token: payload.qrToken,
      offlineEvent: {
        committeeId: payload.committeeId,
        title: payload.title,
        start: payload.start,
        end: payload.end,
      },
    });
  }
  eventStatus(event: Event): string {
    if (openEvent(event)) return "Open now";
    if (Date.now() < Date.parse(event.start)) return "Upcoming";
    return "Closed";
  }
}
