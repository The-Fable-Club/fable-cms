// Pure Task Manager mass-import normalizers, fuzzy resolvers, validation, duplicate detection,
// resilient JSON parser, LLM prompt generator, and skipped-rows export.
// Deliberately contains NO `xlsx` or server imports so it can run in both client components and unit tests.

import { toCsv } from "@/lib/csv";
import {
  canCreateTask,
  canSuggestCrossDept,
  DEPARTMENTS,
  isDepartment,
  normalizeTaskTitle,
  TASK_PRIORITIES,
  type Department,
  type TaskActor,
  type TaskEventSummary,
  type TaskPriority,
  type TaskProfile,
  type TaskRow,
} from "@/lib/tasks";

export const MAX_IMPORT_FILE_BYTES = 4_000_000;
export const MAX_JSON_PASTE_BYTES = 1_500_000;
export const MAX_IMPORT_ROWS = 100;
export const IMPORT_EXTENSIONS = [".csv", ".xlsx", ".xls", ".ods"] as const;

export type ResolutionStatus = "exact" | "normalized" | "fuzzy" | "empty" | "ambiguous" | "invalid";

export type FieldCandidate = {
  value: string;
  label: string;
};

export type FieldMeta = {
  status: ResolutionStatus;
  note?: string;
  candidates?: FieldCandidate[];
};

export type FieldResolution<T> = FieldMeta & {
  raw: string;
  value: T;
};

export type RawParsedTaskRow = {
  rowNumber: number;
  title: string;
  description: string;
  department: string;
  assignee: string;
  buddy: string;
  priority: string;
  due_date: string;
  event: string;
  is_claimable: string;
  jsonErrors?: Partial<Record<ImportFieldKey, string>>;
};

export type ImportFieldKey =
  | "title"
  | "description"
  | "department"
  | "assignee"
  | "buddy"
  | "priority"
  | "due_date"
  | "event"
  | "is_claimable";

export type DraftImportRow = {
  rowNumber: number;
  included: boolean;
  title: string;
  description: string;
  department: Department | null;
  assignee: string | null;
  buddy: string | null;
  priority: TaskPriority;
  due_date: string | null;
  event_id: number | null;
  is_claimable: boolean | null;
  raw: Omit<RawParsedTaskRow, "rowNumber">;
  resolutions: Record<ImportFieldKey, FieldMeta>;
};

export type ValidatedImportRow = {
  row: DraftImportRow;
  valid: boolean;
  canImport: boolean;
  errors: string[];
  warnings: string[];
  infoNotes: string[];
  effectiveAssignee: string | null;
  suggestedAssignee: string | null;
  effectiveClaimable: boolean;
  canToggleClaimable: boolean;
  duplicateKind: "none" | "title_warning" | "exact";
  duplicateMessage: string | null;
  skipStage: "excluded" | "validation" | "permission" | "duplicate" | null;
  skipReason: string | null;
};

export type SkippedImportRecord = {
  row_number: number;
  title: string;
  stage: string;
  reason: string;
  raw?: Omit<RawParsedTaskRow, "rowNumber">;
};

export type CreatedImportRecord = {
  row_number: number;
  task: TaskRow;
};

const EXCEL_ERROR_RE = /^#(REF!|NAME\?|VALUE!|DIV\/0!|NUM!|NULL!|GETTING_DATA)$/i;
const EXCEL_NA_RE = /^#N\/A$/i;

export function hasAllowedImportExtension(filename: string): boolean {
  const lower = filename.trim().toLowerCase();
  return IMPORT_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function cleanImportCell(raw: string): string {
  let s = String(raw ?? "").replace(/\u00a0/g, " ").trim();
  // Round-tripping CSVs exported with `src/lib/csv.ts` prepends `'` before `= + - @ \t \r`
  if (/^'[=+\-@\t\r]/.test(s)) {
    s = s.slice(1).trim();
  }
  if (EXCEL_NA_RE.test(s)) return "";
  return s;
}

function checkExcelError(raw: string): string | null {
  const s = cleanImportCell(raw);
  if (EXCEL_ERROR_RE.test(s)) {
    return `Spreadsheet cell contains error "${s}".`;
  }
  return null;
}

/** Optimal string alignment (Damerau-Levenshtein) edit distance. */
export function editDistance(a: string, b: string): number {
  const s = a.toLowerCase();
  const t = b.toLowerCase();
  const m = s.length;
  const n = t.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
      if (i > 1 && j > 1 && s[i - 1] === t[j - 2] && s[i - 2] === t[j - 1]) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
    }
  }
  return dp[m][n];
}

function boundedEditDistance(a: string, b: string, maxD: number): number {
  if (Math.abs(a.length - b.length) > maxD) return Infinity;
  return editDistance(a, b);
}

// ---------------------------------------------------------------- Title & Description

export function resolveTitle(rawInput: string): FieldResolution<string> {
  const raw = String(rawInput ?? "");
  const err = checkExcelError(raw);
  if (err) return { raw, value: "", status: "invalid", note: err };

  let s = cleanImportCell(raw);
  // Strip markdown checkboxes / bullets LLMs frequently emit
  s = s.replace(/^(?:[-*•]\s*(?:\[[ xX]\]\s*)?|\d+[.)]\s+)/, "");
  // Strip outer matching quotes if LLM double-quoted a string inside CSV
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    s = s.slice(1, -1);
  }
  s = normalizeTaskTitle(s);
  if (!s) {
    return { raw, value: "", status: "invalid", note: "Title is required." };
  }
  if (s.length < 3) {
    return { raw, value: s, status: "invalid", note: "Title must be at least 3 characters." };
  }
  if (s.length > 160) {
    return { raw, value: s, status: "invalid", note: `Title is ${s.length} characters (max 160).` };
  }
  const normalized = s !== raw.trim();
  return {
    raw,
    value: s,
    status: normalized ? "normalized" : "exact",
    note: normalized ? `Cleaned title from "${raw.trim().slice(0, 40)}"` : undefined,
  };
}

const EMPTY_TEXT_PLACEHOLDERS = new Set(["n/a", "na", "none", "null", "-", "--", "nil"]);

export function resolveDescription(rawInput: string): FieldResolution<string> {
  const raw = String(rawInput ?? "");
  const err = checkExcelError(raw);
  if (err) return { raw, value: "", status: "invalid", note: err };

  const cleaned = cleanImportCell(raw).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!cleaned) return { raw, value: "", status: "empty" };
  if (EMPTY_TEXT_PLACEHOLDERS.has(cleaned.toLowerCase())) {
    return { raw, value: "", status: "normalized", note: `Cleared placeholder "${cleaned}"` };
  }
  if (cleaned.length > 4000) {
    return { raw, value: cleaned, status: "invalid", note: `Description is ${cleaned.length} characters (max 4000).` };
  }
  return { raw, value: cleaned, status: cleaned !== raw.trim() ? "normalized" : "exact" };
}

// ---------------------------------------------------------------- Department

const CLUB_WIDE_PLACEHOLDERS = new Set([
  "club-wide",
  "club wide",
  "clubwide",
  "club",
  "general",
  "all",
  "any",
  "shared",
  "everyone",
  "cross-dept",
  "cross dept",
  "cross-department",
  "cross department",
  "none",
  "n/a",
  "na",
  "null",
  "tbd",
  "tba",
  "-",
  "--",
]);

const DEPT_ALIASES: Record<Department, readonly string[]> = {
  "Web Development": [
    "web",
    "web dev",
    "webdev",
    "web development",
    "website",
    "web team",
    "frontend",
    "backend",
    "fullstack",
    "full stack",
    "web & app",
    "web and app",
  ],
  "Agentic AI": [
    "ai",
    "agentic",
    "agentic ai",
    "ml",
    "ai/ml",
    "ai ml",
    "agents",
    "ai team",
    "genai",
    "llm",
  ],
  "Cloud DevOps & Security": [
    "cloud",
    "devops",
    "security",
    "cloud devops",
    "cloud & devops",
    "cloud and devops",
    "cloud devops & security",
    "cloud devops and security",
    "cloud & security",
    "cloud and security",
    "cybersecurity",
    "cyber security",
    "infra",
    "infrastructure",
    "secops",
    "cloud sec",
  ],
  Operations: [
    "ops",
    "operations",
    "event ops",
    "logistics",
    "management",
    "event management",
    "op",
  ],
  Finance: [
    "fin",
    "finance",
    "budget",
    "sponsorship",
    "sponsors",
    "accounts",
    "treasury",
    "funding",
  ],
  "Creative & Communications": [
    "creative",
    "comms",
    "communications",
    "creative & comms",
    "creative and comms",
    "creative & communications",
    "creative and communications",
    "creative comms",
    "design",
    "media",
    "content",
    "pr",
    "marketing",
    "social",
    "social media",
    "publicity",
    "outreach",
    "graphics",
    "video",
    "branding",
  ],
};

function normDeptKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9/\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const DEPT_ALIAS_LOOKUP = (() => {
  const map = new Map<string, Department>();
  for (const dept of DEPARTMENTS) {
    map.set(normDeptKey(dept), dept);
    map.set(dept.toLowerCase(), dept);
    for (const alias of DEPT_ALIASES[dept]) {
      map.set(alias.toLowerCase(), dept);
      map.set(normDeptKey(alias), dept);
    }
  }
  return map;
})();

