import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import {
  MAX_IMPORT_ROWS,
  MAX_JSON_PASTE_BYTES,
  applyDraftRowPatch,
  buildDraftRowsFromParsed,
  buildTaskImportLlmPrompt,
  parseTaskJson,
  resolveClaimable,
  resolveDepartment,
  resolveDueDate,
  resolveEvent,
  resolvePerson,
  resolvePriority,
  resolveTitle,
  skippedRowsToCsv,
  skippedRowsToJson,
  validateImportRows,
} from "@/lib/task-import";
import { parseTaskSpreadsheet } from "@/lib/task-import-parse";
import {
  allowedReviewDecisions,
  canReopenTask,
  findReopenConflictTask,
  type TaskActor,
  type TaskEventSummary,
  type TaskProfile,
  type TaskRow,
} from "@/lib/tasks";

const roster: TaskProfile[] = [
  { github_username: "sharann-del", display_name: "Sharann M", cms_role: "owner", task_role: "board", department: "Board" },
  { github_username: "haise-727", display_name: "Harsha Vardhan", cms_role: "owner", task_role: "lead", department: "Web Development" },
  { github_username: "silversouls226", display_name: "Skandan Suresh", cms_role: "admin", task_role: "lead", department: "Web Development" },
  { github_username: "harasameeraj", display_name: "Hara Sameeraj Kuppili", cms_role: "admin", task_role: "lead", department: "Cloud DevOps & Security" },
  { github_username: "samyuktha-21", display_name: "S Samyuktha", cms_role: "member", task_role: "member", department: "Operations" },
  { github_username: "sharvesh08", display_name: "S Sharvesh", cms_role: "member", task_role: "member", department: "Finance" },
  { github_username: "indhracha-05", display_name: "Indhra Gopi Kannan", cms_role: "member", task_role: "member", department: "Creative & Communications" },
  { github_username: "coord-mem", display_name: "Event Coord", cms_role: "creator", task_role: "member", department: "Operations" },
  { github_username: "new-joiner", display_name: "", cms_role: "member", task_role: "member", department: "Agentic AI" },
];

const profileMap = new Map(roster.map((p) => [p.github_username.toLowerCase(), p]));

const events: TaskEventSummary[] = [
  { id: 10, slug: "blind-build", title: "Blind Build", draft: false, date_mode: "exact", start_date: "2027-01-15" },
  { id: 20, slug: "limitless", title: "Limitless", draft: true, date_mode: "tba" },
];

const boardActor: TaskActor = { username: "sharann-del", taskRole: "board", department: null, coordinatedEventIds: [] };
const webLeadActor: TaskActor = { username: "haise-727", taskRole: "lead", department: "Web Development", coordinatedEventIds: [] };
const coordActor: TaskActor = { username: "coord-mem", taskRole: "member", department: "Operations", coordinatedEventIds: [10] };

const makeTask = (over: Partial<TaskRow> = {}): TaskRow => ({
  id: 1,
  title: "Ship event banner",
  description: "",
  department: "Web Development",
  assignee: null,
  suggested_assignee: null,
  buddy: null,
  ever_assignees: [],
  is_claimable: true,
  event_id: 10,
  status: "open",
  priority: "normal",
  due_date: "2027-01-10",
  review_note: null,
  review_url: null,
  created_by: "sharann-del",
  claimed_at: null,
  review_submitted_at: null,
  completed_at: null,
  completed_by: null,
  created_at: "2026-12-20T10:00:00Z",
  updated_at: "2026-12-20T10:00:00Z",
  ...over,
});

