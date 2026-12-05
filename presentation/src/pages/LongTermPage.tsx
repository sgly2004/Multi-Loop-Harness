import { fetchBoard } from "@/adapters/longterm-board";
import { LongTermContextSidebar } from "@/components/LongTermContextSidebar";
import { LongTermDetailPane } from "@/features/long-term/LongTermDetailPane";
import { DialogProvider } from "@/context/DialogContext";
import { ToastProvider } from "@/context/ToastContext";
import { useNavigate, useParams, useSearchParams } from "@/lib/router";
import { AppShell } from "@/shell/AppShell";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useI18n } from "@/context/I18nContext";

export function LongTermPage() {
  const params = useParams<{ longTermId?: string; "*"?: string }>();
  const longTermId = params.longTermId ?? params["*"]?.split("/").filter(Boolean)[0];
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { locale } = useI18n();
  const zh = locale === "zh-CN" || locale.startsWith("zh");

  useEffect(() => {
    let stop = false;
    const refresh = async () => {
      try {
        const board = await fetchBoard(longTermId ?? null);
        if (stop) return;
        await queryClient.invalidateQueries({ queryKey: ["long-term"] });
        if (!longTermId && board.goals[0]?.id) {
          navigate(`/long-term/${board.goals[0].id}${searchParams.toString() ? `?${searchParams.toString()}` : ""}`, {
            replace: true,
          });
        }
      } catch {
        /* surfaced by child queries */
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 4000);
    return () => {
      stop = true;
      window.clearInterval(timer);
    };
  }, [longTermId, navigate, queryClient, searchParams]);

  useEffect(() => {
    if (searchParams.get("create") !== "1") return;
    // create=1 is handled inside sidebar dialog; strip flag after mount
    const next = new URLSearchParams(searchParams);
    next.delete("create");
    navigate({ search: next.toString() ? `?${next.toString()}` : "" }, { replace: true });
  }, [navigate, searchParams]);

  return (
    <ToastProvider>
      <DialogProvider>
        <AppShell sidebar={<LongTermContextSidebar />}>
          {!longTermId ? (
            <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
              {zh ? "选择一项长期工作" : "Select a long-term item"}
            </div>
          ) : (
            <LongTermDetailPane longTermId={longTermId} />
          )}
        </AppShell>
      </DialogProvider>
    </ToastProvider>
  );
}