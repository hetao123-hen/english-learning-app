import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Field,
  Input,
  Link,
  Text,
} from "@fluentui/react-components";
import { useState } from "react";
import { api } from "../lib/tauriApi";
import type { AppConfig } from "../types";

interface FirstRunWizardProps {
  open: boolean;
  config: AppConfig;
  onClose: () => void;
  onSaved: (config: AppConfig) => void;
  goSettings: () => void;
}

export function FirstRunWizard(props: FirstRunWizardProps) {
  const { open, config, onClose, onSaved, goSettings } = props;
  const [apiKey, setApiKey] = useState(config.llm.api_key || "");
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);

  async function saveQuickConfig() {
    if (!apiKey.trim()) {
      setStatus("请先填写 API Key");
      return;
    }
    setSaving(true);
    try {
      const nextConfig: AppConfig = {
        ...config,
        llm: {
          ...config.llm,
          provider: "deepseek",
          base_url: "https://api.deepseek.com/v1",
          model: config.llm.model || "deepseek-chat",
          api_key: apiKey.trim(),
        },
      };
      const saved = await api.updateConfig(nextConfig);
      setStatus("保存成功，已经可以开始学习。");
      onSaved(saved);
      onClose();
    } catch (error) {
      setStatus(`保存失败：${String(error)}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>欢迎使用英语学习器</DialogTitle>
          <DialogContent style={{ display: "grid", gap: 12 }}>
            <Text>首次使用只需 30 秒：填入 API Key 就能完整跑通学习流程。</Text>
            <Field label="DeepSeek API Key">
              <Input
                type="password"
                placeholder="sk-..."
                value={apiKey}
                onChange={(_, data) => setApiKey(data.value)}
              />
            </Field>
            <Text size={200}>
              没有 Key？前往{" "}
              <Link href="https://platform.deepseek.com/" target="_blank">
                DeepSeek 控制台
              </Link>{" "}
              创建。
            </Text>
            <Text>{status}</Text>
          </DialogContent>
          <DialogActions>
            <Button appearance="subtle" onClick={goSettings}>
              打开设置页详细配置
            </Button>
            <Button appearance="primary" onClick={saveQuickConfig} disabled={saving}>
              {saving ? "保存中..." : "保存并开始使用"}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

