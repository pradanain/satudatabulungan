"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, AlertTriangle, AlertCircle, Info, X } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export type ToastType = "success" | "error" | "info" | "warning";

export interface ToastNotificationProps {
  message: string | null;
  type: ToastType;
  onClose: () => void;
  duration?: number;
}

const TOAST_STYLES: Record<
  ToastType,
  { bg: string; icon: React.ReactNode; title: string }
> = {
  success: {
    bg: "bg-emerald-50/95 border-emerald-200/70 text-emerald-900 shadow-emerald-100/50",
    icon: <CheckCircle2 className="size-5 text-emerald-600 shrink-0" />,
    title: "Sukses",
  },
  error: {
    bg: "bg-rose-50/95 border-rose-200/70 text-rose-950 shadow-rose-100/50",
    icon: <AlertCircle className="size-5 text-rose-600 shrink-0" />,
    title: "Gagal",
  },
  warning: {
    bg: "bg-amber-50/95 border-amber-200/80 text-amber-950 shadow-amber-100/50",
    icon: <AlertTriangle className="size-5 text-amber-600 shrink-0" />,
    title: "Peringatan",
  },
  info: {
    bg: "bg-blue-50/95 border-blue-200/70 text-blue-950 shadow-blue-100/50",
    icon: <Info className="size-5 text-blue-600 shrink-0" />,
    title: "Informasi",
  },
};

function ToastCard({
  message,
  type,
  onClose,
}: {
  message: string;
  type: ToastType;
  onClose: () => void;
}) {
  const styles = TOAST_STYLES[type];

  return (
    <div
      role={type === "error" ? "alert" : "status"}
      aria-live={type === "error" ? "assertive" : "polite"}
      className={cn(
        "flex items-start gap-3.5 p-4 rounded-[20px] border backdrop-blur-md shadow-xl pointer-events-auto transition-all duration-300 ease-out",
        styles.bg,
      )}
    >
      <div className="mt-0.5 shrink-0">{styles.icon}</div>
      <div className="flex-1 flex flex-col gap-0.5 pr-2">
        <span className="text-xs font-black uppercase tracking-wider text-slate-800 opacity-90">
          {styles.title}
        </span>
        <span className="text-xs font-semibold leading-relaxed text-slate-700">
          {message}
        </span>
      </div>
      <button
        type="button"
        onClick={onClose}
        className="text-slate-400 hover:text-slate-600 transition-colors p-1 rounded-lg hover:bg-black/5 shrink-0"
        aria-label="Tutup"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

export function ToastNotification({
  message,
  type,
  onClose,
  duration = 5000,
}: ToastNotificationProps) {
  useEffect(() => {
    if (!message) {
      return;
    }

    const timer = window.setTimeout(onClose, duration);
    return () => window.clearTimeout(timer);
  }, [message, duration, onClose]);

  if (!message) return null;

  return (
    <div
      className={cn(
        "fixed top-6 inset-x-4 sm:left-auto sm:right-6 z-[80] sm:max-w-sm sm:w-full",
      )}
    >
      <ToastCard message={message} type={type} onClose={onClose} />
    </div>
  );
}

// ─── Global Toast Provider & Hook ─────────────────────────────────────────────

interface ToastItem {
  id: number;
  message: string;
  type: ToastType;
}

interface ToastContextValue {
  showToast: (message: string, type?: ToastType, duration?: number) => void;
  toast: {
    success: (message: string, duration?: number) => void;
    error: (message: string, duration?: number) => void;
    info: (message: string, duration?: number) => void;
    warning: (message: string, duration?: number) => void;
  };
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<number, number>>(new Map());

  const dismiss = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, type: ToastType = "info", duration = 4500) => {
      const id = nextIdRef.current++;
      setItems((prev) => [...prev.slice(-3), { id, message, type }]);

      const timer = window.setTimeout(() => {
        dismiss(id);
      }, duration);
      timersRef.current.set(id, timer);
    },
    [dismiss],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      showToast,
      toast: {
        success: (message, duration) => showToast(message, "success", duration),
        error: (message, duration) => showToast(message, "error", duration),
        info: (message, duration) => showToast(message, "info", duration),
        warning: (message, duration) => showToast(message, "warning", duration),
      },
    }),
    [showToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {items.length > 0 && (
        <div
          aria-label="Notifikasi"
          className="fixed top-6 inset-x-4 sm:left-auto sm:right-6 z-[80] flex flex-col gap-2.5 sm:max-w-sm sm:w-full pointer-events-none"
        >
          {items.map((item) => (
            <ToastCard
              key={item.id}
              message={item.message}
              type={item.type}
              onClose={() => dismiss(item.id)}
            />
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
}
