"""
search/crawler/worker.py
Targeted BFS Web & Tor Crawler worker.
Fetches candidate seed pages concurrently, checks for keyword / number / date matches,
resolves IPs for Cyber Map visualization, filters parked/junk pages (unless toggled on),
and follows outbound links up to max_depth.
"""
from __future__ import annotations

import logging
import re
import socket
import threading
import time
import urllib.parse
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Callable, Dict, List, Optional, Set, Tuple

from bs4 import BeautifulSoup

from .. import http_client
from ..models import SearchResult, SearchSession
from ..sessions import get_session_store
from .models import CrawlConfig, CrawlHit, CrawlSeed
from .seed_finder import discover_seeds

try:
    from hecos.core.logging import logger as hecos_logger
except ImportError:
    hecos_logger = logging.getLogger("net_search.crawler.worker")

logger = hecos_logger

# Active job registry for immediate cooperative cancellation via /api/hsearch/crawler/stop
_ACTIVE_JOBS: Dict[str, threading.Event] = {}
_JOBS_LOCK = threading.Lock()

_PARKED_MARKERS = (
    "domain is for sale",
    "buy this domain",
    "parked domain",
    "hugedomains",
    "sedo.com",
    "dan.com",
    "godaddy",
    "just a moment...",
    "attention required! | cloudflare",
    "checking your browser before accessing",
    "enable javascript and cookies to continue",
)

_SKIP_LINK_EXTENSIONS = (
    ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg", ".ico", ".css", ".js",
    ".woff", ".woff2", ".ttf", ".mp4", ".webm", ".mp3", ".wav", ".avi",
    ".zip", ".rar", ".7z", ".tar", ".gz", ".exe", ".dmg", ".iso",
)


def register_crawl_job(job_id: str) -> threading.Event:
    ev = threading.Event()
    with _JOBS_LOCK:
        _ACTIVE_JOBS[job_id] = ev
    return ev


def unregister_crawl_job(job_id: str) -> None:
    with _JOBS_LOCK:
        _ACTIVE_JOBS.pop(job_id, None)


def stop_crawl_job(job_id: str) -> bool:
    with _JOBS_LOCK:
        ev = _ACTIVE_JOBS.get(job_id)
        if ev:
            ev.set()
            return True
    return False


def _normalize_url(url: str) -> str:
    try:
        p = urllib.parse.urlparse(url.strip())
        if p.scheme not in ("http", "https") or not p.hostname:
            return ""
        path = p.path or "/"
        # Drop fragment for dedup
        return urllib.parse.urlunparse((p.scheme.lower(), p.netloc.lower(), path, "", p.query, ""))
    except Exception:
        return ""


def _extract_domain(url: str) -> str:
    try:
        host = (urllib.parse.urlparse(url).hostname or "").strip().lower()
        return host[4:] if host.startswith("www.") else host
    except Exception:
        return ""


def _parse_terms(query: str, exact_phrase: bool) -> List[str]:
    q = (query or "").strip()
    if not q:
        return []
    if exact_phrase:
        return [q]
    # Keep words, numbers, dates (e.g. 2024, 12/05/2023, 192.168.1.1)
    tokens = [t.strip("\"'()[]{}") for t in q.split()]
    return [t for t in tokens if len(t) >= 1][:6]


def _make_snippet(text: str, matched_term: str, radius: int = 120) -> str:
    if not text:
        return ""
    clean = re.sub(r"\s+", " ", text).strip()
    if not matched_term:
        return clean[: radius * 2]
    idx = clean.lower().find(matched_term.lower())
    if idx < 0:
        return clean[: radius * 2]
    start = max(0, idx - radius)
    end = min(len(clean), idx + len(matched_term) + radius)
    prefix = "..." if start > 0 else ""
    suffix = "..." if end < len(clean) else ""
    return f"{prefix}{clean[start:end]}{suffix}"


