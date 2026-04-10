import argparse
import json
import sys
from pathlib import Path
from typing import Any


def init_paddle(lang: str, model_dir: str | None):
    from paddleocr import PaddleOCR

    kwargs: dict[str, Any] = {"lang": lang}
    if model_dir:
        kwargs["det_model_dir"] = model_dir
        kwargs["rec_model_dir"] = model_dir
    return PaddleOCR(**kwargs)


def init_rapid():
    from rapidocr_onnxruntime import RapidOCR

    return RapidOCR()


def run_single_with_paddle(engine, image_path: str):
    result = engine.ocr(image_path, cls=True)
    tokens = []
    for line in result or []:
        for item in line or []:
            bbox = item[0]
            text = item[1][0]
            conf = float(item[1][1])
            tokens.append({"text": text, "confidence": conf, "bbox": bbox})
    return {"tokens": tokens, "warning": None, "error": None}


def run_single_with_rapid(engine, image_path: str):
    result, _ = engine(image_path)
    tokens = []
    for item in result or []:
        bbox = item[0]
        text = item[1]
        conf = float(item[2]) if len(item) > 2 else 0.9
        tokens.append({"text": text, "confidence": conf, "bbox": bbox})
    return {
        "tokens": tokens,
        "warning": "Paddle backend unavailable, fallback to RapidOCR.",
        "error": None,
    }


def run_single(image_path: str, lang: str, model_dir: str | None):
    try:
        paddle = init_paddle(lang, model_dir)
        return run_single_with_paddle(paddle, image_path)
    except Exception:
        try:
            rapid = init_rapid()
            return run_single_with_rapid(rapid, image_path)
        except Exception as err:
            return {"tokens": [], "warning": None, "error": f"OCR backend unavailable: {err}"}


def run_batch(batch_json_path: str, lang: str, model_dir: str | None):
    items = json.loads(Path(batch_json_path).read_text(encoding="utf-8"))
    out_items: list[dict[str, Any]] = []

    backend = None
    engine = None
    try:
        engine = init_paddle(lang, model_dir)
        backend = "paddle"
    except Exception:
        try:
            engine = init_rapid()
            backend = "rapid"
        except Exception as err:
            for item in items:
                out_items.append(
                    {
                        "image_id": item["image_id"],
                        "tokens": [],
                        "warning": None,
                        "error": f"OCR backend unavailable: {err}",
                    }
                )
            return {"items": out_items}

    for item in items:
        image_id = item["image_id"]
        image_path = item["image_path"]
        if not Path(image_path).exists():
            out_items.append(
                {"image_id": image_id, "tokens": [], "warning": None, "error": "image not found"}
            )
            continue
        try:
            if backend == "paddle":
                data = run_single_with_paddle(engine, image_path)
            else:
                data = run_single_with_rapid(engine, image_path)
            out_items.append(
                {
                    "image_id": image_id,
                    "tokens": data["tokens"],
                    "warning": data["warning"],
                    "error": data["error"],
                }
            )
        except Exception as err:
            out_items.append(
                {
                    "image_id": image_id,
                    "tokens": [],
                    "warning": None,
                    "error": f"OCR failed: {err}",
                }
            )

    return {"items": out_items}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", default=None)
    parser.add_argument("--batch-json", default=None)
    parser.add_argument("--lang", default="en")
    parser.add_argument("--model-dir", default=None)
    args = parser.parse_args()

    if args.batch_json:
        payload = run_batch(args.batch_json, args.lang, args.model_dir)
        print(json.dumps(payload, ensure_ascii=False))
        return

    if not args.image:
        print(json.dumps({"tokens": [], "warning": None, "error": "missing --image"}))
        sys.exit(0)

    image_path = Path(args.image)
    if not image_path.exists():
        print(json.dumps({"tokens": [], "warning": None, "error": "image not found"}))
        sys.exit(0)

    payload = run_single(str(image_path), args.lang, args.model_dir)
    print(json.dumps(payload, ensure_ascii=False))


if __name__ == "__main__":
    main()

