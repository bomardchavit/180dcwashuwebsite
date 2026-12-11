// Labels and orderings shared across pages. Values match the database's check constraints.

export const ACCESS = {
  admin: "President (admin)",
  exec: "Exec",
  pl: "Project lead",
  member: "Member",
  new_member: "New member",
};
export const BOARD_ACCESS = new Set(["admin", "exec", "pl"]);
export const MEMBER_ACCESS = new Set(["member", "new_member"]);

// Senior advisors: past board members who now have a member account with the role "Senior Advisor"
// (set under People, Hub access). The hub lists them on their own and tags them as alumni; their
// access is still a member's.
export const isAdvisor = (p) => !!p && !BOARD_ACCESS.has(p.access) && /\b(senior|sr\.?)\s+advis[oe]r\b/i.test(p.role_title || "");

// Who sees an event or task on the timeline.
export const AUDIENCES = [
  { value: "everyone", label: "Everyone", hint: "Every member, new member, PL and the board" },
  { value: "new_members", label: "New members", hint: "New members and the board" },
  { value: "pls", label: "Project leads", hint: "PLs and the board" },
  { value: "board", label: "Board only", hint: "Only the board sees it" },
];
export const AUDIENCE_LABEL = Object.fromEntries(AUDIENCES.map((a) => [a.value, a.label]));

export const TASK_STATUS = [
  { value: "todo", label: "To do" },
  { value: "doing", label: "Doing" },
  { value: "blocked", label: "Blocked" },
  { value: "done", label: "Done" },
];
export const TASK_STATUS_LABEL = Object.fromEntries(TASK_STATUS.map((s) => [s.value, s.label]));

export const CATEGORIES = ["Recruiting", "Projects", "Events", "Partners", "Operations", "Transition"];

export const STAGES = [
  { value: "lead", label: "Lead" },
  { value: "contacted", label: "Contacted" },
  { value: "scoping", label: "Scoping" },
  { value: "sow_signed", label: "SOW signed" },
  { value: "active", label: "Active" },
  { value: "midterm", label: "Midterm done" },
  { value: "final", label: "Final done" },
  { value: "closed", label: "Closed" },
];
export const STAGE_LABEL = Object.fromEntries([...STAGES.map((s) => [s.value, s.label]), ["lost", "Lost"]]);
export const STAGE_INDEX = Object.fromEntries(STAGES.map((s, i) => [s.value, i]));

// Columns on the projects board.
export const STAGE_GROUPS = [
  { key: "pipeline", label: "Finding clients", stages: ["lead", "contacted", "scoping"] },
  { key: "running", label: "In progress", stages: ["sow_signed", "active", "midterm", "final"] },
  { key: "closed", label: "Closed", stages: ["closed"] },
];

// Stages where a weekly check-in is expected.
export const CHECKIN_STAGES = new Set(["sow_signed", "active", "midterm", "final"]);

export const SOW_STATUS = [
  { value: "none", label: "Not started" },
  { value: "draft", label: "Drafting" },
  { value: "sent", label: "Sent to client" },
  { value: "signed", label: "Signed" },
];
export const SOW_LABEL = Object.fromEntries(SOW_STATUS.map((s) => [s.value, s.label]));
export const SOW_TONE = { none: "", draft: "warn", sent: "info", signed: "good" };

export const CLIENT_TYPES = ["nonprofit", "small business", "startup", "corporate", "public sector", "university"];

export const HEALTH = [
  { value: "green", label: "On track" },
  { value: "yellow", label: "At risk" },
  { value: "red", label: "Off track" },
];

export const EVENT_KINDS = [
  { value: "gbm", label: "GBM" },
  { value: "presentation", label: "Presentations" },
  { value: "training", label: "Training" },
  { value: "social", label: "Social" },
  { value: "other", label: "Other" },
];
export const EVENT_KIND_LABEL = Object.fromEntries(EVENT_KINDS.map((k) => [k.value, k.label]));

export const ATT_STATUS = [
  { value: "present", label: "Present", short: "P", cls: "p" },
  { value: "excused", label: "Excused", short: "E", cls: "e" },
  { value: "absent", label: "Absent", short: "A", cls: "a" },
];
export const ATT_LABEL = Object.fromEntries(ATT_STATUS.map((s) => [s.value, s.label]));
