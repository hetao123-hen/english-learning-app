import { Card } from "@fluentui/react-components";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { FirstRunWizard } from "./components/FirstRunWizard";
import { SideNav } from "./components/SideNav";
import { api } from "./lib/tauriApi";
import { ImportPage } from "./pages/ImportPage";
import { LearningPage } from "./pages/LearningPage";
import { SettingsPage } from "./pages/SettingsPage";
import { VocabularyPage } from "./pages/VocabularyPage";
import { useAppStore } from "./store/useAppStore";
import type { AppConfig } from "./types";

export default function App() {
  const page = useAppStore((state) => state.page);
  const setPage = useAppStore((state) => state.setPage);
  const [showFirstRun, setShowFirstRun] = useState(false);

  const configQuery = useQuery({
    queryKey: ["app-config"],
    queryFn: () => api.getConfig(),
  });

  useEffect(() => {
    if (!configQuery.data) return;
    if (!configQuery.data.llm.api_key.trim()) {
      setShowFirstRun(true);
    }
  }, [configQuery.data]);

  function onSavedConfig(config: AppConfig) {
    configQuery.refetch();
    if (config.llm.api_key.trim()) {
      setShowFirstRun(false);
    }
  }

  return (
    <div className="app-shell">
      <SideNav />
      <main className="app-content">
        {page === "import" ? <ImportPage /> : null}
        {page === "vocabulary" ? <VocabularyPage /> : null}
        {page === "learning" ? <LearningPage /> : null}
        {page === "settings" ? <SettingsPage /> : null}

        <Card className="footer-card">
          Windows MVP · Tauri + React + SQLite + PaddleOCR/RapidOCR + OpenAI-Compatible
        </Card>
      </main>

      {configQuery.data ? (
        <FirstRunWizard
          open={showFirstRun}
          config={configQuery.data}
          onClose={() => setShowFirstRun(false)}
          onSaved={onSavedConfig}
          goSettings={() => setPage("settings")}
        />
      ) : null}
    </div>
  );
}

