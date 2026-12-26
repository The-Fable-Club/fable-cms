"use client";

import { useId, useMemo, useRef, useState } from "react";
import { useDropdownKeyboard } from "@/components/use-dropdown-keyboard";
import { TASK_ROLE_LABEL, type TaskProfile } from "@/lib/tasks";

type Props = {
  name: string;
  label?: string;
  profiles: TaskProfile[];
  defaultValue?: string;
  emptyLabel?: string;
  placeholder?: string;
  disabled?: boolean;
  exclude?: readonly string[];
  /** Optional map of lowercase `github_username` -> small muted reason shown while greyed out & non-clickable. */
  disabledReasons?: ReadonlyMap<string, string>;
  resetOnPick?: boolean;
  onValueChange?: (username: string) => void;
};

/**
 * Accessible searchable dropdown listing CMS members from `task_profiles`.
 * Supports mouse, typing search, and ArrowDown / ArrowUp / Enter / Escape keyboard navigation.
 */
export function MemberSearchSelect({
  name,
  label,
  profiles,
  defaultValue = "",
  emptyLabel,
  placeholder = "Search by name, @username, or department…",
  disabled = false,
  exclude = [],
  disabledReasons,
  resetOnPick = false,
  onValueChange,
}: Props) {
  const inputId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [value, setValue] = useState(defaultValue.toLowerCase());

  const excludeSet = useMemo(() => new Set(exclude.map((x) => x.toLowerCase())), [exclude]);

  const sortedProfiles = useMemo(
    () =>
      [...profiles].sort((a, b) => {
        const na = a.display_name.trim() || a.github_username;
        const nb = b.display_name.trim() || b.github_username;
        return na.localeCompare(nb, undefined, { sensitivity: "base" }) || a.github_username.localeCompare(b.github_username);
      }),
    [profiles],
  );

  const available = useMemo(
    () => sortedProfiles.filter((p) => !excludeSet.has(p.github_username.toLowerCase())),
    [sortedProfiles, excludeSet],
  );

  const selectedProfile = useMemo(
    () => sortedProfiles.find((p) => p.github_username.toLowerCase() === value) ?? null,
    [sortedProfiles, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^@/, "");
    if (!q) return available;
    return available.filter((p) =>
      [p.display_name, p.github_username, p.department ?? "", p.task_role]
        .some((field) => field.toLowerCase().includes(q)),
    );
  }, [available, query]);

  const selectableValues = useMemo(() => {
    const items: string[] = [];
    if (emptyLabel !== undefined) items.push("");
    for (const p of filtered) {
      const u = p.github_username.toLowerCase();
      if (!disabledReasons?.has(u)) items.push(u);
    }
    return items;
  }, [emptyLabel, filtered, disabledReasons]);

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
    const clean = next.toLowerCase();
    if (clean && disabledReasons?.has(clean)) return;
    setValue(resetOnPick ? "" : clean);
    setOpen(false);
    setQuery("");
    setRawIdx(0);
    onValueChange?.(clean);
  }

  const buttonText = selectedProfile
    ? `${selectedProfile.display_name || `@${selectedProfile.github_username}`}${selectedProfile.department ? ` · ${selectedProfile.department}` : selectedProfile.task_role === "board" ? " · Board" : ""}`
    : value
      ? `@${value} (no longer in the list)`
      : emptyLabel ?? "Select a member…";

  return (
    <div ref={rootRef} className="relative" onKeyDown={handleMenuKeyDown}>
      {label && (
        <label htmlFor={inputId} className="block font-mono text-xs uppercase tracking-widest text-ink/60">
          {label}
        </label>
      )}
      <input type="hidden" name={name} value={value} />
      <button
        ref={triggerRef}
        id={inputId}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => toggleMenu(0)}
        onKeyDown={handleTriggerKeyDown}
        className="mt-1 flex h-11 w-full items-center justify-between gap-2 border-2 border-ink bg-paper px-3 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className={`truncate ${selectedProfile ? "text-ink" : "text-ink/60"}`}>{buttonText}</span>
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
              aria-label="Search members"
              className="h-9 w-full border-2 border-ink bg-paper px-2.5 text-sm outline-none focus:border-clay-deep"
            />
          </div>
          <ul role="listbox" className="max-h-60 overflow-y-auto divide-y divide-ink/15 text-sm">
            {emptyLabel !== undefined && (() => {
              const idx = selectableIdxByValue.get("") ?? -1;
              const isHighlighted = idx >= 0 && idx === activeIdx;
              return (
                <li role="option" aria-selected={value === ""}>
                  <button
                    type="button"
                    data-dropdown-active={isHighlighted ? "true" : undefined}
                    onMouseEnter={() => {
                      if (idx >= 0) setRawIdx(idx);
                    }}
                    onClick={() => pick("")}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left transition-colors ${
                      value === ""
                        ? isHighlighted
                          ? "bg-clay-deep text-paper"
                          : "bg-ink text-paper"
                        : isHighlighted
                          ? "bg-paper-raised ring-2 ring-inset ring-ink"
                          : "hover:bg-paper-raised"
                    }`}
                  >
                    <span>{emptyLabel}</span>
                  </button>
                </li>
              );
            })()}
            {filtered.map((p) => {
              const uname = p.github_username.toLowerCase();
              const blockedReason = disabledReasons?.get(uname) ?? null;
              const isSelected = value === uname;
              const navIdx = selectableIdxByValue.get(uname) ?? -1;
              const isHighlighted = !blockedReason && navIdx >= 0 && navIdx === activeIdx;

              return (
                <li key={p.github_username} role="option" aria-selected={isSelected} aria-disabled={blockedReason ? true : undefined}>
                  <button
                    type="button"
                    disabled={Boolean(blockedReason)}
                    data-dropdown-active={isHighlighted ? "true" : undefined}
                    onMouseEnter={() => {
                      if (navIdx >= 0) setRawIdx(navIdx);
                    }}
                    onClick={() => pick(p.github_username)}
                    className={`flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-left transition-colors ${
                      blockedReason
                        ? "cursor-not-allowed bg-paper-raised/70 text-ink/45"
                        : isSelected
                          ? isHighlighted
                            ? "bg-clay-deep text-paper"
                            : "bg-ink text-paper"
                          : isHighlighted
                            ? "bg-paper-raised ring-2 ring-inset ring-ink"
                            : "hover:bg-paper-raised"
                    }`}
                  >
                    <span className="min-w-0 font-medium">
                      {p.display_name || `@${p.github_username}`}
                      {p.display_name && (
                        <span
                          className={`ml-1.5 font-mono text-xs ${
                            blockedReason ? "text-ink/40" : isSelected ? "text-paper/70" : "text-ink/50"
                          }`}
                        >
                          @{p.github_username}
                        </span>
                      )}
                      {blockedReason && (
                        <span className="block text-[0.7rem] font-normal italic text-ink/60">
                          {blockedReason}
                        </span>
                      )}
                    </span>
                    <span
                      className={`font-mono text-[0.65rem] uppercase tracking-wider ${
                        blockedReason ? "text-ink/40" : isSelected ? "text-paper/80" : "text-ink/60"
                      }`}
                    >
                      {p.department ?? TASK_ROLE_LABEL[p.task_role]}
                    </span>
                  </button>
                </li>
              );
            })}
            {filtered.length === 0 && (
              <li className="px-3 py-3 text-xs text-ink/60">No members match &ldquo;{query}&rdquo;.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
