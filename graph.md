# 英语学习软件架构图（Mermaid）

下面是可直接渲染的 Mermaid 架构图与数据流。

```mermaid
graph TD
    %% style
    classDef ui fill:#e1f5fe,stroke:#0288d1,color:#111;
    classDef ipc fill:#fff3e0,stroke:#f57c00,color:#111;
    classDef core fill:#e8f5e9,stroke:#388e3c,color:#111;
    classDef data fill:#f3e5f5,stroke:#7b1fa2,color:#111;
    classDef ext fill:#ffebee,stroke:#d32f2f,color:#111;

    subgraph UI["表现层 UI (Vue/React)"]
        A1["图像导入与校对区"]:::ui
        A2["词库日历视图区"]:::ui
        A3["AI 沉浸学习区"]:::ui
    end

    subgraph IPC["通信层 IPC (Tauri/Electron)"]
        B1["系统剪贴板监听器"]:::ipc
        B2["前后端事件总线 Event Bus"]:::ipc
    end

    subgraph CORE["核心业务层 (Rust/C#/Node.js)"]
        C1["提纯引擎: OCR 调度 + 清洗规则"]:::core
        C2["去重引擎: 日级唯一性校验"]:::core
        C3["AI 激活引擎: Prompt 组装解析"]:::core
    end

    subgraph DATA["数据层 (SQLite)"]
        D1[("User_Vocabulary 表")]:::data
        D2[("本地上下文原图缓存")]:::data
    end

    subgraph EXT["外部服务层"]
        E1["PaddleOCR 本地离线引擎"]:::ext
        E2["大语言模型 API (联网)"]:::ext
    end

    %% 阶段一：提纯
    A1 -- "1. Ctrl+V 粘贴图片" --> B1
    B1 -- "2. 传递图片数据" --> B2
    B2 -- "3. 触发识别" --> C1
    C1 -- "4. 调用 OCR" --> E1
    E1 -. "5. 返回原始文本" .-> C1
    C1 -- "6. 清洗并返回结果" --> B2
    B2 -- "7. 渲染候选列表" --> A1

    %% 阶段二：沉淀
    A1 -- "8. 用户勾选确认" --> B2
    B2 -- "9. 提交入库" --> C2
    C2 -- "10. 插入并查重" --> D1
    C2 -- "11. 保存原图" --> D2
    D1 -. "12. 刷新词库状态" .-> A2

    %% 阶段三：激活
    A2 -- "13. 选词进入学习" --> A3
    A3 -- "14. 提交 Prompt + 生词" --> B2
    B2 -- "15. 封装上下文" --> C3
    C3 -- "16. 发送 HTTPS 请求" --> E2
    E2 -. "17. 返回流式文本" .-> C3
    C3 -- "18. 生词高亮匹配" --> B2
    B2 -- "19. 实时渲染文本流" --> A3
```

## 导读（简版）

- `UI` 负责交互展示，不承担重逻辑。
- `IPC` 负责前后端事件传递与桥接。
- `CORE` 承担 OCR 清洗、日级去重、AI 组装三个核心能力。
- `DATA` 用唯一索引保障 `word + import_date` 单日不重复。
- `EXT` 把 OCR 与大模型做成可替换的外部能力，便于后续迭代。
