"""
search/crawler/seed_finder.py
Discovers starting URLs/domains (seeds) for a targeted keyword, number, or date
from sources that are NOT gated by commercial search engine censorship/ranking:
  - crt.sh (Certificate Transparency logs)
  - Common Crawl CDX Index API
  - urlscan.io public search API (returns URLs + IPs)
  - Local SQLite domain lists (domain_lists.sqlite)
  - Tor Dark Web engines (.onion) when Tor is online
  - User-supplied custom URLs / domains
"""
from __future__ import annotations

import logging
import os
import re
import sqlite3
import threading
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Callable, Dict, List, Optional, Set, Tuple

from .. import http_client
from ..models import SearchQuery
from .models import CrawlConfig, CrawlSeed

try:
    from ..sources.domain_store import _get_db_path
except Exception:
    _get_db_path = None

try:
    from hecos.core.logging import logger as hecos_logger
except ImportError:
    hecos_logger = logging.getLogger("net_search.crawler.seed_finder")

logger = hecos_logger

_CC_INDEX_CACHE: Dict[str, Any] = {"id": None, "ts": 0.0}
_CC_CACHE_LOCK = threading.Lock()
_CC_CACHE_TTL = 6 * 3600  # 6 hours

_SKIP_EXT_RE = re.compile(
    r"\.(?:jpg|jpeg|png|gif|webp|svg|ico|css|js|woff2?|ttf|eot|mp4|webm|mp3|wav|avi|mkv|zip|tar|gz|exe|dmg)(?:[?#]|$)",
    re.IGNORECASE,
)
_DOMAIN_CLEAN_RE = re.compile(r"^[a-z0-9][a-z0-9.-]*\.[a-z]{2,63}$", re.IGNORECASE)


def _extract_domain(url: str) -> str:
    try:
        host = (urllib.parse.urlparse(url).hostname or "").strip().lower()
        return host[4:] if host.startswith("www.") else host
    except Exception:
        return ""


def _normalize_seed_url(raw: str) -> Optional[str]:
    val = (raw or "").strip()
    if not val:
        return None
    if not val.startswith(("http://", "https://")):
        # .onion normally uses http://
        if ".onion" in val.lower():
            val = "http://" + val
        else:
            val = "https://" + val
    try:
        parsed = urllib.parse.urlparse(val)
        if not parsed.hostname or "." not in parsed.hostname:
            return None
        if parsed.scheme not in ("http", "https"):
            return None
        clean_path = parsed.path or "/"
        return urllib.parse.urlunparse((parsed.scheme, parsed.netloc.lower(), clean_path, "", parsed.query, ""))
    except Exception:
        return None


def _get_latest_commoncrawl_index(timeout: float = 6.0) -> Optional[str]:
    with _CC_CACHE_LOCK:
        if _CC_INDEX_CACHE["id"] and (time.time() - _CC_INDEX_CACHE["ts"]) < _CC_CACHE_TTL:
            return _CC_INDEX_CACHE["id"]
    try:
        resp = http_client.get(
            "https://index.commoncrawl.org/collinfo.json",
            network="clearnet",
            timeout=timeout,
            headers={"Accept": "application/json"},
        )
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, list) and data:
                latest_id = str(data[0].get("id") or "").strip()
                if latest_id:
                    with _CC_CACHE_LOCK:
                        _CC_INDEX_CACHE["id"] = latest_id
                        _CC_INDEX_CACHE["ts"] = time.time()
                    return latest_id
    except Exception as exc:
        logger.debug(f"[CRAWLER:CC] Could not fetch collinfo.json: {exc}")
    # Known fallback format
    return "CC-MAIN-2025-08"


