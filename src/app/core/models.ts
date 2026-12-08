export type Role = "member" | "head" | "admin";
export type CommitteeRole = "member" | "head";
export type CollaborationResourceType = "task" | "event";
export type CollaborationStatus = "pending" | "approved" | "rejected" | "revoked";
export type Progress = "Pending" | "Ongoing" | "Done";
export type Review =
  | "Not submitted"
  | "Awaiting review"
  | "Approved"
  | "Returned";
export interface User {
  id: string;
  studentId: string;
  name: string;
  role: Role;
  active: boolean;
  committeeIds: string[];
}
export interface Committee {
  id: string;
  name: string;
  description: string;
  headId: string;
  headIds?: string[];
  memberIds: string[];
  color: string;
  revision?: number;
}
export interface CommitteeSummary {
  id: string;
  name: string;
  color: string;
}
export interface Collaboration {
  id: string;
  resourceType: CollaborationResourceType;
  resourceId: string;
  ownerCommitteeId: string;
  partnerCommitteeId: string;
  status: CollaborationStatus;
  requestedBy: string;
  ownerApprovedBy?: string;
  partnerApprovedBy?: string;
  adminApprovedBy?: string;
  revokedBy?: string;
  note?: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
}
export interface Task {
  id: string;
  title: string;
  committeeId: string;
  assignedTo: string;
  assignedBy: string;
  dueDate: string;
  status: Progress;
  review: Review;
  reason?: string;
  proof?: string;
  approvedBy?: string;
  updatedAt: string;
  revision: number;
}
export interface Event {
  id: string;
  title: string;
  committeeId: string;
  date: string;
  start: string;
  end: string;
  qrToken: string;
  createdBy: string;
  revision?: number;
}
export interface Attendance {
  id: string;
  eventId: string;
  userId: string;
  timeIn: string;
  method: "QR" | "manual";
  enteredBy: string;
  validation: "accepted" | "review";
}
export interface PendingOfflineAttendance {
  id: string;
  operationId?: string;
  eventId: string;
  committeeId: string;
  userId: string;
  qrToken?: string;
  timeIn: string;
  enteredBy: string;
  eventTitle: string;
}
export interface Audit {
  id: string;
  actorId: string;
  action: string;
  target: string;
  time: string;
}
export interface Flag {
  id: string;
  actorId: string;
  target: string;
  message: string;
  acknowledged: boolean;
  time: string;
}
export interface Dataset {
  users: User[];
  committees: Committee[];
  tasks: Task[];
  events: Event[];
  attendance: Attendance[];
  pendingAttendance?: PendingOfflineAttendance[];
  collaborations?: Collaboration[];
  committeeDirectory?: CommitteeSummary[];
  audit: Audit[];
  flags: Flag[];
  seen: string[];
  // Set by the server: true totals counted in SQL, and whether the task list is capped.
  meta?: {
    taskTotals: { total: number; pending: number; ongoing: number; done: number; awaiting: number; approved: number };
    tasksTruncated: boolean;
  };
}
export type Command =
  | { type: "task.create"; task: Task }
  | {
      type: "task.update";
      id: string;
      revision: number;
      title: string;
      dueDate: string;
      assignedTo: string;
    }
  | { type: "task.delete"; id: string; revision: number }
  | { type: "task.start"; id: string; revision: number }
  | { type: "task.submit"; id: string; revision: number; proof: string }
  | {
      type: "task.review";
      id: string;
      revision: number;
      decision: "Approved" | "Returned";
      reason: string;
    }
  | {
      type: "attendance.create";
      record: Attendance;
      token?: string;
      offlineEvent?: {
        committeeId: string;
        title: string;
        start: string;
        end: string;
      };
    }
  | { type: "event.create"; event: Event }
  | {
      type: "event.update";
      id: string;
      revision: number;
      title: string;
      start: string;
      end: string;
    }
  | { type: "event.delete"; id: string; revision: number }
  | { type: "membership"; committeeId: string; userId: string; add: boolean; role?: CommitteeRole }
  | {
      type: "collaboration.request";
      collaboration: {
        id: string;
        resourceType: CollaborationResourceType;
        resourceId: string;
        ownerCommitteeId: string;
        partnerCommitteeId: string;
        note?: string;
      };
    }
  | {
      type: "collaboration.respond";
      id: string;
      revision: number;
      decision: "approved" | "rejected" | "revoked";
    }
  | { type: "committee.create"; committee: Committee }
  | {
      type: "committee.update";
      id: string;
      revision: number;
      name: string;
      description: string;
    }
  | { type: "committee.delete"; id: string; revision: number }
  | { type: "user.save"; user: User }
  | { type: "user.delete"; id: string }
  | { type: "flag.acknowledge"; id: string };
export interface Operation {
  id: string;
  actorId: string;
  command: Command;
  time: string;
  state: "pending" | "failed" | "review";
  error?: string;
}
export interface OfflineSession {
  userId: string;
  expiresAt: string;
}
export interface AppState {
  version: 1;
  server: Dataset;
  caches: Record<string, Dataset>;
  queue: Operation[];
  lastSync: Record<string, string>;
  logins: Record<string, string>;
  verifiers?: Record<string, string>;
  offlineSession?: OfflineSession;
}
export function uid(prefix = "record"): string {
  return `${prefix}-${crypto.randomUUID()}`;
}
