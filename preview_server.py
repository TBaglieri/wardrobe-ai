from __future__ import annotations

import base64
import json
import mimetypes
import os
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import requests

ROOT = Path(__file__).resolve().parent
ENV_PATH = ROOT / ".env.local"
CATEGORY_ORDER = ["Top", "Bottom", "Layer", "Shoes", "Accessories"]
WARDROBE_CATEGORY_ORDER = ["top", "bottom", "outerwear", "shoes", "accessories"]
TRIPO_BASE_URL = "https://api.tripo3d.ai/v2/openapi"


def load_env() -> None:
    if not ENV_PATH.exists():
        return

    for line in ENV_PATH.read_text().splitlines():
        if not line or line.lstrip().startswith("#") or "=" not in line:
            continue

        key, value = line.split("=", 1)
        os.environ.setdefault(key, value)


def safe_text(value: Any, fallback: str = "Not provided") -> str:
    if not isinstance(value, str):
        return fallback

    value = value.strip()
    return value[:900] if value else fallback


def normalize_category(category: Any) -> str:
    value = str(category or "").lower().strip()

    if value in {"accessory", "accessories", "hat", "jewelry", "watch", "bag"}:
        return "accessories"
    if value in {"bottom", "bottoms", "pants", "jeans", "trousers", "shorts", "skirt"}:
        return "bottom"
    if value in {"jacket", "layer", "outerwear", "coat", "hoodie"}:
        return "outerwear"
    if value in {"shoe", "shoes", "sneaker", "sneakers", "boots"}:
        return "shoes"

    return "top"


# Defaults live here so the fallback outfit can be tuned without touching API code.
def build_default_outfit(style: str = "") -> dict[str, str]:
    style_text = style.lower()
    is_summer = "summer" in style_text
    is_streetwear = "street" in style_text or "hoodie" in style_text
    is_minimal = "minimal" in style_text

    return {
        "top": (
            "clean neutral relaxed hoodie"
            if is_streetwear
            else "plain breathable neutral t-shirt"
            if is_summer
            else "plain fitted or relaxed neutral t-shirt"
        ),
        "bottom": "straight-leg neutral trousers" if is_minimal else "straight-leg medium wash jeans",
        "outerwear": "no outerwear unless needed for styling" if is_summer else "light neutral jacket that complements the outfit",
        "shoes": "simple clean white sneakers",
        "accessories": "minimal accessories such as a subtle watch or small chain",
    }


def get_selected_garments(outfit: dict[str, Any]) -> list[dict[str, Any]]:
    garments = [item for item in outfit.values() if isinstance(item, dict) and item.get("imageUrl")]

    def sort_key(item: dict[str, Any]) -> int:
        category = item.get("category")
        try:
            return CATEGORY_ORDER.index(category)
        except ValueError:
            return 99

    return sorted(garments, key=sort_key)[:15]


def get_wardrobe_items(outfit: dict[str, Any]) -> list[dict[str, Any]]:
    items = []
    for item in outfit.values():
        if not isinstance(item, dict) or not item.get("name"):
            continue

        items.append(
            {
                "category": normalize_category(item.get("category")),
                "name": safe_text(item.get("name")),
                "sourceCategory": item.get("category"),
            }
        )

    return sorted(items, key=lambda item: WARDROBE_CATEGORY_ORDER.index(item["category"]))[:12]


# User wardrobe items are merged with defaults so generation always has a complete outfit.
def merge_outfit_with_defaults(
    user_items: list[dict[str, Any]],
    defaults: dict[str, str],
) -> list[dict[str, Any]]:
    merged: dict[str, dict[str, Any]] = {}

    for item in user_items:
        merged.setdefault(item["category"], item)

    for category in WARDROBE_CATEGORY_ORDER:
        merged.setdefault(
            category,
            {
                "category": category,
                "isDefault": True,
                "name": defaults[category],
            },
        )

    return [merged[category] for category in WARDROBE_CATEGORY_ORDER]


def build_final_outfit_description(items: list[dict[str, Any]]) -> str:
    return "; ".join(
        f"{item['category']}: {safe_text(item.get('name'))} ({'default' if item.get('isDefault') else 'user wardrobe item'})"
        for item in items
    )