export function resolveDepartment(rawInput: string): FieldResolution<Department | null> {
  const raw = String(rawInput ?? "");
  const err = checkExcelError(raw);
  if (err) return { raw, value: null, status: "invalid", note: err };

  const cleaned = cleanImportCell(raw);
  if (!cleaned) return { raw, value: null, status: "empty" };

  const lower = cleaned.toLowerCase();
  if (CLUB_WIDE_PLACEHOLDERS.has(lower)) {
    return {
      raw,
      value: null,
      status: "normalized",
      note: `Mapped "${cleaned}" to Club-wide`,
    };
  }

  if (lower === "board") {
    return {
      raw,
      value: null,
      status: "invalid",
      note: "\"Board\" is a CMS division, not a task department. Pick one of the 6 departments or Club-wide.",
    };
  }

  // Exact match
  const exact = DEPARTMENTS.find((d) => d.toLowerCase() === lower);
  if (exact) {
    return {
      raw,
      value: exact,
      status: exact === cleaned ? "exact" : "normalized",
      note: exact === cleaned ? undefined : `Normalized casing to "${exact}"`,
    };
  }

  // Strip trailing parentheticals or spaced dash annotations e.g. "Operations - Logistics" / "Web Dev (Skandan)"
  const stripped = cleaned.replace(/\s*\([^)]*\)\s*$/, "").replace(/\s+-\s+.+$/, "").trim();
  const candidatesToCheck = stripped && stripped !== cleaned ? [cleaned, stripped] : [cleaned];

  for (const candidate of candidatesToCheck) {
    const found = DEPT_ALIAS_LOOKUP.get(candidate.toLowerCase()) ?? DEPT_ALIAS_LOOKUP.get(normDeptKey(candidate));
    if (found) {
      return {
        raw,
        value: found,
        status: "normalized",
        note: `Mapped "${cleaned}" → ${found}`,
      };
    }
  }

  // Bounded typo tolerance against departments & longer aliases
  const probe = normDeptKey(stripped || cleaned);
  if (probe.length >= 4) {
    const scores = new Map<Department, number>();
    for (const [aliasKey, dept] of DEPT_ALIAS_LOOKUP.entries()) {
      if (aliasKey.length < 4) continue;
      const maxD = Math.min(aliasKey.length, probe.length) >= 7 ? 2 : 1;
      const d = boundedEditDistance(probe, aliasKey, maxD);
      if (d <= maxD) {
        const prev = scores.get(dept);
        if (prev === undefined || d < prev) scores.set(dept, d);
      }
    }
    if (scores.size > 0) {
      const ranked = [...scores.entries()].sort((a, b) => a[1] - b[1]);
      if (ranked.length === 1 || ranked[0][1] < ranked[1][1]) {
        return {
          raw,
          value: ranked[0][0],
          status: "fuzzy",
          note: `Auto-matched "${cleaned}" → ${ranked[0][0]} (verify)`,
        };
      }
    }
  }

  return {
    raw,
    value: null,
    status: "invalid",
    note: `Unknown department "${cleaned}". Pick one of the 6 departments or Club-wide.`,
  };
}

// ---------------------------------------------------------------- Person (Assignee / Buddy)

const UNASSIGNED_PLACEHOLDERS = new Set([
  "unassigned",
  "none",
  "tbd",
  "tba",
  "n/a",
  "na",
  "null",
  "nil",
  "-",
  "--",
  "anyone",
  "open",
  "pool",
  "claimable",
  "to be assigned",
  "to be decided",
  "nobody",
]);