class TargetedCrawler:
    """Bounded concurrent BFS crawler for targeted keyword/number/date discovery."""

    def __init__(self, config: CrawlConfig):
        self.config = config
        if not self.config.terms:
            self.config.terms = _parse_terms(self.config.query, self.config.exact_phrase)
        self._ip_cache: Dict[str, str] = {}
        self._ip_lock = threading.Lock()

    def _resolve_ip(self, domain: str, seed_ip: str = "") -> str:
        if seed_ip:
            return seed_ip
        if not domain or ".onion" in domain:
            return ""
        with self._ip_lock:
            if domain in self._ip_cache:
                return self._ip_cache[domain]
        ip = ""
        try:
            infos = socket.getaddrinfo(domain, None, socket.AF_INET, socket.SOCK_STREAM)
            if infos:
                ip = str(infos[0][4][0])
        except Exception:
            ip = ""
        with self._ip_lock:
            self._ip_cache[domain] = ip
        return ip

    def _count_matches(self, haystack: str) -> Tuple[int, List[str]]:
        if not self.config.terms:
            return 0, []
        low = haystack.lower()
        total = 0
        matched: List[str] = []
        for term in self.config.terms:
            t_low = term.lower()
            c = low.count(t_low)
            if c > 0:
                total += c
                matched.append(term)
        return total, matched

    def _detect_junk(self, status_code: int, title: str, body_text: str) -> Tuple[bool, str]:
        if status_code >= 400:
            return True, f"HTTP {status_code}"
        low_head = f"{title} {body_text[:2500]}".lower()
        for marker in _PARKED_MARKERS:
            if marker in low_head:
                return True, f"parked/challenge ({marker[:24]})"
        if len(body_text.strip()) < 40 and not title.strip():
            return True, "empty page"
        return False, ""

    def _extract_links(self, soup: BeautifulSoup, base_url: str, base_domain: str) -> List[str]:
        links: List[str] = []
        seen: Set[str] = set()
        for a in soup.find_all("a", href=True):
            href = str(a.get("href") or "").strip()
            if not href or href.startswith(("#", "javascript:", "mailto:", "tel:", "data:")):
                continue
            abs_u = urllib.parse.urljoin(base_url, href)
            norm = _normalize_url(abs_u)
            if not norm or norm in seen:
                continue
            path_low = urllib.parse.urlparse(norm).path.lower()
            if any(path_low.endswith(ext) for ext in _SKIP_LINK_EXTENSIONS):
                continue
            dom = _extract_domain(norm)
            if not dom:
                continue
            if not self.config.follow_external and dom != base_domain:
                continue
            seen.add(norm)
            links.append(norm)
            if len(links) >= 20:  # keep BFS branching bounded per page
                break
        return links

    def _fetch_and_inspect(
        self,
        item: Tuple[str, str, str, int, str, str],
    ) -> Tuple[Optional[CrawlHit], List[Tuple[str, str, str, int, str, str]]]:
        """
        item = (url, source, network, depth, parent_url, seed_ip)
        Returns (CrawlHit | None, discovered_children)
        """
        url, source, network, depth, parent_url, seed_ip = item
        domain = _extract_domain(url)
        is_onion = ".onion" in domain
        eff_network = "tor" if (is_onion or network == "tor" or self.config.force_tor_all) else "clearnet"

        if eff_network == "tor" and not http_client.is_tor_online():
            return None, []

        ip = self._resolve_ip(domain, seed_ip=seed_ip)
        status_code = 0
        content_type = ""
        title = ""
        body_text = ""
        children: List[Tuple[str, str, str, int, str, str]] = []
        final_url = url

        try:
            resp = http_client.get(
                url,
                network=eff_network,
                timeout=max(2.5, min(float(self.config.timeout), 15.0)),
                allow_redirects=True,
                verify_ssl=False,
            )
            status_code = int(resp.status_code)
            final_url = _normalize_url(getattr(resp, "url", "") or url) or url
            content_type = str(resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()

            if content_type and not any(k in content_type for k in ("html", "text", "xml", "json")):
                # Non-text resource; only record if junk mode is enabled
                if self.config.include_junk:
                    hit = CrawlHit(
                        url=final_url,
                        domain=domain,
                        title=domain,
                        snippet=f"Skipped non-HTML content-type: {content_type}",
                        ip=ip,
                        status_code=status_code,
                        content_type=content_type,
                        source=source,
                        engine=f"crawler:{source}",
                        network=eff_network,
                        depth=depth,
                        is_junk=True,
                        junk_reason=f"content-type:{content_type}",
                        parent_url=parent_url,
                        score=0.1,
                    )
                    return hit, []
                return None, []

            # Limit parsed body size to avoid memory spikes
            raw_html = (resp.text or "")[:300_000]
            if "html" in content_type or "<html" in raw_html[:500].lower():
                soup = BeautifulSoup(raw_html, "lxml")
                if soup.title and soup.title.string:
                    title = re.sub(r"\s+", " ", soup.title.string).strip()[:180]
                if depth < self.config.max_depth:
                    raw_links = self._extract_links(soup, final_url, domain)
                    for lnk in raw_links:
                        l_dom = _extract_domain(lnk)
                        l_net = "tor" if ".onion" in l_dom else "clearnet"
                        children.append((lnk, "link", l_net, depth + 1, final_url, ""))
                for tag in soup(["script", "style", "noscript", "svg"]):
                    tag.decompose()
                body_text = re.sub(r"\s+", " ", soup.get_text(" ", strip=True))
            else:
                body_text = re.sub(r"\s+", " ", raw_html)
                title = domain

        except Exception as exc:
            if self.config.include_junk:
                hit = CrawlHit(
                    url=url,
                    domain=domain,
                    title=domain,
                    snippet=f"Fetch error: {str(exc)[:180]}",
                    ip=ip,
                    status_code=0,
                    source=source,
                    engine=f"crawler:{source}",
                    network=eff_network,
                    depth=depth,
                    is_junk=True,
                    junk_reason=f"error:{type(exc).__name__}",
                    parent_url=parent_url,
                    score=0.1,
                )
                return hit, []
            return None, []

        is_junk, junk_reason = self._detect_junk(status_code, title, body_text)
        haystack = f"{final_url} {title} {body_text}"
        match_count, matched_terms = self._count_matches(haystack)

        # Keep page if it matches at least one query term, or if user explicitly asked to show junk/unmatched
        if is_junk and not self.config.include_junk:
            return None, children
        if match_count == 0 and not self.config.include_junk:
            # Still return children so BFS can hop through a hub page toward matching pages
            return None, children

        primary_match = matched_terms[0] if matched_terms else (self.config.terms[0] if self.config.terms else "")
        snippet = _make_snippet(body_text or title, primary_match)
        score = round(
            (match_count * 1.5)
            + (len(matched_terms) * 2.0)
            + (1.0 if not is_junk else -2.0)
            + (0.5 if ip else 0.0)
            - (depth * 0.3),
            2,
        )

        hit = CrawlHit(
            url=final_url,
            domain=domain,
            title=title or domain or final_url,
            snippet=snippet or junk_reason or final_url,
            ip=ip,
            status_code=status_code,
            content_type=content_type,
            source=source,
            engine=f"crawler:{source}",
            network=eff_network,
            depth=depth,
            match_count=match_count,
            matched_terms=matched_terms,
            links_discovered=len(children),
            is_junk=is_junk,
            junk_reason=junk_reason,
            parent_url=parent_url,
            score=score,
        )
        return hit, children

    def run(
        self,
        stream_cb: Optional[Callable[[Dict[str, Any]], None]] = None,
        stop_event: Optional[threading.Event] = None,
    ) -> Dict[str, Any]:
        """Executes seed discovery + bounded BFS crawling and streams events via stream_cb."""
        t0 = time.time()
        ev = stop_event or register_crawl_job(self.config.job_id)

        def emit(payload: Dict[str, Any]):
            if stream_cb:
                try:
                    stream_cb(payload)
                except Exception:
                    pass

        emit({
            "type": "start",
            "job_id": self.config.job_id,
            "query": self.config.query,
            "terms": self.config.terms,
            "sources": self.config.sources,
            "max_depth": self.config.max_depth,
            "max_pages": self.config.max_pages,
            "use_tor": self.config.use_tor,
            "include_junk": self.config.include_junk,
        })

        # Persist initial crawl session immediately so Search History sidebar displays it
        session_store = get_session_store()
        crawl_session = SearchSession(
            id=self.config.job_id,
            query=self.config.query or ", ".join(self.config.custom_seeds[:2]),
            mode="crawl",
            engines_queried=[f"crawler:{s}" for s in (self.config.sources or [])],
        )
        try:
            session_store.save_session(crawl_session)
        except Exception as se:
            logger.debug(f"[CRAWLER] Could not persist initial session: {se}")

        collected_hits: List[CrawlHit] = []

        try:
            seeds: List[CrawlSeed] = discover_seeds(self.config, stop_event=ev, progress_cb=emit)
            emit({
                "type": "seeds_ready",
                "total_seeds": len(seeds),
                "by_source": self._count_by_source(seeds),
            })

            if not seeds or ev.is_set():
                dur_ms = round((time.time() - t0) * 1000)
                summary = {
                    "type": "done",
                    "job_id": self.config.job_id,
                    "stopped": ev.is_set(),
                    "total_seeds": len(seeds),
                    "pages_crawled": 0,
                    "hits_found": 0,
                    "unique_ips": 0,
                    "duration_ms": dur_ms,
                }
                emit(summary)
                return summary

            queue: deque = deque()
            visited: Set[str] = set()
            for s in seeds:
                norm = _normalize_url(s.url)
                if norm and norm not in visited:
                    visited.add(norm)
                    queue.append((norm, s.source, s.network, 0, "", s.ip))

            max_pages = max(1, min(int(self.config.max_pages or 60), 500))
            workers = max(2, min(int(self.config.concurrency or 8), 16))
            crawled = 0
            hits = 0
            unique_ips: Set[str] = set()
            source_hits: Dict[str, int] = {}

            with ThreadPoolExecutor(max_workers=workers) as pool:
                while queue and crawled < max_pages and not ev.is_set():
                    batch_size = min(workers, max_pages - crawled, len(queue))
                    batch = [queue.popleft() for _ in range(batch_size)]
                    future_map = {pool.submit(self._fetch_and_inspect, item): item for item in batch}

                    for fut in as_completed(future_map):
                        crawled += 1
                        if ev.is_set():
                            break
                        try:
                            hit, children = fut.result()
                        except Exception:
                            hit, children = None, []

                        for child in children:
                            c_url = child[0]
                            if c_url not in visited and (len(visited) < max_pages * 3):
                                visited.add(c_url)
                                queue.append(child)

                        if hit is not None:
                            hits += 1
                            collected_hits.append(hit)
                            if hit.ip:
                                unique_ips.add(hit.ip)
                            source_hits[hit.source] = source_hits.get(hit.source, 0) + 1
                            emit({
                                "type": "hit",
                                "hit": hit.to_dict(),
                                "pages_crawled": crawled,
                                "queue_size": len(queue),
                                "hits_found": hits,
                                "unique_ips": len(unique_ips),
                            })
                        elif crawled % 5 == 0 or not queue:
                            emit({
                                "type": "progress",
                                "pages_crawled": crawled,
                                "max_pages": max_pages,
                                "queue_size": len(queue),
                                "hits_found": hits,
                                "unique_ips": len(unique_ips),
                            })

            dur_ms = round((time.time() - t0) * 1000)
            # Persist final crawl results into SearchSessionStore for Search History reload
            try:
                crawl_session.duration_ms = dur_ms
                crawl_session.total_results = len(collected_hits)
                crawl_session.results = [
                    SearchResult(
                        id=h.id,
                        title=h.title,
                        url=h.url,
                        snippet=h.snippet,
                        engine=h.engine,
                        engine_id=h.engine_id,
                        category="crawl",
                        network=h.network,
                        score=h.score,
                        metadata=h.to_dict().get("metadata", {}),
                        timestamp=h.timestamp,
                    )
                    for h in sorted(collected_hits, key=lambda x: x.score, reverse=True)
                ]
                session_store.save_session(crawl_session)
            except Exception as se:
                logger.debug(f"[CRAWLER] Could not persist final session: {se}")

            summary = {
                "type": "done",
                "job_id": self.config.job_id,
                "stopped": ev.is_set(),
                "total_seeds": len(seeds),
                "pages_crawled": crawled,
                "hits_found": hits,
                "unique_ips": len(unique_ips),
                "source_hits": source_hits,
                "duration_ms": dur_ms,
            }
            emit(summary)
            return summary
        finally:
            unregister_crawl_job(self.config.job_id)

    @staticmethod
    def _count_by_source(seeds: List[CrawlSeed]) -> Dict[str, int]:
        counts: Dict[str, int] = {}
        for s in seeds:
            counts[s.source] = counts.get(s.source, 0) + 1
        return counts