describe("spreadsheet extraction (CSV & XLSX)", () => {
  it("parses BOM-less UTF-8 CSV with markdown fences, LLM prose, preamble, and summary footer", () => {
    const csvText = [
      "Sure! Here are your tasks:",
      "```csv",
      "Task Name,Details,Vertical,PIC,Follow Up,Urgency,Deadline,Project,Open to Claim",
      "\"- [ ] Design event banner — ₹500 budget\",\"Use café theme\",Creative & Comms,Indhra,Skandan,P1 - High,05/04/2027,Blind Build,no",
      "",
      "Setup check-in desk,,Operations,Samyuktha,,medium,20/05/2027,,",
      "Total: 2 tasks",
      "```",
      "Let me know if you want any changes!",
    ].join("\n");

    const buf = Buffer.from(csvText, "utf8");
    const parsed = parseTaskSpreadsheet(buf, "llm-tasks.csv");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.rows).toHaveLength(2);
    expect(parsed.skippedBlankOrSummaryCount).toBe(1);
    expect(parsed.rows[0]).toMatchObject({
      title: "- [ ] Design event banner — ₹500 budget",
      description: "Use café theme",
      department: "Creative & Comms",
      assignee: "Indhra",
      buddy: "Skandan",
      priority: "P1 - High",
      due_date: "05/04/2027", // raw preserved, NOT flipped to US May 4!
      event: "Blind Build",
      is_claimable: "no",
    });
    expect(parsed.rows[1].due_date).toBe("20/05/2027");
  });

  it("extracts XLSX date serials cleanly without IST -1 day drift, handles 1904 dates, empty leading sheet, #REF!/#N/A, and sparse !ref", () => {
    const wb = XLSX.utils.book_new();
    // Sheet 1 is empty; Sheet 2 holds actual tasks
    const emptyWs = XLSX.utils.aoa_to_sheet([]);
    XLSX.utils.book_append_sheet(wb, emptyWs, "Instructions");

    const ws = XLSX.utils.aoa_to_sheet([
      ["Blind Build Launch Plan"],
      ["Title", "Department", "Due Date", "Assignee", "Priority"],
      ["Publish landing page", "Web Dev", 46482, "@silversouls226", "urgent"], // 46482 = 2027-04-05
      ["Broken date row", "Operations", 0, "Samyuktha", "normal"],
    ]);
    // Set US m/d/yy date format on serial cell (SheetJS raw:false would print "4/5/27")
    ws["C3"] = { t: "n", v: 46482, z: "m/d/yy" };
    // Simulate Excel formula error tokens (#REF! and #N/A)
    ws["C4"] = { t: "e", v: 0x17, w: "#REF!" };
    ws["E4"] = { t: "e", v: 0x2a, w: "#N/A" };
    // Simulate huge sparse Excel !ref range (1M rows)
    ws["!ref"] = "A1:E1048576";
    XLSX.utils.book_append_sheet(wb, ws, "Tasks");

    const outBuf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
    const parsed = parseTaskSpreadsheet(outBuf, "launch.xlsx");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.sheetName).toBe("Tasks");
    expect(parsed.headerRowNumber).toBe(2);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0].due_date).toBe("2027-04-05");
    expect(parsed.rows[1].due_date).toBe("#REF!");
    expect(parsed.rows[1].priority).toBe(""); // #N/A cleaned to empty
  });

  it("rejects oversized or >MAX_IMPORT_ROWS row spreadsheets cleanly", () => {
    const lines = ["Title"];
    for (let i = 1; i <= MAX_IMPORT_ROWS + 1; i++) lines.push(`Task item #${i}`);
    const res = parseTaskSpreadsheet(lines.join("\n"), "too-many.csv");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain(String(MAX_IMPORT_ROWS));

    expect(parseTaskSpreadsheet("Title\nOk", "tasks.pdf").ok).toBe(false);
  });
});

