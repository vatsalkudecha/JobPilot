"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { CheckCircle2, Info, AlertTriangle, XCircle, X } from "lucide-react";

type ToastVariant = "default" | "success" | "info" | "warning" | "error";

interface Toast {
  id: number;
  title: string;
  description?: string;
  variant: ToastVariant;
}

const ToastContext = React.createContext<{
  toast: (t: Omit<Toast, "id">) => void;
}>({ toast: () => {} });

export const useToast = () => React.useContext(ToastContext);

const iconFor = (v: ToastVariant) => {
  switch (v) {
    case "success":
      return <CheckCircle2 className="h-4 w-4 text-emerald-500" />;
    case "error":
      return <XCircle className="h-4 w-4 text-red-500" />;
    case "warning":
      return <AlertTriangle className="h-4 w-4 text-amber-500" />;
    case "info":
      return <Info className="h-4 w-4 text-sky-500" />;
    default:
      return <Info className="h-4 w-4" />;
  }
};

let counter = 0;

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = React.useState<Toast[]>([]);

  const toast = React.useCallback((t: Omit<Toast, "id">) => {
    const id = ++counter;
    setToasts((prev) => [...prev, { ...t, id }]);
    setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== id)), 4200);
  }, []);

  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-100 flex flex-col gap-2 w-80">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn(
              "pointer-events-auto flex items-start gap-2 rounded-lg border bg-card p-3 shadow-lg"
            )}
          >
            <div className="mt-0.5">{iconFor(t.variant)}</div>
            <div className="flex-1">
              <div className="text-sm font-medium">{t.title}</div>
              {t.description && (
                <div className="text-xs text-muted-foreground">{t.description}</div>
              )}
            </div>
            <button
              onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
