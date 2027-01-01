"""
search/copilot_planner.py
Pure-logic helpers for Net Search AI Copilot:
- Global Preset (SoulProfile) resolution, avatar/voice summary, & special instructions
- Conversational filler stripping, mode/filter normalization, & heuristic/LLM turn planner
- Search-aware LLM system prompt & responder configuration builder
"""
from __future__ import annotations

import copy
import json
import logging
import re
import time
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger("net_search.search.copilot_planner")

VALID_MODES = {"clear", "dark", "files", "osint", "deep", "streams"}
MODE_VALID_FILTERS = {
    "clear": {"all", "web", "images", "videos", "audio", "files"},
    "dark": {"all", "dark_directories", "dark_forums", "dark_leaks", "dark_market"},
    "files": {"all", "files_docs", "files_data", "files_archives", "files_code"},
    "osint": {"all", "osint_social", "osint_dev", "osint_media", "osint_records", "osint_onion"},
    "deep": {"all", "deep_clear", "deep_dark", "deep_media", "deep_files"},
    "streams": {"all", "tv", "radio", "webcam", "raw"},
}


# ── 1. Preset / Soul Resolution (delegated to unified hecos.core.copilot.presets) ──
from hecos.core.copilot.presets import (
    format_soul_name,
    get_soul_display_name,
    resolve_preset_voice_summary,
    list_copilot_presets_payload as load_copilot_presets_payload,
    resolve_soul as resolve_active_soul,
    build_preset_instructions,
)


# ── 2. Intent Planner & Query Normalizer ───────────────────────────────────────

def strip_conversational_fillers(raw_text: str) -> str:
    """Deterministically removes Italian/English request wrappers and partitive fillers."""
    s = (raw_text or "").strip()
    if not s:
        return ""
    wrapper_re = re.compile(
        r"^(?:/search|/hsearch|/s|/find|/images|/videos|/files|/dark"
        r"|fai\s+una\s+ricerca(?:\s+(?:su|per))?|esegui\s+una\s+ricerca(?:\s+(?:su|per))?"
        r"|fammi\s+vedere|mostrami|cercami|trovami|dammi|cerca|trova"
        r"|mi\s+servono|mi\s+serve|ho\s+bisogno\s+di|vorrei(?:\s+(?:vedere|cercare|trovare))?"
        r"|search(?:\s+for)?|find(?:\s+me|\s+for)?|look\s+(?:up(?:\s+for)?|for)"
        r"|show\s+me|get\s+me|give\s+me|i\s+need(?:\s+some)?|i\s+want(?:\s+some)?"
        r"|un\s+p[oò]['’]?\s+di|qualche|alcun[ei]|degli|delle|dell['’]|dei|del|della|dello"
        r"|su|sul|sulla|sui|sugli|sulle|nel|nella|in|per|some)\b[\s,:;-]*",
        re.IGNORECASE,
    )
    for _ in range(4):
        nxt = wrapper_re.sub("", s).strip()
        if nxt == s or not nxt:
            break
        s = nxt
    s = re.sub(r"[\s,]+(?:per\s+favore|grazie|please|thanks)[.!?\s]*$", "", s, flags=re.IGNORECASE).strip()
    return s.strip('"\' ') or raw_text.strip()


def normalize_mode_and_filter(mode: str, flt: str, active_mode: str, auto_mode: bool) -> Tuple[str, str]:
    m = (mode or "").strip().lower()
    if m == "media":
        m = "clear"
    if not auto_mode:
        am = (active_mode or "clear").strip().lower()
        m = am if am in VALID_MODES else "clear"
    elif m not in VALID_MODES:
        m = "deep"

    f = (flt or "all").strip().lower()
    if m == "deep" and f in {"images", "videos", "audio"}:
        f = "deep_media"
    valid_filters = MODE_VALID_FILTERS.get(m, {"all"})
    if f not in valid_filters:
        f = "all"
    return m, f


