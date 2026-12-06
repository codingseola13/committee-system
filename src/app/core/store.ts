import { Injectable, computed, signal, effect } from "@angular/core";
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
import { seedData } from "./seed";
import {
  applyCommand,
  canCommittee,
  canTask,

  openEvent,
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
// Background retry while work is waiting: 5 s, 10 s, 20 s, ... up to 60 s.
const RETRY_MIN_MS = 5000;
const RETRY_MAX_MS = 60000;

async function api<T>(
  path: string,
  token: string,
  body?: unknown,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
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
}
@Injectable({ providedIn: "root" })
export class Store {
  private storage = new Storage({
    name: "committee_prototype",
    storeName: "workspace",
  });
  readonly state = signal<AppState>({
    version: 1,
    server: seedData(),
    caches: {},
    queue: [],
    lastSync: {},
    logins: {},
  });
  readonly sessionId = signal(
    sessionStorage.getItem("committee-session") || "",
  );
  private token = sessionStorage.getItem("committee-token") || "";
  readonly forcedOffline = signal(
    sessionStorage.getItem("committee-demo-offline") === "true",
  );
  readonly network = signal(navigator.onLine);
  readonly serverUnavailable = signal(false);
  readonly syncing = signal(false);
  readonly saving = signal(false);
  readonly message = signal("");
  readonly online = computed(() => this.network() && !this.forcedOffline());
  readonly reachable = computed(
    () => this.online() && !this.serverUnavailable(),
  );
  readonly user = computed(
    () =>
      this.state().server.users.find((u) => u.id === this.sessionId()) || null,
  );
  readonly data = computed(
    () =>
      this.state().caches[this.sessionId()] ||
      this.scope(this.state().server, this.user()),
  );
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
  readonly tasks = computed(() =>
    this.data().tasks.filter(
      (t) => this.user() && canTask(this.user()!, this.data(), t),
    ),
  );
  readonly events = computed(() =>
    this.data()
      .events.filter(
        (e) =>
          this.user() && canCommittee(this.user()!, this.data(), e.committeeId),
      )
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start)),
  );
  readonly attendance = computed(() =>
    this.data().attendance.filter((a) =>
      this.user()?.role === "member"
        ? a.userId === this.sessionId()
        : this.events().some((e) => e.id === a.eventId),
    ),
  );

  constructor() {
    effect(() => {
      sessionStorage.setItem(
        "committee-demo-offline",
        String(this.forcedOffline()),
      );
    });
  }

  async init(): Promise<void> {
    await this.storage.create();
    const saved = await this.storage.get(KEY);
    if (saved?.version === 1) this.state.set(saved);
    if (
      this.sessionId() &&
      (!this.user()?.active || this.expired(this.sessionId()))
    )
      this.clearSession();
    window.addEventListener("online", () => {
      this.network.set(true);
      void this.sync(true);
    });
    window.addEventListener("offline", () => this.network.set(false));
    // Coming back to the app (unlocking the phone, switching tabs) is a good moment to retry.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.needsRetry()) void this.sync(true);
    });
    if (this.sessionId() && this.reachable()) void this.sync();
  }
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay = RETRY_MIN_MS;
  private needsRetry(): boolean {
    // Only unsent work or a lost connection; operations the server rejected wait for the user.
    return !!this.user() &&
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
  private scope(data: Dataset, user: User | null): Dataset {
    const d = structuredClone(data);
    if (!user || user.role === "admin") return d;
    const ids = new Set(
      d.committees.filter((c) => canCommittee(user, d, c.id)).map((c) => c.id),
    );
    d.tasks = d.tasks.filter((t) => canTask(user, d, t));
    d.committees = d.committees.filter((c) => ids.has(c.id));
    d.events = d.events.filter((e) => ids.has(e.committeeId));
    d.attendance = d.attendance.filter((a) =>
      user.role === "member"
        ? a.userId === user.id
        : d.events.some((e) => e.id === a.eventId),
    );
    d.audit = d.audit.filter((a) => a.actorId === user.id);
    d.flags = d.flags.filter((f) => f.actorId === user.id);
    return d;
  }
  private async commit(next: AppState): Promise<void> {
    await this.storage.set(KEY, next);
    this.state.set(next);
  }
  private expired(id: string): boolean {
    return (
      !this.state().logins[id] ||
      Date.now() - Date.parse(this.state().logins[id]) > 30 * 86400000
    );
  }
  toast(message: string): void {
    this.message.set("");
    queueMicrotask(() => this.message.set(message));
  }
  async login(id: string, password: string): Promise<boolean> {
    if (this.saving() || this.syncing()) {
      this.toast("Finish syncing before switching accounts.");
      return false;
    }
    const next = structuredClone(this.state());
    next.verifiers ||= {};
    let user: User | undefined;
    if (this.reachable()) {
      try {
        const res = await api<{ token: string; user: User; data: Dataset }>(
          "/api/login",
          "",
          { studentId: id.trim(), password },
        );
        user = res.user;
        this.token = res.token;
        sessionStorage.setItem("committee-token", res.token);
        this.serverUnavailable.set(false);
        next.server = res.data;
        next.logins[user.id] = new Date().toISOString();
        next.verifiers[user.id] = await offlineVerifier(user.id, password);
        if (
          !next.queue.some((q) => q.actorId === user!.id && q.state !== "review")
        )
          next.caches[user.id] = res.data;
        next.lastSync[user.id] = new Date().toISOString();
      } catch (e) {
        if (e instanceof HttpError) {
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
      next.server = this.state().caches[cached.id];
    }
    try {
      await this.commit(next);
      this.sessionId.set(user.id);
      sessionStorage.setItem("committee-session", user.id);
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
  async logout(): Promise<boolean> {
    if (this.pending().length || this.saving() || this.syncing()) {
      this.toast(
        "Sync your pending work before signing out. Open Sync center to continue.",
      );
      return false;
    }
    const next = structuredClone(this.state());
    delete next.caches[this.sessionId()];
    if (this.token && this.reachable())
      await api("/api/logout", this.token, {}).catch(() => undefined);
    this.token = "";
    sessionStorage.removeItem("committee-token");
    try {
      await this.commit(next);
      this.clearSession();
      return true;
    } catch {
      this.toast("Unable to clear cached data. Please try again.");
      return false;
    }
  }
  async act(command: Command): Promise<boolean> {
    if (!this.user() || this.saving() || this.syncing()) return false;
    if (this.expired(this.sessionId())) {
      this.toast(
        "Your session expired. Sign in again before continuing.",
      );
      return false;
    }
    const onlineOnly =
      [
        "membership",
        "event.create",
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
    if (onlineOnly && !this.reachable()) {
      this.toast(
        "This management action needs a connection. Your form is preserved.",
      );
      return false;
    }
    if (command.type === "user.delete" &&
      this.state().queue.some((op) => op.actorId === command.id)) {
      this.toast("This account still has outstanding sync records. Resolve them before deleting it.");
      return false;
    }
    this.saving.set(true);
    try {
      const next = structuredClone(this.state());
      const op: Operation = {
        id: uid("op"),
        actorId: this.sessionId(),
        command,
        time: new Date().toISOString(),
        state: "pending",
      };
      next.caches[this.sessionId()] = applyCommand(this.data(), op);
      next.queue.push(op);
      await this.commit(next);
      this.toast(
        this.reachable()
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
      if (this.reachable()) void this.sync();
      else this.scheduleRetry();
    }
  }
  // quiet = background retry: no toast when the connection is still down.
  async sync(quiet = false): Promise<void> {
    if (!this.user() || this.syncing() || this.saving()) return;
    if (!this.online()) {
      if (!quiet) this.toast("You are offline. Your work is still saved.");
      this.scheduleRetry();
      return;
    }
    // Even if the last attempt failed, try again: the server may be back.
    this.syncing.set(true);
    let networkError = false;
    try {
      const id = this.sessionId();
      if (!this.token)
        throw new Error("Sign in online again to sync. Your pending work is saved.");
      const outgoing = this.state().queue.filter(
        (o) => o.actorId === id && o.state !== "review",
      );
      let res: { results: SyncResult[]; user: User; data: Dataset };
      try {
        res = await api("/api/sync", this.token, { operations: outgoing });
        this.serverUnavailable.set(false);
      } catch (e) {
        if (e instanceof HttpError && e.status === 401) {
          this.token = "";
          sessionStorage.removeItem("committee-token");
          throw new Error("Session expired. Sign in again to sync; pending work is preserved.");
        }
        if (!(e instanceof HttpError)) {
          this.serverUnavailable.set(true);
          networkError = true;
        }
        throw e instanceof HttpError ? e : new Error("Cannot reach the server. Your work is still saved on this device.");
      }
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
      next.server = res.data;
      const actor = res.user;
      if (!actor?.active)
        throw new Error(
          "Account disabled. Pending records are preserved; contact your administrator.",
        );
      let cache = res.data;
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
      await this.commit(next);
      this.retryDelay = RETRY_MIN_MS;
    } catch (e) {
      if (!(quiet && networkError))
        this.toast(
          e instanceof Error
            ? e.message
            : "Sync failed. Your pending records are preserved.",
        );
    } finally {
      this.syncing.set(false);
      // Retry only for connection problems; a rejected operation waits for the user.
      this.scheduleRetry();
    }
  }
  setOffline(value: boolean): void {
    this.forcedOffline.set(value);
    sessionStorage.setItem("committee-demo-offline", String(value));
  }
  toggleOffline(): void {
    this.setOffline(!this.forcedOffline());
    if (this.reachable()) void this.sync();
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
      const res = await api<{ results: SyncResult[] }>("/api/sync", this.token, {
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
    if (this.saving() || this.syncing()) {
      throw new Error("Finish saving or syncing before resetting records.");
    }
    // Clears this device only. Server records are reset with: node backend/seed.mjs
    if (this.token && this.reachable())
      await api("/api/logout", this.token, {}).catch(() => undefined);
    this.token = "";
    sessionStorage.removeItem("committee-token");
    const next: AppState = {
      version: 1,
      server: seedData(),
      caches: {},
      queue: [],
      lastSync: {},
      logins: {},
      verifiers: {},
    };
    await this.commit(next);
    this.clearSession();
    this.setOffline(false);
    this.serverUnavailable.set(false);
  }
  // Administrator analytics, read live from the data warehouse (committee_dw).
  async analytics(committee = ""): Promise<Analytics> {
    if (!this.reachable()) throw new Error("The analytics dashboard needs a connection.");
    const query = committee ? `?committee=${encodeURIComponent(committee)}` : "";
    return api<Analytics>(`/api/analytics${query}`, this.token);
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
    return api<AdminTasksPage>(`/api/admin/tasks${q ? "?" + q : ""}`, this.token);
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
    return this.data().committees.find((c) => c.id === id)?.name || "Committee";
  }
  pendingTask(id: string): boolean {
    return this.pending().some(
      (o) =>
        ("id" in o.command && o.command.id === id) ||
        ("task" in o.command && o.command.task.id === id),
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
  eventStatus(event: Event): string {
    if (openEvent(event)) return "Open now";
    if (Date.now() < Date.parse(event.start)) return "Upcoming";
    return "Closed";
  }
}
