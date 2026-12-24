"""
quick_links/store.py
Shared storage, URL normalization, icon sanitization, and CRUD helpers for Quick Links.
Reused by both the HPM AI plugin (`hpm/quick_links`) and the WebUI widget routes
(`modules/web_ui/extensions/quick_links/main.py`) so there is a single source of truth.
"""
from __future__ import annotations

import json
import os
import re
import uuid
from typing import Any, Dict, List, Optional, Tuple
from urllib.parse import urlparse

DEFAULT_ICON = "fa:fas fa-link"

_DANGEROUS_SCHEME_RE = re.compile(r"^\s*(?:javascript|data|vbscript)\s*:", re.IGNORECASE)
_SAFE_SCHEME_RE = re.compile(r"^(?:https?|ftps?|mailto|tel|file)://|^(?:mailto|tel):", re.IGNORECASE)
_LOCAL_HOST_RE = re.compile(
    r"^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|"
    r"192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})"
    r"(?::\d+)?(?:[/?#]|$)",
    re.IGNORECASE,
)
_FA_ICON_RE = re.compile(r"^fa:fa[sbr]\s+fa-[a-z0-9-]+$", re.IGNORECASE)


def resolve_root_dir() -> str:
    """Resolve Hecos workspace root (`C:\\Hecos` on standard install)."""
    # __file__ = <root>/hecos/hpm/quick_links/store.py
    return os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))


def get_storage_path(root_dir: Optional[str] = None) -> str:
    base = root_dir or resolve_root_dir()
    workspace_dir = os.path.join(base, "workspace")
    os.makedirs(workspace_dir, exist_ok=True)
    return os.path.join(workspace_dir, "quick_links.json")


def normalize_url(raw_url: str) -> str:
    """Normalize bare domains/local hosts (e.g. www.google.it -> https://www.google.it).
    Preserves internal relative paths (/config, ./x, #x) and rejects dangerous schemes.
    """
    url = str(raw_url or "").strip()
    if not url or _DANGEROUS_SCHEME_RE.match(url):
        return ""
    if url.startswith(("/", "./", "../", "#", "?")):
        return f"https:{url}" if url.startswith("//") else url
    if _SAFE_SCHEME_RE.match(url):
        return url
    if _LOCAL_HOST_RE.match(url):
        return f"http://{url}"
    return f"https://{url}"


def sanitize_icon(raw_icon: str) -> str:
    """Allow safe Font Awesome `fa:<style> fa-<name>`, emoji, or short text (<= 48 chars)."""
    icon = str(raw_icon or "").strip()[:48]
    if not icon:
        return DEFAULT_ICON
    if icon.lower().startswith("fa:") and not _FA_ICON_RE.match(icon):
        return DEFAULT_ICON
    return icon


def derive_label(url: str) -> str:
    """Derive a clean short display label from a normalized URL or internal path."""
    norm = normalize_url(url)
    if not norm:
        return ""
    if norm.startswith("/"):
        parts = [p for p in norm.split("?", 1)[0].split("#", 1)[0].split("/") if p]
        return (parts[-1] if parts else norm)[:40]
    try:
        parsed = urlparse(norm)
        host = (parsed.hostname or "").lower()
        if host.startswith("www."):
            host = host[4:]
        return (host or norm)[:40]
    except Exception:
        return str(url)[:40]


def load_links(root_dir: Optional[str] = None) -> List[Dict[str, Any]]:
    path = get_storage_path(root_dir)
    if not os.path.exists(path):
        return []
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        if not isinstance(data, list):
            return []
        out: List[Dict[str, Any]] = []
        for item in data:
            if not isinstance(item, dict):
                continue
            copy = dict(item)
            norm = normalize_url(copy.get("url") or "")
            if norm:
                copy["url"] = norm
            out.append(copy)
        return out
    except Exception:
        return []


def save_links(links: List[Dict[str, Any]], root_dir: Optional[str] = None) -> bool:
    path = get_storage_path(root_dir)
    try:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(links, f, indent=2, ensure_ascii=False)
        return True
    except Exception:
        return False


def find_links(query: str = "", root_dir: Optional[str] = None) -> List[Dict[str, Any]]:
    links = load_links(root_dir)
    q = str(query or "").strip().lower()
    if not q:
        return links
    return [
        l for l in links
        if q in str(l.get("id") or "").lower()
        or q in str(l.get("label") or "").lower()
        or q in str(l.get("url") or "").lower()
    ]


def match_single_link(identifier: str, root_dir: Optional[str] = None) -> Optional[Dict[str, Any]]:
    """Find best matching link by exact id, id prefix, exact label, or substring."""
    q = str(identifier or "").strip().lower()
    if not q:
        return None
    links = load_links(root_dir)
    for l in links:
        if str(l.get("id") or "").lower() == q:
            return l
    for l in links:
        if str(l.get("id") or "").lower().startswith(q):
            return l
    for l in links:
        if str(l.get("label") or "").strip().lower() == q:
            return l
    for l in links:
        if q in str(l.get("label") or "").lower() or q in str(l.get("url") or "").lower():
            return l
    return None


def add_link(
    url: str,
    label: str = "",
    icon: str = "",
    target: str = "_blank",
    root_dir: Optional[str] = None,
) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    raw_url = str(url or "").strip()
    if not raw_url:
        return None, "url is required"
    norm_url = normalize_url(raw_url)
    if not norm_url:
        return None, "Unsupported URL scheme"
    clean_label = str(label or "").strip()[:40] or derive_label(norm_url)
    if not clean_label:
        return None, "label is required"
    clean_icon = sanitize_icon(icon)
    clean_target = target if target in ("_blank", "_self") else "_blank"

    links = load_links(root_dir)
    new_link: Dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "label": clean_label,
        "url": norm_url,
        "icon": clean_icon,
        "target": clean_target,
    }
    links.append(new_link)
    if not save_links(links, root_dir):
        return None, "Failed to persist quick link"
    return new_link, None


def remove_link(identifier: str, root_dir: Optional[str] = None) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
    target = match_single_link(identifier, root_dir)
    if not target:
        return None, f"No quick link matching '{identifier}'"
    links = load_links(root_dir)
    remaining = [l for l in links if l.get("id") != target.get("id")]
    if not save_links(remaining, root_dir):
        return None, "Failed to update quick_links.json"
    return target, None
