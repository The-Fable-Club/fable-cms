"use client";

import { useEffect, useState, type RefObject } from "react";

/**
 * Shared state and keyboard/focus behavior for custom searchable & checkbox dropdowns:
 * - Click outside & Escape close the popover (Escape returns focus to trigger)
 * - Auto-focuses optional search box when opened
 * - ArrowDown / ArrowUp cycle through enabled options (`count`) and scroll active option into view
 * - Enter activates the highlighted option without accidentally submitting outer forms
 */
export function useDropdownKeyboard({
  rootRef,
  triggerRef,
  searchRef,
  count,
  onSelectIndex,
  focusSearchOnOpen = true,
}: {
  rootRef: RefObject<HTMLDivElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  searchRef?: RefObject<HTMLInputElement | null>;
  count: number;
  onSelectIndex: (index: number) => void;
  focusSearchOnOpen?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [rawIdx, setRawIdx] = useState(0);

  const activeIdx = count > 0 ? Math.min(Math.max(rawIdx, 0), count - 1) : -1;

  useEffect(() => {
    if (!open) return;
    if (focusSearchOnOpen && searchRef) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
    function onDocMouseDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function onDocKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onDocKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onDocKeyDown);
    };
  }, [open, focusSearchOnOpen, rootRef, triggerRef, searchRef]);

  useEffect(() => {
    if (!open || activeIdx < 0) return;
    const el = rootRef.current?.querySelector<HTMLElement>('[data-dropdown-active="true"]');
    el?.scrollIntoView({ block: "nearest" });
  }, [open, activeIdx, rootRef]);

  function openMenu(initialIdx = 0) {
    setRawIdx(initialIdx);
    setOpen(true);
  }

  function toggleMenu(initialIdx = 0) {
    if (open) {
      setOpen(false);
    } else {
      openMenu(initialIdx);
    }
  }

  function handleTriggerKeyDown(e: React.KeyboardEvent) {
    if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      openMenu(e.key === "ArrowUp" && count > 0 ? count - 1 : 0);
    }
  }

  function handleMenuKeyDown(e: React.KeyboardEvent) {
    if (!open) return;
    if (e.key === "Enter") {
      const target = e.target as HTMLElement | null;
      if (target?.dataset.dropdownAction === "true") return;
      e.preventDefault();
      if (activeIdx >= 0 && activeIdx < count) {
        onSelectIndex(activeIdx);
      }
      return;
    }
    if (count === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setRawIdx((activeIdx + 1) % count);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setRawIdx((activeIdx - 1 + count) % count);
    }
  }

  return {
    open,
    setOpen,
    activeIdx,
    setRawIdx,
    toggleMenu,
    handleTriggerKeyDown,
    handleMenuKeyDown,
  };
}
