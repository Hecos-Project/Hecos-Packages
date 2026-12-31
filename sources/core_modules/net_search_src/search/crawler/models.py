"""
search/crawler/models.py
Data models for the Hecos Targeted Crawler subsystem.
"""
from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field, asdict
from typing import Any, Dict, List, Optional


DEFAULT_SOURCES = ["crtsh", "commoncrawl", "urlscan", "local_db", "tor"]


@dataclass
class CrawlConfig:
    """Configuration for a single targeted crawl job."""
    job_id: str = field(default_factory=lambda: "crw_" + uuid.uuid4().hex[:10])
    query: str = ""
    terms: List[str] = field(default_factory=list)
    exact_phrase: bool = False
    sources: List[str] = field(default_factory=lambda: list(DEFAULT_SOURCES))
    custom_seeds: List[str] = field(default_factory=list)
    max_depth: int = 1                  # 0 = seeds only, 1 = follow links 1 hop, 2 = 2 hops
    max_pages: int = 60                 # hard cap on fetched pages
    max_seeds_per_source: int = 30
    concurrency: int = 8
    timeout: float = 7.0
    use_tor: bool = False               # route Tor/.onion (or all if forced) via SOCKS5h
    force_tor_all: bool = False         # route clearnet crawl requests through Tor too
    include_junk: bool = False          # include parked/403/cloudflare/error pages
    follow_external: bool = True        # follow links to other domains discovered on pages

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class CrawlSeed:
    """Candidate starting URL discovered from a seed source."""
    url: str
    domain: str = ""
    source: str = "unknown"             # crtsh | commoncrawl | urlscan | local_db | tor | custom
    network: str = "clearnet"           # clearnet | tor
    ip: str = ""
    title_hint: str = ""
    metadata: Dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> Dict[str, Any]:
        return asdict(self)


@dataclass
class CrawlHit:
    """A crawled page result compatible with Net Search cards & Cyber Map."""
    id: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    url: str = ""
    domain: str = ""
    title: str = ""
    snippet: str = ""
    ip: str = ""
    status_code: int = 0
    content_type: str = ""
    source: str = "crawler"             # crtsh | commoncrawl | urlscan | local_db | tor | link | custom
    engine: str = "crawler"
    engine_id: str = "targeted_crawler"
    category: str = "crawl"
    network: str = "clearnet"           # clearnet | tor
    depth: int = 0
    match_count: int = 0
    matched_terms: List[str] = field(default_factory=list)
    links_discovered: int = 0
    is_junk: bool = False
    junk_reason: str = ""
    parent_url: str = ""
    score: float = 1.0
    metadata: Dict[str, Any] = field(default_factory=dict)
    timestamp: float = field(default_factory=time.time)

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        # Ensure compatibility with SearchResults & CyberMapBus payloads
        d["metadata"] = {
            **self.metadata,
            "ip": self.ip,
            "domain": self.domain,
            "source": self.source,
            "depth": self.depth,
            "status_code": self.status_code,
            "match_count": self.match_count,
            "matched_terms": self.matched_terms,
            "links_discovered": self.links_discovered,
            "is_junk": self.is_junk,
            "junk_reason": self.junk_reason,
            "parent_url": self.parent_url,
            "content_type": self.content_type,
        }
        return d
