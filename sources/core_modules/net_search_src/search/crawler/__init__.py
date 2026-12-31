"""
search/crawler/__init__.py
Targeted Keyword Web & Tor Crawler subsystem for Hecos Net Search.
Discovers unindexed or niche sites via Certificate Transparency (crt.sh),
Common Crawl CDX, urlscan.io, local domain_lists.sqlite, and Tor (.onion) engines,
then runs bounded BFS crawling to match keywords, numbers, or dates.
"""
from .models import CrawlConfig, CrawlHit, CrawlSeed
from .worker import TargetedCrawler, stop_crawl_job
from .routes import register_crawler_routes

__all__ = [
    "CrawlConfig",
    "CrawlHit",
    "CrawlSeed",
    "TargetedCrawler",
    "stop_crawl_job",
    "register_crawler_routes",
]
