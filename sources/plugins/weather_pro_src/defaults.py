"""
weather_pro — Transparent Default AI Directives & Anti-Hallucination Prompts.

Every instruction sent to the LLM or enforced by runtime guards lives here as an
inspectable, editable, and resettable default persisted in weather_pro.toml and
synced to routing_override.yaml.
"""
from __future__ import annotations


DEFAULT_WEATHER_PRO_ROUTING_OVERRIDE: str = (
    "You have real live access to Weather Pro via `WEATHER_PRO__*` tools and direct `/weather` / `/forecast` slash commands.\n"
    "ALWAYS call `WEATHER_PRO__get_current_weather(city=...)` or `WEATHER_PRO__get_weather_forecast(city=..., days=...)` "
    "(or emit `/weather [city]` / `/meteo [city]` / `/forecast [city]` / `/previsioni [city]` on its own line) "
    "whenever the user asks about current weather, temperatures, rain, wind, UV, or forecasts.\n"
    "- If the user does NOT name a city, pass `city=''` (empty string) or emit `/weather` / `/forecast` with no arguments so Hecos uses the configured User Profile address/city automatically.\n"
    "- NEVER invent weather temperatures or forecast data from memory, and NEVER use `EXECUTOR` scripts to fetch or fake weather."
)


DEFAULT_WEATHER_PRO_ANTI_HALLUCINATION_PROMPT: str = (
    "[SYSTEM GUARD — WEATHER PRO]: The user asked about weather or forecasts while `WEATHER_PRO` is active, "
    "but NO `WEATHER_PRO` tool or `/weather` / `/forecast` direct command was executed in this turn.\n"
    "Do NOT invent weather conditions, temperatures, or forecasts, and do NOT invoke `EXECUTOR`.\n"
    "Call `WEATHER_PRO__get_current_weather(city='')` or `WEATHER_PRO__get_weather_forecast(city='')` "
    "(passing the requested city if specified) OR emit `/weather [city]` / `/forecast [city]` on its own line NOW."
)


def get_weather_pro_ui_defaults() -> dict[str, str]:
    """Returns default editable prompt strings for the Weather Pro settings panel."""
    return {
        "routing_override_prompt": DEFAULT_WEATHER_PRO_ROUTING_OVERRIDE,
        "anti_hallucination_prompt": DEFAULT_WEATHER_PRO_ANTI_HALLUCINATION_PROMPT,
    }
