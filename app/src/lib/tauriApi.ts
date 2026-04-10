import { invoke } from "@tauri-apps/api/core";
import type {
  AppConfig,
  GenerateLearningRequest,
  GenerateLearningResponse,
  ImportImageInput,
  ImportImageResponse,
  RunOcrBatchResponse,
  ListVocabularyRequest,
  ListVocabularyResponse,
  LookupWordResponse,
  RunOcrResponse,
  SaveVocabularyRequest,
  SaveVocabularyResponse,
} from "../types";

export const api = {
  importImage: (input: ImportImageInput) =>
    invoke<ImportImageResponse>("import_image", { input }),
  runOcr: (imageId: string, timeoutSeconds = 25) =>
    invoke<RunOcrResponse>("run_ocr_safe", { imageId, timeoutSeconds }),
  runOcrBatch: (imageIds: string[], timeoutSeconds = 45) =>
    invoke<RunOcrBatchResponse>("run_ocr_batch", { imageIds, timeoutSeconds }),
  saveVocabulary: (payload: SaveVocabularyRequest) =>
    invoke<SaveVocabularyResponse>("save_vocabulary", { payload }),
  listVocabulary: (payload: ListVocabularyRequest) =>
    invoke<ListVocabularyResponse>("list_vocabulary", { payload }),
  generateLearningContent: (payload: GenerateLearningRequest) =>
    invoke<GenerateLearningResponse>("generate_learning_content", { payload }),
  lookupWord: (word: string) => invoke<LookupWordResponse>("lookup_word", { word }),
  getConfig: () => invoke<AppConfig>("get_config"),
  updateConfig: (config: AppConfig) => invoke<AppConfig>("update_config", { config }),
};
