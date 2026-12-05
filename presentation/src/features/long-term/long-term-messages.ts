import { useI18n } from "@/context/I18nContext";
import type { TranslationKey } from "@/i18n/locales/en";
import { useMemo } from "react";

const messageKeys = {
  understanding: "longTerm.understanding",
  currentUnderstanding: "longTerm.currentUnderstanding",
  viewAll: "longTerm.viewAll",
  add: "longTerm.add",
  known: "longTerm.known",
  openQuestions: "longTerm.openQuestions",
  decisions: "longTerm.decisions",
  answered: "longTerm.answered",
  answeredSectionKnown: "longTerm.answeredSectionKnown",
  answeredSectionDecisions: "longTerm.answeredSectionDecisions",
  answeredSectionResolvedQuestions: "longTerm.answeredSectionResolvedQuestions",
  noItems: "longTerm.noItems",
  edit: "longTerm.edit",
  remove: "longTerm.remove",
  resolve: "longTerm.resolve",
  resolveAnswer: "longTerm.resolveAnswer",
  resolveAnswerPlaceholder: "longTerm.resolveAnswerPlaceholder",
  resolveAnswerRequired: "longTerm.resolveAnswerRequired",
  reopen: "longTerm.reopen",
  supersede: "longTerm.supersede",
  citeEvidence: "longTerm.citeEvidence",
  newTitle: "longTerm.newTitle",
  addKindKnown: "longTerm.addKindKnown",
  addKindQuestion: "longTerm.addKindQuestion",
  addKindDecision: "longTerm.addKindDecision",
  statusOpen: "longTerm.statusOpen",
  statusResolved: "longTerm.statusResolved",
  statusActive: "longTerm.statusActive",
  statusSuperseded: "longTerm.statusSuperseded",
  checklist: "longTerm.checklist",
  checklistAdd: "longTerm.checklistAdd",
  checklistVerified: "longTerm.checklistVerified",
  checklistDescEmpty: "longTerm.checklistDescEmpty",
  checklistDescCount: "longTerm.checklistDescCount",
  pass: "longTerm.pass",
  fail: "longTerm.fail",
  failDialogTitle: "longTerm.failDialogTitle",
  failDialogPlaceholder: "longTerm.failDialogPlaceholder",
  failConfirm: "longTerm.failConfirm",
  delete: "longTerm.delete",
  method: "longTerm.method",
  artifactRef: "longTerm.artifactRef",
  noChecklist: "longTerm.noChecklist",
  brief: "longTerm.brief",
  finalResult: "longTerm.finalResult",
  captureUnderstanding: "longTerm.captureUnderstanding",
  cancel: "common.cancel",
  save: "longTerm.save",
} satisfies Record<string, TranslationKey>;

export type LongTermMessages = Record<keyof typeof messageKeys, string>;

export function useLongTermMessages(): LongTermMessages {
  const { t } = useI18n();
  return useMemo(() => {
    const messages = {} as LongTermMessages;
    for (const [field, key] of Object.entries(messageKeys)) {
      messages[field as keyof typeof messageKeys] = t(key);
    }
    return messages;
  }, [t]);
}

export function knowledgeStatusLabel(m: LongTermMessages, status: string): string {
  if (status === "open") return m.statusOpen;
  if (status === "resolved") return m.statusResolved;
  if (status === "active") return m.statusActive;
  if (status === "superseded") return m.statusSuperseded;
  if (status === "removed") return m.remove;
  return status;
}
