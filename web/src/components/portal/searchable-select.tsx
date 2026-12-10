"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";

type SearchableSelectProps = {
  id?: string;
  options: { value: string; label?: string; count?: number }[];
  value: string;
  name?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyMessage?: string;
  required?: boolean;
  className?: string;
  showSearch?: boolean;
};

export function SearchableSelect({
  id,
  options,
  value,
  name,
  onChange,
  placeholder,
  searchPlaceholder = "Cari...",
  emptyMessage = "Tidak ada hasil ditemukan.",
  required = false,
  className,
  showSearch = true,
}: SearchableSelectProps) {
  const generatedId = useId();
  const triggerId = id ?? `searchable-select-${generatedId}`;
  const listboxId = `${triggerId}-listbox`;
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  const displayValue =
    options.find((opt) => opt.value === value)?.label ||
    options.find((opt) => opt.value === value)?.value ||
    value ||
    "Semua";

  const filteredOptions = options.filter((option) =>
    (option.label || option.value).toLowerCase().includes(search.toLowerCase()),
  );

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      document.addEventListener("keydown", handleKeyDown);
    }
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const handleSelect = (optionValue: string) => {
    if (onChange) onChange(optionValue);
    setIsOpen(false);
    setSearch("");
    triggerRef.current?.focus();
  };

  return (
    <div className={cn("relative w-full min-w-0", className)} ref={containerRef}>
      <button
        ref={triggerRef}
        id={triggerId}
        type="button"
        role="combobox"
        aria-expanded={isOpen}
        aria-haspopup="listbox"
        aria-controls={listboxId}
        aria-label={placeholder}
        onClick={() => setIsOpen(!isOpen)}
        className={cn(
          "flex h-11 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-2xl border border-[#d1d9e6] bg-white px-4 text-left text-sm font-medium shadow-sm transition-all hover:bg-slate-50",
          isOpen && "border-(--color-primary) ring-4 ring-(--color-primary)/5",
          !value && "text-(--color-muted)",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{displayValue}</span>
        <ChevronDown
          className={cn("size-4 shrink-0 text-(--color-muted) transition-transform duration-200", isOpen && "rotate-180")}
        />
      </button>

      {isOpen && (
        <div className="absolute left-0 right-0 z-[1000] mt-2 overflow-hidden rounded-2xl border border-[#d1d9e6] bg-white shadow-2xl animate-in fade-in zoom-in-95 duration-200">
          {showSearch && (
            <div className="flex items-center border-b border-slate-100 bg-slate-50/50 px-4 py-3">
              <Search className="mr-3 size-4 text-(--color-muted)" aria-hidden="true" />
              <input
                autoFocus
                type="search"
                aria-label={searchPlaceholder}
                className="w-full bg-transparent text-sm font-medium outline-none placeholder:text-(--color-muted)"
                placeholder={searchPlaceholder}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  aria-label="Hapus kata kunci pencarian"
                  className="rounded-md p-1 text-(--color-muted) hover:text-(--color-text)"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
          )}

          <div
            id={listboxId}
            role="listbox"
            aria-label={placeholder || "Pilihan filter"}
            className="max-h-[320px] overflow-y-auto p-1.5 custom-scrollbar"
          >
            <button
              type="button"
              role="option"
              aria-selected={!value}
              onClick={() => handleSelect("")}
              className={cn(
                "flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm transition-all hover:bg-(--color-surface-soft) hover:text-(--color-primary)",
                !value ? "bg-(--color-surface-soft) font-bold text-(--color-primary)" : "text-[#5f5957]",
              )}
            >
              <span>Semua</span>
              {!value && <Check className="size-4 shrink-0" />}
            </button>

            {filteredOptions.length > 0 ? (
              filteredOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={value === option.value}
                  onClick={() => handleSelect(option.value)}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm transition-all hover:bg-(--color-surface-soft) hover:text-(--color-primary)",
                    value === option.value
                      ? "bg-(--color-surface-soft) font-bold text-(--color-primary)"
                      : "text-[#5f5957]",
                  )}
                >
                  <div className="flex flex-1 items-center justify-between gap-3 overflow-hidden">
                    <span className="truncate">{option.label || option.value}</span>
                    {option.count !== undefined && (
                      <span
                        className={cn(
                          "inline-flex items-center justify-center rounded-full px-2 py-0.5 text-[10px] font-bold",
                          value === option.value
                            ? "bg-(--color-primary)/10 text-(--color-primary)"
                            : "bg-slate-100 text-slate-500",
                        )}
                      >
                        {option.count}
                      </span>
                    )}
                  </div>
                  {value === option.value && <Check className="size-4 shrink-0 ml-2" />}
                </button>
              ))
            ) : search ? (
              <div className="px-3 py-10 text-center text-sm text-(--color-muted)">
                {emptyMessage}
              </div>
            ) : null}
          </div>
        </div>
      )}

      {/* Hidden input for form submission */}
      <input type="hidden" name={name} value={value || ""} required={required} />
    </div>
  );
}
