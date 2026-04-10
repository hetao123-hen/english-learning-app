import { create } from "zustand";
import type { AppPage, ImportImageResponse } from "../types";

interface AppStore {
  page: AppPage;
  setPage: (page: AppPage) => void;
  selectedWords: string[];
  setSelectedWords: (words: string[]) => void;
  importedImage?: ImportImageResponse;
  setImportedImage: (image?: ImportImageResponse) => void;
}

export const useAppStore = create<AppStore>((set) => ({
  page: "import",
  setPage: (page) => set({ page }),
  selectedWords: [],
  setSelectedWords: (selectedWords) => set({ selectedWords }),
  importedImage: undefined,
  setImportedImage: (importedImage) => set({ importedImage }),
}));

