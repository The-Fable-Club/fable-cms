"use client";

import { useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useDropdownKeyboard } from "@/components/use-dropdown-keyboard";
import {
  countAdvancedTaskFilters,
  DEPARTMENTS,
  EVENT_GROUP_LABEL,
  EVENT_GROUPS,
  groupTaskEvents,
  hasAnyTaskFilter,
  TASK_PRIORITIES,
  TASK_PRIORITY_LABEL,
  TASK_STATUS_LABEL,
  TASK_STATUSES,
  type Department,
  type TaskEventSummary,
  type TaskFilters,
  type TaskProfile,
} from "@/lib/tasks";

type CheckOption = {
  value: string;
  label: string;
  meta?: string;
  searchText?: string;
};

type CheckSection = {
  heading?: string;
  options: CheckOption[];
};

function MultiCheckDropdown({
  name,
  label,
  sections,
  initialSelected,
  searchable = false,
  searchPlaceholder = "Search…",
  onApply,
}: {
  name: string;
  label: string;
  sections: CheckSection[];
  initialSelected: string[];
  searchable?: boolean;
  searchPlaceholder?: string;
  onApply: () => void;
}) {
  const buttonId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>(initialSelected);

  const selectedSet = useMemo(() => new Set(selected), [selected]);

  const filteredSections = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^@/, "");
    if (!q) return sections;
    return sections
      .map((sec) => ({
        ...sec,
        options: sec.options.filter((opt) =>
          [opt.label, opt.meta ?? "", opt.searchText ?? ""].some((s) => s.toLowerCase().includes(q)),
        ),
      }))
      .filter((sec) => sec.options.length > 0);
  }, [sections, query]);

  const flatOptions = useMemo(() => filteredSections.flatMap((s) => s.options), [filteredSections]);

  const optionIdxByValue = useMemo(() => {
    const map = new Map<string, number>();
    flatOptions.forEach((opt, idx) => map.set(opt.value, idx));
    return map;
  }, [flatOptions]);

  function toggle(value: string) {
    setSelected((prev) => (prev.includes(value) ? prev.filter((x) => x !== value) : [...prev, value]));
  }

  const { open, setOpen, activeIdx, setRawIdx, toggleMenu, handleTriggerKeyDown, handleMenuKeyDown } =
    useDropdownKeyboard({
      rootRef,
      triggerRef,
      searchRef,
      count: flatOptions.length,
      focusSearchOnOpen: searchable,
      onSelectIndex: (idx) => {
        const opt = flatOptions[idx];
        if (opt) toggle(opt.value);
      },
    });

  return (
    <div ref={rootRef} className="relative" onKeyDown={handleMenuKeyDown}>
      <span className="block font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">{label}</span>
      {selected.map((v) => (
        <input key={v} type="hidden" name={name} value={v} />
      ))}
      <button
        ref={triggerRef}
        id={buttonId}
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        onClick={() => toggleMenu(0)}
        onKeyDown={handleTriggerKeyDown}
        className={`mt-1 flex h-9 min-w-36 items-center justify-between gap-2 border-2 px-2.5 text-left text-xs transition-colors ${
          selected.length > 0 ? "border-ink bg-ink text-paper" : "border-ink bg-paper text-ink hover:bg-paper-raised"
        }`}
      >
        <span className="truncate font-medium">
          {selected.length > 0 ? `${label} (${selected.length})` : `All ${label.toLowerCase()}`}
        </span>
        <span aria-hidden="true" className="font-mono text-[0.65rem] opacity-75">
          {open ? "▲" : "▼"}
        </span>
      </button>

      {open && (
        <div
          tabIndex={searchable ? undefined : -1}
          className="absolute left-0 z-30 mt-1 w-72 border-2 border-ink bg-paper shadow-[4px_4px_0_0_var(--color-ink)] outline-none"
        >
          {searchable && (
            <div className="border-b-2 border-ink p-2">
              <input
                ref={searchRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setRawIdx(0);
                }}
                placeholder={searchPlaceholder}
                aria-label={`Search ${label}`}
                className="h-8 w-full border-2 border-ink bg-paper px-2 text-xs outline-none focus:border-clay-deep"
              />
            </div>
          )}

          <div role="listbox" aria-multiselectable="true" className="max-h-64 overflow-y-auto text-xs">
            {filteredSections.length === 0 ? (
              <p className="px-3 py-3 text-ink/60">No matching options.</p>
            ) : (
              filteredSections.map((sec, idx) => (
                <div key={sec.heading ?? idx}>
                  {sec.heading && (
                    <div className="sticky top-0 border-y border-ink/20 bg-paper-raised px-2.5 py-1 font-mono text-[0.62rem] uppercase tracking-widest text-ink/70">
                      {sec.heading}
                    </div>
                  )}
                  <div className="divide-y divide-ink/10">
                    {sec.options.map((opt) => {
                      const checked = selectedSet.has(opt.value);
                      const navIdx = optionIdxByValue.get(opt.value) ?? -1;
                      const isHighlighted = navIdx >= 0 && navIdx === activeIdx;
                      return (
                        <label
                          key={opt.value}
                          data-dropdown-active={isHighlighted ? "true" : undefined}
                          onMouseEnter={() => {
                            if (navIdx >= 0) setRawIdx(navIdx);
                          }}
                          className={`flex cursor-pointer items-center gap-2 px-2.5 py-2 transition-colors ${
                            isHighlighted ? "bg-paper-raised ring-2 ring-inset ring-ink" : "hover:bg-paper-raised"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggle(opt.value)}
                            className="size-4 shrink-0 accent-[var(--color-clay-deep)]"
                          />
                          <span className="min-w-0 flex-1 truncate text-ink">{opt.label}</span>
                          {opt.meta && (
                            <span className="shrink-0 font-mono text-[0.62rem] uppercase tracking-wider text-ink/50">
                              {opt.meta}
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="flex items-center justify-between border-t-2 border-ink bg-paper-raised px-2.5 py-1.5 text-xs">
            <button
              type="button"
              data-dropdown-action="true"
              disabled={selected.length === 0}
              onClick={() => setSelected([])}
              className="underline underline-offset-4 disabled:no-underline disabled:opacity-40"
            >
              Clear
            </button>
            <button
              type="button"
              data-dropdown-action="true"
              onClick={() => {
                setOpen(false);
                onApply();
              }}
              className="bg-ink px-2.5 py-1 font-medium text-paper hover:bg-clay-deep"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function TasksFilterBar({
  filters,
  profiles,
  events,
  today,
  actorDepartment,
}: {
  filters: TaskFilters;
  profiles: TaskProfile[];
  events: TaskEventSummary[];
  today: string;
  actorDepartment: Department | null;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const advCount = countAdvancedTaskFilters(filters);
  const hasActive = hasAnyTaskFilter(filters);
  const [advancedOpen, setAdvancedOpen] = useState(advCount > 0);
  const [overdue, setOverdue] = useState(filters.overdue);

  const showDeptFilter = filters.tab !== "dept";
  const deptProfiles = useMemo(
    () =>
      filters.tab === "dept" && actorDepartment
        ? profiles.filter((p) => p.department === actorDepartment)
        : profiles,
    [filters.tab, actorDepartment, profiles],
  );

  const deptSections: CheckSection[] = useMemo(
    () => [
      {
        options: [
          { value: "club", label: "Club-wide" },
          ...DEPARTMENTS.map((d) => ({ value: d, label: d })),
        ],
      },
    ],
    [],
  );

  const eventSections: CheckSection[] = useMemo(() => {
    const grouped = groupTaskEvents(events, today);
    const out: CheckSection[] = [
      { options: [{ value: "none", label: "General (no event)" }] },
    ];
    for (const g of EVENT_GROUPS) {
      if (grouped[g].length > 0) {
        out.push({
          heading: `${EVENT_GROUP_LABEL[g]} (${grouped[g].length})`,
          options: grouped[g].map((ev) => ({
            value: String(ev.id),
            label: ev.title,
            meta: ev.start_date ?? undefined,
            searchText: ev.slug,
          })),
        });
      }
    }
    return out;
  }, [events, today]);

  const prioritySections: CheckSection[] = useMemo(
    () => [{ options: TASK_PRIORITIES.map((p) => ({ value: p, label: TASK_PRIORITY_LABEL[p] })) }],
    [],
  );

  const statusSections: CheckSection[] = useMemo(
    () => [{ options: TASK_STATUSES.map((s) => ({ value: s, label: TASK_STATUS_LABEL[s] })) }],
    [],
  );

  const personSections: CheckSection[] = useMemo(
    () => [
      {
        options: deptProfiles.map((p) => ({
          value: p.github_username,
          label: p.display_name || `@${p.github_username}`,
          meta: p.department ?? `@${p.github_username}`,
          searchText: `${p.github_username} ${p.display_name} ${p.department ?? ""}`,
        })),
      },
    ],
    [deptProfiles],
  );

  function submitForm() {
    requestAnimationFrame(() => formRef.current?.requestSubmit());
  }

  return (
    <form
      ref={formRef}
      method="get"
      action="/tasks"
      className="space-y-3 border-2 border-ink/30 bg-paper-raised p-3"
    >
      <input type="hidden" name="tab" value={filters.tab} />

      <div className="flex flex-wrap items-end gap-2">
        <label className="block min-w-44 flex-1">
          <span className="font-mono text-[0.65rem] uppercase tracking-wider text-ink/60">Search</span>
          <input
            type="search"
            name="q"
            defaultValue={filters.q}
            placeholder="Title, notes, person…"
            className="mt-1 h-9 w-full border-2 border-ink bg-paper px-2.5 text-sm"
          />
        </label>

        {showDeptFilter && (
          <MultiCheckDropdown
            name="dept"
            label="Department"
            sections={deptSections}
            initialSelected={filters.depts}
            onApply={submitForm}
          />
        )}

        <MultiCheckDropdown
          name="event"
          label="Event"
          sections={eventSections}
          initialSelected={filters.events.map(String)}
          searchable
          searchPlaceholder="Search events…"
          onApply={submitForm}
        />

        <button
          type="button"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((o) => !o)}
          className={`inline-flex h-9 items-center gap-1.5 border-2 px-3 text-xs font-medium transition-colors ${
            advancedOpen || advCount > 0
              ? "border-ink bg-paper text-ink"
              : "border-ink/50 bg-paper text-ink/80 hover:border-ink"
          }`}
        >
          <span>{advancedOpen ? "Hide advanced filters" : "Advanced filters"}</span>
          {advCount > 0 && (
            <span className="bg-ink px-1.5 py-0.5 font-mono text-[0.6rem] tabular-nums text-paper">
              {advCount}
            </span>
          )}
        </button>

        <button type="submit" className="h-9 bg-ink px-4 text-xs font-medium text-paper hover:bg-clay-deep">
          Filter
        </button>

        {hasActive && (
          <Link
            href={`/tasks?tab=${filters.tab}`}
            className="inline-flex h-9 items-center px-2 text-xs underline underline-offset-4 hover:text-clay-deep"
          >
            Reset
          </Link>
        )}
      </div>

      {/* Kept in DOM even when collapsed (`hidden`) so hidden selections persist if the user hits Filter. */}
      <div hidden={!advancedOpen} className="flex flex-wrap items-end gap-2 border-t border-ink/20 pt-3">
        <MultiCheckDropdown
          name="priority"
          label="Priority"
          sections={prioritySections}
          initialSelected={filters.priorities}
          onApply={submitForm}
        />

        <MultiCheckDropdown
          name="status"
          label="Status"
          sections={statusSections}
          initialSelected={filters.statuses}
          onApply={submitForm}
        />

        <MultiCheckDropdown
          name="person"
          label="Person"
          sections={personSections}
          initialSelected={filters.persons}
          searchable
          searchPlaceholder={
            filters.tab === "dept" && actorDepartment
              ? `Search ${actorDepartment}…`
              : "Search by name, @handle, dept…"
          }
          onApply={submitForm}
        />

        <label className="flex h-9 cursor-pointer items-center gap-1.5 border-2 border-ink bg-paper px-2.5 text-xs">
          <input
            type="checkbox"
            name="overdue"
            value="1"
            checked={overdue}
            onChange={(e) => setOverdue(e.target.checked)}
            className="size-4 accent-[var(--color-clay-deep)]"
          />
          <span>Overdue</span>
        </label>
      </div>
    </form>
  );
}