def find_crtsh_seeds(terms: List[str], limit: int = 30, timeout: float = 10.0) -> List[CrawlSeed]:
    """Queries Certificate Transparency logs (crt.sh) for domains/subdomains containing any query term."""
    out: List[CrawlSeed] = []
    seen: Set[str] = set()
    active_terms = [t.strip() for t in (terms or []) if len(t.strip()) >= 2][:3]
    if not active_terms:
        return out

    all_terms_low = [t.lower() for t in active_terms]
    candidates: List[str] = []

    for term in active_terms:
        pattern = f"%{term}%"
        url = f"https://crt.sh/?q={urllib.parse.quote(pattern)}&output=json"
        try:
            resp = http_client.get(
                url,
                network="clearnet",
                timeout=min(max(timeout, 5.0), 12.0),
                headers={"Accept": "application/json"},
            )
            if resp.status_code != 200:
                logger.debug(f"[CRAWLER:CRTSH] HTTP {resp.status_code} for '{term}'")
                continue
            entries = resp.json()
            if not isinstance(entries, list):
                continue
            for entry in entries:
                name_val = str(entry.get("name_value") or "")
                for line in name_val.splitlines():
                    host = line.strip().lower().lstrip("*.")
                    if not host or host in seen or not _DOMAIN_CLEAN_RE.match(host):
                        continue
                    seen.add(host)
                    candidates.append(host)
        except Exception as exc:
            logger.debug(f"[CRAWLER:CRTSH] Error for '{term}': {exc}")

    # Rank domains matching more terms first
    if len(all_terms_low) > 1:
        candidates.sort(key=lambda h: sum(1 for t in all_terms_low if t in h), reverse=True)

    for host in candidates[:limit]:
        out.append(CrawlSeed(
            url=f"https://{host}/",
            domain=host,
            source="crtsh",
            network="clearnet",
            title_hint=f"CT Log: {host}",
        ))
    return out