def wardrobe_use_instruction(user_items: list[dict[str, Any]]) -> str:
    if not user_items:
        return "No user wardrobe items were provided, so generate a cohesive complete default outfit."

    if len(user_items) == 1:
        return (
            f"The main focus of the outfit should be {safe_text(user_items[0].get('name'))}, "
            "and the rest of the outfit should be completed with matching default wardrobe pieces."
        )

    names = ", ".join(safe_text(item.get("name")) for item in user_items)
    return f"Use all provided wardrobe items when possible: {names}. Fill only missing categories with cohesive default pieces."


# This is the final prompt assembly point for the wardrobe/virtual-try-on mode.
def build_wardrobe_generation_prompt(
    outfit: dict[str, Any],
    body_profile: dict[str, Any],
) -> dict[str, Any]:
    style = safe_text(body_profile.get("clothingNotes"), "")
    user_items = get_wardrobe_items(outfit)
    defaults = build_default_outfit(style)
    final_outfit = merge_outfit_with_defaults(user_items, defaults)
    final_description = build_final_outfit_description(final_outfit)
    model_description = ", ".join(
        [
            f"{safe_text(body_profile.get('gender'), 'adult')} presentation",
            f"{safe_text(body_profile.get('ethnicity'))} heritage",
            f"{safe_text(body_profile.get('height'))} inches tall",
            f"{safe_text(body_profile.get('weight'))} pounds",
        ]
    )
    additions = " ".join(
        part
        for part in [
            f"The overall outfit style should feel like {style}." if style else "",
            f"The model should be {model_description}.",
        ]
        if part
    )

    # The 3D/virtual-try-on behavior is emphasized here so garments contour to the body.
    prompt = f"""
Create a realistic full-body 3D fashion model image of a person wearing a complete styled outfit. The outfit should include: {final_description}. The model must be visible from head to toe, standing naturally, centered in the frame, with the full outfit clearly visible. The clothing should conform naturally to the model's body like a virtual try-on or 3D fashion preview, with realistic fit, drape, folds, fabric texture, and silhouette. The image should look like realistic fashion photography or a polished 3D fashion render with clean lighting, realistic proportions, and a simple background. The requested wardrobe items should be preserved as the main styling elements when provided. Any missing outfit pieces should be filled with cohesive default pieces so the result looks like a complete outfit. Do not generate an isolated product image. Do not crop the body. Do not show only a single clothing item by itself. Do not make the clothes look pasted on, floating, or disconnected from the body.

{wardrobe_use_instruction(user_items)}
{additions}

Avoid: cropped body, isolated product, flat lay, clothing only, empty outfit, mannequin-only output, close-up, shoes only, torso only, missing feet, missing hands, extra limbs, distorted anatomy, blurry, low quality, deformed face, unrealistic proportions, floating clothing, pasted clothing, disconnected garments, stiff unnatural fit, bad draping, clipping through body.
""".strip()

    return {
        "defaults": defaults,
        "finalOutfit": final_outfit,
        "finalOutfitDescription": final_description,
        "prompt": prompt,
        "userItems": user_items,
    }


def build_prompt(
    garments: list[dict[str, Any]],
    outfit: dict[str, Any],
    body_profile: dict[str, Any],
) -> str:
    wardrobe_prompt = build_wardrobe_generation_prompt(outfit, body_profile)
    garment_list = "\n".join(
        f"{index + 1}. {safe_text(garment.get('category'))}: {safe_text(garment.get('name'))}"
        for index, garment in enumerate(garments)
    )

    return f"""
Create a polished wardrobe preview and virtual try-on preview.

Reference image 1 is the model/person/body source. If it is an uploaded person photo, preserve the person's identity, face, skin tone, pose, body proportions, and visible body details as closely as possible. If it is a default Sketchfab mannequin, use it only as a neutral 3D pose, scale, and body-shape guide.

Body profile:
- Gender/presentation: {safe_text(body_profile.get("gender"))}
- Ethnicity/heritage to represent: {safe_text(body_profile.get("ethnicity"))}
- Height: {safe_text(body_profile.get("height"))} inches
- Weight: {safe_text(body_profile.get("weight"))} pounds
- Body notes: {safe_text(body_profile.get("bodyNotes"))}
- Model source: {safe_text(body_profile.get("modelSource"))}

If the model source is a default Sketchfab model, reference image 1 is a synthetic mannequin render. Treat it as a pose, scale, and body-shape guide, not a real identity. Create a photorealistic adult model who matches the selected gender/presentation and ethnicity/heritage.

Reference images 2 and onward are user wardrobe items when provided. Preserve those user-provided items as the main styling elements, matching each item's color, cut, fabric, pattern, logos, and silhouette when possible. If no user wardrobe image is provided, use the default outfit pieces below.

User-provided wardrobe references:
{garment_list or "No user wardrobe reference images were provided."}

Completed outfit:
{wardrobe_prompt["finalOutfitDescription"]}

Wardrobe generation prompt:
{wardrobe_prompt["prompt"]}

Output requirements:
- Full-body 3D outfit model, head-to-toe visible, standing pose, centered in frame.
- All clothing clearly visible with realistic fit, drape, folds, proportions, and silhouette.
- Clean upscale wardrobe-app aesthetic, realistic lighting, and natural background.
- No product-only image, no flat lay, no cropped body, no extra people, no duplicate bodies, no watermarks, no text labels.
- If items conflict, prioritize outerwear over tops, tops over bottoms, shoes, then accessories.
""".strip()


