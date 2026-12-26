"use client";

import { useId, useMemo, useRef, useState } from "react";
import { useDropdownKeyboard } from "@/components/use-dropdown-keyboard";
import {
  EVENT_GROUP_LABEL,
  EVENT_GROUPS,
  eventGroupFor,
  groupTaskEvents,
  todayIst,
  type TaskEventSummary,
} from "@/lib/tasks";

type Props = {
  name: string;
  label?: string;
  events: TaskEventSummary[];
  defaultValue?: string;
  allowGeneral?: boolean;
  generalLabel?: string;
  placeholder?: string;
  today?: string;
  onValueChange?: (eventId: string) => void;
};

/**
 * Searchable single-select dropdown for Events, grouped by Open / Drafts / Completed.
 * Supports ArrowDown / ArrowUp / Enter / Escape keyboard navigation.
 */
export function EventSearchSelect({
  name,
  label,
  events,
  defaultValue = "",
  allowGeneral = true,
  generalLabel = "General / Club-wide (no event)",
  placeholder = "Search events by name…",
  today = todayIst(),
  onValueChange,
}: Props) {
  const buttonId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [value, setValue] = useState(defaultValue);

  const selectedEvent = useMemo(
    () => (value ? events.find((e) => String(e.id) === value) ?? null : null),
    [events, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return events;
    return events.filter(
      (ev) => ev.title.toLowerCase().includes(q) || ev.slug.toLowerCase().includes(q),
    );
  }, [events, query]);

  const grouped = useMemo(() => groupTaskEvents(filtered, today), [filtered, today]);

  const selectableValues = useMemo(() => {
    const items: string[] = [];
    if (allowGeneral && !query.trim()) items.push("");
    for (const g of EVENT_GROUPS) {
      for (const ev of grouped[g]) items.push(String(ev.id));
    }
    return items;
  }, [allowGeneral, query, grouped]);

  const selectableIdxByValue = useMemo(() => {
    const map = new Map<string, number>();
    selectableValues.forEach((v, idx) => map.set(v, idx));
    return map;
  }, [selectableValues]);

  const { open, setOpen, activeIdx, setRawIdx, toggleMenu, handleTriggerKeyDown, handleMenuKeyDown } =
    useDropdownKeyboard({
      rootRef,
      triggerRef,
      searchRef,
      count: selectableValues.length,
      onSelectIndex: (idx) => {
        const chosen = selectableValues[idx];
        if (chosen !== undefined) pick(chosen);
      },
    });

  function pick(next: string) {
    setValue(next);
    setOpen(false);
    setQuery("");
    setRawIdx(0);
    onValueChange?.(next);
  }

  const selectedGroup = selectedEvent ? eventGroupFor(selectedEvent, today) : null;
  const triggerText = selectedEvent
    ? `${selectedEvent.title}${selectedGroup && selectedGroup !== "open" ? ` (${EVENT_GROUP_LABEL[selectedGroup].toLowerCase().replace(/s$/, "")})` : ""}`
    : allowGeneral
      ? generalLabel
      : "Select an event…";

  return (
    <div ref={rootRef} className="relative" onKeyDown={handleMenuKeyDown}>
      {label && (
        <label htmlFor={buttonId} className="block font-mono text-xs uppercase tracking-widest text-ink/60">
          {label}
        </label>
      )}
      <input type="hidden" name={name} value={value} />
      <button
        ref={triggerRef}
        id={buttonId}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => toggleMenu(0)}
        onKeyDown={handleTriggerKeyDown}
        className="mt-1 flex h-11 w-full items-center justify-between gap-2 border-2 border-ink bg-paper px-3 text-left text-sm"
      >
        <span className={`truncate ${selectedEvent ? "text-ink" : "text-ink/75"}`}>{triggerText}</span>
        <span aria-hidden="true" className="font-mono text-xs text-ink/60">
          {open ? "▲" : "▼"}
        </span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 border-2 border-ink bg-paper shadow-[4px_4px_0_0_var(--color-ink)]">
          <div className="border-b-2 border-ink p-2">
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setRawIdx(0);
              }}
              placeholder={placeholder}
              aria-label="Search events"
              className="h-9 w-full border-2 border-ink bg-paper px-2.5 text-sm outline-none focus:border-clay-deep"
            />
          </div>
          <div role="listbox" className="max-h-64 overflow-y-auto text-sm">
            {allowGeneral && !query.trim() && (() => {
              const idx = selectableIdxByValue.get("") ?? -1;
              const isHighlighted = idx >= 0 && idx === activeIdx;
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected={value === ""}
                  data-dropdown-active={isHighlighted ? "true" : undefined}
                  onMouseEnter={() => {
                    if (idx >= 0) setRawIdx(idx);
                  }}
                  onClick={() => pick("")}
                  className={`flex w-full items-center justify-between border-b border-ink/15 px-3 py-2 text-left transition-colors ${
                    value === ""
                      ? isHighlighted
                        ? "bg-clay-deep text-paper"
                        : "bg-ink text-paper"
                      : isHighlighted
                        ? "bg-paper-raised ring-2 ring-inset ring-ink"
                        : "hover:bg-paper-raised"
                  }`}
                >
                  <span>{generalLabel}</span>
                </button>
              );
            })()}

            {EVENT_GROUPS.map((groupKey) => {
              const list = grouped[groupKey];
              if (list.length === 0) return null;
              return (
                <div key={groupKey}>
                  <div className="sticky top-0 border-y border-ink/20 bg-paper-raised px-3 py-1 font-mono text-[0.65rem] uppercase tracking-widest text-ink/70">
                    {EVENT_GROUP_LABEL[groupKey]} ({list.length})
                  </div>
                  <ul className="divide-y divide-ink/10">
                    {list.map((ev) => {
                      const strId = String(ev.id);
                      const isSelected = value === strId;
                      const navIdx = selectableIdxByValue.get(strId) ?? -1;
                      const isHighlighted = navIdx >= 0 && navIdx === activeIdx;
                      return (
                        <li key={ev.id} role="option" aria-selected={isSelected}>
                          <button
                            type="button"
                            data-dropdown-active={isHighlighted ? "true" : undefined}
                            onMouseEnter={() => {
                              if (navIdx >= 0) setRawIdx(navIdx);
                            }}
                            onClick={() => pick(strId)}
                            className={`flex w-full items-baseline justify-between gap-2 px-3 py-2 text-left transition-colors ${
                              isSelected
                                ? isHighlighted
                                  ? "bg-clay-deep text-paper"
                                  : "bg-ink text-paper"
                                : isHighlighted
                                  ? "bg-paper-raised ring-2 ring-inset ring-ink"
                                  : "hover:bg-paper-raised"
                            }`}
                          >
                            <span className="truncate font-medium">{ev.title}</span>
                            {ev.start_date && (
                              <span
                                className={`shrink-0 font-mono text-[0.65rem] tabular-nums ${
                                  isSelected ? "text-paper/75" : "text-ink/50"
                                }`}
                              >
                                {ev.start_date}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}

            {filtered.length === 0 && (
              <p className="px-3 py-3 text-xs text-ink/60">No events match &ldquo;{query}&rdquo;.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