function normPersonName(s: string): string {
  return s
    .toLowerCase()
    .replace(/\./g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function personDisplayLabel(p: TaskProfile): string {
  return p.display_name.trim()
    ? `${p.display_name.trim()} (@${p.github_username})`
    : `@${p.github_username}`;
}

export function resolvePerson(rawInput: string, profiles: readonly TaskProfile[]): FieldResolution<string | null> {
  const raw = String(rawInput ?? "");
  const err = checkExcelError(raw);
  if (err) return { raw, value: null, status: "invalid", note: err };

  const cleaned = cleanImportCell(raw);
  if (!cleaned) return { raw, value: null, status: "empty" };

  if (UNASSIGNED_PLACEHOLDERS.has(cleaned.toLowerCase())) {
    return {
      raw,
      value: null,
      status: "normalized",
      note: `Mapped "${cleaned}" to Unassigned`,
    };
  }

  // Extract explicit handle if formatted like "Skandan Suresh (@silversouls226)" or "Skandan <@silversouls226>"
  const parenHandleMatch = /\(@?([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)\)\s*$/i.exec(cleaned)
    ?? /<@?([a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?)>\s*$/i.exec(cleaned);
  if (parenHandleMatch) {
    const handle = parenHandleMatch[1].toLowerCase();
    const prof = profiles.find((p) => p.github_username.toLowerCase() === handle);
    if (prof) {
      return {
        raw,
        value: prof.github_username.toLowerCase(),
        status: "normalized",
        note: `Matched @${prof.github_username}`,
      };
    }
  }

  // Exact @username match
  const handleProbe = cleaned.replace(/^@/, "").toLowerCase();
  const byHandle = profiles.find((p) => p.github_username.toLowerCase() === handleProbe);
  if (byHandle) {
    const exactMatch = cleaned.toLowerCase() === byHandle.github_username.toLowerCase() || cleaned.toLowerCase() === `@${byHandle.github_username.toLowerCase()}`;
    return {
      raw,
      value: byHandle.github_username.toLowerCase(),
      status: exactMatch ? "exact" : "normalized",
    };
  }

  // Exact normalized display_name match (skip empty display_name rows!)
  const normInput = normPersonName(cleaned);
  const byExactName = profiles.filter(
    (p) => p.display_name.trim() !== "" && normPersonName(p.display_name) === normInput,
  );
  if (byExactName.length === 1) {
    const p = byExactName[0];
    return {
      raw,
      value: p.github_username.toLowerCase(),
      status: p.display_name.trim() === cleaned ? "exact" : "normalized",
    };
  }
  if (byExactName.length > 1) {
    return {
      raw,
      value: null,
      status: "ambiguous",
      note: `Multiple people named "${cleaned}". Pick one.`,
      candidates: byExactName.map((p) => ({ value: p.github_username.toLowerCase(), label: personDisplayLabel(p) })),
    };
  }

  // Multi-person detection (must run before stripping parens/dashes!)
  if (/[,/;&+]|\band\b/i.test(cleaned)) {
    return {
      raw,
      value: null,
      status: "invalid",
      note: `Tasks support one person only (found "${cleaned}"). Pick one or split rows.`,
    };
  }

  // Strip parenthetical role/dept or spaced dash suffix ONLY if stem isn't a placeholder like "TBD (ask Skandan)"
  const parenStem = cleaned.replace(/\s*\([^)]*\)\s*$/, "").replace(/\s+-\s+.+$/, "").trim();
  if (parenStem && UNASSIGNED_PLACEHOLDERS.has(parenStem.toLowerCase())) {
    return {
      raw,
      value: null,
      status: "invalid",
      note: `Unclear person "${cleaned}" — confirm assignee or leave unassigned.`,
    };
  }
  const probeRaw = parenStem || cleaned;
  const probeNorm = normPersonName(probeRaw);
  const probeWords = probeNorm.split(" ").filter((w) => w.length >= 2);
  if (probeNorm.length < 2 || probeWords.length === 0) {
    return {
      raw,
      value: null,
      status: "invalid",
      note: `Person name "${cleaned}" is too short or ambiguous.`,
    };
  }

  // Token / prefix match (ignoring 1-char initials and empty display names)
  const tokenMatches = profiles.filter((p) => {
    const dn = normPersonName(p.display_name);
    const uname = p.github_username.toLowerCase();
    const dnWords = dn ? dn.split(" ").filter((w) => w.length >= 2) : [];

    if (probeWords.length === 1) {
      const w = probeWords[0];
      if (dnWords.some((dw) => dw === w)) return true;
      if (w.length >= 3 && (dn.startsWith(w) || uname.startsWith(w))) return true;
      return false;
    }

    return dn !== "" && probeWords.every((pw) => dnWords.some((dw) => dw === pw || (pw.length >= 3 && dw.startsWith(pw))));
  });

  if (tokenMatches.length === 1) {
    const p = tokenMatches[0];
    return {
      raw,
      value: p.github_username.toLowerCase(),
      status: "fuzzy",
      note: `Auto-matched "${cleaned}" → ${personDisplayLabel(p)} (verify)`,
    };
  }
  if (tokenMatches.length > 1) {
    return {
      raw,
      value: null,
      status: "ambiguous",
      note: `"${cleaned}" matches ${tokenMatches.length} people — choose one.`,
      candidates: tokenMatches.map((p) => ({ value: p.github_username.toLowerCase(), label: personDisplayLabel(p) })),
    };
  }

  // Strict Damerau-Levenshtein typo tolerance (prevents short-token cross-matches like Harsha <-> Hara)
  const scored: { profile: TaskProfile; dist: number }[] = [];
  for (const p of profiles) {
    const targets: string[] = [p.github_username.toLowerCase()];
    if (p.display_name.trim()) {
      const dn = normPersonName(p.display_name);
      targets.push(dn);
      for (const word of dn.split(" ")) {
        if (word.length >= 4) targets.push(word);
      }
    }

    let bestDist = Infinity;
    for (const target of targets) {
      if (target.length < 4) continue;
      const minLen = Math.min(probeNorm.length, target.length);
      if (minLen < 4) continue;
      const maxD = minLen >= 8 ? 2 : 1;
      const d = boundedEditDistance(probeNorm, target, maxD);
      if (d <= maxD && d < bestDist) bestDist = d;
    }
    if (bestDist < Infinity) scored.push({ profile: p, dist: bestDist });
  }

  if (scored.length > 0) {
    scored.sort((a, b) => a.dist - b.dist);
    const minD = scored[0].dist;
    const top = scored.filter((s) => s.dist === minD);
    if (top.length === 1 && (scored.length === 1 || scored[1].dist > minD)) {
      const p = top[0].profile;
      return {
        raw,
        value: p.github_username.toLowerCase(),
        status: "fuzzy",
        note: `Auto-matched typo "${cleaned}" → ${personDisplayLabel(p)} (verify)`,
      };
    }
    return {
      raw,
      value: null,
      status: "ambiguous",
      note: `Uncertain match for "${cleaned}" — choose who you meant.`,
      candidates: scored.slice(0, 5).map((s) => ({
        value: s.profile.github_username.toLowerCase(),
        label: personDisplayLabel(s.profile),
      })),
    };
  }

  return {
    raw,
    value: null,
    status: "invalid",
    note: `Unknown person "${cleaned}" — not in CMS People list.`,
  };
}

// ---------------------------------------------------------------- Priority

const PRIORITY_ALIASES = new Map<string, TaskPriority>([
  ["low", "low"],
  ["p3", "low"],
  ["p4", "low"],
  ["minor", "low"],
  ["trivial", "low"],
  ["backlog", "low"],
  ["optional", "low"],
  ["later", "low"],
  ["nice to have", "low"],
  ["normal", "normal"],
  ["medium", "normal"],
  ["med", "normal"],
  ["mid", "normal"],
  ["standard", "normal"],
  ["regular", "normal"],
  ["moderate", "normal"],
  ["p2", "normal"],
  ["default", "normal"],
  ["high", "high"],
  ["important", "high"],
  ["major", "high"],
  ["elevated", "high"],
  ["p1", "high"],
  ["urgent", "urgent"],
  ["critical", "urgent"],
  ["crit", "urgent"],
  ["blocker", "urgent"],
  ["asap", "urgent"],
  ["immediate", "urgent"],
  ["emergency", "urgent"],
  ["p0", "urgent"],
  ["highest", "urgent"],
  ["top", "urgent"],
]);

export function resolvePriority(rawInput: string): FieldResolution<TaskPriority> {
  const raw = String(rawInput ?? "");
  const err = checkExcelError(raw);
  if (err) return { raw, value: "normal", status: "invalid", note: err };

  const cleaned = cleanImportCell(raw);
  if (!cleaned) return { raw, value: "normal", status: "empty" };

  const lower = cleaned.toLowerCase();
  if (lower === "-" || lower === "--" || lower === "n/a" || lower === "na" || lower === "none" || lower === "null") {
    return { raw, value: "normal", status: "normalized", note: `Defaulted "${cleaned}" to normal` };
  }

  if ((TASK_PRIORITIES as readonly string[]).includes(lower)) {
    return {
      raw,
      value: lower as TaskPriority,
      status: lower === cleaned ? "exact" : "normalized",
    };
  }

  // Strip common wrappers like "P1 - High", "High priority", "[Urgent]"
  const stripped = lower
    .replace(/[\[\]()]/g, " ")
    .replace(/\bpriority\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const exactAlias = PRIORITY_ALIASES.get(stripped);
  if (exactAlias) {
    return { raw, value: exactAlias, status: "normalized", note: `Mapped "${cleaned}" → ${exactAlias}` };
  }

  // Check tokens like "p1 - high" or "p0 critical"
  const parts = stripped.split(/[\s\-:/]+/).filter(Boolean);
  const mappedParts = [...new Set(parts.map((p) => PRIORITY_ALIASES.get(p)).filter((v): v is TaskPriority => Boolean(v)))];
  if (mappedParts.length === 1) {
    return { raw, value: mappedParts[0], status: "normalized", note: `Mapped "${cleaned}" → ${mappedParts[0]}` };
  }

  return {
    raw,
    value: "normal",
    status: "invalid",
    note: `Unknown priority "${cleaned}". Use low, normal, high, or urgent.`,
  };
}

// ---------------------------------------------------------------- Due Date

const DATE_PLACEHOLDERS = new Set(["none", "n/a", "na", "null", "tbd", "tba", "-", "--", "no deadline", "flexible", "no date"]);

const MONTHS = new Map<string, number>([
  ["jan", 1], ["january", 1],
  ["feb", 2], ["february", 2],
  ["mar", 3], ["march", 3],
  ["apr", 4], ["april", 4],
  ["may", 5],
  ["jun", 6], ["june", 6],
  ["jul", 7], ["july", 7],
  ["aug", 8], ["august", 8],
  ["sep", 9], ["sept", 9], ["september", 9],
  ["oct", 10], ["october", 10],
  ["nov", 11], ["november", 11],
  ["dec", 12], ["december", 12],
]);

export function buildValidIsoDate(year: number, month: number, day: number): string | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const d = new Date(Date.UTC(year, month - 1, day));
  if (
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() + 1 !== month ||
    d.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function resolveDueDate(rawInput: string): FieldResolution<string | null> {
  const raw = String(rawInput ?? "");
  const err = checkExcelError(raw);
  if (err) return { raw, value: null, status: "invalid", note: err };

  const cleaned = cleanImportCell(raw);
  if (!cleaned) return { raw, value: null, status: "empty" };

  if (DATE_PLACEHOLDERS.has(cleaned.toLowerCase())) {
    return { raw, value: null, status: "normalized", note: `Mapped "${cleaned}" to no deadline` };
  }

  // Exact YYYY-MM-DD (or ISO timestamp starting with YYYY-MM-DD)
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(cleaned);
  if (isoMatch) {
    const iso = buildValidIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (!iso) return { raw, value: null, status: "invalid", note: `Invalid calendar date "${cleaned}".` };
    return {
      raw,
      value: iso,
      status: iso === cleaned ? "exact" : "normalized",
      note: iso === cleaned ? undefined : `Normalized "${cleaned}" → ${iso}`,
    };
  }

  // YYYY/MM/DD or YYYY.MM.DD
  const ymdSlash = /^(\d{4})[/.](\d{1,2})[/.](\d{1,2})$/.exec(cleaned);
  if (ymdSlash) {
    const iso = buildValidIsoDate(Number(ymdSlash[1]), Number(ymdSlash[2]), Number(ymdSlash[3]));
    if (!iso) return { raw, value: null, status: "invalid", note: `Invalid calendar date "${cleaned}".` };
    return { raw, value: iso, status: "normalized", note: `Normalized "${cleaned}" → ${iso}` };
  }

  // Compact YYYYMMDD (8 digits)
  const ymdCompact = /^(\d{4})(\d{2})(\d{2})$/.exec(cleaned);
  if (ymdCompact) {
    const iso = buildValidIsoDate(Number(ymdCompact[1]), Number(ymdCompact[2]), Number(ymdCompact[3]));
    if (!iso) return { raw, value: null, status: "invalid", note: `Invalid calendar date "${cleaned}".` };
    return { raw, value: iso, status: "normalized", note: `Normalized "${cleaned}" → ${iso}` };
  }

  // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY (defaults strictly to DD/MM/YYYY per club convention)
  const dmyMatch = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(cleaned);
  if (dmyMatch) {
    const a = Number(dmyMatch[1]);
    const b = Number(dmyMatch[2]);
    const yRaw = Number(dmyMatch[3]);
    const year = dmyMatch[3].length === 2 ? 2000 + yRaw : yRaw;

    const dmyIso = buildValidIsoDate(year, b, a);
    if (dmyIso) {
      return {
        raw,
        value: dmyIso,
        status: "normalized",
        note: `Parsed DD/MM/YYYY "${cleaned}" → ${dmyIso}`,
      };
    }
    // Unambiguous US MM/DD/YYYY fallback only when B > 12 and A <= 12
    if (b > 12 && a <= 12) {
      const mdyIso = buildValidIsoDate(year, a, b);
      if (mdyIso) {
        return {
          raw,
          value: mdyIso,
          status: "fuzzy",
          note: `Interpreted US MM/DD/YYYY "${cleaned}" → ${mdyIso} (verify)`,
        };
      }
    }
    return { raw, value: null, status: "invalid", note: `Invalid calendar date "${cleaned}".` };
  }

  // Named month: "28 Dec 2026", "28th December, 2026", "28-Dec-2026"
  const dMonY = /^(\d{1,2})(?:st|nd|rd|th)?[\s,-]+([a-zA-Z]+)[,\s-]+(\d{2}|\d{4})$/.exec(cleaned);
  if (dMonY) {
    const mon = MONTHS.get(dMonY[2].toLowerCase());
    const year = dMonY[3].length === 2 ? 2000 + Number(dMonY[3]) : Number(dMonY[3]);
    if (mon) {
      const iso = buildValidIsoDate(year, mon, Number(dMonY[1]));
      if (!iso) return { raw, value: null, status: "invalid", note: `Invalid calendar date "${cleaned}".` };
      return { raw, value: iso, status: "normalized", note: `Parsed "${cleaned}" → ${iso}` };
    }
  }

  // Named month: "Dec 28, 2026", "December 28 2026"
  const monDY = /^([a-zA-Z]+)[\s-]+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+|\s*-\s*)(\d{2}|\d{4})$/.exec(cleaned);
  if (monDY) {
    const mon = MONTHS.get(monDY[1].toLowerCase());
    const year = monDY[3].length === 2 ? 2000 + Number(monDY[3]) : Number(monDY[3]);
    if (mon) {
      const iso = buildValidIsoDate(year, mon, Number(monDY[2]));
      if (!iso) return { raw, value: null, status: "invalid", note: `Invalid calendar date "${cleaned}".` };
      return { raw, value: iso, status: "normalized", note: `Parsed "${cleaned}" → ${iso}` };
    }
  }

  return {
    raw,
    value: null,
    status: "invalid",
    note: `Unrecognized due date "${cleaned}". Use YYYY-MM-DD or DD/MM/YYYY.`,
  };
}

// ---------------------------------------------------------------- Event

const GENERAL_EVENT_PLACEHOLDERS = new Set([
  "none",
  "general",
  "club-wide",
  "club wide",
  "clubwide",
  "no event",
  "n/a",
  "na",
  "null",
  "-",
  "--",
]);

export function resolveEvent(
  rawInput: string,
  defaultEventId: number | null,
  events: readonly TaskEventSummary[],
): FieldResolution<number | null> {
  const raw = String(rawInput ?? "");
  const err = checkExcelError(raw);
  if (err) return { raw, value: defaultEventId, status: "invalid", note: err };

  const cleaned = cleanImportCell(raw);
  if (!cleaned) {
    return {
      raw,
      value: defaultEventId,
      status: defaultEventId !== null ? "normalized" : "empty",
      note: defaultEventId !== null ? "Inherited default event" : undefined,
    };
  }

  const lower = cleaned.toLowerCase();
  if (GENERAL_EVENT_PLACEHOLDERS.has(lower)) {
    return { raw, value: null, status: "normalized", note: `Mapped "${cleaned}" to General (no event)` };
  }

  const idMatch = /^#?(\d+)$/.exec(cleaned);
  if (idMatch) {
    const id = Number(idMatch[1]);
    const ev = events.find((e) => e.id === id);
    if (ev) return { raw, value: ev.id, status: "normalized", note: `Matched event #${ev.id}` };
  }

  const bySlug = events.find((e) => e.slug.toLowerCase() === lower);
  if (bySlug) return { raw, value: bySlug.id, status: "normalized", note: `Matched slug "${bySlug.slug}"` };

  const norm = normalizeTaskTitle(cleaned).toLowerCase();
  const byTitle = events.filter((e) => normalizeTaskTitle(e.title).toLowerCase() === norm);
  if (byTitle.length === 1) {
    return {
      raw,
      value: byTitle[0].id,
      status: byTitle[0].title === cleaned ? "exact" : "normalized",
    };
  }
  if (byTitle.length > 1) {
    return {
      raw,
      value: null,
      status: "ambiguous",
      note: `Multiple events share title "${cleaned}". Pick one.`,
      candidates: byTitle.map((e) => ({ value: String(e.id), label: `${e.title} (#${e.id})` })),
    };
  }

  // Fuzzy title / slug match
  const partialMatches = events.filter((e) => {
    const t = normalizeTaskTitle(e.title).toLowerCase();
    return norm.length >= 3 && (t.includes(norm) || norm.includes(t));
  });
  if (partialMatches.length === 1) {
    return {
      raw,
      value: partialMatches[0].id,
      status: "fuzzy",
      note: `Auto-matched "${cleaned}" → ${partialMatches[0].title} (verify)`,
    };
  }
  if (partialMatches.length > 1) {
    return {
      raw,
      value: null,
      status: "ambiguous",
      note: `"${cleaned}" matches ${partialMatches.length} events — pick one.`,
      candidates: partialMatches.map((e) => ({ value: String(e.id), label: `${e.title} (#${e.id})` })),
    };
  }

  return {
    raw,
    value: null,
    status: "invalid",
    note: `Unknown event "${cleaned}".`,
  };
}

// ---------------------------------------------------------------- Claimable flag

export function resolveClaimable(rawInput: string): FieldResolution<boolean | null> {
  const raw = String(rawInput ?? "");
  const err = checkExcelError(raw);
  if (err) return { raw, value: null, status: "invalid", note: err };

  const cleaned = cleanImportCell(raw).toLowerCase();
  if (!cleaned) return { raw, value: null, status: "empty" };
  if (["null", "none", "n/a", "na", "nil", "-", "--", "default"].includes(cleaned)) {
    return { raw, value: null, status: "normalized", note: `Mapped "${cleaned}" to default` };
  }
  if (["true", "yes", "y", "1", "open", "claim", "claimable", "pool", "open to claim"].includes(cleaned)) {
    return { raw, value: true, status: cleaned === "true" ? "exact" : "normalized" };
  }
  if (["false", "no", "n", "0", "triage", "closed", "hold", "lead triage"].includes(cleaned)) {
    return { raw, value: false, status: cleaned === "false" ? "exact" : "normalized" };
  }
  return {
    raw,
    value: null,
    status: "invalid",
    note: `Invalid Open to Claim value "${cleaned}". Use true/false, yes/no, or leave empty.`,
  };
}

// ---------------------------------------------------------------- Draft Row Assembly & Patching

export function buildDraftRowsFromParsed(
  rawRows: readonly RawParsedTaskRow[],
  opts: {
    defaultEventId: number | null;
    profiles: readonly TaskProfile[];
    events: readonly TaskEventSummary[];
  },
): DraftImportRow[] {
  return rawRows.map((rawRow) => {
    const jErr = rawRow.jsonErrors;
    const titleRes = jErr?.title
      ? { raw: rawRow.title, value: "", status: "invalid" as const, note: jErr.title }
      : resolveTitle(rawRow.title);
    const descRes = jErr?.description
      ? { raw: rawRow.description, value: "", status: "invalid" as const, note: jErr.description }
      : resolveDescription(rawRow.description);
    const deptRes = jErr?.department
      ? { raw: rawRow.department, value: null, status: "invalid" as const, note: jErr.department }
      : resolveDepartment(rawRow.department);
    const assigneeRes = jErr?.assignee
      ? { raw: rawRow.assignee, value: null, status: "invalid" as const, note: jErr.assignee }
      : resolvePerson(rawRow.assignee, opts.profiles);
    const buddyRes = jErr?.buddy
      ? { raw: rawRow.buddy, value: null, status: "invalid" as const, note: jErr.buddy }
      : resolvePerson(rawRow.buddy, opts.profiles);
    const prioRes = jErr?.priority
      ? { raw: rawRow.priority, value: "normal" as const, status: "invalid" as const, note: jErr.priority }
      : resolvePriority(rawRow.priority);
    const dueRes = jErr?.due_date
      ? { raw: rawRow.due_date, value: null, status: "invalid" as const, note: jErr.due_date }
      : resolveDueDate(rawRow.due_date);
    const eventRes = jErr?.event
      ? { raw: rawRow.event, value: opts.defaultEventId, status: "invalid" as const, note: jErr.event }
      : resolveEvent(rawRow.event, opts.defaultEventId, opts.events);
    const claimRes = jErr?.is_claimable
      ? { raw: rawRow.is_claimable, value: null, status: "invalid" as const, note: jErr.is_claimable }
      : resolveClaimable(rawRow.is_claimable);

    return {
      rowNumber: rawRow.rowNumber,
      included: true,
      title: titleRes.value,
      description: descRes.value,
      department: deptRes.value,
      assignee: assigneeRes.value,
      buddy: buddyRes.value,
      priority: prioRes.value,
      due_date: dueRes.value,
      event_id: eventRes.value,
      is_claimable: claimRes.value,
      raw: {
        title: rawRow.title,
        description: rawRow.description,
        department: rawRow.department,
        assignee: rawRow.assignee,
        buddy: rawRow.buddy,
        priority: rawRow.priority,
        due_date: rawRow.due_date,
        event: rawRow.event,
        is_claimable: rawRow.is_claimable,
      },
      resolutions: {
        title: { status: titleRes.status, note: titleRes.note },
        description: { status: descRes.status, note: descRes.note },
        department: { status: deptRes.status, note: deptRes.note },
        assignee: { status: assigneeRes.status, note: assigneeRes.note, candidates: assigneeRes.candidates },
        buddy: { status: buddyRes.status, note: buddyRes.note, candidates: buddyRes.candidates },
        priority: { status: prioRes.status, note: prioRes.note },
        due_date: { status: dueRes.status, note: dueRes.note },
        event: { status: eventRes.status, note: eventRes.note, candidates: eventRes.candidates },
        is_claimable: { status: claimRes.status, note: claimRes.note },
      },
    };
  });
}

export type DraftRowPatch = Partial<{
  included: boolean;
  title: string;
  description: string;
  department: Department | null;
  assignee: string | null;
  buddy: string | null;
  priority: TaskPriority;
  due_date: string | null;
  event_id: number | null;
  is_claimable: boolean | null;
}>;

export function applyDraftRowPatch(row: DraftImportRow, patch: DraftRowPatch): DraftImportRow {
  const next: DraftImportRow = {
    ...row,
    ...patch,
    resolutions: { ...row.resolutions },
  };

  if (patch.title !== undefined) {
    const norm = normalizeTaskTitle(patch.title);
    next.title = patch.title;
    if (!norm) {
      next.resolutions.title = { status: "invalid", note: "Title is required." };
    } else if (norm.length < 3) {
      next.resolutions.title = { status: "invalid", note: "Title must be at least 3 characters." };
    } else if (norm.length > 160) {
      next.resolutions.title = { status: "invalid", note: `Title is ${norm.length} characters (max 160).` };
    } else {
      next.resolutions.title = { status: "exact" };
    }
  }
  if (patch.description !== undefined) {
    const trimmed = patch.description.trim();
    next.resolutions.description =
      trimmed.length > 4000
        ? { status: "invalid", note: `Description is ${trimmed.length} characters (max 4000).` }
        : { status: trimmed ? "exact" : "empty" };
  }
  if (patch.department !== undefined) {
    next.resolutions.department = { status: patch.department ? "exact" : "empty" };
  }
  if (patch.assignee !== undefined) {
    next.assignee = patch.assignee ? patch.assignee.trim().replace(/^@/, "").toLowerCase() : null;
    next.resolutions.assignee = { status: next.assignee ? "exact" : "empty" };
  }
  if (patch.buddy !== undefined) {
    next.buddy = patch.buddy ? patch.buddy.trim().replace(/^@/, "").toLowerCase() : null;
    next.resolutions.buddy = { status: next.buddy ? "exact" : "empty" };
  }
  if (patch.priority !== undefined) {
    next.resolutions.priority = { status: "exact" };
  }
  if (patch.due_date !== undefined) {
    const d = patch.due_date?.trim() || null;
    next.due_date = d;
    if (!d) {
      next.resolutions.due_date = { status: "empty" };
    } else {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
      const valid = m ? buildValidIsoDate(Number(m[1]), Number(m[2]), Number(m[3])) : null;
      next.resolutions.due_date = valid
        ? { status: "exact" }
        : { status: "invalid", note: "Enter a valid YYYY-MM-DD date." };
    }
  }
  if (patch.event_id !== undefined) {
    next.resolutions.event = { status: patch.event_id !== null ? "exact" : "empty" };
  }
  if (patch.is_claimable !== undefined) {
    next.resolutions.is_claimable = { status: patch.is_claimable !== null ? "exact" : "empty" };
  }
  return next;
}

// ---------------------------------------------------------------- Batch Validation & Duplicate Checking

export type ExistingTaskIndex = {
  byExactKey: Map<string, TaskRow>;
  byTitleKey: Map<string, TaskRow[]>;
};

function exactDuplicateKey(
  eventId: number | null,
  normTitle: string,
  dueDate: string | null,
  department: Department | null,
  person: string | null,
): string {
  return [
    eventId ?? "",
    normTitle.toLowerCase(),
    dueDate ?? "",
    department ?? "",
    (person ?? "").toLowerCase(),
  ].join("\0");
}

function titleDuplicateKey(eventId: number | null, normTitle: string): string {
  return `${eventId ?? ""}\0${normTitle.toLowerCase()}`;
}

export function buildExistingTaskIndex(existingTasks: readonly TaskRow[]): ExistingTaskIndex {
  const byExactKey = new Map<string, TaskRow>();
  const byTitleKey = new Map<string, TaskRow[]>();
  for (const t of existingTasks) {
    if (t.status === "cancelled") continue;
    const norm = normalizeTaskTitle(t.title);
    const person = (t.assignee ?? t.suggested_assignee)?.toLowerCase() ?? null;
    const eKey = exactDuplicateKey(t.event_id, norm, t.due_date, t.department, person);
    if (!byExactKey.has(eKey)) byExactKey.set(eKey, t);
    const tKey = titleDuplicateKey(t.event_id, norm);
    const list = byTitleKey.get(tKey) ?? [];
    list.push(t);
    byTitleKey.set(tKey, list);
  }
  return { byExactKey, byTitleKey };
}

export function validateImportRows(
  rows: readonly DraftImportRow[],
  opts: {
    actor: TaskActor;
    profiles: readonly TaskProfile[];
    events: readonly TaskEventSummary[];
    existingTasks?: readonly TaskRow[];
    existingIndex?: ExistingTaskIndex;
  },
): ValidatedImportRow[] {
  const profileMap = new Map(opts.profiles.map((p) => [p.github_username.toLowerCase(), p]));
  const eventMap = new Map(opts.events.map((e) => [e.id, e]));
  const existingIdx = opts.existingIndex ?? buildExistingTaskIndex(opts.existingTasks ?? []);

  const batchExact = new Map<string, number>();
  const batchTitle = new Map<string, number>();

  return rows.map((row) => {
    const errors: string[] = [];
    const warnings: string[] = [];
    const infoNotes: string[] = [];
    let hasPermissionErr = false;

    const normTitle = normalizeTaskTitle(row.title);
    if (row.resolutions.title.status === "invalid" && row.resolutions.title.note) {
      errors.push(row.resolutions.title.note);
    } else if (normTitle.length < 3 || normTitle.length > 160) {
      errors.push("Title must be between 3 and 160 characters.");
    }

    if (row.resolutions.description.status === "invalid" && row.resolutions.description.note) {
      errors.push(row.resolutions.description.note);
    } else if (row.description.trim().length > 4000) {
      errors.push("Description must be 4000 characters or fewer.");
    }

    if (row.resolutions.department.status === "invalid" && row.resolutions.department.note) {
      errors.push(row.resolutions.department.note);
    } else if (row.department !== null && !isDepartment(row.department)) {
      errors.push(`Invalid department "${row.department}".`);
    }

    if ((row.resolutions.assignee.status === "invalid" || row.resolutions.assignee.status === "ambiguous") && row.resolutions.assignee.note) {
      errors.push(row.resolutions.assignee.note);
    } else if (row.assignee && !profileMap.has(row.assignee.toLowerCase())) {
      errors.push(`Unknown assignee @${row.assignee}.`);
    }

    if ((row.resolutions.buddy.status === "invalid" || row.resolutions.buddy.status === "ambiguous") && row.resolutions.buddy.note) {
      errors.push(row.resolutions.buddy.note);
    } else if (row.buddy && !profileMap.has(row.buddy.toLowerCase())) {
      errors.push(`Unknown buddy @${row.buddy}.`);
    }

    if (row.resolutions.priority.status === "invalid" && row.resolutions.priority.note) {
      errors.push(row.resolutions.priority.note);
    } else if (!(TASK_PRIORITIES as readonly string[]).includes(row.priority)) {
      errors.push("Invalid priority.");
    }

    if (row.resolutions.due_date.status === "invalid" && row.resolutions.due_date.note) {
      errors.push(row.resolutions.due_date.note);
    } else if (row.due_date !== null) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(row.due_date);
      if (!m || !buildValidIsoDate(Number(m[1]), Number(m[2]), Number(m[3]))) {
        errors.push(`Invalid due date "${row.due_date}".`);
      }
    }

    if ((row.resolutions.event.status === "invalid" || row.resolutions.event.status === "ambiguous") && row.resolutions.event.note) {
      errors.push(row.resolutions.event.note);
    } else if (row.event_id !== null && !eventMap.has(row.event_id)) {
      errors.push(`Event #${row.event_id} does not exist or is archived.`);
    }

    if (row.resolutions.is_claimable.status === "invalid" && row.resolutions.is_claimable.note) {
      errors.push(row.resolutions.is_claimable.note);
    }

    // Check task creation & assignment permissions (only meaningful if event/dept/assignee fields resolved)
    if (
      row.resolutions.event.status !== "invalid" &&
      row.resolutions.event.status !== "ambiguous" &&
      row.resolutions.department.status !== "invalid" &&
      row.resolutions.assignee.status !== "invalid" &&
      row.resolutions.assignee.status !== "ambiguous"
    ) {
      const perm = canCreateTask(
        opts.actor,
        { eventId: row.event_id, department: row.department, assignee: row.assignee },
        profileMap,
      );
      if (!perm.ok) {
        errors.push(perm.message);
        if (
          perm.message.startsWith("Only Board") ||
          perm.message.startsWith("Dept leads can only assign club-wide")
        ) {
          hasPermissionErr = true;
        }
      }
    }

    // Surface fuzzy/normalized verification notes
    for (const key of Object.keys(row.resolutions) as ImportFieldKey[]) {
      const meta = row.resolutions[key];
      if (meta.status === "fuzzy" && meta.note) {
        warnings.push(meta.note);
      } else if (meta.status === "normalized" && meta.note) {
        infoNotes.push(meta.note);
      }
    }

    // Cross-dept suggestion vs direct assignment & effective is_claimable preview (mirrors create_task SQL)
    const isSuggestion =
      row.assignee !== null && canSuggestCrossDept(opts.actor, row.event_id, row.department);
    const effectiveAssignee = isSuggestion ? null : row.assignee;
    const suggestedAssignee = isSuggestion ? row.assignee : null;
    if (isSuggestion && row.department && suggestedAssignee) {
      infoNotes.push(`Will suggest @${suggestedAssignee} to ${row.department} Lead for triage`);
    }

    const canToggleClaimable =
      row.assignee === null &&
      row.department !== null &&
      opts.actor.taskRole === "lead" &&
      opts.actor.department === row.department;

    let effectiveClaimable = false;
    if (effectiveAssignee !== null) {
      effectiveClaimable = false;
    } else if (row.department === null) {
      effectiveClaimable = true;
    } else if (canToggleClaimable) {
      effectiveClaimable = row.is_claimable ?? true;
    } else {
      effectiveClaimable = false;
    }

    // 2-tier duplicate check (only blocks against existing non-cancelled tasks + earlier valid included rows)
    let duplicateKind: ValidatedImportRow["duplicateKind"] = "none";
    let duplicateMessage: string | null = null;

    if (errors.length === 0 && normTitle.length >= 3) {
      const personKey = effectiveAssignee ?? suggestedAssignee;
      const eKey = exactDuplicateKey(row.event_id, normTitle, row.due_date, row.department, personKey);
      const tKey = titleDuplicateKey(row.event_id, normTitle);

      const dbDup = existingIdx.byExactKey.get(eKey);
      const batchDupRow = batchExact.get(eKey);

      if (dbDup) {
        duplicateKind = "exact";
        duplicateMessage = `Duplicate of existing task #${dbDup.id} (same event, title, deadline, department, and assignee).`;
        errors.push(duplicateMessage);
      } else if (batchDupRow !== undefined) {
        duplicateKind = "exact";
        duplicateMessage = `Duplicate of Row #${batchDupRow} in this batch (same event, title, deadline, department, and assignee).`;
        errors.push(duplicateMessage);
      } else {
        const dbTitles = existingIdx.byTitleKey.get(tKey);
        const batchTitleRow = batchTitle.get(tKey);
        if (dbTitles?.length) {
          duplicateKind = "title_warning";
          duplicateMessage = `Similar title already exists in task #${dbTitles[0].id} — confirm this isn't a duplicate.`;
          warnings.push(duplicateMessage);
        } else if (batchTitleRow !== undefined) {
          duplicateKind = "title_warning";
          duplicateMessage = `Same title as Row #${batchTitleRow} in this batch — confirm this isn't a duplicate.`;
          warnings.push(duplicateMessage);
        }
      }

      if (row.included && errors.length === 0) {
        batchExact.set(eKey, row.rowNumber);
        if (!batchTitle.has(tKey)) batchTitle.set(tKey, row.rowNumber);
      }
    }

    const canImport = row.included && errors.length === 0;
    let skipStage: ValidatedImportRow["skipStage"] = null;
    let skipReason: string | null = null;
    if (!row.included) {
      skipStage = "excluded";
      skipReason = "Excluded by reviewer in cross-check view.";
    } else if (errors.length > 0) {
      if (duplicateKind === "exact") {
        skipStage = "duplicate";
      } else if (hasPermissionErr) {
        skipStage = "permission";
      } else {
        skipStage = "validation";
      }
      skipReason = errors.join(" ");
    }

    return {
      row,
      valid: errors.length === 0,
      canImport,
      errors,
      warnings,
      infoNotes,
      effectiveAssignee,
      suggestedAssignee,
      effectiveClaimable,
      canToggleClaimable,
      duplicateKind,
      duplicateMessage,
      skipStage,
      skipReason,
    };
  });
}

// ---------------------------------------------------------------- Resilient JSON Import Parser

export type ParseJsonResult =
  | {
      ok: true;
      rows: RawParsedTaskRow[];
      blockCount: number;
      warnings: string[];
      skippedBlankOrSummaryCount: number;
    }
  | { ok: false; error: string };

const JSON_PRIMARY_TITLE_KEYS = new Set([
  "title",
  "task",
  "taskname",
  "tasktitle",
  "name",
  "item",
  "todo",
  "actionitem",
  "deliverable",
]);

const JSON_KEY_ALIASES = new Map<string, ImportFieldKey>([
  ["title", "title"],
  ["task", "title"],
  ["taskname", "title"],
  ["tasktitle", "title"],
  ["name", "title"],
  ["item", "title"],
  ["todo", "title"],
  ["actionitem", "title"],
  ["deliverable", "title"],
  ["description", "description"],
  ["desc", "description"],
  ["details", "description"],
  ["brief", "description"],
  ["context", "description"],
  ["notes", "description"],
  ["note", "description"],
  ["scope", "description"],
  ["instructions", "description"],
  ["body", "description"],
  ["info", "description"],
  ["department", "department"],
  ["dept", "department"],
  ["division", "department"],
  ["team", "department"],
  ["vertical", "department"],
  ["wing", "department"],
  ["group", "department"],
  ["category", "department"],
  ["assignee", "assignee"],
  ["assignedto", "assignee"],
  ["owner", "assignee"],
  ["person", "assignee"],
  ["member", "assignee"],
  ["pic", "assignee"],
  ["pointofcontact", "assignee"],
  ["poc", "assignee"],
  ["responsible", "assignee"],
  ["who", "assignee"],
  ["suggestedassignee", "assignee"],
  ["suggested", "assignee"],
  ["suggestion", "assignee"],
  ["buddy", "buddy"],
  ["taskbuddy", "buddy"],
  ["followup", "buddy"],
  ["followupbuddy", "buddy"],
  ["reviewer", "buddy"],
  ["checker", "buddy"],
  ["helper", "buddy"],
  ["shadow", "buddy"],
  ["event", "event"],
  ["eventname", "event"],
  ["eventtitle", "event"],
  ["project", "event"],
  ["eventslug", "event"],
  ["eventid", "event"],
  ["priority", "priority"],
  ["prio", "priority"],
  ["urgency", "priority"],
  ["importance", "priority"],
  ["severity", "priority"],
  ["level", "priority"],
  ["duedate", "due_date"],
  ["due", "due_date"],
  ["deadline", "due_date"],
  ["targetdate", "due_date"],
  ["by", "due_date"],
  ["eta", "due_date"],
  ["date", "due_date"],
  ["enddate", "due_date"],
  ["completeby", "due_date"],
  ["claimable", "is_claimable"],
  ["isclaimable", "is_claimable"],
  ["opentoclaim", "is_claimable"],
  ["claim", "is_claimable"],
  ["pool", "is_claimable"],
  ["triage", "is_claimable"],
  ["openforclaiming", "is_claimable"],
]);

const JSON_WRAPPER_ARRAY_KEYS = ["tasks", "items", "data", "rows", "task_list", "taskList", "skipped"];
const JSON_IGNORED_META_KEYS = new Set(["row", "rownumber", "stage", "reason", "skipstage", "skipreason", "error"]);
const JSON_SUMMARY_RE = /^(?:total|count|summary|end of list|generated by|let me know|note:)\b/i;

function cleanJsonKey(k: string): string {
  return k.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * Single-pass string-aware scanner that extracts every top-level balanced `{...}` or `[...]` block,
 * stripping `//` and `/* *\/` comments and trailing commas outside JSON strings.
 */
function scanJsonBlocks(input: string): { ok: true; blocks: { raw: string; cleaned: string }[] } | { ok: false; error: string } {
  const s = input.replace(/^\uFEFF/, "");
  const n = s.length;
  const blocks: { raw: string; cleaned: string }[] = [];
  let i = 0;

  while (i < n) {
    // Skip prose, whitespace, markdown fence markers, commas, and comments outside top-level blocks
    const ch = s[i];
    if (ch !== "{" && ch !== "[") {
      if (ch === "/" && i + 1 < n && s[i + 1] === "/") {
        i += 2;
        while (i < n && s[i] !== "\n") i++;
        continue;
      }
      if (ch === "/" && i + 1 < n && s[i + 1] === "*") {
        i += 2;
        while (i + 1 < n && !(s[i] === "*" && s[i + 1] === "/")) i++;
        i = i + 1 < n ? i + 2 : n;
        continue;
      }
      i++;
      continue;
    }

    const blockStart = i;
    const chunks: string[] = [];
    let sliceStart = i;
    let depth = 0;
    let inString = false;
    let pendingCommaChunkIdx: number | null = null;

    while (i < n) {
      const c = s[i];
      if (inString) {
        if (c === "\\") {
          i += i + 1 < n ? 2 : 1;
          continue;
        }
        if (c === '"') {
          inString = false;
        }
        i++;
        continue;
      }

      if (c === '"') {
        pendingCommaChunkIdx = null;
        inString = true;
        i++;
        continue;
      }

      if (c === "/" && i + 1 < n && s[i + 1] === "/") {
        chunks.push(s.slice(sliceStart, i));
        i += 2;
        while (i < n && s[i] !== "\n") i++;
        sliceStart = i;
        continue;
      }

      if (c === "/" && i + 1 < n && s[i + 1] === "*") {
        chunks.push(s.slice(sliceStart, i));
        i += 2;
        while (i + 1 < n && !(s[i] === "*" && s[i + 1] === "/")) i++;
        i = i + 1 < n ? i + 2 : n;
        sliceStart = i;
        continue;
      }

      if (c === "{" || c === "[") {
        pendingCommaChunkIdx = null;
        depth++;
        i++;
        continue;
      }

      if (c === "}" || c === "]") {
        if (pendingCommaChunkIdx !== null) {
          chunks[pendingCommaChunkIdx] = "";
          pendingCommaChunkIdx = null;
        }
        depth--;
        i++;
        if (depth === 0) {
          chunks.push(s.slice(sliceStart, i));
          blocks.push({ raw: s.slice(blockStart, i), cleaned: chunks.join("") });
          break;
        }
        continue;
      }

      if (c === ",") {
        chunks.push(s.slice(sliceStart, i));
        chunks.push(",");
        pendingCommaChunkIdx = chunks.length - 1;
        i++;
        sliceStart = i;
        continue;
      }

      if (!/\s/.test(c)) {
        pendingCommaChunkIdx = null;
      }
      i++;
    }

    if (depth > 0 || inString) {
      return {
        ok: false,
        error: "Incomplete or truncated JSON (unclosed brace, bracket, or quote). If the LLM response got cut off, split into smaller blocks and try again.",
      };
    }
  }

  return { ok: true, blocks };
}

function extractNestedString(val: unknown, field: ImportFieldKey): { ok: true; text: string } | { ok: false; error: string } {
  if (val === null || val === undefined) return { ok: true, text: "" };
  if (typeof val === "string") return { ok: true, text: val };
  if (typeof val === "number") return Number.isFinite(val) ? { ok: true, text: String(val) } : { ok: false, error: `Invalid number in "${field}".` };
  if (typeof val === "boolean") {
    if (field === "is_claimable") return { ok: true, text: val ? "true" : "false" };
    return { ok: false, error: `Expected text instead of boolean (${String(val)}) in "${field}".` };
  }
  if (Array.isArray(val)) {
    const items: string[] = [];
    for (const item of val) {
      const sub = extractNestedString(item, field);
      if (!sub.ok) return sub;
      const trimmed = sub.text.trim();
      if (trimmed !== "") items.push(trimmed);
    }
    if (items.length === 0) return { ok: true, text: "" };
    if (field === "description") return { ok: true, text: items.join("\n") };
    if (field === "assignee" || field === "buddy") return { ok: true, text: items.join(", ") };
    return { ok: true, text: items.join(", ") };
  }
  if (isPlainRecord(val)) {
    const preferredKeys =
      field === "assignee" || field === "buddy"
        ? ["github_username", "username", "handle", "user", "display_name", "displayName", "name"]
        : field === "event"
          ? ["id", "slug", "title", "name"]
          : field === "due_date"
            ? ["date", "due_date", "dueDate", "value"]
            : ["name", "title", "label", "value"];
    for (const k of preferredKeys) {
      if (Object.hasOwn(val, k) && val[k] !== null && val[k] !== undefined) {
        return extractNestedString(val[k], field);
      }
    }
    return { ok: false, error: `Unsupported nested object in "${field}".` };
  }
  return { ok: false, error: `Unsupported value in "${field}".` };
}

function normalizeJsonTaskObject(
  obj: Record<string, unknown>,
  rowNumber: number,
  fallbackFields: Partial<Record<ImportFieldKey, string>>,
  ignoredKeySet: Set<string>,
): { kind: "summary" } | { kind: "row"; row: RawParsedTaskRow } {
  const keys = Object.keys(obj);
  const hasPrimaryTitle = keys.some((k) => JSON_PRIMARY_TITLE_KEYS.has(cleanJsonKey(k)));

  const rec: Omit<RawParsedTaskRow, "rowNumber" | "jsonErrors"> = {
    title: "",
    description: "",
    department: "",
    assignee: "",
    buddy: "",
    priority: "",
    due_date: "",
    event: "",
    is_claimable: "",
  };
  const jsonErrors: Partial<Record<ImportFieldKey, string>> = {};
  let hadAnyMappedKey = false;

  for (const rawKey of keys) {
    const cleanedKey = cleanJsonKey(rawKey);
    if (!cleanedKey || JSON_IGNORED_META_KEYS.has(cleanedKey)) continue;

    let field = JSON_KEY_ALIASES.get(cleanedKey);
    if (!field && cleanedKey === "summary") {
      field = hasPrimaryTitle ? "description" : "title";
    }
    if (!field) {
      ignoredKeySet.add(rawKey);
      continue;
    }

    hadAnyMappedKey = true;
    const extracted = extractNestedString(obj[rawKey], field);
    if (!extracted.ok) {
      if (!jsonErrors[field]) jsonErrors[field] = extracted.error;
      continue;
    }

    const cleanedVal = cleanImportCell(extracted.text);
    // Prefer non-empty value if an object has synonym aliases (e.g. assignee: null, suggested_assignee: "Skandan")
    if (rec[field] === "" && cleanedVal !== "") {
      rec[field] = cleanedVal;
    }
  }

  const hasFieldErrs = Object.keys(jsonErrors).length > 0;
  // Check emptiness before applying inherited wrapper defaults (like top-level event or department keys)
  // so accidental `{}` elements don't inherit metadata and masquerade as tasks missing titles.
  const ownEmpty = Object.values(rec).every((v) => v === "") && !hasFieldErrs;
  if (ownEmpty) return { kind: "summary" };

  if (!hadAnyMappedKey && Object.keys(obj).some((k) => /total|count/i.test(k))) {
    return { kind: "summary" };
  }

  const onlyTitle =
    rec.title !== "" &&
    rec.description === "" &&
    rec.department === "" &&
    rec.assignee === "" &&
    rec.buddy === "" &&
    rec.due_date === "" &&
    rec.priority === "" &&
    !hasFieldErrs;
  if (onlyTitle && JSON_SUMMARY_RE.test(rec.title)) {
    return { kind: "summary" };
  }

  // Apply inherited wrapper defaults only where the task object itself omitted the field
  for (const [key, fallbackVal] of Object.entries(fallbackFields) as [ImportFieldKey, string | undefined][]) {
    if (fallbackVal && rec[key] === "") {
      rec[key] = fallbackVal;
    }
  }

  return {
    kind: "row",
    row: hasFieldErrs ? { rowNumber, ...rec, jsonErrors } : { rowNumber, ...rec },
  };
}

export function parseTaskJson(rawInput: string): ParseJsonResult {
  const rawText = String(rawInput ?? "");
  if (!rawText.trim()) {
    return { ok: false, error: "Paste JSON text generated by your LLM first." };
  }

  const byteLen = new TextEncoder().encode(rawText).byteLength;
  if (byteLen > MAX_JSON_PASTE_BYTES) {
    return {
      ok: false,
      error: `Pasted text is ${(byteLen / 1_000_000).toFixed(2)} MB — max allowed paste size is ${(MAX_JSON_PASTE_BYTES / 1_000_000).toFixed(1)} MB.`,
    };
  }

  const scanned = scanJsonBlocks(rawText);
  if (!scanned.ok) return scanned;
  if (scanned.blocks.length === 0) {
    return { ok: false, error: "Could not find any JSON object or array in the pasted text." };
  }

  const parsedBlocks: unknown[] = [];
  for (const block of scanned.blocks) {
    try {
      parsedBlocks.push(JSON.parse(block.cleaned));
    } catch (err) {
      // Ignore prose fragments like {Blind Build} or [12] when valid JSON blocks exist elsewhere
      const looksLikeRealJson = block.raw.includes('"') || block.raw.includes(":");
      if (!looksLikeRealJson && scanned.blocks.length > 1) {
        continue;
      }
      return {
        ok: false,
        error: `Invalid JSON syntax: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  if (parsedBlocks.length === 0) {
    return { ok: false, error: "Could not find valid JSON task data in the pasted text." };
  }

  const collectedItems: { obj: Record<string, unknown>; fallback: Partial<Record<ImportFieldKey, string>> }[] = [];
  let validTaskBlocks = 0;

  const extractRootFallback = (
    root: Record<string, unknown>,
    skipKey?: string,
  ): Partial<Record<ImportFieldKey, string>> => {
    const fallback: Partial<Record<ImportFieldKey, string>> = {};
    for (const key of Object.keys(root)) {
      if (key === skipKey || Array.isArray(root[key])) continue;
      const mapped = JSON_KEY_ALIASES.get(cleanJsonKey(key));
      if (mapped && (mapped === "event" || mapped === "department" || mapped === "priority" || mapped === "due_date")) {
        const ext = extractNestedString(root[key], mapped);
        if (ext.ok && ext.text.trim()) fallback[mapped] = cleanImportCell(ext.text);
      }
    }
    return fallback;
  };

  for (const root of parsedBlocks) {
    if (Array.isArray(root)) {
      if (root.length === 0 && parsedBlocks.length > 1) continue;
      if (root.length > 0 && root.every((x) => typeof x === "number")) {
        // Ignore stray prose bracket numbers like [12] when multiple blocks exist
        if (parsedBlocks.length > 1) continue;
        return { ok: false, error: "JSON array must contain task objects, not numbers." };
      }
      validTaskBlocks++;
      for (const item of root) {
        if (isPlainRecord(item)) {
          collectedItems.push({ obj: item, fallback: {} });
        } else if (item !== null && item !== undefined) {
          return { ok: false, error: "Every item inside the tasks array must be a JSON object." };
        }
      }
      continue;
    }

    if (isPlainRecord(root)) {
      if (Object.keys(root).length === 0 && parsedBlocks.length > 1) continue;

      const wrapperKey = JSON_WRAPPER_ARRAY_KEYS.find(
        (k) => Object.hasOwn(root, k) && Array.isArray(root[k]),
      );
      if (wrapperKey) {
        validTaskBlocks++;
        const fallback = extractRootFallback(root, wrapperKey);
        const arr = root[wrapperKey] as unknown[];
        for (const item of arr) {
          if (isPlainRecord(item)) {
            collectedItems.push({ obj: item, fallback });
          } else if (item !== null && item !== undefined) {
            return { ok: false, error: `Every item in "${wrapperKey}" must be a JSON object.` };
          }
        }
        continue;
      }

      // Single task object
      if (Object.keys(root).some((k) => JSON_PRIMARY_TITLE_KEYS.has(cleanJsonKey(k)))) {
        validTaskBlocks++;
        collectedItems.push({ obj: root, fallback: {} });
        continue;
      }

      // Department-keyed or Part-keyed wrapper: { "event": "...", "Operations": [...], "Finance": [...] }
      const arrayEntries = Object.entries(root).filter(([, v]) => Array.isArray(v));
      if (arrayEntries.length > 0) {
        validTaskBlocks++;
        const baseFallback = extractRootFallback(root);
        for (const [groupKey, groupVal] of arrayEntries) {
          const deptCheck = resolveDepartment(groupKey);
          const fallback: Partial<Record<ImportFieldKey, string>> =
            deptCheck.status !== "invalid" && deptCheck.value !== null
              ? { ...baseFallback, department: deptCheck.value }
              : { ...baseFallback };
          for (const item of groupVal as unknown[]) {
            if (isPlainRecord(item)) {
              collectedItems.push({ obj: item, fallback });
            } else if (item !== null && item !== undefined) {
              return { ok: false, error: `Every item under "${groupKey}" must be a JSON object.` };
            }
          }
        }
        continue;
      }

      // Summary-only object?
      if (Object.keys(root).some((k) => /total|count/i.test(k))) {
        continue;
      }

      return { ok: false, error: "JSON object does not contain a `tasks` array or task `title` field." };
    }
  }

  if (validTaskBlocks === 0 || collectedItems.length === 0) {
    return { ok: false, error: "No tasks found in the pasted JSON." };
  }

  const rows: RawParsedTaskRow[] = [];
  const warnings: string[] = [];
  const ignoredKeys = new Set<string>();
  let skippedBlankOrSummaryCount = 0;

  if (validTaskBlocks > 1) {
    warnings.push(`Merged ${validTaskBlocks} JSON blocks.`);
  }

  for (let idx = 0; idx < collectedItems.length; idx++) {
    const { obj, fallback } = collectedItems[idx];
    const normalized = normalizeJsonTaskObject(obj, rows.length + 1, fallback, ignoredKeys);
    if (normalized.kind === "summary") {
      skippedBlankOrSummaryCount++;
      continue;
    }
    rows.push(normalized.row);
    if (rows.length > MAX_IMPORT_ROWS) {
      return {
        ok: false,
        error: `Too many tasks: found more than ${MAX_IMPORT_ROWS} tasks. Split the JSON into batches of at most ${MAX_IMPORT_ROWS} tasks.`,
      };
    }
  }

  if (rows.length === 0) {
    return { ok: false, error: "The pasted JSON contained no valid task rows." };
  }

  if (ignoredKeys.size > 0) {
    warnings.push(`Ignored unrecognized JSON key(s): ${[...ignoredKeys].join(", ")}.`);
  }

  return {
    ok: true,
    rows,
    blockCount: validTaskBlocks,
    warnings,
    skippedBlankOrSummaryCount,
  };
}

// ---------------------------------------------------------------- LLM Prompt & Skipped Export

export function buildTaskImportLlmPrompt(opts: {
  events: readonly TaskEventSummary[];
  profiles: readonly TaskProfile[];
  defaultEventId: number | null;
  canUseGeneral?: boolean;
}): string {
  const canUseGeneral = opts.canUseGeneral ?? true;
  const defaultEv = opts.defaultEventId !== null
    ? opts.events.find((e) => e.id === opts.defaultEventId) ?? null
    : null;

  const activeEvents = opts.events.slice(0, 25);
  const rosterLines = opts.profiles.map((p) => {
    const name = p.display_name.trim() || p.github_username;
    const div = p.department ?? "No department";
    return `- ${name} (@${p.github_username}) — ${div}`;
  });

  const eventRule = defaultEv
    ? canUseGeneral
      ? `9. "event": exact event title (${activeEvents.map((e) => `"${e.title}"`).join(", ") || `"${defaultEv.title}"`}) or omit to inherit "${defaultEv.title}" / "General".`
      : `9. "event": MUST be "${defaultEv.title}" (or omit to inherit it).`
    : canUseGeneral
      ? `9. "event": exact event title from [${activeEvents.map((e) => `"${e.title}"`).join(", ") || "None"}] or "General". Any task without an "event" (or where "event" is omitted) will default to General / Club-wide (no event).`
      : `9. "event": MUST be one of your coordinated events (${activeEvents.map((e) => `"${e.title}"`).join(", ") || "None"}).`;

  const lines = [
    "Before generating any JSON, review my rough task notes below. If anything is ambiguous, missing, or uncertain (for example: which CMS event the tasks belong to, unclear dates/years or deadlines, priorities, or who from the roster should be assigned), ask concise clarifying questions first and wait for my answers before generating the JSON.",
    "",
    "Once clarified (or if everything is clear), convert the task list / notes into valid JSON using this exact schema:",
    "{",
    '  "tasks": [',
    "    {",
    '      "title": "3-160 characters, single line",',
    '      "description": "optional details (omit if empty)",',
    '      "department": "Operations",',
    '      "assignee": "@github_username or full name (omit if unassigned)",',
    '      "buddy": "@github_username or full name (omit if none)",',
    '      "priority": "low | normal | high | urgent",',
    '      "due_date": "YYYY-MM-DD (omit if none)",',
    '      "event": "Event title (omit for General / Club-wide)",',
    '      "open_to_claim": false',
    "    }",
    "  ]",
    "}",
    "",
    "Strict rules:",
    `1. Batch limit: keep each JSON object to at most ${MAX_IMPORT_ROWS} tasks and omit null/empty optional keys so the output stays compact. If there are more than ${MAX_IMPORT_ROWS} tasks (or if your output limit would cut off), split into multiple separate JSON code blocks (Part 1, Part 2, ...).`,
    "2. title: required, 3 to 160 characters.",
    "3. description: optional short scope/context (max 4000 chars); omit if empty.",
    `4. department: MUST be one of [${DEPARTMENTS.join(", ")}] or "Club-wide" (never use "Board").`,
    "5. assignee: AT MOST ONE person string from the club roster below (@github_username or full name), or omit (never pass an array or multiple names).",
    "6. buddy: optional single follow-up person string from the roster below, or omit.",
    "7. priority: MUST be one of [low, normal, high, urgent] (default normal).",
    "8. due_date: MUST be YYYY-MM-DD (e.g. 2027-01-15) or DD/MM/YYYY (NEVER MM/DD/YYYY). Omit if no deadline.",
    eventRule,
    "10. open_to_claim: optional boolean true/false (omit for default triage behavior).",
    "11. Once ready to generate the JSON, ensure each JSON code block contains valid RFC-8259 JSON only (no comments, trailing commas, or summary objects).",
    "",
    "Club Roster (only pick people from this list):",
    ...rosterLines,
    "",
    "Paste my rough task notes below:",
    "<PASTE NOTES HERE>",
  ];

  return lines.join("\n");
}

export function skippedRowsToJson(skipped: readonly SkippedImportRecord[]): string {
  const items = skipped.map((s) => ({
    row_number: s.row_number,
    stage: s.stage,
    reason: s.reason,
    title: s.raw ? s.raw.title : s.title,
    description: s.raw?.description ?? "",
    department: s.raw?.department ?? "",
    assignee: s.raw?.assignee ?? "",
    buddy: s.raw?.buddy ?? "",
    priority: s.raw?.priority ?? "",
    due_date: s.raw?.due_date ?? "",
    event: s.raw?.event ?? "",
    open_to_claim: s.raw?.is_claimable ?? "",
  }));
  return JSON.stringify({ skipped: items }, null, 2);
}

export function skippedRowsToCsv(skipped: readonly SkippedImportRecord[]): string {
  const columns = [
    "Title",
    "Description",
    "Department",
    "Assignee",
    "Buddy",
    "Priority",
    "Due Date",
    "Event",
    "Open to Claim",
    "Row",
    "Skip Stage",
    "Skip Reason",
  ];
  const rows = skipped.map((s) => ({
    Title: s.raw ? s.raw.title : s.title,
    Description: s.raw?.description || "",
    Department: s.raw?.department || "",
    Assignee: s.raw?.assignee || "",
    Buddy: s.raw?.buddy || "",
    Priority: s.raw?.priority || "",
    "Due Date": s.raw?.due_date || "",
    Event: s.raw?.event || "",
    "Open to Claim": s.raw?.is_claimable || "",
    Row: s.row_number,
    "Skip Stage": s.stage,
    "Skip Reason": s.reason,
  }));
  return toCsv(columns, rows);
}
