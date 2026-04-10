import { Button, Tooltip } from "@fluentui/react-components";
import {
  ArrowUploadRegular,
  BookRegular,
  BrainCircuitRegular,
  SettingsRegular,
} from "@fluentui/react-icons";
import { useAppStore } from "../store/useAppStore";
import type { AppPage } from "../types";
import type { JSX } from "react";

const NAV_ITEMS: Array<{ page: AppPage; icon: JSX.Element; label: string }> = [
  { page: "import", icon: <ArrowUploadRegular />, label: "导入" },
  { page: "vocabulary", icon: <BookRegular />, label: "词库" },
  { page: "learning", icon: <BrainCircuitRegular />, label: "学习" },
  { page: "settings", icon: <SettingsRegular />, label: "设置" },
];

export function SideNav() {
  const page = useAppStore((state) => state.page);
  const setPage = useAppStore((state) => state.setPage);

  return (
    <aside className="side-nav">
      <h1 className="app-title">英语碎片学习器</h1>
      <div className="nav-buttons">
        {NAV_ITEMS.map((item) => (
          <Tooltip key={item.page} content={item.label} relationship="description">
            <Button
              appearance={page === item.page ? "primary" : "subtle"}
              icon={item.icon}
              className="nav-btn"
              onClick={() => setPage(item.page)}
            >
              {item.label}
            </Button>
          </Tooltip>
        ))}
      </div>
    </aside>
  );
}