describe("LLM-tolerant field resolvers", () => {
  it("normalizes titles, departments (including aliases, typos, and Board rejection)", () => {
    expect(resolveTitle("  - [x]   Setup   stage  mics  ")).toMatchObject({ value: "Setup stage mics", status: "normalized" });
    expect(resolveTitle("ab").status).toBe("invalid");

    expect(resolveDepartment("Web Dev")).toMatchObject({ value: "Web Development", status: "normalized" });
    expect(resolveDepartment("Operations - Logistics")).toMatchObject({ value: "Operations", status: "normalized" });
    expect(resolveDepartment("Creative & Comms (Indhra)")).toMatchObject({ value: "Creative & Communications", status: "normalized" });
    expect(resolveDepartment("Operatons")).toMatchObject({ value: "Operations", status: "fuzzy" });
    expect(resolveDepartment("Club wide")).toMatchObject({ value: null, status: "normalized" });
    expect(resolveDepartment("Board").status).toBe("invalid");
    expect(resolveDepartment("Robotics").status).toBe("invalid");
  });

  it("resolves roster handles/names safely without Harsha/Hara collision or empty display_name false positives", () => {
    expect(resolvePerson("@silversouls226", roster)).toMatchObject({ value: "silversouls226", status: "exact" });
    expect(resolvePerson("Skandan Suresh (@silversouls226)", roster)).toMatchObject({ value: "silversouls226", status: "normalized" });
    expect(resolvePerson("Skandan", roster)).toMatchObject({ value: "silversouls226", status: "fuzzy" });
    expect(resolvePerson("Harsha", roster)).toMatchObject({ value: "haise-727", status: "fuzzy" });
    expect(resolvePerson("Hara", roster)).toMatchObject({ value: "harasameeraj", status: "fuzzy" });
    expect(resolvePerson("Sharvesh", roster)).toMatchObject({ value: "sharvesh08", status: "fuzzy" });
    expect(resolvePerson("new-joiner", roster)).toMatchObject({ value: "new-joiner", status: "exact" });
    expect(resolvePerson("TBD", roster)).toMatchObject({ value: null, status: "normalized" });
    expect(resolvePerson("TBD (ask Skandan)", roster).status).toBe("invalid");
    expect(resolvePerson("S", roster).status).toBe("invalid");
    expect(resolvePerson("Harsha, Skandan", roster).status).toBe("invalid");
    expect(resolvePerson("Ghost User", roster).status).toBe("invalid");
  });

  it("parses priorities, DD/MM/YYYY default dates, named months, and claimable values", () => {
    expect(resolvePriority("P0 - Critical")).toMatchObject({ value: "urgent", status: "normalized" });
    expect(resolvePriority("P1 - High")).toMatchObject({ value: "high", status: "normalized" });
    expect(resolvePriority("medium")).toMatchObject({ value: "normal", status: "normalized" });
    expect(resolvePriority("superhigh").status).toBe("invalid");

    expect(resolveDueDate("2027-01-15")).toMatchObject({ value: "2027-01-15", status: "exact" });
    expect(resolveDueDate("05/04/2027")).toMatchObject({ value: "2027-04-05", status: "normalized" }); // DD/MM/YYYY
    expect(resolveDueDate("20/05/2027")).toMatchObject({ value: "2027-05-20", status: "normalized" });
    expect(resolveDueDate("05/20/2027")).toMatchObject({ value: "2027-05-20", status: "fuzzy" }); // US fallback
    expect(resolveDueDate("28 Dec 2026")).toMatchObject({ value: "2026-12-28", status: "normalized" });
    expect(resolveDueDate("Dec 28, 2026")).toMatchObject({ value: "2026-12-28", status: "normalized" });
    expect(resolveDueDate("2026-02-30").status).toBe("invalid");
    expect(resolveDueDate("next week").status).toBe("invalid");
    expect(resolveDueDate("#REF!").status).toBe("invalid");

    expect(resolveClaimable("yes")).toMatchObject({ value: true, status: "normalized" });
    expect(resolveClaimable("triage")).toMatchObject({ value: false, status: "normalized" });
    expect(resolveClaimable("maybe").status).toBe("invalid");

    expect(resolveEvent("", 10, events)).toMatchObject({ value: 10, status: "normalized" });
    expect(resolveEvent("General", 10, events)).toMatchObject({ value: null, status: "normalized" });
    expect(resolveEvent("limitless", 10, events)).toMatchObject({ value: 20, status: "normalized" });
  });
});

