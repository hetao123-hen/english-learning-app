import {
  Button,
  Card,
  CardHeader,
  Dropdown,
  Field,
  Option,
  Text,
  Textarea,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useMemo, useState } from "react";
import { useForm } from "react-hook-form";
import { buildHighlightedParts } from "../lib/highlight";
import { api } from "../lib/tauriApi";
import { useAppStore } from "../store/useAppStore";
import type { LearningChunkEvent, LearningDoneEvent, LearningErrorEvent } from "../types";

interface FormData {
  prompt: string;
  mode: "article" | "quiz" | "dialog";
}

const TEMPLATES: Record<string, string> = {
  article: "请把这些词串联成一篇有趣的英文短文，语气自然，长度约 200 词。",
  quiz: "请围绕这些词生成 5 道英文选择题，并给出答案与简短解析。",
  dialog: "请使用这些词生成一段英文对话，场景要有代入感。",
};

const useStyles = makeStyles({
  root: { display: "grid", gap: "16px" },
  grid: { display: "grid", gap: "16px", gridTemplateColumns: "280px 1fr" },
  left: { display: "grid", gap: "8px", alignContent: "start" },
  wordBadge: {
    background: tokens.colorBrandBackground2,
    color: tokens.colorBrandForeground1,
    borderRadius: tokens.borderRadiusMedium,
    padding: "4px 8px",
    display: "inline-block",
    marginRight: "8px",
    marginBottom: "8px",
    cursor: "pointer",
  },
  output: {
    whiteSpace: "pre-wrap",
    lineHeight: 1.7,
    minHeight: "360px",
    background: tokens.colorNeutralBackground2,
    borderRadius: tokens.borderRadiusLarge,
    padding: "16px",
  },
  highlighted: {
    color: tokens.colorPaletteCornflowerForeground2,
    fontWeight: 700,
    cursor: "pointer",
  },
});

export function LearningPage() {
  const classes = useStyles();
  const selectedWords = useAppStore((state) => state.selectedWords);
  const [requestId, setRequestId] = useState("");
  const [content, setContent] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [lookup, setLookup] = useState<{ word: string; meaning: string } | null>(null);

  const form = useForm<FormData>({
    defaultValues: { mode: "article", prompt: TEMPLATES.article },
  });

  useEffect(() => {
    let mounted = true;
    const unsubs: Array<() => void> = [];
    const setup = async () => {
      unsubs.push(
        await listen<LearningChunkEvent>("learning-chunk", (event) => {
          if (!mounted || event.payload.request_id !== requestId) return;
          setContent((prev) => prev + event.payload.chunk);
        }),
      );
      unsubs.push(
        await listen<LearningDoneEvent>("learning-done", (event) => {
          if (!mounted || event.payload.request_id !== requestId) return;
          setIsGenerating(false);
          setContent(event.payload.content);
        }),
      );
      unsubs.push(
        await listen<LearningErrorEvent>("learning-error", (event) => {
          if (!mounted || event.payload.request_id !== requestId) return;
          setIsGenerating(false);
          setContent(`生成失败：${event.payload.error}`);
        }),
      );
    };

    setup();
    return () => {
      mounted = false;
      for (const unsub of unsubs) unsub();
    };
  }, [requestId]);

  const parts = useMemo(() => buildHighlightedParts(content, selectedWords), [content, selectedWords]);

  async function onGenerate(values: FormData) {
    setContent("");
    setIsGenerating(true);
    const res = await api.generateLearningContent({
      words: selectedWords,
      prompt: values.prompt,
      mode: values.mode,
    });
    setRequestId(res.request_id);
  }

  async function onLookup(word: string) {
    const res = await api.lookupWord(word);
    setLookup({ word: res.word, meaning: res.meaning });
  }

  return (
    <div className={classes.root}>
      <Card>
        <CardHeader header={<Text weight="semibold">沉浸学习区</Text>} />
      </Card>
      <div className={classes.grid}>
        <Card className={classes.left}>
          <Text weight="semibold">本次目标词（{selectedWords.length}）</Text>
          <div>
            {selectedWords.map((word) => (
              <span key={word} className={classes.wordBadge} onClick={() => onLookup(word)}>
                {word}
              </span>
            ))}
          </div>
          {lookup ? (
            <Card>
              <CardHeader header={<Text>{lookup.word}</Text>} />
              <Text>{lookup.meaning}</Text>
            </Card>
          ) : null}
        </Card>

        <Card>
          <form
            onSubmit={form.handleSubmit(onGenerate)}
            style={{ display: "grid", gap: 12, marginBottom: 12 }}
          >
            <Field label="生成模式">
              <Dropdown
                value={form.watch("mode")}
                selectedOptions={[form.watch("mode")]}
                onOptionSelect={(_, data) => {
                  const mode = (data.optionValue ?? "article") as FormData["mode"];
                  form.setValue("mode", mode);
                  form.setValue("prompt", TEMPLATES[mode]);
                }}
              >
                <Option value="article">文章生成</Option>
                <Option value="quiz">选择题生成</Option>
                <Option value="dialog">对话生成</Option>
              </Dropdown>
            </Field>
            <Field label="Prompt">
              <Textarea rows={6} {...form.register("prompt", { required: true })} />
            </Field>
            <Button appearance="primary" type="submit" disabled={!selectedWords.length || isGenerating}>
              {isGenerating ? "生成中..." : "开始生成"}
            </Button>
          </form>
          <div className={classes.output}>
            {parts.map((part, index) =>
              part.highlighted ? (
                <span key={`${part.text}-${index}`} className={classes.highlighted} onClick={() => onLookup(part.text)}>
                  {part.text}
                </span>
              ) : (
                <span key={`${part.text}-${index}`}>{part.text}</span>
              ),
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}

