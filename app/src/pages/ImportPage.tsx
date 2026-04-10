import {
  Badge,
  Button,
  Card,
  CardHeader,
  Checkbox,
  Image,
  Input,
  ProgressBar,
  Text,
  makeStyles,
  tokens,
} from "@fluentui/react-components";
import { convertFileSrc } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import dayjs from "dayjs";
import { useMemo, useRef, useState } from "react";
import { api } from "../lib/tauriApi";
import { useAppStore } from "../store/useAppStore";
import type { ImportImageResponse, RunOcrResponse } from "../types";

type TaskStatus = "queued" | "processing" | "done" | "failed" | "canceled";

interface ImportTask {
  id: string;
  name: string;
  status: TaskStatus;
  message: string;
  imageId?: string;
}

interface ImportSource {
  id: string;
  name: string;
  runImport: () => Promise<ImportImageResponse>;
}

const OCR_TIMEOUT_PER_IMAGE_SECONDS = 20;
const OCR_CHUNK_SIZE = 3;

const useStyles = makeStyles({
  root: { display: "grid", gap: "16px" },
  dropZone: {
    border: `1px dashed ${tokens.colorNeutralStroke2}`,
    borderRadius: tokens.borderRadiusLarge,
    padding: "24px",
    minHeight: "140px",
    display: "grid",
    placeItems: "center",
    backgroundColor: tokens.colorNeutralBackground2,
  },
  resultGrid: { display: "grid", gap: "12px", gridTemplateColumns: "minmax(260px, 360px) 1fr" },
  candidates: { display: "grid", gap: "8px", maxHeight: "360px", overflow: "auto" },
  queueList: { display: "grid", gap: "8px", maxHeight: "300px", overflow: "auto" },
  queueItem: {
    display: "grid",
    gridTemplateColumns: "auto 1fr auto",
    gap: "8px",
    alignItems: "center",
    padding: "8px 10px",
    borderRadius: tokens.borderRadiusMedium,
    backgroundColor: tokens.colorNeutralBackground2,
  },
  summaryRow: {
    display: "grid",
    gridTemplateColumns: "repeat(4, minmax(0, max-content))",
    gap: "12px",
    alignItems: "center",
  },
});

