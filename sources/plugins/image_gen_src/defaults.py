"""
image_gen package — Transparent Default AI Directives, Triggers & Anti-Hallucination Prompts.

Every guard instruction, trigger phrase, and per-turn limit used by the runtime
anti-hallucination guard and tool-limit checker lives here as an inspectable,
editable, and resettable default persisted in image_gen.toml.
"""
from __future__ import annotations

DEFAULT_IMAGE_GEN_ANTI_HALLUCINATION_PROMPT: str = (
    "[SYSTEM GUARD — IMAGE_GEN]: The user asked for one or more images/photos "
    "(or your reply implied images were generated/sent), but NO `IMAGE_GEN__generate_image` "
    "tool call or `/img` command was executed in this turn — so NO image actually exists!\n"
    "Do NOT claim you generated or sent images in plain text, and NEVER invent fake file paths or URLs.\n"
    "Invoke `IMAGE_GEN__generate_image(prompt=...)` (leaving `provider` and `model` empty so the active preset is used) "
    "OR emit `/img <detailed visual prompt>` on its own line NOW."
)

# Comma-separated phrases/keywords that identify an image-generation request for the deterministic guard.
# Users can freely add natural or custom phrases (e.g. "mandami una foto", "stampami una foto", etc.)
# directly from Image Gen -> Directives / Override.
DEFAULT_IMAGE_GEN_TRIGGER_PHRASES: str = (
    "foto, fotografie, fotografia, immagine, immagini, selfie, ritratto, ritratti, "
    "illustrazione, illustrazioni, disegno, disegni, scatto, scatti, "
    "photo, photos, picture, pictures, image, images, portrait, portraits, "
    "mandami una foto, fammi una foto, generami una foto, fammi vedere una foto"
)

DEFAULT_IMAGE_GEN_DEFAULT_LIMIT: int = 1
DEFAULT_IMAGE_GEN_MAX_PER_TURN: int = 20

# Concise placeholder inserted into LLM conversation history in place of stripped
# [[IMG:...]] / /img syntax so multi-turn chats remember real tool calls happened
# without causing the model to echo raw tags or imitate tool-less hallucinations.
DEFAULT_IMAGE_GEN_HISTORY_MARKER: str = "[Generated {count} image(s) via IMAGE_GEN tool]"


def get_image_gen_ui_defaults() -> dict[str, object]:
    """Return default editable directive strings & limits for the Image Gen Directives tab."""
    return {
        "anti_hallucination_guard_enabled": True,
        "anti_hallucination_prompt": DEFAULT_IMAGE_GEN_ANTI_HALLUCINATION_PROMPT,
        "trigger_phrases": DEFAULT_IMAGE_GEN_TRIGGER_PHRASES,
        "default_per_turn_limit": DEFAULT_IMAGE_GEN_DEFAULT_LIMIT,
        "max_images_per_turn": DEFAULT_IMAGE_GEN_MAX_PER_TURN,
    }
