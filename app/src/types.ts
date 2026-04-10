export type AppPage = "import" | "vocabulary" | "learning" | "settings";

export type ImportImageInput =
  | { kind: "file_path"; value: string }
  | { kind: "base64"; value: string; file_name?: string };

export interface ImportImageResponse {
  image_id: string;
  original_path: string;
  preview_path: string;
}

export interface OcrToken {
  text: string;
  confidence: number;
  bbox: number[][];
}

export interface RunOcrResponse {
  image_id: string;
  tokens: OcrToken[];
  cleaned: string[];
  warning?: string | null;
}

export interface RunOcrBatchItem {
  image_id: string;
  tokens: OcrToken[];
  cleaned: string[];
  warning?: string | null;
  error?: string | null;
}

export interface RunOcrBatchResponse {
  items: RunOcrBatchItem[];
}

export interface SaveVocabularyRequest {
  words: string[];
  import_date: string;
  image_id?: string | null;
  image_ids?: string[] | null;
  keep_context: boolean;
}

export interface SaveVocabularyResponse {
  inserted: string[];
  skipped: string[];
}

export interface VocabularyItem {
  id: number;
  word: string;
  import_date: string;
  is_learned: boolean;
  source_image_preview_path?: string | null;
}

export interface VocabularyGroup {
  date: string;
  words: VocabularyItem[];
}

export interface ListVocabularyResponse {
  groups: VocabularyGroup[];
}

export interface ListVocabularyRequest {
  date?: string | null;
  query?: string | null;
}

export interface GenerateLearningRequest {
  words: string[];
  prompt: string;
  mode: "article" | "quiz" | "dialog";
}

export interface GenerateLearningResponse {
  request_id: string;
}

export interface LearningChunkEvent {
  request_id: string;
  chunk: string;
}

export interface LearningDoneEvent {
  request_id: string;
  content: string;
}

export interface LearningErrorEvent {
  request_id: string;
  error: string;
}

export interface LookupWordResponse {
  word: string;
  meaning: string;
  phonetic?: string | null;
  source: string;
  cached: boolean;
}

export interface LlmConfig {
  provider: string;
  base_url: string;
  api_key: string;
  model: string;
}

export interface OcrConfig {
  python_path: string;
  model_dir?: string | null;
  lang: string;
}

export interface UiConfig {
  theme: "dark" | "light";
  keep_source_image_default: boolean;
}

export interface AppConfig {
  llm: LlmConfig;
  ocr: OcrConfig;
  app: UiConfig;
}
