"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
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
  resetOnPick?: boolean;
  onValueChange?: (username: string) => void;
};

/**
 * Accessible searchable dropdown listing CMS members from `task_profiles`.
 * Posts the selected lowercase `github_username` (or "") via a hidden input.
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
  resetOnPick = false,
  onValueChange,
}: Props) {
  const inputId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [value, setValue] = useState(defaultValue.toLowerCase());

  const excludeSet = useMemo(() => new Set(exclude.map((x) => x.toLowerCase())), [exclude]);

  const available = useMemo(
    () => profiles.filter((p) => !excludeSet.has(p.github_username.toLowerCase())),
    [profiles, excludeSet],
  );

  // If the current value disappears from selectable profiles (e.g. lead switched event), reset cleanly.
  const selectedProfile = useMemo(
    () => profiles.find((p) => p.github_username.toLowerCase() === value) ?? null,
    [profiles, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^@/, "");
    if (!q) return available;
    return available.filter((p) =>
      [p.display_name, p.github_username, p.department ?? "", p.task_role]
        .some((field) => field.toLowerCase().includes(q)),
    );
  }, [available, query]);

  useEffect(() => {
    if (open) {
      // Focus search box when dropdown opens
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function pick(next: string) {
    const clean = next.toLowerCase();
    setValue(resetOnPick ? "" : clean);
    setOpen(false);
    setQuery("");
    onValueChange?.(clean);
  }

  const buttonText = selectedProfile
    ? `${selectedProfile.display_name || `@${selectedProfile.github_username}`}${selectedProfile.department ? ` · ${selectedProfile.department}` : selectedProfile.task_role === "board" ? " · Board" : ""}`
    : emptyLabel ?? "Select a member…";

  return (
    <div ref={rootRef} className="relative">
      {label && (
        <label htmlFor={inputId} className="block font-mono text-xs uppercase tracking-widest text-ink/60">
          {label}
        </label>
      )}
      <input type="hidden" name={name} value={value} />
      <button
        id={inputId}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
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
              onChange={(e) => setQuery(e.target.value)}
              placeholder={placeholder}
              aria-label="Search members"
              className="h-9 w-full border-2 border-ink bg-paper px-2.5 text-sm outline-none focus:border-clay-deep"
            />
          </div>
          <ul role="listbox" className="max-h-60 overflow-y-auto divide-y divide-ink/15 text-sm">
            {emptyLabel !== undefined && (
              <li role="option" aria-selected={value === ""}>
                <button
                  type="button"
                  onClick={() => pick("")}
                  className={`flex w-full items-center justify-between px-3 py-2 text-left hover:bg-paper-raised ${value === "" ? "bg-ink text-paper hover:bg-ink" : ""}`}
                >
                  <span>{emptyLabel}</span>
                </button>
              </li>
            )}
            {filtered.map((p) => {
              const isSelected = value === p.github_username.toLowerCase();
              return (
                <li key={p.github_username} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onClick={() => pick(p.github_username)}
                    className={`flex w-full flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2 text-left transition-colors hover:bg-paper-raised ${isSelected ? "bg-ink text-paper hover:bg-ink" : ""}`}
                  >
                    <span className="min-w-0 font-medium">
                      {p.display_name || `@${p.github_username}`}
                      {p.display_name && (
                        <span className={`ml-1.5 font-mono text-xs ${isSelected ? "text-paper/70" : "text-ink/50"}`}>
                          @{p.github_username}
                        </span>
                      )}
                    </span>
                    <span className={`font-mono text-[0.65rem] uppercase tracking-wider ${isSelected ? "text-paper/80" : "text-ink/60"}`}>
                      {p.department ?? TASK_ROLE_LABEL[p.task_role]}
                    </span>
                  </button>
                </li>
              );
            })}
            {filtered.length === 0 && (
              <li className="px-3 py-3 text-xs text-ink/60">No matching members found.</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
