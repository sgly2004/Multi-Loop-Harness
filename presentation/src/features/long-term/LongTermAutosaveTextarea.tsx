import { longTermInlineFieldClass } from "@/features/long-term/long-term-overview-styles";
import { useI18n } from "@/context/I18nContext";
import { cn } from "@/lib/utils";
import { useEffect, useRef, useState } from "react";

type LongTermAutosaveTextareaProps = {
  label: string;
  value: string;
  placeholder?: string;
  minRows?: number;
  disabled?: boolean;
  onSave: (next: string) => Promise<void>;
  className?: string;
};

export function LongTermAutosaveTextarea({
  label,
  value,
  placeholder,
  minRows = 4,
  disabled,
  onSave,
  className,
}: LongTermAutosaveTextareaProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(value);
  const baselineRef = useRef(value);
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");

  useEffect(() => {
    baselineRef.current = value;
    setDraft(value);
    setStatus("idle");
  }, [value]);

  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  useEffect(() => {
    if (disabled || draft === baselineRef.current) return undefined;
    setStatus("saving");
    const timer = window.setTimeout(() => {
      void onSaveRef
        .current(draft)
        .then(() => {
          baselineRef.current = draft;
          setStatus("saved");
          window.setTimeout(() => setStatus("idle"), 1500);
        })
        .catch(() => setStatus("error"));
    }, 650);
    return () => window.clearTimeout(timer);
  }, [draft, disabled]);

  return (
    <label className="block space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-muted-foreground">{label}</span>
        {status === "saving" ? (
          <span className="text-[10px] text-muted-foreground">{t("longTerm.autosave.saving")}</span>
        ) : null}
        {status === "saved" ? (
          <span className="text-[10px] text-muted-foreground">{t("longTerm.autosave.saved")}</span>
        ) : null}
        {status === "error" ? (
          <span className="text-[10px] text-destructive">{t("longTerm.autosave.error")}</span>
        ) : null}
      </div>
      <textarea
        value={draft}
        disabled={disabled}
        rows={minRows}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        className={cn(longTermInlineFieldClass, "min-h-[5.5rem] font-mono text-[13px]", className)}
      />
    </label>
  );
}
