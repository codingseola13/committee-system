import type { Dataset, Task, User } from "./models";

function day(offset: number, hour = 9): string {
  // Manila stays on UTC+8, so sample dates should not depend on the host timezone.
  const manilaToday = new Date(Date.now() + 8 * 3600000);
  return new Date(Date.UTC(
    manilaToday.getUTCFullYear(),
    manilaToday.getUTCMonth(),
    manilaToday.getUTCDate() + offset,
    hour - 8,
  )).toISOString();
}
export const sampleProof =
  "data:image/svg+xml;charset=utf-8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="620" viewBox="0 0 900 620"><rect width="900" height="620" fill="#e8eee6"/><rect x="125" y="90" width="650" height="430" rx="20" fill="#fffdf4"/><path d="M185 190h320M185 230h220M185 310h490M185 350h420M185 390h460" stroke="#bdccba" stroke-width="14" stroke-linecap="round"/><circle cx="658" cy="204" r="53" fill="#17665d"/><path d="m635 204 17 17 30-35" fill="none" stroke="white" stroke-width="10" stroke-linecap="round"/><text x="185" y="465" font-family="sans-serif" font-size="24" fill="#48635b">SAMPLE PROOF · DEMONSTRATION ONLY</text></svg>',
  );
export function seedData(): Dataset {
  const users: User[] = [
    {
      id: "m1",
      studentId: "2026-001",
      name: "Alex Rivera",
      role: "member",
      active: true,
      committeeIds: ["c1", "c2"],
    },
    {
      id: "h1",
      studentId: "FAC-001",
      name: "Jamie Santos",
      role: "head",
      active: true,
      committeeIds: ["c1", "c2"],
    },
    {
      id: "h2",
      studentId: "FAC-002",
      name: "Morgan Reyes",
      role: "head",
      active: true,
      committeeIds: ["c3"],
    },
    {
      id: "a1",
      studentId: "ADM-001",
      name: "Taylor Cruz",
      role: "admin",
      active: true,
      committeeIds: [],
    },
    ...[
      "Sam Flores",
      "Casey Lim",
      "Riley Garcia",
      "Jordan Tan",
      "Avery Dela Cruz",
      "Drew Ramos",
      "Quinn Mendoza",
      "Robin Lee",
      "Sky Navarro",
      "Lee Perez",
      "Kai Torres",
    ].map(
      (name, i): User => ({
        id: `m${i + 2}`,
        studentId: `2026-${String(i + 2).padStart(3, "0")}`,
        name,
        role: "member",
        active: true,
        committeeIds: [i < 4 ? "c1" : i < 8 ? "c2" : "c3"],
      }),
    ),
  ];
  const committees = [
    {
      id: "c1",
      name: "Events & Logistics",
      description: "Bringing every campus gathering together.",
      headId: "h1",
      memberIds: ["m1", "m2", "m3", "m4", "m5"],
      color: "#17665d",
    },
    {
      id: "c2",
      name: "Creatives & Media",
      description: "Stories, visuals, and moments that matter.",
      headId: "h1",
      memberIds: ["m1", "m6", "m7", "m8", "m9"],
      color: "#7763b6",
    },
    {
      id: "c3",
      name: "Community Outreach",
      description: "Small actions. Meaningful community impact.",
      headId: "h2",
      memberIds: ["m10", "m11", "m12"],
      color: "#bd834b",
    },
  ];
  const taskBase = [
    ["Prepare the venue checklist", "c1", "m1", "Ongoing", "Not submitted", 1],
    ["Design event announcement", "c2", "m1", "Pending", "Not submitted", 2],
    [
      "Update the registration materials",
      "c1",
      "m1",
      "Ongoing",
      "Returned",
      -1,
    ],
    ["Document the planning session", "c2", "m1", "Done", "Approved", -2],
    ["Organize attendance materials", "c1", "m2", "Done", "Awaiting review", 0],
    ["Check the sound equipment", "c1", "m3", "Done", "Awaiting review", 1],
    ["Prepare directional signage", "c1", "m4", "Pending", "Not submitted", 3],
    ["Finalize the program layout", "c2", "m6", "Done", "Awaiting review", 2],
    ["Capture committee portraits", "c2", "m7", "Ongoing", "Not submitted", 4],
    ["Publish the recap poster", "c2", "m8", "Done", "Approved", -3],
    ["Pack the outreach supplies", "c3", "m10", "Ongoing", "Not submitted", 2],
    [
      "Confirm volunteer assignments",
      "c3",
      "m11",
      "Pending",
      "Not submitted",
      3,
    ],
  ];
  const tasks: Task[] = taskBase.map((v, i) => ({
    id: `t${i + 1}`,
    title: String(v[0]),
    committeeId: String(v[1]),
    assignedTo: String(v[2]),
    assignedBy: v[1] === "c3" ? "h2" : "h1",
    status: v[3] as Task["status"],
    review: v[4] as Task["review"],
    dueDate: day(Number(v[5]), 17),
    revision: 0,
    updatedAt: day(-1),
    proof:
      ["Done", "Returned"].includes(String(v[3])) || v[4] === "Returned"
        ? sampleProof
        : undefined,
    reason:
      v[4] === "Returned"
        ? "Please include the updated registration count in your photo."
        : undefined,
  }));
  const now = Date.now();
  const events = [
    {
      id: "e1",
      title: "Committee coordination session",
      committeeId: "c1",
      date: new Date(now).toISOString(),
      start: new Date(now - 3600000).toISOString(),
      end: new Date(now + 4 * 3600000).toISOString(),
      qrToken: "committee-demo-e1",
      createdBy: "h1",
    },
    {
      id: "e2",
      title: "Campus showcase preparation",
      committeeId: "c2",
      date: day(1),
      start: day(1),
      end: day(1, 12),
      qrToken: "committee-demo-e2",
      createdBy: "h1",
    },
    {
      id: "e3",
      title: "Volunteer orientation",
      committeeId: "c3",
      date: day(2),
      start: day(2),
      end: day(2, 12),
      qrToken: "committee-demo-e3",
      createdBy: "h2",
    },
    {
      id: "e4",
      title: "Media planning workshop",
      committeeId: "c2",
      date: day(-2),
      start: day(-2),
      end: day(-2, 12),
      qrToken: "committee-demo-e4",
      createdBy: "h1",
    },
  ];
  return {
    users,
    committees,
    tasks,
    events,
    attendance: [
      {
        id: "at1",
        eventId: "e1",
        userId: "m2",
        timeIn: new Date(now - 1800000).toISOString(),
        method: "QR",
        enteredBy: "m2",
        validation: "accepted",
      },
      {
        id: "at2",
        eventId: "e1",
        userId: "m3",
        timeIn: new Date(now - 1500000).toISOString(),
        method: "manual",
        enteredBy: "h1",
        validation: "accepted",
      },
      {
        id: "at3",
        eventId: "e4",
        userId: "m1",
        timeIn: day(-2, 10),
        method: "QR",
        enteredBy: "m1",
        validation: "accepted",
      },
      {
        id: "at4",
        eventId: "e4",
        userId: "m6",
        timeIn: day(-2, 10),
        method: "manual",
        enteredBy: "h1",
        validation: "accepted",
      },
    ],
    audit: [],
    flags: [],
    seen: [],
  };
}
