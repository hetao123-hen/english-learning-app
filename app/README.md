# English Learning App (Windows MVP)

Desktop app built with:

- `Tauri v2` + `React + TypeScript + Vite`
- `Fluent UI v9`, `Zustand`, `TanStack Query`, `React Hook Form`
- `SQLite (rusqlite bundled)`
- Local OCR worker (`Python + PaddleOCR`)
- OpenAI-compatible LLM integration (default DeepSeek schema)

## Features

- Import image from local file path or file picker
- OCR extraction + candidate cleaning + manual selection
- Daily deduplicated vocabulary storage (`UNIQUE(word_normalized, import_date)`)
- Vocabulary listing by date with search
- Prompt-driven learning generation with streaming chunks via Tauri events
- Click highlighted words for instant meaning lookup (with cache table)
- Settings page for local config (`llm`, `ocr`, `app`)
- First-run wizard: when API key is empty, app opens quick setup dialog automatically

## Run locally

### 1. Requirements

- Node.js LTS
- Rust toolchain
- Python 3.10+

Install OCR dependency:

```bash
pip install paddleocr paddlepaddle
```

If your Python version does not support `paddlepaddle` (for example Python 3.14), install fallback OCR runtime:

```bash
pip install rapidocr-onnxruntime onnxruntime
```

`ocr_worker.py` will try PaddleOCR first and automatically fallback to RapidOCR.

### 2. Install dependencies

```bash
npm install
```

### 3. Start desktop app

```bash
npm run tauri dev
```

Optional: pre-seed API key before first launch:

```bash
set DEEPSEEK_API_KEY=your_key_here
```

## Build

```bash
npm run tauri build
```

Configured bundle targets:

- `nsis` installer
- portable zip is generated manually from release binary

## Test

Frontend unit tests:

```bash
npm run test
```

Rust tests:

```bash
cd src-tauri
cargo test
```

## IPC Contract Implemented

- `import_image(input) -> { image_id, original_path, preview_path }`
- `run_ocr(image_id) -> { image_id, tokens, cleaned, warning }`
- `save_vocabulary(payload) -> { inserted, skipped }`
- `list_vocabulary(payload) -> { groups }`
- `generate_learning_content(payload) -> { request_id }` + events:
  - `learning-chunk`
  - `learning-done`
  - `learning-error`
- `lookup_word(word) -> { word, meaning, phonetic, source, cached }`
- `get_config() / update_config(config)`

## Data Files

Runtime data directory is under Tauri app data dir:

- `english_learning.sqlite`
- `config.json`
- `assets/` (imported images and previews)
