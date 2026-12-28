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
  value?: string;
  defaultValue?: string;
  allowGeneral?: boolean;
  generalLabel?: string;
  placeholder?: string;
  compact?: boolean;
  minimal?: boolean;
  topAction?: { value: string; label: string };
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
  value: controlledValue,
  defaultValue = "",
  allowGeneral = true,
  generalLabel = "General / Club-wide (no event)",
  placeholder = "Search events by name…",
  compact = false,
  minimal = false,
  topAction,
  today = todayIst(),
  onValueChange,
}: Props) {
  const buttonId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [internalValue, setInternalValue] = useState(defaultValue);
  const value = controlledValue !== undefined ? controlledValue : internalValue;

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
    if (topAction && !query.trim()) items.push(topAction.value);
    if (allowGeneral && !query.trim()) items.push("");
    for (const g of EVENT_GROUPS) {
      for (const ev of grouped[g]) items.push(String(ev.id));
    }
    return items;
  }, [topAction, allowGeneral, query, grouped]);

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
    if (controlledValue === undefined) {
      setInternalValue(next);
    }
    setOpen(false);
    setQuery("");
    setRawIdx(0);
    onValueChange?.(next);
  }

  const selectedGroup = selectedEvent ? eventGroupFor(selectedEvent, today) : null;
  const triggerText =
    topAction && value === topAction.value
      ? topAction.label
      : selectedEvent
        ? `${selectedEvent.title}${selectedGroup && selectedGroup !== "open" ? ` (${EVENT_GROUP_LABEL[selectedGroup].toLowerCase().replace(/s$/, "")})` : ""}`
        : allowGeneral
          ? generalLabel
          : "Select an event…";

  return (
    <div ref={rootRef} className="relative w-full min-w-0" onKeyDown={handleMenuKeyDown}>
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
        title={triggerText}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => toggleMenu(0)}
        onKeyDown={handleTriggerKeyDown}
        className={`${label ? "mt-1" : ""} flex w-full min-w-0 items-center justify-between gap-2 text-left transition-colors ${
          minimal
            ? "h-8 border-b border-ink/25 bg-transparent px-1.5 text-xs hover:border-ink/60 focus:border-ink focus:bg-paper-raised focus:outline-none"
            : `${compact ? "h-9 px-2.5 text-xs" : "h-11 px-3 text-sm"} border-2 border-ink bg-paper`
        }`}
      >
        <span className={`min-w-0 flex-1 truncate ${selectedEvent ? "text-ink" : "text-ink/70"}`}>{triggerText}</span>
        <span aria-hidden="true" className="shrink-0 font-mono text-[0.65rem] text-ink/60">
          {open ? "▲" : "▼"}
        </span>
      </button>

      {open && (
        <div
          className={`absolute left-0 z-50 mt-1 border-2 border-ink bg-paper shadow-[4px_4px_0_0_var(--color-ink)] ${
            compact || minimal ? "w-[17rem] max-w-[calc(100vw-2rem)]" : "right-0"
          }`}
        >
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
            {topAction && !query.trim() && (() => {
              const idx = selectableIdxByValue.get(topAction.value) ?? -1;
              const isHighlighted = idx >= 0 && idx === activeIdx;
              const isSelected = value === topAction.value;
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  data-dropdown-active={isHighlighted ? "true" : undefined}
                  onMouseEnter={() => {
                    if (idx >= 0) setRawIdx(idx);
                  }}
                  onClick={() => pick(topAction.value)}
                  className={`flex w-full items-center justify-between border-b border-ink/15 px-3 py-2 text-left transition-colors ${
                    isSelected
                      ? isHighlighted
                        ? "bg-clay-deep text-paper"
                        : "bg-ink text-paper"
                      : isHighlighted
                        ? "bg-paper-raised ring-2 ring-inset ring-ink"
                        : "hover:bg-paper-raised"
                  }`}
                >
                  <span>{topAction.label}</span>
                </button>
              );
            })()}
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