def parse_stream_intent(user_message: str, active_mode: str = "clear") -> Optional[Dict[str, Any]]:
    """
    Deterministically parses TV Remote / Live Stream control & discovery commands
    (channel numbers, CH+/CH-/LAST, volume/mute, stop/pause, open in VLC, or named channel/radio/webcam).
    Returns a planner dict with action='stream_command', or None if regular search/chat.
    """
    clean = (user_message or "").strip()
    lower = clean.lower()
    if not clean:
        return None

    in_streams_mode = (active_mode or "").strip().lower() == "streams"

    # 1. Explicit slash / direct channel number ("canale 5", "metti il 3", "ch 12", or bare "5" in streams mode)
    m_num = re.match(
        r"^(?:/canale|/channel|/remote|(?:metti|vai\s+al|sintonizza|apri|premi|switch\s+to|tune\s+to|play|channel|canale|ch)\s*(?:il|la|al|number|nr|n\.|#)?\s+)#?(\d{1,3})\s*(?:in\s+vlc|su\s+vlc)?[.!?]*$",
        lower,
    )
    if not m_num and in_streams_mode and re.match(r"^\d{1,3}$", lower):
        m_num = re.match(r"^(\d{1,3})$", lower)
    if m_num:
        ch_num = int(m_num.group(1))
        cmd = "open_vlc" if "vlc" in lower else "play_channel"
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": {"command": cmd, "channel": ch_num},
        }

    # 2. Next / Prev / Last channel
    if re.search(r"\b(?:prossimo\s+canale|canale\s+successivo|next\s+channel|avanti\s+canale|ch\s*\+|zapping\s+avanti|salta\s+canale)\b", lower) or lower in ("ch+", "avanti", "prossimo"):
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": {"command": "ch_up"},
        }
    if re.search(r"\b(?:canale\s+precedente|previous\s+channel|prev\s+channel|indietro\s+canale|ch\s*-)\b", lower) or lower in ("ch-", "precedente"):
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": {"command": "ch_down"},
        }
    if re.search(r"\b(?:ultimo\s+canale|torna\s+al\s+canale|last\s+channel|recall\s+channel)\b", lower):
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": {"command": "last"},
        }

    # 3. Stop / Pause / Mute / Volume
    if re.search(r"\b(?:ferma\s+(?:lo\s+|la\s+|il\s+|the\s+)?(?:stream|video|tv|radio|canale)|spegni\s+(?:lo\s+|la\s+|il\s+|the\s+)?(?:tv|radio|stream|canale)|stop\s+(?:the\s+)?(?:tv|stream|channel|radio|playback))\b", lower) or (in_streams_mode and lower in ("stop", "spegni", "off")):
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": {"command": "stop"},
        }
    if re.search(r"\b(?:metti\s+in\s+pausa(?:\s+(?:lo\s+|la\s+)?(?:stream|tv|radio))?|riprendi\s+(?:lo\s+|la\s+|il\s+)?(?:stream|tv|radio|canale)|pause\s+(?:the\s+)?(?:tv|stream|radio)|play/?pause)\b", lower) or (in_streams_mode and lower in ("pausa", "pause")):
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": {"command": "pause"},
        }
    if re.search(r"\b(?:togli\s+(?:l['’])?audio|metti\s+muto|silenzia|unmute|mute(?:\s+(?:tv|stream|audio))?)\b", lower) or (in_streams_mode and lower in ("muto", "mute")):
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": {"command": "mute"},
        }
    m_vol = re.search(r"\b(?:volume|vol)\s*(?:a|al|to|set)?\s*(\d{1,3})\s*%?", lower)
    if m_vol:
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": {"command": "set_volume", "volume": max(0, min(100, int(m_vol.group(1))))},
        }
    if re.search(r"\b(?:alza\s+(?:il\s+)?volume|volume\s+(?:su|up|più|piu|alto|maggiore)|vol\s*\+)\b", lower):
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": {"command": "vol_up"},
        }
    if re.search(r"\b(?:abbassa\s+(?:il\s+)?volume|volume\s+(?:gi[uù]|down|meno|basso)|vol\s*-)\b", lower):
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": {"command": "vol_down"},
        }

    # 4. Open in VLC Desktop (with optional channel name)
    m_vlc = re.search(r"\b(?:apri|manda|lancia|avvia|guarda|riproduci|open|launch|send|play)\b(.*?)\b(?:in|su|con|on|with)\s+vlc\b", lower)
    if m_vlc or re.match(r"^(?:apri|open|launch)\s+vlc$", lower):
        inner = re.sub(r"\b(?:il\s+canale|canale|channel|stream|la\s+tv|questo|this|corrente|attuale)\b", "", (m_vlc.group(1) if m_vlc else "")).strip()
        cmd_payload: Dict[str, Any] = {"command": "open_vlc"}
        if inner and len(inner) >= 2:
            cmd_payload["query"] = inner
        return {
            "action": "stream_command",
            "query": "",
            "mode": "streams",
            "filter": "all",
            "stream_command": cmd_payload,
        }

    # 5. Live stream category detection
    subfilter = "all"
    if any(w in lower for w in ("radio", "icecast", "stazioni radio", "emittente", "fm")):
        subfilter = "radio"
    elif any(w in lower for w in ("webcam", "telecamera", "cam live", "live cam")):
        subfilter = "webcam"
    elif any(w in lower for w in ("canali tv", "canale", "iptv", "televisione", "in diretta", "live tv", "tv ", " tv", "rai ", "mediaset", "bbc", "cnn", "euronews", "sky tg", "nasa tv")):
        subfilter = "tv"

    # Explicit search/tune phrases for live streams
    is_stream_search = bool(re.search(
        r"\b(?:live\s*streams?|canali\s*tv|iptv|webcams?\s*live|live\s*webcams?|stazioni\s*radio|radio\s*(?:live|in\s+diretta|streaming)|"
        r"cerca\s+(?:canali|radio|webcam|stream)|trova\s+(?:canali|radio|webcam|stream)|m3u8|rtsp)\b",
        lower,
    ))
    is_tune_named = bool(re.search(
        r"^(?:metti|sintonizza|guarda|accendi|ascolta|tune(?:\s+in(?:to)?)?|watch|play\s+live|open\s+(?:channel|tv|radio|stream))\b",
        lower,
    )) and (subfilter != "all" or in_streams_mode or any(k in lower for k in ("rai", "cnn", "bbc", "nasa", "euronews", "sky", "radio", "la7", "tv8", "deejay", "rds", "rtl")))

    if is_tune_named:
        target_name = re.sub(
            r"^(?:metti|sintonizza|guarda|accendi|ascolta|tune(?:\s+in(?:to)?)?|watch|play\s+live|open)\s*(?:il\s+canale|la\s+tv|la\s+radio|lo\s+stream|channel|tv|radio)?\s*",
            "",
            lower,
        ).strip()
        target_name = re.sub(r"\b(?:in\s+diretta|live|per\s+favore|please)\b", "", target_name).strip()
        if target_name:
            return {
                "action": "stream_command",
                "query": target_name,
                "mode": "streams",
                "filter": subfilter,
                "stream_command": {"command": "play_query", "query": target_name, "category": subfilter},
            }

    if is_stream_search:
        cleaned_q = strip_conversational_fillers(
            re.sub(r"\b(?:canali\s*tv|live\s*streams?|iptv|stazioni\s*radio|webcams?|in\s+diretta)\b", "", clean, flags=re.IGNORECASE).strip()
        )
        return {
            "action": "stream_command",
            "query": cleaned_q,
            "mode": "streams",
            "filter": subfilter,
            "stream_command": {"command": "search", "query": cleaned_q, "category": subfilter},
        }

    return None


