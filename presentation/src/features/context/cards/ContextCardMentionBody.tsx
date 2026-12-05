import { contextApi } from "@/api/context";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";

type Props = {
  orgId: string;
  value: string;
  onChange: (next: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  rows?: number;
  autoFocus?: boolean;
  testId?: string;
};

function mentionQueryAtCursor(text: string, cursor: number): string | null {
  const before = text.slice(0, cursor);
  const match = /(?:^|\s)@([^\s@]*)$/u.exec(before);
  return match ? match[1] ?? "" : null;
}

export function ContextCardMentionBody({
  orgId,
  value,
  onChange,
  onBlur,
  placeholder,
  rows = 6,
  autoFocus,
  testId,
}: Props) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [cursor, setCursor] = useState(0);
  const mentionQuery = useMemo(() => mentionQueryAtCursor(value, cursor), [cursor, value]);

  const searchQuery = useQuery({
    queryKey: ["context-card-mention-search", orgId, mentionQuery],
    enabled: Boolean(orgId && mentionQuery !== null),
    queryFn: () =>
      contextApi.listCards(orgId, {
        q: mentionQuery || undefined,
        limit: "8",
      }),
  });

  const options = searchQuery.data?.cards ?? [];

  useEffect(() => {
    if (autoFocus) textareaRef.current?.focus();
  }, [autoFocus]);

  const insertMention = (cardId: string, label: string) => {
    const ta = textareaRef.current;
    if (!ta || mentionQuery === null) return;
    const before = value.slice(0, ta.selectionStart);
    const after = value.slice(ta.selectionStart);
    const atIndex = before.lastIndexOf("@");
    if (atIndex < 0) return;
    const token = `[@${label}](context-card://${cardId})`;
    const next = `${before.slice(0, atIndex)}${token}${after}`;
    onChange(next);
    window.requestAnimationFrame(() => {
      const pos = atIndex + token.length;
      ta.focus();
      ta.setSelectionRange(pos, pos);
      setCursor(pos);
    });
  };

  return (
    <div className="relative">
      <textarea
        ref={textareaRef}
        className="mb-2 w-full rounded-md border bg-background px-3 py-2 text-sm"
        rows={rows}
        aria-label="正文"
        placeholder={placeholder ?? "正文"}
        value={value}
        data-testid={testId}
        onChange={(e) => {
          onChange(e.target.value);
          setCursor(e.target.selectionStart);
        }}
        onClick={(e) => setCursor(e.currentTarget.selectionStart)}
        onKeyUp={(e) => setCursor(e.currentTarget.selectionStart)}
        onBlur={onBlur}
      />
      {mentionQuery !== null && options.length > 0 ? (
        <div
          className="absolute z-20 mt-1 max-h-40 w-full overflow-y-auto rounded-md border bg-popover p-1 shadow-md"
          data-testid="context-card-mention-menu"
        >
          {options.map((card) => (
            <button
              key={card.id}
              type="button"
              className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
              data-testid={`context-card-mention-option-${card.id}`}
              onMouseDown={(e) => {
                e.preventDefault();
                insertMention(card.id, card.title ?? card.bodyExcerpt.slice(0, 40));
              }}
            >
              {card.title ?? card.bodyExcerpt.slice(0, 60)}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