def build_3d_prompt(outfit: dict[str, Any], body_profile: dict[str, Any]) -> str:
    wardrobe_prompt = build_wardrobe_generation_prompt(outfit, body_profile)

    prompt = " ".join(
        [
            wardrobe_prompt["prompt"],
            "Generate as one complete full-body 3D outfit model, not an isolated garment or product asset.",
            "The clothes must be part of the body presentation: naturally fitted, wrapped around the torso/legs/feet, with believable fabric folds and no floating or pasted-on garments.",
            "Neutral standing pose, complete head-to-toe body, centered, mobile-friendly geometry, clean topology, PBR texture, no base, no text, no watermark.",
        ]
    )

    return prompt[:1800]


def tripo_request(
    path: str,
    api_key: str,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
) -> dict[str, Any]:
    response = requests.request(
        method,
        f"{TRIPO_BASE_URL}{path}",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
        json=payload,
        timeout=90,
    )

    try:
        data = response.json()
    except ValueError:
        data = {"message": response.text[:800]}

    if not response.ok:
        raise RuntimeError(
            f"Tripo returned {response.status_code}: {data.get('message', response.reason)}"
        )

    return data


def poll_tripo_task(task_id: str, api_key: str) -> dict[str, Any] | None:
    for _ in range(30):
        payload = tripo_request(f"/task/{task_id}", api_key)
        task = payload.get("data") or {}
        status = task.get("status")

        if status == "success":
            return task

        if status in {"failed", "banned", "expired", "cancelled", "unknown"}:
            raise RuntimeError(f"Tripo task {status}.")

        time.sleep(3)

    return None


def image_to_file_tuple(image_url: str, name: str, index: int) -> tuple[str, bytes, str]:
    if image_url.startswith("data:"):
        header, payload = image_url.split(",", 1)
        mime_type = header.split(";", 1)[0].replace("data:", "") or "image/png"
        extension = mimetypes.guess_extension(mime_type) or ".png"
        return f"{index}-{name}{extension}", base64.b64decode(payload), mime_type

    response = requests.get(image_url, timeout=30)
    response.raise_for_status()
    mime_type = response.headers.get("content-type", "image/jpeg").split(";", 1)[0]

    if not mime_type.startswith("image/"):
        raise ValueError(f"{name} did not resolve to an image.")

    extension = mimetypes.guess_extension(mime_type) or ".jpg"
    return f"{index}-{name}{extension}", response.content, mime_type


