import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SettingsGroup, SettingsItem, SettingsPageHeader, SettingsSection } from "@/components/settings/SettingsScaffold";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { collweApi, type MaasModelEntry, type ModelCategory } from "@/api/collwe";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Cpu, Image as ImageIcon, Video } from "lucide-react";

/**
 * The three model categories CollWe exposes.
 *
 * Each category has its own default model, and the default is set on the
 * model row itself rather than in a separate picker at the bottom of the
 * page. The MaaS-backed provider is shown as CollWe; the native DSH model
 * editor stays available for every other text provider.
 */
const CATEGORY_META: { key: ModelCategory; label: string; icon: typeof Cpu; capability: string; hint: string }[] = [
  { key: "text", label: "文本模型", icon: Cpu, capability: "chat", hint: "对话、工具调用和结构化生成使用的模型。" },
  { key: "image", label: "图像生成模型", icon: ImageIcon, capability: "image", hint: "海报、配图和参考图生成使用的模型。" },
  { key: "video", label: "视频生成模型", icon: Video, capability: "video", hint: "短片和分镜视频生成使用的模型。" },
];

/**
 * The model a category defaults to, read from the unified configuration.
 *
 * The default is stored as the catalogue id, so the page shows the model's name
 * instead of an identifier the user cannot recognise.
 */
function defaultModelOf(
  catalog: { categories?: Record<string, MaasModelEntry[]>, defaults?: Record<string, { model?: string } | undefined> },
  key: string,
): MaasModelEntry | undefined {
  const stored = catalog.defaults?.[key]?.model;
  if (!stored) return undefined;
  return (catalog.categories?.[key] ?? []).find(model => model.id === stored || model.slug === stored);
}

export function ModelSettingsSection() {
  const [catalog, setCatalog] = useState<{
    categories: Record<ModelCategory, MaasModelEntry[]>;
    defaults: Record<string, { provider: string; model: string } | undefined>;
    provider: string;
    providerLabel: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyModel, setBusyModel] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCatalog(await collweApi.models());
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const choose = async (category: ModelCategory, model: string) => {
    setBusyModel(model);
    try {
      const answer = await collweApi.setDefaultModel(category, model);
      setCatalog((current) => (current ? { ...current, defaults: answer.defaults } : current));
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusyModel(null);
    }
  };

  return (
    <>
      <SettingsPageHeader
        icon={Cpu}
        title="模型"
        description="文本、图像和视频三类模型各自有一个默认模型，新运行直接继承这里的设置。"
      />
      {error ? (
        <SettingsSection>
          <SettingsGroup>
            <SettingsItem title="操作未完成" description={error} />
          </SettingsGroup>
        </SettingsSection>
      ) : null}
      {loading && !catalog ? (
        <SettingsSection>
          <SettingsGroup>
            <SettingsItem title="读取中" description="正在读取账号可用的模型目录。" />
          </SettingsGroup>
        </SettingsSection>
      ) : null}
      {catalog ? (
        <Tabs defaultValue="text" className="flex flex-col gap-4">
          <TabsList>
            {CATEGORY_META.map((meta) => (
              <TabsTrigger key={meta.key} value={meta.key}>
                {meta.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {CATEGORY_META.map((meta) => (
            <TabsContent key={meta.key} value={meta.key}>
              <SettingsSection description={meta.hint}>
                <SettingsGroup>
                  <SettingsItem
                    title={catalog.providerLabel}
                    description={"默认模型由 CollWe 统一管理，插件直接使用这里的模型，不再各自配置密钥。"}
                    action={
                      <Badge variant="secondary">
                        {defaultModelOf(catalog, meta.key)?.name ?? catalog.defaults[meta.key]?.model ?? "未设置"}
                      </Badge>
                    }
                  />
                  {(catalog.categories[meta.key] ?? []).map((model: MaasModelEntry) => {
                    // The unified configuration stores the model the catalogue really
                    // serves, which is its id. A stored slug from an older setup is
                    // still recognised, so the default badge lands on the right row.
                    const isDefault = catalog.defaults[meta.key]?.model === model.id || catalog.defaults[meta.key]?.model === model.slug;
                    return (
                      <SettingsItem
                        key={model.id}
                        title={model.name}
                        description={
                          <span className="flex flex-wrap items-center gap-2">
                            <code className="text-[12px] text-muted-foreground">{model.slug}</code>
                            {model.vendor ? <span>{model.vendor}</span> : null}
                            {model.params?.length ? <span>{model.params.length} 个参数</span> : null}
                          </span>
                        }
                        action={
                          isDefault ? (
                            <Badge>默认</Badge>
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={busyModel === model.slug}
                              onClick={() => void choose(meta.key, model.slug)}
                            >
                              设为默认
                            </Button>
                          )
                        }
                      />
                    );
                  })}
                  {(catalog.categories[meta.key] ?? []).length === 0 ? (
                    <SettingsItem title="没有可用模型" description="这个账号当前没有可用模型。" />
                  ) : null}
                </SettingsGroup>
              </SettingsSection>
            </TabsContent>
          ))}
        </Tabs>
      ) : null}
    </>
  );
}