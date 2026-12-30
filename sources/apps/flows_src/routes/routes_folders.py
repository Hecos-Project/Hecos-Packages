"""
Hecos Flows — Custom Macro-Folders REST Routes
==============================================
Exposes CRUD and assignment endpoints for user-defined Flows folders,
persisted in `workspace/flows/_folders.json` without touching flow YAMLs.
"""

from flask import jsonify, request
from flask_login import login_required
from hecos.modules.flows.core_logic import folders_store


def register_folder_routes(app, _log):
    """Register `/api/flows/folders*` endpoints on the Flask app."""

    @app.route("/api/flows/folders", methods=["GET"])
    @login_required
    def api_flows_folders_list():
        try:
            state = folders_store.load_folders()
            return jsonify({"ok": True, "folders": state.get("folders", []), "version": state.get("version", 1)})
        except Exception as e:
            _log.error(f"[Flows.Folders] GET /api/flows/folders failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/folders", methods=["POST"])
    @login_required
    def api_flows_folders_create():
        try:
            payload = request.get_json(silent=True) or {}
            res = folders_store.create_folder(
                name=payload.get("name", ""),
                groups=payload.get("groups") or [],
                flows=payload.get("flows") or [],
                icon=payload.get("icon") or "fa-folder-open",
            )
            return jsonify({
                "ok": True,
                "folder": res["folder"],
                "folders": res["state"]["folders"],
            })
        except ValueError as e:
            return jsonify({"ok": False, "error": str(e)}), 400
        except Exception as e:
            _log.error(f"[Flows.Folders] POST /api/flows/folders failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/folders/<folder_id>", methods=["PATCH"])
    @login_required
    def api_flows_folders_rename(folder_id):
        try:
            payload = request.get_json(silent=True) or {}
            res = folders_store.rename_folder(
                folder_id=folder_id,
                name=payload.get("name", ""),
                icon=payload.get("icon"),
            )
            return jsonify({
                "ok": True,
                "folder": res["folder"],
                "folders": res["state"]["folders"],
            })
        except KeyError as e:
            return jsonify({"ok": False, "error": str(e)}), 404
        except ValueError as e:
            return jsonify({"ok": False, "error": str(e)}), 400
        except Exception as e:
            _log.error(f"[Flows.Folders] PATCH /api/flows/folders/{folder_id} failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/folders/<folder_id>", methods=["DELETE"])
    @login_required
    def api_flows_folders_delete(folder_id):
        try:
            res = folders_store.delete_folder(folder_id)
            return jsonify({
                "ok": True,
                "deleted": res["deleted"],
                "folders": res["state"]["folders"],
            })
        except KeyError as e:
            return jsonify({"ok": False, "error": str(e)}), 404
        except Exception as e:
            _log.error(f"[Flows.Folders] DELETE /api/flows/folders/{folder_id} failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/folders/<folder_id>/assign", methods=["POST"])
    @login_required
    def api_flows_folders_assign(folder_id):
        try:
            payload = request.get_json(silent=True) or {}
            res = folders_store.assign_to_folder(
                folder_id=folder_id,
                groups=payload.get("groups") or [],
                flows=payload.get("flows") or [],
            )
            return jsonify({
                "ok": True,
                "folder": res["folder"],
                "folders": res["state"]["folders"],
            })
        except KeyError as e:
            return jsonify({"ok": False, "error": str(e)}), 404
        except Exception as e:
            _log.error(f"[Flows.Folders] POST /api/flows/folders/{folder_id}/assign failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500

    @app.route("/api/flows/folders/unassign", methods=["POST"])
    @login_required
    def api_flows_folders_unassign():
        try:
            payload = request.get_json(silent=True) or {}
            res = folders_store.remove_from_folders(
                groups=payload.get("groups") or [],
                flows=payload.get("flows") or [],
            )
            return jsonify({
                "ok": True,
                "folders": res["state"]["folders"],
            })
        except Exception as e:
            _log.error(f"[Flows.Folders] POST /api/flows/folders/unassign failed: {e}")
            return jsonify({"ok": False, "error": str(e)}), 500
