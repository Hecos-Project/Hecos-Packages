"""
map_widget/main.py
─────────────────────────────────────────────────────────────────────────────
Hecos WebUI Extension — Maps Widget
Registers Flask API routes for Home Profile, Geocoding, IP Geolocation,
Settings, Local Cached Tile Server, Offline Region Downloader, Pins, Routing,
and real-time SSE widget state synchronization.
─────────────────────────────────────────────────────────────────────────────
"""
import json
import os
import queue
from flask import Response, jsonify, make_response, request, send_from_directory, stream_with_context

try:
    from hecos.core.logging import logger
except ImportError:
    logger = None


def _get_map_tools():
    try:
        from hecos.core.system.module_state import get_plugin_module, _loaded_plugins
        plugin_mod = get_plugin_module("MAP") or _loaded_plugins.get("MAP")
        if plugin_mod is not None:
            inst = getattr(plugin_mod, "tools", None)
            if inst is not None:
                return inst
    except Exception:
        pass
    try:
        from hecos.hpm.map.main import tools
        return tools
    except ImportError:
        return None


def _current_username() -> str:
    try:
        from flask_login import current_user
        if current_user and getattr(current_user, "is_authenticated", False):
            uname = getattr(current_user, "username", None)
            if uname:
                return str(uname).strip()
    except Exception:
        pass
    return "admin"


