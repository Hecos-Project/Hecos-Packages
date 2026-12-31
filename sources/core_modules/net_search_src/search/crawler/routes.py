"""
search/crawler/routes.py
Flask SSE routes for the Hecos Targeted Crawler subsystem.
"""
from __future__ import annotations

import json
import logging
import queue
import threading
from flask import Response, jsonify, request, stream_with_context
from flask_login import login_required

from .. import http_client
from .models import CrawlConfig, DEFAULT_SOURCES
from .seed_finder import get_local_db_stats
from .worker import TargetedCrawler, register_crawl_job, stop_crawl_job

try:
    from hecos.core.logging import logger as hecos_logger
except ImportError:
    hecos_logger = logging.getLogger("net_search.crawler.routes")


def _parse_bool(val, default: bool = False) -> bool:
    if val is None or val == "":
        return default
    return str(val).strip().lower() in ("1", "true", "yes", "on")


def register_crawler_routes(app, logger=None):
    """Registers Targeted Crawler API endpoints safely without double registration."""
    if "api_crawler_stream" in app.view_functions:
        return

    log = logger or hecos_logger
    log.info("[Crawler] Registering Targeted Keyword Crawler routes...")

    @app.route("/api/hsearch/crawler/capabilities", methods=["GET"])
    @login_required
    def api_crawler_capabilities():
        try:
            db_stats = get_local_db_stats()
            return jsonify({
                "ok": True,
                "sources": list(DEFAULT_SOURCES),
                "tor_online": http_client.is_tor_online(),
                "local_db": db_stats,
            })
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/hsearch/crawler/stop", methods=["POST"])
    @login_required
    def api_crawler_stop():
        try:
            data = request.get_json(force=True, silent=True) or {}
            job_id = str(data.get("job_id") or "").strip()
            if not job_id:
                return jsonify({"ok": False, "error": "Missing job_id"}), 400
            stopped = stop_crawl_job(job_id)
            return jsonify({"ok": True, "job_id": job_id, "stopped": stopped})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/hsearch/crawler/stream", methods=["GET"])
    @login_required
    def api_crawler_stream():
        q = (request.args.get("q") or "").strip()
        custom_raw = (request.args.get("custom_seeds") or "").strip()
        custom_seeds = [s.strip() for s in custom_raw.replace("\n", ",").split(",") if s.strip()]

        if not q and not custom_seeds:
            return jsonify({"ok": False, "error": "Query or custom seed URL required"}), 400

        sources_raw = (request.args.get("sources") or "").strip()
        sources = [s.strip().lower() for s in sources_raw.split(",") if s.strip()] if sources_raw else list(DEFAULT_SOURCES)

        try:
            max_depth = max(0, min(int(request.args.get("max_depth", 1)), 2))
        except Exception:
            max_depth = 1
        try:
            max_pages = max(5, min(int(request.args.get("max_pages", 60)), 500))
        except Exception:
            max_pages = 60

        cfg = CrawlConfig(
            query=q,
            exact_phrase=_parse_bool(request.args.get("exact"), False),
            sources=sources,
            custom_seeds=custom_seeds,
            max_depth=max_depth,
            max_pages=max_pages,
            use_tor=_parse_bool(request.args.get("use_tor"), False),
            force_tor_all=_parse_bool(request.args.get("force_tor_all"), False),
            include_junk=_parse_bool(request.args.get("include_junk"), False),
            follow_external=_parse_bool(request.args.get("follow_external"), True),
        )

        event_q: "queue.Queue[dict]" = queue.Queue()
        stop_ev = register_crawl_job(cfg.job_id)

        def _worker_thread():
            try:
                crawler = TargetedCrawler(cfg)
                crawler.run(stream_cb=lambda ev: event_q.put(ev), stop_event=stop_ev)
            except Exception as exc:
                event_q.put({"type": "error", "error": str(exc)})
            finally:
                event_q.put({"type": "__EOF__"})

        threading.Thread(target=_worker_thread, daemon=True, name=f"hecos_crawler_{cfg.job_id}").start()

        def generate():
            try:
                while True:
                    try:
                        ev = event_q.get(timeout=20.0)
                    except queue.Empty:
                        yield ": keepalive\n\n"
                        continue
                    if ev.get("type") == "__EOF__":
                        break
                    yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
            except GeneratorExit:
                stop_ev.set()

        headers = {
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        }
        return Response(stream_with_context(generate()), mimetype="text/event-stream", headers=headers)