def find_commoncrawl_seeds(terms: List[str], limit: int = 30, timeout: float = 10.0) -> List[CrawlSeed]:
    """Queries Common Crawl CDX Index API for URLs matching any query term."""
    out: List[CrawlSeed] = []
    seen_domains: Set[str] = set()
    active_terms = [t.strip() for t in (terms or []) if len(t.strip()) >= 2][:3]
    if not active_terms:
        return out

    idx_id = _get_latest_commoncrawl_index(timeout=min(timeout, 6.0))
    if not idx_id:
        return out

    import json
    per_term = max(10, limit // len(active_terms) + 5)
    query_url = f"https://index.commoncrawl.org/{idx_id}-index"
    collected: List[CrawlSeed] = []

    for term in active_terms:
        params = {
            "url": f"*{urllib.parse.quote(term)}*",
            "output": "json",
            "limit": str(max(per_term * 2, 25)),
        }
        try:
            resp = http_client.get(
                query_url,
                network="clearnet",
                params=params,
                timeout=min(max(timeout, 5.0), 12.0),
                headers={"Accept": "application/json"},
            )
            if resp.status_code != 200 or not resp.text:
                logger.debug(f"[CRAWLER:CC] HTTP {resp.status_code} on index {idx_id} for '{term}'")
                continue
            added_term = 0
            for line in resp.text.splitlines():
                line = line.strip()
                if not line:
                    continue
                try:
                    rec = json.loads(line)
                except Exception:
                    continue
                raw_url = str(rec.get("url") or "").strip()
                mime = str(rec.get("mime") or "").lower()
                if not raw_url or _SKIP_EXT_RE.search(raw_url):
                    continue
                if mime and "html" not in mime and "text" not in mime and "xml" not in mime:
                    continue
                norm = _normalize_seed_url(raw_url)
                if not norm:
                    continue
                dom = _extract_domain(norm)
                if dom in seen_domains:
                    continue
                seen_domains.add(dom)
                collected.append(CrawlSeed(
                    url=norm,
                    domain=dom,
                    source="commoncrawl",
                    network="tor" if ".onion" in dom else "clearnet",
                    title_hint=f"CommonCrawl ({idx_id})",
                    metadata={"cc_index": idx_id, "status": rec.get("status"), "mime": mime},
                ))
                added_term += 1
                if added_term >= per_term:
                    break
        except Exception as exc:
            logger.debug(f"[CRAWLER:CC] Error for '{term}': {exc}")

    # Prioritize URLs matching more terms
    all_terms_low = [t.lower() for t in active_terms]
    if len(all_terms_low) > 1:
        collected.sort(key=lambda s: sum(1 for t in all_terms_low if t in s.url.lower()), reverse=True)
    return collected[:limit]


def find_urlscan_seeds(terms: List[str], limit: int = 30, timeout: float = 10.0) -> List[CrawlSeed]:
    """Queries urlscan.io public API (no key required) for matching URLs, domains, and IPs."""
    out: List[CrawlSeed] = []
    seen_domains: Set[str] = set()
    active_terms = [t.strip() for t in (terms or []) if len(t.strip()) >= 2][:3]
    if not active_terms:
        return out

    # Use OR so multi-word queries still discover rich candidate seeds, then rank by match count
    q = f'"{active_terms[0]}"' if len(active_terms) == 1 else " OR ".join(f'"{t}"' for t in active_terms)
    try:
        resp = http_client.get(
            "https://urlscan.io/api/v1/search/",
            network="clearnet",
            params={"q": q, "size": str(min(max(limit * 2, 30), 100))},
            timeout=min(max(timeout, 5.0), 12.0),
            headers={"Accept": "application/json"},
        )
        if resp.status_code != 200:
            logger.debug(f"[CRAWLER:URLSCAN] HTTP {resp.status_code}")
            return out
        data = resp.json()
        for item in data.get("results") or []:
            page = item.get("page") or {}
            raw_url = str(page.get("url") or "").strip()
            dom = str(page.get("domain") or "").strip().lower()
            ip = str(page.get("ip") or "").strip()
            title = str(page.get("title") or "").strip()
            norm = _normalize_seed_url(raw_url or dom)
            if not norm or _SKIP_EXT_RE.search(norm):
                continue
            dom = dom or _extract_domain(norm)
            if dom in seen_domains:
                continue
            seen_domains.add(dom)
            out.append(CrawlSeed(
                url=norm,
                domain=dom,
                source="urlscan",
                network="tor" if ".onion" in dom else "clearnet",
                ip=ip,
                title_hint=title,
                metadata={
                    "country": page.get("country", ""),
                    "server": page.get("server", ""),
                    "asn": page.get("asn", ""),
                    "asnname": page.get("asnname", ""),
                },
            ))
    except Exception as exc:
        logger.debug(f"[CRAWLER:URLSCAN] Error: {exc}")

    all_terms_low = [t.lower() for t in active_terms]
    if len(all_terms_low) > 1:
        out.sort(
            key=lambda s: sum(1 for t in all_terms_low if t in f"{s.url} {s.title_hint}".lower()),
            reverse=True,
        )
    return out[:limit]


def find_local_db_seeds(terms: List[str], limit: int = 30) -> List[CrawlSeed]:
    """Queries local SQLite domain_lists.sqlite for domains matching ANY term (multi-match ranked first)."""
    out: List[CrawlSeed] = []
    active_terms = [t.strip().lower() for t in (terms or []) if len(t.strip()) >= 2][:4]
    if not _get_db_path or not active_terms:
        return out
    try:
        db_path = _get_db_path()
        if not os.path.isfile(db_path):
            return out
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=3.0)
        try:
            # First look for domains containing multiple terms (if 2+ terms), then OR-balance per term
            seen_doms: Set[str] = set()
            collected: List[Tuple[str, str, str, int]] = []

            if len(active_terms) >= 2:
                and_clauses = " AND ".join(["de.domain LIKE ?" for _ in active_terms[:2]])
                and_params = [f"%{t}%" for t in active_terms[:2]] + [max(10, limit // 2)]
                for domain, role, category in conn.execute(
                    f"""
                    SELECT de.domain, de.role, de.category
                    FROM domain_entries de
                    LEFT JOIN domain_sources ds ON ds.source_id = de.source_id
                    WHERE de.role != 'blocklist'
                      AND COALESCE(ds.enabled, 1) = 1
                      AND {and_clauses}
                    LIMIT ?
                    """,
                    and_params,
                ).fetchall():
                    dom = str(domain or "").strip().lower()
                    if dom and dom not in seen_doms:
                        seen_doms.add(dom)
                        score = sum(1 for t in active_terms if t in dom)
                        collected.append((dom, role, category, score))

            per_term = max(8, (limit // len(active_terms)) + 4)
            buckets: List[List[Tuple[str, str, str, int]]] = []
            for t in active_terms:
                bucket: List[Tuple[str, str, str, int]] = []
                rows = conn.execute(
                    """
                    SELECT de.domain, de.role, de.category
                    FROM domain_entries de
                    LEFT JOIN domain_sources ds ON ds.source_id = de.source_id
                    WHERE de.role != 'blocklist'
                      AND COALESCE(ds.enabled, 1) = 1
                      AND de.domain LIKE ?
                    LIMIT ?
                    """,
                    (f"%{t}%", per_term),
                ).fetchall()
                for domain, role, category in rows:
                    dom = str(domain or "").strip().lower()
                    if dom and dom not in seen_doms:
                        seen_doms.add(dom)
                        score = sum(1 for tk in active_terms if tk in dom)
                        bucket.append((dom, role, category, score))
                buckets.append(bucket)

            # Round-robin across per-term buckets so multi-word queries get balanced seeds
            idx = 0
            while len(collected) < limit * 2:
                added_any = False
                for b in buckets:
                    if idx < len(b):
                        collected.append(b[idx])
                        added_any = True
                if not added_any:
                    break
                idx += 1

            # Keep multi-term matches first while preserving round-robin order for single-term matches
            collected.sort(key=lambda r: r[3], reverse=True)
            for dom, role, category, _score in collected[:limit]:
                is_onion = dom.endswith(".onion") or ".onion" in dom
                scheme = "http" if is_onion else "https"
                out.append(CrawlSeed(
                    url=f"{scheme}://{dom}/",
                    domain=dom,
                    source="local_db",
                    network="tor" if is_onion else "clearnet",
                    title_hint=f"Local DB ({role}/{category})",
                    metadata={"role": role, "category": category},
                ))
        finally:
            conn.close()
    except Exception as exc:
        logger.debug(f"[CRAWLER:LOCALDB] Error: {exc}")
    return out


def find_tor_seeds(query: str, limit: int = 20, timeout: float = 12.0) -> List[CrawlSeed]:
    """Uses Net Search's existing dark web engines to discover .onion seeds when Tor is online."""
    out: List[CrawlSeed] = []
    if not http_client.is_tor_online():
        return out
    try:
        from ..engines import get_engines_for_mode
        dark_engines = get_engines_for_mode("dark")
        if not dark_engines:
            return out
        sq = SearchQuery(query=query, mode="dark", limit=limit, timeout=timeout, dark_bypass=True)
        seen: Set[str] = set()
        for eng in dark_engines[:4]:  # cap to keep seed stage responsive
            try:
                results = eng.search(sq)
                for r in results:
                    norm = _normalize_seed_url(r.url)
                    if not norm or norm in seen:
                        continue
                    seen.add(norm)
                    dom = _extract_domain(norm)
                    out.append(CrawlSeed(
                        url=norm,
                        domain=dom,
                        source="tor",
                        network="tor" if ".onion" in dom else "clearnet",
                        title_hint=r.title or "",
                        metadata={"tor_engine": r.engine},
                    ))
                    if len(out) >= limit:
                        return out
            except Exception as eng_err:
                logger.debug(f"[CRAWLER:TOR] Seed engine '{eng.id}' error: {eng_err}")
    except Exception as exc:
        logger.debug(f"[CRAWLER:TOR] Error: {exc}")
    return out


def get_local_db_stats() -> Dict[str, Any]:
    """Returns summary counts from domain_lists.sqlite for UI capabilities."""
    if not _get_db_path:
        return {"available": False, "domain_count": 0}
    try:
        db_path = _get_db_path()
        if not os.path.isfile(db_path):
            return {"available": False, "domain_count": 0}
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=2.0)
        try:
            row = conn.execute(
                "SELECT COUNT(*) FROM domain_entries WHERE role != 'blocklist'"
            ).fetchone()
            return {"available": True, "domain_count": int(row[0] if row else 0)}
        finally:
            conn.close()
    except Exception:
        return {"available": False, "domain_count": 0}


def discover_seeds(
    config: CrawlConfig,
    stop_event: Optional[threading.Event] = None,
    progress_cb: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> List[CrawlSeed]:
    """
    Runs all enabled seed sources in parallel, deduplicates results, and emits progress events.
    """
    enabled = set(s.lower().strip() for s in (config.sources or []))
    terms = [t for t in config.terms if t]
    all_seeds: List[CrawlSeed] = []
    seen_urls: Set[str] = set()

    # 1) Custom user-supplied seeds first
    for raw_seed in (config.custom_seeds or []):
        norm = _normalize_seed_url(raw_seed)
        if not norm or norm in seen_urls:
            continue
        seen_urls.add(norm)
        dom = _extract_domain(norm)
        all_seeds.append(CrawlSeed(
            url=norm,
            domain=dom,
            source="custom",
            network="tor" if ".onion" in dom else "clearnet",
            title_hint=f"Custom: {dom}",
        ))

    tasks: Dict[str, Callable[[], List[CrawlSeed]]] = {}
    lim = max(5, int(config.max_seeds_per_source or 30))

    if "crtsh" in enabled and terms:
        tasks["crtsh"] = lambda: find_crtsh_seeds(terms, limit=lim, timeout=config.timeout + 3.0)
    if "commoncrawl" in enabled and terms:
        tasks["commoncrawl"] = lambda: find_commoncrawl_seeds(terms, limit=lim, timeout=config.timeout + 3.0)
    if "urlscan" in enabled and terms:
        tasks["urlscan"] = lambda: find_urlscan_seeds(terms, limit=lim, timeout=config.timeout + 3.0)
    if "local_db" in enabled and terms:
        tasks["local_db"] = lambda: find_local_db_seeds(terms, limit=lim)
    if "tor" in enabled and config.use_tor and config.query:
        tasks["tor"] = lambda: find_tor_seeds(config.query, limit=min(lim, 20), timeout=max(config.timeout, 10.0))

    if not tasks:
        return all_seeds

    if progress_cb:
        progress_cb({
            "type": "seed_start",
            "sources": list(tasks.keys()),
            "custom_count": len(all_seeds),
        })

    with ThreadPoolExecutor(max_workers=min(len(tasks), 5)) as pool:
        future_map = {pool.submit(fn): src for src, fn in tasks.items()}
        for fut in as_completed(future_map):
            if stop_event and stop_event.is_set():
                break
            src = future_map[fut]
            t0 = time.time()
            try:
                found = fut.result()
                dur_ms = round((time.time() - t0) * 1000)
                added = 0
                for s in found:
                    if s.url not in seen_urls:
                        seen_urls.add(s.url)
                        all_seeds.append(s)
                        added += 1
                if progress_cb:
                    progress_cb({
                        "type": "seed_done",
                        "source": src,
                        "count": added,
                        "raw_count": len(found),
                        "duration_ms": dur_ms,
                    })
            except Exception as exc:
                if progress_cb:
                    progress_cb({
                        "type": "seed_done",
                        "source": src,
                        "count": 0,
                        "raw_count": 0,
                        "error": str(exc),
                    })

    return all_seeds