def init_routes(app, root_dir=None):
    """Registers all API and offline-tile routes for the Map Widget."""
    if "get_map_home_data" in app.view_functions:
        return

    _static_dir = os.path.join(os.path.dirname(__file__), "static")

    @app.route("/ext/map_widget/static/<path:filename>")
    def map_widget_static(filename):
        resp = make_response(send_from_directory(_static_dir, filename))
        resp.headers["Cache-Control"] = "no-cache, must-revalidate"
        return resp

    @app.route("/api/widgets/map/home", methods=["GET"])
    def get_map_home_data():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        force_refresh = request.args.get("refresh", "0").strip().lower() in ("1", "true", "yes")
        try:
            result = map_tools.get_home_location(username=_current_username(), force_refresh=force_refresh)
            if "error" in result:
                return jsonify({"ok": False, "error": result["error"], "online_disabled": bool(result.get("online_disabled", False))})
            return jsonify({
                "ok": True,
                "lat": result["lat"],
                "lon": result["lon"],
                "display_name": result.get("display_name", ""),
                "query": result.get("query", ""),
                "provider": result.get("provider", ""),
                "source": result.get("source", "profile"),
            })
        except Exception as e:
            if logger:
                logger.warning(f"[map_widget] /api/widgets/map/home error: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/widgets/map/geocode", methods=["GET"])
    def get_map_geocode():
        q = request.args.get("q", "").strip()
        if not q:
            return jsonify({"ok": False, "error": "Missing query param 'q'"}), 400
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        force_refresh = request.args.get("refresh", "0").strip().lower() in ("1", "true", "yes")
        try:
            result = map_tools.geocode(q, force_refresh=force_refresh)
            if "error" in result:
                return jsonify({"ok": False, "error": result["error"], "online_disabled": bool(result.get("online_disabled", False))})
            return jsonify({
                "ok": True,
                "lat": result["lat"],
                "lon": result["lon"],
                "display_name": result.get("display_name", q),
                "provider": result.get("provider", ""),
                "source": "manual",
            })
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/widgets/map/reverse", methods=["GET"])
    def get_map_reverse_geocode():
        lat = request.args.get("lat", type=float)
        lon = request.args.get("lon", type=float)
        if lat is None or lon is None:
            return jsonify({"ok": False, "error": "Missing lat/lon"}), 400
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        res = map_tools.reverse_geocode(lat, lon)
        return jsonify({"ok": True, **res})

    @app.route("/api/widgets/map/ip", methods=["GET"])
    def get_map_ip_location():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        force_refresh = request.args.get("refresh", "0").strip().lower() in ("1", "true", "yes")
        try:
            result = map_tools.get_ip_location(force_refresh=force_refresh)
            if "error" in result:
                return jsonify({"ok": False, "error": result["error"], "online_disabled": bool(result.get("online_disabled", False))})
            return jsonify({
                "ok": True,
                "lat": result["lat"],
                "lon": result["lon"],
                "display_name": result.get("display_name", "Network Location (IP)"),
                "provider": result.get("provider", "ip"),
                "source": "ip",
            })
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/widgets/map/settings", methods=["GET", "POST"])
    def map_widget_settings_route():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        try:
            if request.method == "POST":
                saved = map_tools.save_widget_settings(request.get_json(silent=True) or {})
                return jsonify({"ok": True, "settings": saved})
            return jsonify({"ok": True, "settings": map_tools.get_widget_settings()})
        except Exception as e:
            return jsonify({"ok": False, "error": str(e)}), 500

    # ── Local Disk Tile Cache & World Offline Downloader ──

    @app.route("/api/widgets/map/tiles/local/<source_id>/<int:z>/<int:x>/<int:y>", methods=["GET"])
    def serve_map_local_source_tile(source_id, z, x, y):
        map_tools = _get_map_tools()
        if not map_tools or not hasattr(map_tools, "get_local_source_tile"):
            return Response(status=404)
        hit = map_tools.get_local_source_tile(source_id, z, x, y)
        if not hit:
            return Response(status=204)
        raw, mime = hit
        resp = Response(raw, mimetype=mime)
        resp.headers["Cache-Control"] = "public, max-age=86400"
        return resp

    @app.route("/api/widgets/map/local_sources", methods=["GET", "POST"])
    def map_local_sources_route():
        map_tools = _get_map_tools()
        if not map_tools or not hasattr(map_tools, "list_local_sources"):
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        if request.method == "GET":
            return jsonify({"ok": True, "sources": map_tools.list_local_sources()})
        data = request.get_json(silent=True) or {}
        raw_path = str(data.get("path") or "").strip()
        if not raw_path:
            return jsonify({"ok": False, "error": "Missing path."}), 400
        res = map_tools.add_local_source(
            raw_path,
            name=str(data.get("name") or "").strip(),
            scheme=str(data.get("scheme") or "auto").strip(),
        )
        return jsonify(res), (200 if res.get("ok") else 400)

    @app.route("/api/widgets/map/local_sources/<source_id>", methods=["DELETE"])
    def map_local_source_delete_route(source_id):
        map_tools = _get_map_tools()
        if not map_tools or not hasattr(map_tools, "remove_local_source"):
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        res = map_tools.remove_local_source(source_id)
        return jsonify(res), (200 if res.get("ok") else 404)

    @app.route("/api/widgets/map/tiles/<provider>/<int:z>/<int:x>/<int:y>", methods=["GET"])
    def serve_map_cached_tile(provider, z, x, y):
        map_tools = _get_map_tools()
        if not map_tools:
            return Response(status=404)
        hit = map_tools.get_cached_tile(provider, z, x, y)
        if not hit:
            return Response(status=204)
        raw, mime = hit
        resp = Response(raw, mimetype=mime)
        resp.headers["Cache-Control"] = "public, max-age=86400"
        return resp

    @app.route("/api/widgets/map/offline/catalog", methods=["GET"])
    def map_offline_catalog():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        lat = request.args.get("lat", type=float)
        lon = request.args.get("lon", type=float)
        return jsonify({
            "ok": True,
            "regions": map_tools.get_offline_catalog(lat=lat, lon=lon),
            "status": map_tools.get_offline_status(),
        })

    @app.route("/api/widgets/map/offline/area_info", methods=["GET"])
    def map_offline_area_info():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        lat = request.args.get("lat", type=float)
        lon = request.args.get("lon", type=float)
        zoom = request.args.get("zoom", type=float)
        provider = str(request.args.get("provider") or "esri_streets").strip()
        if lat is None or lon is None:
            return jsonify({"ok": False, "error": "Missing lat/lon."}), 400
        return jsonify({"ok": True, **map_tools.get_offline_area_info(lat=lat, lon=lon, provider=provider, zoom=zoom)})

    @app.route("/api/widgets/map/offline/area_remove", methods=["POST"])
    def map_offline_area_remove():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        data = request.get_json(silent=True) or {}
        lat = data.get("lat")
        lon = data.get("lon")
        if lat is None or lon is None:
            return jsonify({"ok": False, "error": "Missing lat/lon."}), 400
        res = map_tools.remove_offline_area(
            lat=float(lat),
            lon=float(lon),
            region_id=str(data.get("region_id") or "").strip(),
            provider=(str(data.get("provider") or "").strip() or None),
            radius_km=float(data.get("radius_km") or 25.0),
        )
        return jsonify({"ok": True, **res})

    @app.route("/api/widgets/map/offline/download", methods=["POST"])
    def map_offline_download():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        data = request.get_json(silent=True) or {}
        region_id = str(data.get("region_id") or "home_area").strip()
        provider = str(data.get("provider") or "esri_streets").strip()
        lat = data.get("lat")
        lon = data.get("lon")
        if region_id == "point_area" and lat is not None and lon is not None:
            res = map_tools.start_offline_download_point(
                lat=float(lat),
                lon=float(lon),
                name=str(data.get("name") or "").strip(),
                provider=provider,
                radius_km=float(data.get("radius_km") or 25.0),
            )
        else:
            res = map_tools.start_offline_download(region_id=region_id, provider=provider, lat=lat, lon=lon)
        return jsonify(res), (200 if res.get("ok") else 400)

    @app.route("/api/widgets/map/offline/status", methods=["GET"])
    def map_offline_status():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        return jsonify({"ok": True, "status": map_tools.get_offline_status()})

    @app.route("/api/widgets/map/offline/cancel", methods=["POST"])
    def map_offline_cancel():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        return jsonify({"ok": True, "status": map_tools.cancel_offline_download()})

    @app.route("/api/widgets/map/offline/clear", methods=["POST"])
    def map_offline_clear():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        data = request.get_json(silent=True) or {}
        cache = map_tools.clear_offline_cache(provider=data.get("provider"))
        return jsonify({"ok": True, "cache": cache})

    # ── Pins, Destination Routing & Real-Time SSE Control ──

    @app.route("/api/widgets/map/state", methods=["GET"])
    def map_widget_state_route():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        return jsonify({"ok": True, **map_tools.get_map_snapshot()})

    @app.route("/api/widgets/map/origin", methods=["POST"])
    def map_widget_origin_route():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        data = request.get_json(silent=True) or {}
        if "lat" not in data or "lon" not in data:
            return jsonify({"ok": False, "error": "Missing lat/lon"}), 400
        origin = {
            "lat": float(data["lat"]),
            "lon": float(data["lon"]),
            "name": str(data.get("name") or "Current Position"),
            "source": str(data.get("source") or "widget"),
        }
        res = map_tools.state_hub.set_origin(origin, emit=False)
        return jsonify({"ok": True, **res})

    @app.route("/api/widgets/map/focus", methods=["POST"])
    def map_widget_focus_route():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        data = request.get_json(silent=True) or {}
        if "lat" in data and "lon" in data:
            focus = map_tools.focus_map(float(data["lat"]), float(data["lon"]), str(data.get("name") or "Focus"), zoom=data.get("zoom"))
            return jsonify({"ok": True, "focus": focus})
        q = str(data.get("query") or "").strip()
        place = map_tools.resolve_place(q, username=_current_username())
        if "error" in place:
            return jsonify({"ok": False, "error": place["error"]}), 404
        focus = map_tools.focus_map(place["lat"], place["lon"], place.get("display_name", q), zoom=data.get("zoom"))
        return jsonify({"ok": True, "focus": focus})

    @app.route("/api/widgets/map/pins", methods=["GET", "POST"])
    def map_widget_pins_route():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        if request.method == "GET":
            return jsonify({"ok": True, "pins": map_tools.list_pins()})
        data = request.get_json(silent=True) or {}
        name = str(data.get("name") or "").strip()
        if not name:
            return jsonify({"ok": False, "error": "Missing pin name."}), 400
        if "lat" in data and "lon" in data:
            lat, lon = float(data["lat"]), float(data["lon"])
            note = str(data.get("note") or "")
            addr = str(data.get("address") or "")
            saddr = str(data.get("short_address") or "")
        else:
            place = map_tools.resolve_place(str(data.get("query") or ""), username=_current_username())
            if "error" in place:
                return jsonify({"ok": False, "error": place["error"]}), 404
            lat, lon = place["lat"], place["lon"]
            note = str(data.get("note") or "")
            addr = str(data.get("address") or place.get("address") or place.get("display_name") or "")
            saddr = str(data.get("short_address") or place.get("short_address") or "")
        pin = map_tools.save_pin(name=name, lat=lat, lon=lon, note=note, address=addr, short_address=saddr, category=str(data.get("category") or "pin"))
        return jsonify({"ok": True, "pin": pin, "pins": map_tools.list_pins()})

    @app.route("/api/widgets/map/pins/<pin_id>", methods=["DELETE"])
    def map_widget_delete_pin_route(pin_id):
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        removed = map_tools.delete_pin(pin_id)
        if not removed:
            return jsonify({"ok": False, "error": "Pin not found."}), 404
        return jsonify({"ok": True, "removed": removed, "pins": map_tools.list_pins()})

    @app.route("/api/widgets/map/destination", methods=["POST", "DELETE"])
    def map_widget_destination_route():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        if request.method == "DELETE":
            map_tools.clear_destination()
            return jsonify({"ok": True, "route": None})

        data = request.get_json(silent=True) or {}
        if "lat" in data and "lon" in data:
            dlat, dlon = float(data["lat"]), float(data["lon"])
            dname = str(data.get("name") or f"{dlat:.4f}, {dlon:.4f}")
            daddr = str(data.get("address") or "")
            if not daddr:
                daddr = str(map_tools.geocoder.reverse_geocode(dlat, dlon).get("address") or dname)
            dest_place = {"lat": dlat, "lon": dlon, "display_name": dname, "address": daddr}
        else:
            dest_place = map_tools.resolve_place(str(data.get("query") or data.get("destination") or ""), username=_current_username())
        if "error" in dest_place:
            return jsonify({"ok": False, "error": dest_place["error"]}), 404

        org_place = None
        if "origin_lat" in data and "origin_lon" in data:
            olat, olon = float(data["origin_lat"]), float(data["origin_lon"])
            oname = str(data.get("origin_name") or "Origin")
            oaddr = str(data.get("origin_address") or oname)
            org_place = {"lat": olat, "lon": olon, "display_name": oname, "address": oaddr}
        elif str(data.get("origin") or "").strip():
            org_place = map_tools.resolve_place(str(data["origin"]), username=_current_username())
            if "error" in org_place:
                return jsonify({"ok": False, "error": org_place["error"]}), 404

        route = map_tools.set_destination(dest_place, org_place)
        if "error" in route:
            return jsonify({"ok": False, "error": route["error"]}), 400
        return jsonify({"ok": True, "route": route})

    @app.route("/api/widgets/map/destination/swap", methods=["POST"])
    def map_widget_swap_destination_route():
        map_tools = _get_map_tools()
        if not map_tools:
            return jsonify({"ok": False, "error": "MAP plugin unavailable."}), 503
        route = map_tools.swap_route()
        if "error" in route:
            return jsonify({"ok": False, "error": route["error"]}), 400
        return jsonify({"ok": True, "route": route})

    @app.route("/api/widgets/map/events", methods=["GET"])
    def map_widget_events_sse():
        map_tools = _get_map_tools()
        if not map_tools:
            return Response(status=503)
        sub_q = map_tools.state_hub.subscribe()

        @stream_with_context
        def _stream():
            try:
                snap = map_tools.get_map_snapshot()
                yield f"event: snapshot\ndata: {json.dumps(snap, ensure_ascii=False)}\n\n"
                while True:
                    try:
                        msg = sub_q.get(timeout=20)
                        yield f"event: {msg['type']}\ndata: {json.dumps(msg, ensure_ascii=False)}\n\n"
                    except queue.Empty:
                        yield ": keepalive\n\n"
            except GeneratorExit:
                pass
            finally:
                map_tools.state_hub.unsubscribe(sub_q)

        resp = Response(_stream(), mimetype="text/event-stream")
        resp.headers["Cache-Control"] = "no-cache"
        resp.headers["X-Accel-Buffering"] = "no"
        return resp