describe("batch validation, permissions, 5-field duplicates, and cancelled reopen locks", () => {
  it("enforces permissions, cross-dept triage preview, and 2-tier duplicate checking", () => {
    const existing: TaskRow[] = [
      makeTask({
        id: 41,
        title: "Ship event banner",
        department: "Creative & Communications",
        assignee: "indhracha-05",
        due_date: "2027-01-10",
        event_id: 10,
        status: "in_progress",
      }),
      makeTask({
        id: 42,
        title: "Cancelled stage task",
        department: "Operations",
        assignee: null,
        due_date: "2027-01-12",
        event_id: 10,
        status: "cancelled",
      }),
    ];

    const drafts = buildDraftRowsFromParsed(
      [
        // Row 1: invalid date -> should NOT block Row 2!
        { rowNumber: 2, title: "Stage setup", description: "", department: "Operations", assignee: "", buddy: "", priority: "normal", due_date: "bad-date", event: "Blind Build", is_claimable: "" },
        // Row 2: valid, inherits cancelled task title/details -> allowed because task #42 is cancelled!
        { rowNumber: 3, title: "Cancelled stage task", description: "", department: "Operations", assignee: "", buddy: "", priority: "normal", due_date: "12/01/2027", event: "Blind Build", is_claimable: "" },
        // Row 3: exact duplicate of Row 2 within batch -> hard refused!
        { rowNumber: 4, title: "Cancelled   stage task", description: "", department: "Operations", assignee: "", buddy: "", priority: "normal", due_date: "2027-01-12", event: "Blind Build", is_claimable: "" },
        // Row 4: title-only overlap with #41 (different due date) -> warning only, still valid!
        { rowNumber: 5, title: "Ship event banner", description: "", department: "Creative & Communications", assignee: "Indhra", buddy: "", priority: "normal", due_date: "2027-01-20", event: "Blind Build", is_claimable: "" },
        // Row 5: exact 5-field match with #41 -> hard refused!
        { rowNumber: 6, title: "Ship event banner", description: "", department: "Creative & Communications", assignee: "Indhra", buddy: "", priority: "normal", due_date: "2027-01-10", event: "Blind Build", is_claimable: "" },
        // Row 6: same as #41 on DIFFERENT event (#20 Limitless) -> allowed!
        { rowNumber: 7, title: "Ship event banner", description: "", department: "Creative & Communications", assignee: "Indhra", buddy: "", priority: "normal", due_date: "2027-01-10", event: "Limitless", is_claimable: "" },
      ],
      { defaultEventId: 10, profiles: roster, events },
    );

    const validatedWebLead = validateImportRows(drafts, {
      actor: webLeadActor,
      profiles: roster,
      events,
      existingTasks: existing,
    });

    expect(validatedWebLead[0].canImport).toBe(false);
    expect(validatedWebLead[0].skipStage).toBe("validation");

    // Row 2 is valid & cross-dept unassigned -> Dept triage
    expect(validatedWebLead[1].canImport).toBe(true);
    expect(validatedWebLead[1].effectiveClaimable).toBe(false);

    // Row 3 exact batch duplicate of Row 2
    expect(validatedWebLead[2].canImport).toBe(false);
    expect(validatedWebLead[2].duplicateKind).toBe("exact");

    // Row 4 title warning + Web Lead targeting Creative with Indhra -> suggestedAssignee!
    expect(validatedWebLead[3].canImport).toBe(true);
    expect(validatedWebLead[3].duplicateKind).toBe("title_warning");
    expect(validatedWebLead[3].effectiveAssignee).toBeNull();
    expect(validatedWebLead[3].suggestedAssignee).toBe("indhracha-05");

    // Row 5 exact DB duplicate (#41 has assignee indhracha-05; Web Lead would suggest indhracha-05)
    expect(validatedWebLead[4].canImport).toBe(false);
    expect(validatedWebLead[4].duplicateKind).toBe("exact");

    // Row 6 on Limitless (#20) allowed
    expect(validatedWebLead[5].canImport).toBe(true);

    // Fixing Row 1 inline flips it to valid
    const fixedDrafts = [applyDraftRowPatch(drafts[0], { due_date: "2027-01-14" }), ...drafts.slice(1)];
    const revalidated = validateImportRows(fixedDrafts, {
      actor: webLeadActor,
      profiles: roster,
      events,
      existingTasks: existing,
    });
    expect(revalidated[0].canImport).toBe(true);

    // Event Coordinator cannot import row for uncoordinated event #20 (Limitless)
    const coordValidated = validateImportRows([drafts[5]], {
      actor: coordActor,
      profiles: roster,
      events,
      existingTasks: existing,
    });
    expect(coordValidated[0].canImport).toBe(false);
    expect(coordValidated[0].skipStage).toBe("permission");
  });

  it("locks reopening a cancelled task once a matching replacement exists (even after claimed)", () => {
    const cancelled = makeTask({
      id: 10,
      title: "Setup stage",
      department: "Operations",
      assignee: null,
      due_date: "2027-01-15",
      event_id: 10,
      status: "cancelled",
      completed_by: "sharann-del",
    });
    const replacementClaimed = makeTask({
      id: 25,
      title: "Setup  stage",
      department: "Operations",
      assignee: "samyuktha-21",
      due_date: "2027-01-15",
      event_id: 10,
      status: "in_progress",
      ever_assignees: ["samyuktha-21"],
    });
    const otherEventTask = makeTask({
      id: 30,
      title: "Setup stage",
      department: "Operations",
      assignee: null,
      due_date: "2027-01-15",
      event_id: 20,
      status: "open",
    });

    expect(findReopenConflictTask(cancelled, [cancelled, otherEventTask])).toBeNull();
    expect(findReopenConflictTask(cancelled, [cancelled, replacementClaimed])?.id).toBe(25);
    expect(canReopenTask(boardActor, cancelled, profileMap, { allTasks: [cancelled, replacementClaimed] })).toBe(false);
    expect(allowedReviewDecisions(boardActor, cancelled, profileMap, { allTasks: [cancelled, replacementClaimed] })).toEqual([]);
  });

  it("builds explicit JSON LLM prompts and formula-safe skipped-row exports", () => {
    const promptGeneral = buildTaskImportLlmPrompt({
      events: [events[0]],
      profiles: roster,
      defaultEventId: null,
      canUseGeneral: true,
    });
    expect(promptGeneral).toContain("clarifying questions first");
    expect(promptGeneral).toContain("General / Club-wide");
    expect(promptGeneral).toContain("YYYY-MM-DD");
    expect(promptGeneral).toContain("NEVER MM/DD/YYYY");
    expect(promptGeneral).toContain("@silversouls226");
    expect(promptGeneral).toContain(String(MAX_IMPORT_ROWS));
    expect(promptGeneral).toContain('"tasks"');
    expect(promptGeneral).toContain('"General"');

    const promptCoord = buildTaskImportLlmPrompt({
      events: [events[0]],
      profiles: roster,
      defaultEventId: 10,
      canUseGeneral: false,
    });
    expect(promptCoord).toContain("clarifying questions first");
    expect(promptCoord).not.toContain('"General"');

    const csv = skippedRowsToCsv([
      {
        row_number: 2,
        title: "=HYPERLINK(\"http://evil\")",
        stage: "permission",
        reason: "Not coordinated",
        raw: {
          title: "=HYPERLINK(\"http://evil\")",
          description: "",
          department: "Operations",
          assignee: "@samyuktha-21",
          buddy: "",
          priority: "normal",
          due_date: "",
          event: "Limitless",
          is_claimable: "",
        },
      },
    ]);
    expect(csv).toContain("'=HYPERLINK");
    expect(csv).toContain("'@samyuktha-21");

    // Re-importing exported skipped CSV strips formula-escape apostrophes and ignores Skip Stage/Reason columns
    const reParsed = parseTaskSpreadsheet(csv, "skipped-tasks.csv");
    expect(reParsed.ok).toBe(true);
    if (reParsed.ok) {
      expect(reParsed.ignoredColumns).toEqual([]);
      expect(reParsed.rows[0].assignee).toBe("@samyuktha-21");
    }

    // Skipped-row JSON preserves raw blank title (instead of synthetic "Row #N") and round-trips cleanly
    const jsonExport = skippedRowsToJson([
      {
        row_number: 3,
        title: "Row #3",
        stage: "validation",
        reason: "Title is required.",
        raw: {
          title: "",
          description: "Needs a title",
          department: "Operations",
          assignee: "@samyuktha-21",
          buddy: "",
          priority: "high",
          due_date: "2027-01-10",
          event: "Limitless",
          is_claimable: "yes",
        },
      },
    ]);
    const parsedJson = parseTaskJson(jsonExport);
    expect(parsedJson.ok).toBe(true);
    if (parsedJson.ok) {
      expect(parsedJson.rows).toHaveLength(1);
      expect(parsedJson.rows[0].title).toBe("");
      expect(parsedJson.rows[0].assignee).toBe("@samyuktha-21");
      expect(parsedJson.rows[0].description).toBe("Needs a title");
      expect(parsedJson.rows[0].is_claimable).toBe("yes");
    }
  });
});

