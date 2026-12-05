import { contextApi } from "@/api/context";
import { ApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { ContextCardSummary } from "@/features/context/types/context-card";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Bot, Pencil, Archive, Trash2, FileText } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useDialog } from "@/context/DialogContext";
import { ContextCardMentionBody } from "./ContextCardMentionBody";
import { isAutoOriginalCardTitle, originalCardHeadline } from "./context-card-display";
import { parseTimelineProcessedBody } from "./context-timeline-card-display";
import { ContextTimelineEvidence } from "./ContextTimelineEvidence";

export type CardUiState = "collapsed" | "read" | "edit";

type Props = {
  orgId: string;
  card: ContextCardSummary;
  uiState: CardUiState;
  selected: boolean;
  selectionMode: boolean;
  readOnly?: boolean;
  onSelectToggle: () => void;
  onStateChange: (state: CardUiState) => void;
  onAskAgent: () => void;
  onRefresh: () => void;
  editingActive?: boolean;
  trashView?: boolean;
};

type SaveLabel = "idle" | "saving" | "saved" | "conflict";

export function ContextCardRow({
  orgId,
  card,
  uiState,
  selected,
  selectionMode,
  readOnly,
  onSelectToggle,
  onStateChange,
  onAskAgent,
  onRefresh,
  editingActive = false,
  trashView = false,
}: Props) {
  const { confirm } = useDialog();
  const [title, setTitle] = useState(card.title ?? "");
  const [body, setBody] = useState(card.bodyExcerpt);
  const [expectedVersion, setExpectedVersion] = useState(card.version);
  const [saveLabel, setSaveLabel] = useState<SaveLabel>("idle");
  const editSurfaceRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<number | null>(null);
  const pendingSaveRef = useRef(false);
  const patchVersionRef = useRef(card.version);
  const wasEditingRef = useRef(false);
  const detailHydratedRef = useRef(false);
  const dirtyRef = useRef(false);
  const [showOriginal, setShowOriginal] = useState(false);
  const [originalPreview, setOriginalPreview] = useState<{ title: string | null; body: string } | null>(null);

  const isEditing = (uiState === "edit" || editingActive) && !readOnly;

  useEffect(() => {
    if (!isEditing) {
      wasEditingRef.current = false;
      detailHydratedRef.current = false;
      dirtyRef.current = false;
      patchVersionRef.current = card.version;
      setTitle(card.title ?? "");
      setBody(card.bodyExcerpt);
      setExpectedVersion(card.version);
      setSaveLabel("idle");
      return;
    }
    if (!wasEditingRef.current) {
      wasEditingRef.current = true;
      dirtyRef.current = false;
      patchVersionRef.current = card.version;
      setExpectedVersion(card.version);
    }
  }, [card.bodyExcerpt, card.id, card.title, card.version, isEditing]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const latest = await contextApi.getCard(orgId, card.id);
      if (latest.card.version !== patchVersionRef.current) {
        if (!dirtyRef.current) {
          patchVersionRef.current = latest.card.version;
          setExpectedVersion(latest.card.version);
          return { card: latest.card };
        }
        throw new ApiError("Card version conflict", 409, { details: "context_version_conflict" });
      }
      const hideAutoTitle = card.kind === "original" && isAutoOriginalCardTitle(title);
      return contextApi.patchCard(orgId, card.id, {
        expectedVersion: patchVersionRef.current,
        title: hideAutoTitle ? null : title.trim() ? title : null,
        body,
      });
    },
    onMutate: () => setSaveLabel("saving"),
    onSuccess: (result) => {
      patchVersionRef.current = result.card.version;
      setExpectedVersion(result.card.version);
      dirtyRef.current = false;
      setSaveLabel("saved");
      onRefresh();
      window.setTimeout(() => setSaveLabel("idle"), 1500);
    },
    onError: (error) => {
      const conflictBody =
        error instanceof ApiError &&
        error.body &&
        typeof error.body === "object" &&
        "details" in error.body &&
        (error.body as { details?: unknown }).details === "context_version_conflict";
      if (error instanceof ApiError && (error.status === 409 || conflictBody)) {
        setSaveLabel("conflict");
        return;
      }
      setSaveLabel("idle");
    },
  });

  const flushSave = useCallback(() => {
    if (saveMutation.isPending || readOnly) return;
    if (!dirtyRef.current) return;
    if (!title.trim() && !body.trim()) return;
    saveMutation.mutate();
  }, [body, readOnly, saveMutation, title]);

  const scheduleSave = useCallback(() => {
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(() => {
      debounceRef.current = null;
      flushSave();
    }, 900);
  }, [flushSave]);

  useEffect(
    () => () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    },
    [],
  );

  const isTimelineProcessedCard =
    card.kind === "processed" && Boolean(card.title?.includes("本机时间线"));

  const detailQuery = useQuery({
    queryKey: ["context-card-detail", orgId, card.id],
    enabled: Boolean(orgId && (isEditing || uiState === "read" || isTimelineProcessedCard)),
    queryFn: () => contextApi.getCard(orgId, card.id),
  });

  useEffect(() => {
    if (!isEditing || detailHydratedRef.current) return;
    if (detailQuery.data?.card.body === undefined) return;
    detailHydratedRef.current = true;
    setBody(detailQuery.data.card.body);
    patchVersionRef.current = detailQuery.data.card.version;
    setExpectedVersion(detailQuery.data.card.version);
  }, [detailQuery.data?.card.body, detailQuery.data?.card.version, isEditing]);

  const showTitleField = card.kind === "processed";
  const headline =
    card.kind === "processed"
      ? card.title?.trim() || "整理结果"
      : originalCardHeadline(card.title, card.bodyExcerpt);
  const tagList = card.tags ?? [];
  const bodyForTimelineParse = detailQuery.data?.card.body ?? card.bodyExcerpt;
  const timelineParsed = useMemo(
    () => parseTimelineProcessedBody(card.title, bodyForTimelineParse),
    [bodyForTimelineParse, card.title],
  );

  async function openOriginalInfo() {
    const detail = detailQuery.data ?? (await contextApi.getCard(orgId, card.id));
    const sourceCard = detail.sources.find((s) => s.sourceKind === "card" && s.sourceRefId);
    if (!sourceCard?.sourceRefId) {
      setOriginalPreview({ title: null, body: "未找到关联的原始卡片。" });
      setShowOriginal(true);
      return;
    }
    const original = await contextApi.getCard(orgId, sourceCard.sourceRefId);
    setOriginalPreview({
      title: original.card.title,
      body: original.card.body,
    });
    setShowOriginal(true);
  }

  useEffect(() => {
    if (!isEditing) return;
    editSurfaceRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    pendingSaveRef.current = false;
  }, [isEditing, card.id]);

  if (isEditing) {
    return (
      <div
        ref={editSurfaceRef}
        className="context-card-editing-surface context-card-tile--expanded mb-2 rounded-lg border p-3"
        data-testid={`context-card-edit-${card.id}`}
      >
        {saveLabel === "conflict" ? (
          <div
            className="context-card-version-conflict mb-3 flex flex-wrap items-center gap-2 rounded-md border border-yellow-500/60 bg-yellow-400/20 px-3 py-2 text-sm"
            data-testid={`context-card-version-conflict-${card.id}`}
            role="alert"
          >
            <span className="font-medium text-yellow-900 dark:text-yellow-100">版本冲突</span>
            <span className="text-yellow-950/80 dark:text-yellow-50/90">这张卡片已在别处更新</span>
            <div className="ml-auto flex gap-2">
              <Button
                size="sm"
                variant="outline"
                data-testid={`context-card-keep-local-${card.id}`}
                onClick={() => setSaveLabel("idle")}
              >
                保留我的编辑
              </Button>
              <Button
                size="sm"
                variant="outline"
                data-testid={`context-card-reload-latest-${card.id}`}
                onClick={() => {
                  void detailQuery.refetch().then((result) => {
                    const latest = result.data?.card;
                    if (!latest) {
                      onRefresh();
                      return;
                    }
                    setTitle(latest.title ?? "");
                    setBody(latest.body);
                    patchVersionRef.current = latest.version;
                    setExpectedVersion(latest.version);
                    setSaveLabel("idle");
                    onRefresh();
                  });
                }}
              >
                载入最新
              </Button>
            </div>
          </div>
        ) : null}
        {showTitleField ? (
          <Input
            autoFocus={editingActive || uiState === "edit"}
            value={title}
            onChange={(e) => {
              dirtyRef.current = true;
              setTitle(e.target.value);
              scheduleSave();
            }}
            placeholder="标题"
            aria-label="标题"
            className="mb-2"
            data-testid={`context-card-title-input-${card.id}`}
            onBlur={() => flushSave()}
          />
        ) : null}
        <ContextCardMentionBody
          orgId={orgId}
          value={body}
          testId={`context-card-body-input-${card.id}`}
          onChange={(next) => {
            dirtyRef.current = true;
            setBody(next);
            scheduleSave();
          }}
          onBlur={() => flushSave()}
        />
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground" data-testid={`context-card-save-status-${card.id}`}>
            {saveLabel === "saving" ? "保存中…" : saveLabel === "saved" ? "已保存" : ""}
          </span>
        </div>
      </div>
    );
  }

  const expanded = uiState === "read";
  const collapsed = uiState === "collapsed";
  const spanFullWidth = expanded || isEditing;
  const captureMedia = detailQuery.data?.card.captureMedia ?? [];
  const preview =
    card.kind === "original"
      ? card.bodyExcerpt.trim() || "（空笔记）"
      : timelineParsed.isTimeline && timelineParsed.summary
        ? timelineParsed.summary
        : card.bodyExcerpt.trim() ||
          (card.title?.trim() ? "（正文较长或仅含引用，点击展开查看）" : "（空卡片，建议删除或编辑）");
  return (
    <div
      className={`context-card-tile rounded-xl border px-3 py-2.5 shadow-sm ${
        collapsed ? "bg-card/80" : ""
      } ${spanFullWidth ? "context-card-tile--expanded" : ""} ${
        timelineParsed.isTimeline ? "context-card-tile--timeline" : ""
      } ${selected ? "ring-2 ring-primary/40" : ""}`}
      data-testid={`context-card-${card.id}`}
    >
      <div className="flex items-start gap-2">
        {selectionMode ? (
          <input type="checkbox" checked={selected} onChange={onSelectToggle} aria-label="选择卡片" />
        ) : null}
        <button
          type="button"
          className="flex-1 text-left"
          onClick={() => {
            if (selectionMode) onSelectToggle();
            else onStateChange(expanded ? "collapsed" : "read");
          }}
        >
          {card.kind === "processed" ? (
            <div className="text-sm font-medium">
              {headline}
              {card.status === "archived" ? (
                <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">
                  已归档
                </span>
              ) : null}
            </div>
          ) : null}
          <div
            className={`whitespace-pre-wrap leading-relaxed ${
              timelineParsed.isTimeline
                ? "text-sm text-foreground line-clamp-8"
                : card.kind === "original"
                  ? "text-sm text-foreground line-clamp-6"
                  : "text-xs text-muted-foreground line-clamp-6"
            }`}
          >
            {preview}
          </div>
          {timelineParsed.isTimeline ? (
            <ContextTimelineEvidence cardId={card.id} items={timelineParsed.evidence} />
          ) : null}
          {tagList.length > 0 ? (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {tagList.map((tag) => (
                <span key={tag} className="context-card-tag-chip">#{tag}</span>
              ))}
            </div>
          ) : null}
          {expanded ? (
            <div className="mt-2 space-y-1 text-xs text-muted-foreground">
              <div>类型：{card.kind} · 状态：{card.status}</div>
              <div>发生：{new Date(card.capturedAt).toLocaleString()}</div>
              {trashView ? <div>已删除，恢复后可编辑</div> : null}
              {captureMedia.length > 0 ? (
                <div className="context-card-capture-media mt-2 space-y-2" data-testid={`context-card-media-${card.id}`}>
                  {captureMedia.map((item) => {
                    const isAudio = item.kind === "audio" || item.contentType?.toLowerCase().startsWith("audio/");
                    const isImage = item.kind === "image" || item.contentType?.toLowerCase().startsWith("image/");
                    if (isAudio) {
                      return (
                        <audio
                          key={item.assetId}
                          controls
                          preload="metadata"
                          src={item.contentUrl}
                          className="w-full max-w-md"
                        />
                      );
                    }
                    if (isImage) {
                      return (
                        <a key={item.assetId} href={item.contentUrl} target="_blank" rel="noreferrer">
                          <img
                            src={item.contentUrl}
                            alt=""
                            className="max-h-40 rounded-md border object-cover"
                            loading="lazy"
                          />
                        </a>
                      );
                    }
                    return null;
                  })}
                </div>
              ) : null}
            </div>
          ) : null}
          {expanded && showOriginal && originalPreview ? (
            <div className="mt-2 rounded-md border bg-muted/30 p-2 text-xs" data-testid={`context-card-original-${card.id}`}>
              <div className="mb-1 font-medium text-foreground">原始信息</div>
              {originalPreview.title ? <div className="font-medium">{originalPreview.title}</div> : null}
              <pre className="mt-1 whitespace-pre-wrap text-muted-foreground">{originalPreview.body}</pre>
            </div>
          ) : null}
        </button>
      </div>
      {expanded && trashView ? (
        <div className="mt-2 flex flex-wrap gap-1 border-t pt-2">
          <Button
            size="sm"
            variant="outline"
            data-testid={`context-card-restore-${card.id}`}
            onClick={() => void contextApi.batchStatus(orgId, [card.id], "restore").then(onRefresh)}
          >
            恢复
          </Button>
          <Button
            size="sm"
            variant="destructive"
            data-testid={`context-card-delete-permanent-${card.id}`}
            onClick={() => {
              void (async () => {
                const confirmed = await confirm({
                  title: "永久删除卡片",
                  description: "永久删除后将无法恢复，确定吗？",
                  confirmLabel: "永久删除",
                  tone: "destructive",
                });
                if (!confirmed) return;
                await contextApi.deleteCardPermanent(orgId, card.id);
                onRefresh();
              })();
            }}
          >
            永久删除
          </Button>
        </div>
      ) : null}
      {expanded && !readOnly && !trashView ? (
        <div className="mt-2 flex flex-wrap gap-1 border-t pt-2">
          {card.kind === "processed" ? (
            <Button
              size="sm"
              variant="ghost"
              data-testid={`context-card-original-btn-${card.id}`}
              onClick={() => void (showOriginal ? setShowOriginal(false) : openOriginalInfo())}
            >
              <FileText className="mr-1 h-3.5 w-3.5" />原始信息
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" onClick={onAskAgent}><Bot className="mr-1 h-3.5 w-3.5" />Ask Agent</Button>
          <Button size="sm" variant="ghost" onClick={() => onStateChange("edit")}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => contextApi.batchStatus(orgId, [card.id], "archive").then(onRefresh)}
          >
            <Archive className="mr-1 h-3.5 w-3.5" />Archive
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => contextApi.batchStatus(orgId, [card.id], "trash").then(onRefresh)}
          >
            <Trash2 className="mr-1 h-3.5 w-3.5" />Delete
          </Button>
        </div>
      ) : null}
    </div>
  );
}
