import { Button, Card, CardHeader, Field, Input, Switch, Text } from "@fluentui/react-components";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { api } from "../lib/tauriApi";
import type { AppConfig } from "../types";

export function SettingsPage() {
  const [status, setStatus] = useState("");
  const configQuery = useQuery({
    queryKey: ["config"],
    queryFn: () => api.getConfig(),
  });

  const form = useForm<AppConfig>({
    defaultValues: {
      llm: {
        provider: "deepseek",
        base_url: "https://api.deepseek.com/v1",
        api_key: "",
        model: "deepseek-chat",
      },
      ocr: { python_path: "python", model_dir: null, lang: "en" },
      app: { theme: "dark", keep_source_image_default: true },
    },
  });

  useEffect(() => {
    if (configQuery.data) form.reset(configQuery.data);
  }, [configQuery.data, form]);

  async function onSave(values: AppConfig) {
    await api.updateConfig(values);
    setStatus("设置已保存");
  }

  return (
    <Card>
      <CardHeader header={<Text weight="semibold">设置</Text>} />
      <form onSubmit={form.handleSubmit(onSave)} style={{ display: "grid", gap: 12 }}>
        <Field label="LLM Provider">
          <Input {...form.register("llm.provider")} />
        </Field>
        <Field label="LLM Base URL">
          <Input {...form.register("llm.base_url")} />
        </Field>
        <Field label="LLM API Key">
          <Input type="password" {...form.register("llm.api_key")} />
        </Field>
        <Field label="LLM Model">
          <Input {...form.register("llm.model")} />
        </Field>
        <Field label="OCR Python Path（建议填 python.exe 全路径）">
          <Input {...form.register("ocr.python_path")} />
        </Field>
        <Field label="OCR Model Dir（可选）">
          <Input {...form.register("ocr.model_dir")} />
        </Field>
        <Field label="OCR Language">
          <Input {...form.register("ocr.lang")} />
        </Field>
        <Switch
          label="默认保留原图上下文"
          checked={form.watch("app.keep_source_image_default")}
          onChange={(_, data) => form.setValue("app.keep_source_image_default", !!data.checked)}
        />
        <Button appearance="primary" type="submit">
          保存配置
        </Button>
        <Text>{status}</Text>
      </form>
    </Card>
  );
}