async function fileToBase64(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function statusAppearance(status: TaskStatus): "filled" | "outline" | "tint" {
  if (status === "done") return "filled";
  if (status === "failed") return "outline";
  return "tint";
}

function chunkArray<T>(list: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function truncateError(message: string) {
  if (message.length <= 120) return message;
  return `${message.slice(0, 120)}...`;
}

export function ImportPage() {
  const classes = useStyles();
  const setPage = useAppStore((state) => state.setPage);
  const importedImage = useAppStore((state) => state.importedImage);
  const setImportedImage = useAppStore((state) => state.setImportedImage);
  const [ocrResult, setOcrResult] = useState<RunOcrResponse | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(false);
  const [keepContext, setKeepContext] = useState(true);
  const [status, setStatus] = useState("请粘贴或上传图片");
  const [manualPath, setManualPath] = useState("");
  const [tasks, setTasks] = useState<ImportTask[]>([]);
  const [imageIds, setImageIds] = useState<string[]>([]);
  const [stage, setStage] = useState("空闲");
  const [importDone, setImportDone] = useState(0);
  const [ocrDone, setOcrDone] = useState(0);
  const [ocrTotal, setOcrTotal] = useState(0);
  const cancelRef = useRef(false);

  const selectedWords = useMemo(
    () => Object.entries(selected).filter(([, v]) => v).map(([word]) => word),
    [selected],
  );
  const isBatch = imageIds.length > 1;

  const doneCount = tasks.filter((t) => t.status === "done").length;
  const failedCount = tasks.filter((t) => t.status === "failed").length;
  const canceledCount = tasks.filter((t) => t.status === "canceled").length;
  const finalizedCount = tasks.filter(
    (t) => t.status === "done" || t.status === "failed" || t.status === "canceled",
  ).length;
  const progressTotal = tasks.length || 1;
  const progressValue = Math.min(1, finalizedCount / progressTotal);
  const progressPercent = Math.round(progressValue * 100);
  const failedDetails = tasks.filter((t) => t.status === "failed").slice(0, 4);

  function patchTask(taskId: string, patch: Partial<ImportTask>) {
    setTasks((prev) => prev.map((task) => (task.id === taskId ? { ...task, ...patch } : task)));
  }

  async function processBatch(sources: ImportSource[]) {
    if (!sources.length) return;

    cancelRef.current = false;
    setLoading(true);
    setStage("导入阶段");
    setImportDone(0);
    setOcrDone(0);
    setOcrTotal(0);
    setOcrResult(null);
    setSelected({});
    setImageIds([]);
    setTasks(
      sources.map((source) => ({
        id: source.id,
        name: source.name,
        status: "queued",
        message: "排队中",
      })),
    );

    const importedMap = new Map<string, ImportImageResponse>();
    let firstImported: ImportImageResponse | undefined;

    try {
      for (let i = 0; i < sources.length; i += 1) {
        if (cancelRef.current) break;
        const source = sources[i];
        patchTask(source.id, { status: "processing", message: "正在导入" });
        setStatus(`正在导入 ${i + 1}/${sources.length}...`);

        try {
          const imported = await source.runImport();
          importedMap.set(source.id, imported);
          patchTask(source.id, {
            imageId: imported.image_id,
            status: "processing",
            message: "等待 OCR",
          });
          if (!firstImported) {
            firstImported = imported;
            setImportedImage(imported);
          }
        } catch (error) {
          patchTask(source.id, { status: "failed", message: `导入失败: ${String(error)}` });
        } finally {
          setImportDone((prev) => prev + 1);
        }
      }

      if (cancelRef.current) {
        setTasks((prev) =>
          prev.map((task) =>
            task.status === "queued" || task.status === "processing"
              ? { ...task, status: "canceled", message: "已取消" }
              : task,
          ),
        );
        setStatus("已取消剩余任务");
        return;
      }

      const importedEntries = Array.from(importedMap.entries());
      const importedIds = importedEntries.map(([, imported]) => imported.image_id);
      if (!importedIds.length) {
        setStatus("没有可识别图片，请检查路径和文件格式。");
        return;
      }

      setStage("OCR阶段");
      setOcrDone(0);
      setOcrTotal(importedIds.length);

      const allWords = new Set<string>();
      let warningCount = 0;
      let successCount = 0;
      let firstFailureMessage: string | null = null;
      const chunks = chunkArray(importedEntries, OCR_CHUNK_SIZE);

      for (let i = 0; i < chunks.length; i += 1) {
        if (cancelRef.current) break;
        const chunk = chunks[i];
        const chunkIds = chunk.map(([, imported]) => imported.image_id);
        setStatus(`OCR 识别中：第 ${i + 1}/${chunks.length} 批（${chunkIds.length} 张）...`);

        let batchItems:
          | {
              image_id: string;
              cleaned: string[];
              warning?: string | null;
              error?: string | null;
            }[]
          | null = null;

        try {
          const timeoutSeconds = Math.min(
            240,
            Math.max(35, chunkIds.length * OCR_TIMEOUT_PER_IMAGE_SECONDS),
          );
          const batchResult = await api.runOcrBatch(chunkIds, timeoutSeconds);
          batchItems = batchResult.items;
        } catch {
          batchItems = null;
        }

        if (batchItems) {
          const resultByImageId = new Map(batchItems.map((item) => [item.image_id, item]));
          for (const [taskId, imported] of chunk) {
            if (cancelRef.current) break;
            const item = resultByImageId.get(imported.image_id);
            if (!item || item.error) {
              const message = item?.error ? `OCR失败: ${item.error}` : "OCR无结果";
              if (!firstFailureMessage) firstFailureMessage = message;
              patchTask(taskId, {
                status: "failed",
                message,
              });
            } else {
              successCount += 1;
              if (item.warning) warningCount += 1;
              item.cleaned.forEach((word) => allWords.add(word));
              patchTask(taskId, {
                status: "done",
                message: `完成，识别 ${item.cleaned.length} 个词`,
              });
            }
            setOcrDone((prev) => prev + 1);
          }
          continue;
        }

        for (const [taskId, imported] of chunk) {
          if (cancelRef.current) break;
          patchTask(taskId, {
            status: "processing",
            message: "批量失败，逐张重试中",
          });
          try {
            const single = await api.runOcr(imported.image_id, OCR_TIMEOUT_PER_IMAGE_SECONDS + 10);
            successCount += 1;
            if (single.warning) warningCount += 1;
            single.cleaned.forEach((word) => allWords.add(word));
            patchTask(taskId, {
              status: "done",
              message: `完成，识别 ${single.cleaned.length} 个词`,
            });
          } catch (error) {
            const message = `OCR失败: ${String(error)}`;
            if (!firstFailureMessage) firstFailureMessage = message;
            patchTask(taskId, { status: "failed", message });
          } finally {
            setOcrDone((prev) => prev + 1);
          }
        }
      }

      if (cancelRef.current) {
        setTasks((prev) =>
          prev.map((task) =>
            task.status === "queued" || task.status === "processing"
              ? { ...task, status: "canceled", message: "已取消" }
              : task,
          ),
        );
        setStatus("已取消剩余任务");
        return;
      }

      const cleaned = Array.from(allWords);
      const nextSelected: Record<string, boolean> = {};
      for (const word of cleaned) nextSelected[word] = true;

      setSelected(nextSelected);
      setImageIds(importedIds);
      setOcrResult({
        image_id: importedIds[0] ?? "",
        tokens: [],
        cleaned,
        warning: warningCount > 0 ? `${warningCount} 张图片返回了 OCR 告警` : null,
      });

      if (successCount === 0) {
        const firstErr =
          firstFailureMessage || "OCR 引擎不可用或 worker 未找到，请检查设置页 python_path。";
        setStatus(`识别失败：0/${sources.length}。首个错误：${truncateError(firstErr)}`);
      } else if (cleaned.length === 0) {
        setStatus(`识别完成：成功 ${successCount}/${sources.length}，但未提取到英文词。`);
      } else {
        setStatus(`批量完成：成功 ${successCount}/${sources.length}，候选词 ${cleaned.length} 个`);
      }
    } catch (error) {
      setStatus(`处理失败：${String(error)}`);
    } finally {
      setStage("完成");
      setLoading(false);
    }
  }

  async function onChooseFile() {
    const selectedPaths = await open({
      filters: [{ name: "Image", extensions: ["png", "jpg", "jpeg", "webp"] }],
      multiple: true,
    });
    if (!selectedPaths) return;
    const paths = Array.isArray(selectedPaths) ? selectedPaths : [selectedPaths];
    await processBatch(
      paths.map((path, index) => ({
        id: `path-${Date.now()}-${index}`,
        name: `图片 ${index + 1}`,
        runImport: () => api.importImage({ kind: "file_path", value: path }),
      })),
    );
  }

  async function onFileInput(files: FileList | null) {
    if (!files?.length) return;
    const fileArray = Array.from(files);
    await processBatch(
      fileArray.map((file, index) => ({
        id: `file-${Date.now()}-${index}-${file.name}`,
        name: file.name,
        runImport: async () => {
          const base64 = await fileToBase64(file);
          return api.importImage({ kind: "base64", value: base64, file_name: file.name });
        },
      })),
    );
  }

  async function onManualPathEnter(pathValue: string) {
    if (!pathValue.trim()) return;
    const segments = pathValue
      .split(";")
      .map((item) => item.trim())
      .filter(Boolean);
    if (!segments.length) return;
    await processBatch(
      segments.map((path, index) => ({
        id: `manual-${Date.now()}-${index}`,
        name: `手动路径 ${index + 1}`,
        runImport: () => api.importImage({ kind: "file_path", value: path }),
      })),
    );
  }

  async function saveVocabulary() {
    if (!ocrResult) return;
    const payload = {
      words: selectedWords,
      import_date: dayjs().format("YYYY-MM-DD"),
      image_id: imageIds[0] ?? ocrResult.image_id,
      image_ids: imageIds,
      keep_context: keepContext && imageIds.length === 1,
    };
    const result = await api.saveVocabulary(payload);
    const extra = imageIds.length > 1 ? "（批量导入默认不绑定单一原图上下文）" : "";
    setStatus(`入库完成：新增 ${result.inserted.length}，跳过 ${result.skipped.length}${extra}`);
    setPage("vocabulary");
  }

  return (
    <div className={classes.root}>
      <Card>
        <CardHeader header={<Text weight="semibold">导入图片并识别生词</Text>} />
        <div className={classes.dropZone}>
          <div style={{ display: "grid", gap: 8, width: "100%", maxWidth: 620 }}>
            <Text>{status}</Text>
            <Button appearance="primary" onClick={onChooseFile} disabled={loading}>
              选择图片（支持多选）
            </Button>
            <input type="file" accept="image/*" multiple onChange={(event) => onFileInput(event.target.files)} />
            <Input
              placeholder="手动输入图片绝对路径；多张请用分号分隔后回车"
              value={manualPath}
              onChange={(_, data) => setManualPath(data.value)}
              onKeyDown={async (event) => {
                if (event.key === "Enter") await onManualPathEnter(manualPath);
              }}
            />
          </div>
        </div>
      </Card>

      {tasks.length > 0 ? (
        <Card>
          <CardHeader header={<Text weight="semibold">批量任务进度</Text>} />
          <div style={{ display: "grid", gap: 8 }}>
            <div className={classes.summaryRow}>
              <Text>{stage}</Text>
              <Text>导入: {importDone}/{tasks.length}</Text>
              <Text>OCR: {ocrDone}/{ocrTotal || tasks.length}</Text>
              <Text>
                成功 {doneCount} / 失败 {failedCount} / 取消 {canceledCount}
              </Text>
            </div>
            <Text>
              总进度：{finalizedCount}/{tasks.length}（{progressPercent}%）
            </Text>
            <ProgressBar thickness="large" value={progressValue} />
            <div style={{ display: "flex", gap: 8 }}>
              <Button appearance="subtle" disabled={!loading} onClick={() => (cancelRef.current = true)}>
                取消剩余任务
              </Button>
              <Button
                appearance="subtle"
                disabled={loading}
                onClick={() => {
                  setTasks([]);
                  setStage("空闲");
                  setImportDone(0);
                  setOcrDone(0);
                  setOcrTotal(0);
                }}
              >
                清空任务记录
              </Button>
            </div>
            {failedDetails.length > 0 ? (
              <div style={{ display: "grid", gap: 4 }}>
                <Text weight="semibold">失败原因（最多显示 4 条）</Text>
                {failedDetails.map((task) => (
                  <Text key={`err-${task.id}`} size={200}>
                    {task.name}: {truncateError(task.message)}
                  </Text>
                ))}
              </div>
            ) : null}
          </div>
          <div className={classes.queueList}>
            {tasks.map((task) => (
              <div key={task.id} className={classes.queueItem}>
                <Badge appearance={statusAppearance(task.status)}>{task.status}</Badge>
                <Text>{task.name}</Text>
                <Text size={200}>{truncateError(task.message)}</Text>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {ocrResult ? (
        <Card>
          <CardHeader header={<Text weight="semibold">OCR 校对与导入</Text>} />
          <div className={classes.resultGrid}>
            <div>
              {importedImage ? (
                <Image fit="contain" src={convertFileSrc(importedImage.preview_path)} alt="preview" />
              ) : null}
              <Checkbox
                label={isBatch ? "批量模式下不绑定单一原图上下文" : "保留原图上下文"}
                checked={isBatch ? false : keepContext}
                disabled={isBatch}
                onChange={(_, data) => setKeepContext(!!data.checked)}
              />
            </div>
            <div className={classes.candidates}>
              {ocrResult.cleaned.map((word) => (
                <Checkbox
                  key={word}
                  label={word}
                  checked={!!selected[word]}
                  onChange={(_, data) => setSelected((prev) => ({ ...prev, [word]: !!data.checked }))}
                />
              ))}
              <Button appearance="primary" onClick={saveVocabulary} disabled={!selectedWords.length}>
                导入词库（{selectedWords.length}）
              </Button>
            </div>
          </div>
        </Card>
      ) : null}
    </div>
  );
}