def heuristic_plan(
    user_message: str,
    has_results: bool,
    active_mode: str,
    auto_mode: bool,
) -> Dict[str, Any]:
    clean = (user_message or "").strip()
    lower = clean.lower()

    stream_intent = parse_stream_intent(clean, active_mode=active_mode)
    if stream_intent:
        return stream_intent

    is_greeting = bool(re.match(
        r"^(?:ciao|buongiorno|buonasera|salve|hey|hello|hi|chi sei|come ti chiami|cosa puoi fare|help|aiuto)[\s!?.]*$",
        lower,
    ))
    if is_greeting:
        m, f = normalize_mode_and_filter("deep", "all", active_mode, auto_mode)
        return {"action": "chat", "query": "", "mode": m, "filter": f}

    is_analyze = has_results and bool(re.search(
        r"\b(?:riassumi|riepilogo|sintetizza|summarize|summary|key\s+(?:findings|points|takeaways)|"
        r"find\s+media|questi\s+risultati|these\s+results|this\s+search|among\s+these|"
        r"confronta|compare|analizza\s+i\s+risultati|extract)\b",
        lower,
    ))
    if is_analyze:
        m, f = normalize_mode_and_filter(active_mode, "all", active_mode, auto_mode)
        return {"action": "analyze_current", "query": "", "mode": m, "filter": f}

    mode = "streams" if (active_mode or "").strip().lower() == "streams" and not auto_mode else "deep"
    flt = "all"
    if any(w in lower for w in ("dark web", "darknet", ".onion", "tor ", " tor", "hidden service")):
        mode = "dark"
    elif any(w in lower for w in ("osint", "username", "profilo", "account")):
        mode = "osint"
    elif any(w in lower for w in (".pdf", ".docx", ".xlsx", ".zip", ".epub", "dork", "filetype:", "documento", "documenti", "archivio")):
        mode = "files"
    elif any(w in lower for w in ("foto", "immagini", "immagine", "photo", "photos", "pictures", "image", "images")):
        mode = "clear"
        flt = "images"
    elif any(w in lower for w in ("video", "filmati", "filmato", "youtube")):
        mode = "clear"
        flt = "videos"
    elif any(w in lower for w in ("audio", "musica", "canzoni", "canzone", "podcast", "mp3")):
        mode = "clear"
        flt = "audio"

    m, f = normalize_mode_and_filter(mode, flt, active_mode, auto_mode)
    return {
        "action": "new_search",
        "query": strip_conversational_fillers(clean),
        "mode": m,
        "filter": f,
    }


