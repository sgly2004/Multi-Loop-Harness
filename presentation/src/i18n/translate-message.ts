import { en, type TranslationKey } from "@/i18n/locales/en";
import { zhCN } from "@/i18n/locales/zh-CN";
import type { InstanceLocale } from "@collwe/shared";

type TranslationParams = Record<string, string | number>;

const dictionaries = {
  en,
  "zh-CN": zhCN,
} as const;

function sentenceCase(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return trimmed;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

function autoFixPlaceholderSlug(slug: string): string {
  let s = slug.toLowerCase();
  const replacements: Array<[RegExp, string]> = [
    [/^couldnot/, "could not "],
    [/^failedto/, "failed to "],
    [/^generating/, "generating "],
    [/^adda/, "add a "],
    [/^choosea/, "choose a "],
    [/^create/, "create "],
    [/^keepactive/, "keep active "],
    [/^keepin/, "keep in "],
    [/^invalid/, "invalid "],
    [/^createdorreused/, "created or reused "],
    [/^closea/, "close a "],
    [/organize/, "organize "],
    [/collapse/, "collapse "],
    [/threads$/, " threads"],
    [/sidebar$/, " sidebar"],
    [/messenger/g, " messenger "],
    [/workspace/g, " workspace "],
    [/browser/g, " browser "],
    [/group/g, " group "],
    [/savedview/g, " saved view "],
    [/saved/g, " saved "],
    [/view/g, " view "],
    [/issue/g, " issue "],
    [/chat/g, " chat "],
    [/run/g, " run "],
    [/inprogress$/, " in progress"],
    [/tablimitreached$/, " tab limit reached"],
    [/toopen$/, " to open"],
    [/quickcomment$/, " quick comment"],
    [/replyinprogress$/, " reply in progress"],
    [/destination$/, " destination"],
    [/olderissues$/, " older issues"],
    [/postcomment$/, " post comment"],
    [/updateapproval$/, " update approval"],
    [/chattitle$/, " chat title"],
    [/grouptitle$/, " group title"],
    [/groupcolor$/, " group color"],
    [/groupicons$/, " group icons"],
    [/groupname$/, " group name"],
    [/issueretrytarget$/, " issue retry target"],
    [/libraryfolder$/, " library folder"],
    [/libraryitem$/, " library item"],
    [/localapp$/, " local app"],
    [/workbenchtabs$/, " workbench tabs"],
    [/messengergroup$/, " messenger group"],
    [/newmessengergroupname$/, " new messenger group name"],
    [/newbrowsertab$/, " new browser tab"],
    [/organizethreads$/, "organize threads"],
    [/collapseworkspacesidebar$/, "collapse workspace sidebar"],
  ];
  for (const [pattern, replacement] of replacements) {
    s = s.replace(pattern, replacement);
  }
  s = s.replace(/\s+/g, " ").trim();
  return sentenceCase(s);
}

const PLACEHOLDER_SLUG_FIXES: Record<string, string> = {};
for (const [key, value] of Object.entries(en) as Array<[TranslationKey, string]>) {
  const slug = key.split(".").pop();
  if (!slug || typeof value !== "string" || value !== slug || slug.length <= 9 || slug.includes(" ")) {
    continue;
  }
  PLACEHOLDER_SLUG_FIXES[slug] = autoFixPlaceholderSlug(slug);
}

function resolveTemplate(locale: InstanceLocale, key: TranslationKey): string {
  const template = dictionaries[locale][key] ?? en[key];
  if (typeof template !== "string" || !template) return String(template ?? key);
  const slug = key.split(".").pop();
  if (slug && template === slug) {
    return PLACEHOLDER_SLUG_FIXES[slug] ?? template;
  }
  return template;
}

function interpolate(template: string, params?: TranslationParams) {
  if (!params) return template;
  return template.replaceAll(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const value = params[key];
    return value == null ? match : String(value);
  });
}

export function translateMessage(locale: InstanceLocale, key: TranslationKey, params?: TranslationParams) {
  return interpolate(resolveTemplate(locale, key), params);
}
