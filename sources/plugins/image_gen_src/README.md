# Hecos Image Generation

Multi-provider AI image generator supporting local Stable Diffusion/Flux backends and cloud APIs.

## Key Features

- **Priority Provider Chain**: Prefers local GPU backends (ComfyUI, A1111, Forge) with automatic fallback to configured cloud providers.
- **Direct Chat Integration**: Renders generated images inline in chat with gallery storage in `hecos/media/images`.
- **Provider Diagnostics**: Built-in status probing to verify backend readiness before generation.

## Commands & Voice Examples

| Command | Aliases | Description |
| :--- | :--- | :--- |
| `/img <prompt>` | `/image`, `/photo`, `/foto` | Generate an image directly from a text prompt |

- **Voice / Chat**: *"Generate a futuristic neon desk setup"* or *"Check local image generator status"*.

## Configuration & Dependencies

- Configure endpoints, default resolution, steps, and API keys in **Central Hub → Image Generation**.