def plan_copilot_turn(
    user_message: str,
    current_query: str,
    has_results: bool,
    active_mode: str,
    auto_mode: bool,
    preset_instructions: str,
    cfg: dict,
    log: Optional[logging.Logger] = None,
) -> Dict[str, Any]:
    """
    Autonomous LLM planner for Net Search Copilot.
    Decides action (stream_command | new_search | analyze_current | chat), cleans/optimizes query,
    and selects mode + category tab when Auto-Mode is enabled.
    """
    _log = log or logger
    fallback = heuristic_plan(user_message, has_results, active_mode, auto_mode)
    if fallback["action"] in ("chat", "stream_command"):
        return fallback

    try:
        from hecos.core.llm.brain import generate_response

        plan_cfg = copy.deepcopy(cfg) if cfg else {}
        plan_cfg["disable_tools"] = True
        plan_cfg["payload_control"] = {
            "send_personality": False,
            "send_memory": False,
            "send_tools": False,
        }
        plan_cfg["llm"] = {**(plan_cfg.get("llm") or {}), "temperature": 0.1, "max_tokens": 220}
        if "ai" not in plan_cfg:
            plan_cfg["ai"] = {}

        mode_rule = (
            "AUTO-MODE IS ON: You MUST choose the best mode autonomously regardless of current UI mode pill. "
            "Use 'deep' (Global Sweep) for general/broad topics when the user did NOT request a specific network. "
            "Use 'clear' for surface web, news, photos, images, videos, or audio (and set filter to 'images'/'videos'/'audio'/'web'). "
            "Use 'files' for downloadable files/PDF/DOCX/archives. "
            "Use 'osint' for usernames/social profiles. "
            "Use 'dark' ONLY if the user explicitly mentions dark web, darknet, .onion, Tor, or hidden services."
            if auto_mode
            else f"AUTO-MODE IS OFF (MANUAL): Always keep mode='{active_mode}'."
        )

        lang_hint = f"\nPreset language/search rules:\n{preset_instructions}" if preset_instructions else ""

        plan_cfg["ai"]["special_instructions"] = (
            "You are the autonomous search orchestrator inside Hecos Net Search (NOT a general chat or image generator). "
            "Output ONLY a single valid JSON object with keys: action, query, mode, filter.\n\n"
            "Rules:\n"
            "1. action:\n"
            "   - 'new_search': whenever the user asks to search, find, get, show, or wants any topic, object, animal, media, document, site, or info "
            "(EVEN IF previous results are already open for a different topic!). Never refuse a search and never treat a new topic as 'analyze_current'.\n"
            "   - 'analyze_current': ONLY when has_results=true AND the user explicitly asks to summarize/analyze/filter the currently loaded results.\n"
            "   - 'chat': ONLY for pure greetings or questions about how the search assistant works.\n"
            "2. query:\n"
            "   - Extract clean search keywords ONLY (max 8 words). Strip ALL conversational wrappers like 'cercami', 'un pò di', 'mi servono', 'vorrei', 'trovami', 'find me', 'i need some'.\n"
            "   - Translate to English ONLY if Preset rules explicitly require searching in English; otherwise keep concise keywords.\n"
            "   - Empty string '' if action is 'analyze_current' or 'chat'.\n"
            f"3. mode: one of ['deep', 'clear', 'dark', 'files', 'osint']. {mode_rule}\n"
            "4. filter: 'all', 'web', 'images', 'videos', 'audio', 'files', or 'deep_media'/'deep_clear'/'deep_dark'/'deep_files'.\n"
            f"{lang_hint}"
        )

        planner_input = json.dumps({
            "user_message": user_message,
            "current_query": current_query or "",
            "has_results": bool(has_results),
            "current_ui_mode": active_mode,
            "auto_mode": bool(auto_mode),
        }, ensure_ascii=False)

        t_plan = time.time()
        raw = generate_response(
            user_text=f"Plan this Net Search turn:\n{planner_input}",
            external_config=plan_cfg,
            save_history=False,
            tag="COPILOT_QUERY_OPT",
        ) or ""
        _log.debug(f"[Copilot] Planner raw LLM response in {round((time.time() - t_plan) * 1000)}ms: {raw[:240]!r}")

        cleaned_raw = re.sub(r"<think>[\s\S]*?</think>", "", raw, flags=re.IGNORECASE).strip()
        json_match = re.search(r"\{[\s\S]*\}", cleaned_raw)
        if json_match:
            parsed = json.loads(json_match.group(0))
            action = str(parsed.get("action") or fallback["action"]).strip().lower()
            if action not in {"new_search", "analyze_current", "chat"}:
                action = fallback["action"]
            if action == "analyze_current" and not has_results:
                action = "new_search"

            raw_q = str(parsed.get("query") or "").strip().strip('"').strip("'")
            if action == "new_search":
                cleaned_q = strip_conversational_fillers(raw_q) if raw_q else fallback["query"]
                if not cleaned_q or len(cleaned_q) > 200 or "\n" in cleaned_q:
                    cleaned_q = fallback["query"]
            else:
                cleaned_q = ""

            m, f = normalize_mode_and_filter(
                parsed.get("mode") or fallback["mode"],
                parsed.get("filter") or fallback["filter"],
                active_mode,
                auto_mode,
            )
            plan = {"action": action, "query": cleaned_q, "mode": m, "filter": f}
            _log.info(f"[Copilot] Planned turn: '{user_message}' → {plan} (auto_mode={auto_mode})")
            return plan
    except Exception as e:
        _log.warning(f"[Copilot] LLM planner fallback used ({e})")

    return fallback