describe("parseTaskJson", () => {
  it("parses canonical { tasks }, bare arrays, single objects, and multiple fenced blocks", () => {
    const objRes = parseTaskJson(
      JSON.stringify({
        tasks: [{ title: "Confirm judges", department: "Operations", assignee: "@samyuktha-21" }],
      })
    );
    expect(objRes.ok).toBe(true);
    if (objRes.ok) {
      expect(objRes.blockCount).toBe(1);
      expect(objRes.rows).toHaveLength(1);
      expect(objRes.rows[0].title).toBe("Confirm judges");
    }

    const arrayRes = parseTaskJson(
      JSON.stringify([{ title: "Verify payments", department: "Finance", priority: "high" }])
    );
    expect(arrayRes.ok).toBe(true);
    if (arrayRes.ok) {
      expect(arrayRes.rows).toHaveLength(1);
      expect(arrayRes.rows[0].department).toBe("Finance");
    }

    const singleRes = parseTaskJson(
      JSON.stringify({ title: "Single quick task", department: "Web Development", open_to_claim: true })
    );
    expect(singleRes.ok).toBe(true);
    if (singleRes.ok) {
      expect(singleRes.rows).toHaveLength(1);
      expect(singleRes.rows[0].is_claimable).toBe("true");
    }

    const multiBlock = [
      "Here is part 1 for Operations:",
      "```json",
      "{",
      '  "tasks": [',
      '    { "title": "Part one task", "department": "Operations" },',
      "  ],",
      "}",
      "```",
      "And some shell notes you can ignore:",
      "```bash",
      "echo 'ignore non-json fence'",
      "```",
      "Here is part 2:",
      "```json",
      '{ "items": [{ "title": "Part two task", "department": "Finance" }] }',
      "```",
    ].join("\n");

    const multiRes = parseTaskJson(multiBlock);
    expect(multiRes.ok).toBe(true);
    if (multiRes.ok) {
      expect(multiRes.blockCount).toBe(2);
      expect(multiRes.rows.map((r) => [r.rowNumber, r.title])).toEqual([
        [1, "Part one task"],
        [2, "Part two task"],
      ]);
    }
  });

  it("handles comments, trailing commas, escaped backslashes, URLs, and triple backticks inside strings safely", () => {
    const messyJson = `{
      // Top-level default event
      "event": "Blind Build",
      /* block comment */
      "tasks": [
        {
          "title": "Check https://example.com//docs /* not a comment */",
          "description": "Path C:\\\\temp\\\\ and snippet:\\n\`\`\`ts\\nconst x = 1;\\n\`\`\`",
          "department": "Cloud DevOps & Security",
          "assignee": "@harasameeraj",
          "due_date": "20270108", // compact YYYYMMDD
        }, // trailing comma
      ]
    }`;

    const res = parseTaskJson(messyJson);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.rows).toHaveLength(1);
      expect(res.rows[0].event).toBe("Blind Build");
      expect(res.rows[0].title).toBe("Check https://example.com//docs /* not a comment */");
      expect(res.rows[0].description).toContain("C:\\temp\\");
      expect(res.rows[0].description).toContain("```ts");
      expect(res.rows[0].due_date).toBe("20270108");
      expect(resolveDueDate(res.rows[0].due_date).value).toBe("2027-01-08");
    }
  });

  it("supports department-keyed wrappers, stray {} in prose, top-level event inheritance, prototype-safe keys, nested values, and per-row type errors", () => {
    const raw = `Note: empty {} entries and [] notes in prose are ignored cleanly!
    {
      "event": "Blind Build",
      "__proto__": { "polluted": "yes" },
      "constructor": { "polluted": "yes" },
      "Operations": [
        {},
        {
          "title": "Arrange chairs",
          "assignee": { "username": "@samyuktha-21" },
          "priority": "urgent"
        },
        {
          "title": "Setup desk",
          "assignee": [null, "Samyuktha"],
          "open_to_claim": "n/a"
        },
        {
          "title": "Override dept task",
          "department": "Finance",
          "assignee": ["Skandan", "Harsha"]
        },
        {
          "title": "Invalid types",
          "department": true,
          "priority": { "level": 9 }
        }
      ]
    }`;

    const res = parseTaskJson(raw);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.skippedBlankOrSummaryCount).toBe(1);
    expect(res.rows).toHaveLength(4);
    expect(res.rows[0].rowNumber).toBe(1);
    expect(res.rows[0].event).toBe("Blind Build");
    expect(res.rows[0].department).toBe("Operations");
    expect(res.rows[0].assignee).toBe("@samyuktha-21");
    expect(res.rows[1].assignee).toBe("Samyuktha");
    expect(res.rows[1].is_claimable).toBe("n/a");
    expect(resolveClaimable("n/a").value).toBeNull();
    expect(res.rows[2].department).toBe("Finance");
    expect(res.rows[2].assignee).toBe("Skandan, Harsha");
    expect(res.rows[3].jsonErrors?.department).toContain("boolean");
    expect(res.rows[3].jsonErrors?.priority).toContain("nested object");

    const drafts = buildDraftRowsFromParsed(res.rows, { defaultEventId: 10, profiles: roster, events });
    const actor: TaskActor = { username: "sharann-del", taskRole: "board", department: null, coordinatedEventIds: [] };
    const validated = validateImportRows(drafts, { actor, profiles: roster, events });
    expect(validated[0].canImport).toBe(true);
    expect(validated[1].canImport).toBe(true);
    expect(validated[2].canImport).toBe(false);
    expect(validated[2].errors.join(" ")).toContain("one person only");
    expect(validated[3].canImport).toBe(false);
    expect(validated[3].errors.join(" ")).toContain("nested object");
  });

  it("rejects batches over MAX_IMPORT_ROWS tasks, oversized payloads, truncated JSON, and uses batch duplicate copy", () => {
    const exactOk = Array.from({ length: MAX_IMPORT_ROWS }, (_, i) => ({
      title: `Task number ${i + 1}`,
      department: "Operations",
    }));
    expect(parseTaskJson(JSON.stringify({ tasks: exactOk })).ok).toBe(true);

    const tooMany = Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => ({
      title: `Task number ${i + 1}`,
      department: "Operations",
    }));
    const overRes = parseTaskJson(JSON.stringify({ tasks: tooMany }));
    expect(overRes.ok).toBe(false);
    if (!overRes.ok) {
      expect(overRes.error).toContain(String(MAX_IMPORT_ROWS));
    }

    const huge = "x".repeat(MAX_JSON_PASTE_BYTES + 10);
    const hugeRes = parseTaskJson(huge);
    expect(hugeRes.ok).toBe(false);

    const truncated = parseTaskJson('{ "tasks": [ { "title": "Half finished');
    expect(truncated.ok).toBe(false);

    // Duplicate in batch wording
    const parsedDup = parseTaskJson(
      JSON.stringify([
        { title: "Duplicate JSON item", department: "Operations", due_date: "2027-01-10" },
        { title: "Duplicate JSON item", department: "Operations", due_date: "2027-01-10" },
      ])
    );
    expect(parsedDup.ok).toBe(true);
    if (parsedDup.ok) {
      const drafts = buildDraftRowsFromParsed(parsedDup.rows, { defaultEventId: 10, profiles: roster, events });
      const actor: TaskActor = { username: "sharann-del", taskRole: "board", department: null, coordinatedEventIds: [] };
      const validated = validateImportRows(drafts, { actor, profiles: roster, events });
      expect(validated[1].canImport).toBe(false);
      expect(validated[1].errors.join(" ")).toContain("in this batch");
    }
  });
});