class PreviewHandler(SimpleHTTPRequestHandler):
    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_POST(self) -> None:
        if self.path == "/api/try-on":
            try:
                self.handle_try_on()
            except Exception as error:  # noqa: BLE001
                self.send_json(
                    {
                        "success": False,
                        "message": f"AI try-on failed: {error}",
                    },
                    500,
                )
            return

        if self.path == "/api/generate-3d":
            try:
                self.handle_generate_3d()
            except Exception as error:  # noqa: BLE001
                self.send_json(
                    {
                        "success": False,
                        "message": f"3D generation failed: {error}",
                    },
                    500,
                )
            return

        self.send_error(404)

    def handle_try_on(self) -> None:
        api_key = os.environ.get("OPENAI_API_KEY")
        if not api_key:
            self.send_json(
                {
                    "success": False,
                    "message": "OPENAI_API_KEY is missing from .env.local.",
                },
                400,
            )
            return

        content_length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(content_length) or b"{}")
        outfit = payload.get("outfit") or {}
        garments = get_selected_garments(outfit)

        if not payload.get("modelImageUrl"):
            self.send_json({"success": False, "message": "Model image is missing."}, 400)
            return

        files = [
            (
                "image[]",
                image_to_file_tuple(payload["modelImageUrl"], "model-reference", 1),
            )
        ]

        for index, garment in enumerate(garments, start=2):
            files.append(
                (
                    "image[]",
                    image_to_file_tuple(
                        garment["imageUrl"],
                        f"{safe_text(garment.get('category'), 'garment').lower()}-{safe_text(garment.get('name'), 'item')}",
                        index,
                    ),
                )
            )

        model = os.environ.get("OPENAI_IMAGE_MODEL", "gpt-image-1-mini")
        quality = os.environ.get("OPENAI_IMAGE_QUALITY", "medium")
        data = {
            "background": "auto",
            "model": model,
            "output_format": "png",
            "prompt": build_prompt(garments, outfit, payload.get("bodyProfile") or {}),
            "quality": quality,
            "size": "1024x1536",
        }

        response = requests.post(
            "https://api.openai.com/v1/images/edits",
            headers={"Authorization": f"Bearer {api_key}"},
            data=data,
            files=files,
            timeout=180,
        )

        if not response.ok:
            try:
                details = response.json()
            except ValueError:
                details = response.text[:800]

            self.send_json(
                {
                    "success": False,
                    "message": f"OpenAI returned {response.status_code}: {details}",
                },
                response.status_code,
            )
            return

        result = response.json()
        image_base64 = (result.get("data") or [{}])[0].get("b64_json")
        if not image_base64:
            self.send_json(
                {
                    "success": False,
                    "message": "OpenAI completed the request but did not return image data.",
                },
                502,
            )
            return

        self.send_json(
            {
                "generatedImageUrl": f"data:image/png;base64,{image_base64}",
                "message": f"Generated a virtual try-on preview with {model} using {len(garments) or 'default'} wardrobe reference{'s' if len(garments) != 1 else ''}.",
                "success": True,
                "usage": result.get("usage"),
            }
        )

    def handle_generate_3d(self) -> None:
        api_key = os.environ.get("TRIPO_API_KEY")
        if not api_key or "your_tripo" in api_key:
            self.send_json(
                {
                    "success": False,
                    "needsApiKey": True,
                    "message": "Add TRIPO_API_KEY to .env.local, then restart this preview server to enable 3D model generation.",
                },
                400,
            )
            return

        content_length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(content_length) or b"{}")
        outfit = payload.get("outfit") or {}
        garments = get_selected_garments(outfit)

        model_version = os.environ.get("TRIPO_MODEL_VERSION", "v3.0-20250812")
        create_response = tripo_request(
            "/task",
            api_key,
            "POST",
            {
                "type": "text_to_model",
                "prompt": build_3d_prompt(outfit, payload.get("bodyProfile") or {}),
                "model_version": model_version,
                "texture": True,
                "texture_quality": "standard",
                "pbr": True,
                "smart_low_poly": True,
                "face_limit": 45000,
                "auto_size": True,
            },
        )
        task_id = (create_response.get("data") or {}).get("task_id")
        if not task_id:
            raise RuntimeError(create_response.get("message") or "Tripo did not return a task id.")

        task = poll_tripo_task(task_id, api_key)
        if not task:
            self.send_json(
                {
                    "success": True,
                    "status": "running",
                    "taskId": task_id,
                    "message": "3D model generation started. It is still processing, so try again in a moment.",
                }
            )
            return

        output = task.get("output") or {}
        model_url = output.get("pbr_model") or output.get("model") or output.get("base_model")
        if not model_url:
            raise RuntimeError("Tripo finished but did not return a model URL.")

        self.send_json(
            {
                "success": True,
                "status": task.get("status"),
                "taskId": task_id,
                "generatedModelUrl": model_url,
                "previewImageUrl": output.get("rendered_image"),
                "consumedCredit": task.get("consumed_credit"),
                "message": f"Full-body 3D outfit model generated with {len(garments) or 'default'} wardrobe item{'s' if len(garments) != 1 else ''}. You can rotate and inspect it below.",
            }
        )

    def send_json(self, payload: dict[str, Any], status: int = 200) -> None:
        encoded = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)


def main() -> None:
    os.chdir(ROOT)
    load_env()
    server = ThreadingHTTPServer(("127.0.0.1", 3000), PreviewHandler)
    print("Wardrobe AI preview server: http://127.0.0.1:3000/preview.html")
    server.serve_forever()


if __name__ == "__main__":
    main()