def build_responder_config(
    resolved_sess: Any,
    merged_cfg: Any,
    soul: Any,
    preset_instructions: str,
    stream_context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Builds the search-context & Live-TV-aware LLM config for the Net Search Copilot responder."""
    search_context = ""
    if stream_context:
        state = stream_context.get("state") or {}
        cmd = stream_context.get("command") or {}
        active_st = state.get("active_stream") or {}
        ch = state.get("active_channel")
        ok = stream_context.get("ok", True)
        err = stream_context.get("error", "")
        use_preset = bool((state.get("preset_settings") or {}).get("use_global_preset", True))
        active_title = active_st.get("title") or ""
        if active_st and ch:
            active_label = f"CH {int(ch):02d} — {active_title}"
        elif active_st:
            active_label = active_title or "Live Stream"
        else:
            active_label = "STANDBY"
        search_context = (
            "\n\n[LIVE STREAMS & TV REMOTE ACTION EXECUTED]\n"
            f"- Command: {cmd.get('command') or stream_context.get('requested_command')} | Success: {ok}"
            + (f" | Error: {err}" if err else "")
            + f"\n- Active Channel: {active_label}"
            + f"\n- Target: {str(state.get('target') or 'app').upper()} | Volume: {state.get('volume', 85)}% | Muted: {bool(state.get('muted'))} | Lineup Count: {state.get('queue_count', 0)}"
            + f"\n- Global Preset Sync for Live TV: {'ENABLED' if use_preset else 'DISABLED (neutral mode)'}\n"
            "Confirm the TV / Stream Remote action concisely and naturally based ONLY on the facts above."
        )
    elif resolved_sess and getattr(resolved_sess, "results", None):
        items_summary = []
        for i, r in enumerate(resolved_sess.results[:15], 1):
            snip = (r.snippet or "")[:140].replace("\n", " ").strip()
            items_summary.append(f"[{i}] {r.title} ({r.engine}, {r.category}): {snip} (URL: {r.url})")
        search_context = (
            f"\n\n[ACTIVE NET SEARCH RESULTS FOR \"{resolved_sess.query}\" (Mode: {resolved_sess.mode})]\n"
            f"Total results: {resolved_sess.total_results} | Duration: {resolved_sess.duration_ms}ms\n"
            f"Top indexed sources:\n" + "\n".join(items_summary)
        )
    elif resolved_sess is not None:
        search_context = (
            f"\n\n[ACTIVE NET SEARCH RESULTS FOR \"{resolved_sess.query}\" (Mode: {resolved_sess.mode})]\n"
            "Total results: 0. Inform the user clearly that this search yielded 0 results and suggest trying Global Sweep or broader keywords."
        )

    copilot_base = (
        "You are speaking INSIDE the dedicated Hecos Net Search Copilot sidebar — NOT the general main chat. "
        "CRITICAL RULES FOR NET SEARCH CONTEXT:\n"
        "1. NEVER use IMAGE_GEN, NEVER output `/img` commands, and NEVER offer or pretend to generate AI images here (the user uses the main chat for image generation; here they want real web/media search results).\n"
        "2. NEVER invent, imagine, or roleplay delivering items/bouquets/data in place of real search results, and NEVER prefix your answer with 'SYNCHRONIZED'.\n"
        "3. Real web results, galleries, and image/video thumbnails are ALREADY displayed live in the main Net Search results panel next to this chat — guide the user to explore/filter them there (e.g. under the Images tab), cite top sources with [1], [2], etc., and when sharing specific links format them as Markdown `[Source Title](URL)` or full `https://...` URLs.\n"
        "4. Keep your character tone/personality from preset directives without breaking rules 1-3."
    )

    cfg_copy = copy.deepcopy(merged_cfg) if isinstance(merged_cfg, dict) else {}
    cfg_copy["disable_tools"] = True
    if "ai" not in cfg_copy:
        cfg_copy["ai"] = {}

    system_prompt_parts = [copilot_base]
    if preset_instructions:
        soul_label = soul.meta.name if (soul and soul.meta) else "Active"
        system_prompt_parts.append(f"[PRESET DIRECTIVES — {soul_label}]:\n{preset_instructions}")
    if search_context:
        system_prompt_parts.append(search_context)
    final_system_prompt = "\n\n".join(system_prompt_parts)

    existing_si = (cfg_copy["ai"].get("special_instructions") or "").strip()
    if existing_si and existing_si != preset_instructions:
        cfg_copy["ai"]["special_instructions"] = existing_si + "\n\n" + copilot_base + search_context
    else:
        cfg_copy["ai"]["special_instructions"] = final_system_prompt
    return cfg_copy

