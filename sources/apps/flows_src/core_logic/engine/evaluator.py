"""
Hecos Flows — Template Evaluator
==================================
Sandboxed Jinja2 rendering and strict boolean condition evaluation for flow contexts.

All dynamic {{ variable }} expressions and {% if %} conditions in the YAML
pipeline pass through this module.

Security:
  - Uses `jinja2.sandbox.SandboxedEnvironment` so templates and conditions
    CANNOT access Python internals (`__class__`, `__mro__`, `__subclasses__`,
    `__globals__`, etc.). Normal Flow nodes/actions are NOT restricted.
  - `eval_condition()` uses `StrictUndefined` so typos in variable names raise
    a clear error instead of silently taking the `else` branch.
"""

from typing import Any, Dict

from jinja2 import StrictUndefined, Undefined, UndefinedError
from jinja2.sandbox import SandboxedEnvironment, SecurityError

from hecos.core.logging import logger


class FlowLogger:
    def info(self, msg): logger.info("FLOWS", msg)
    def error(self, msg): logger.error("FLOWS", msg)
    def warning(self, msg): logger.debug("FLOWS", f"[WARN] {msg}")
    def debug(self, msg): logger.debug("FLOWS", msg)


log = FlowLogger()

_SAFE_RENDER_ENV = SandboxedEnvironment(undefined=Undefined)
_SAFE_STRICT_ENV = SandboxedEnvironment(undefined=StrictUndefined)


def _inject_secret_proxy(ctx: Dict[str, Any]) -> Dict[str, Any]:
    """Attach read-only `secret` proxy without mutating caller context."""
    if "secret" in ctx:
        return ctx
    try:
        from ..secret_store import get_secrets_proxy
        enriched = dict(ctx)
        enriched["secret"] = get_secrets_proxy()
        return enriched
    except Exception:
        return ctx


def render(template_str: str, context: Dict[str, Any]) -> Any:
    """
    Render a Jinja2 template string against the flow context inside a sandbox.
    Passes through non-string values and strings without Jinja2 markers unchanged.
    """
    if not isinstance(template_str, str):
        return template_str
    if "{{" not in template_str and "{%" not in template_str:
        return template_str
    try:
        tmpl = _SAFE_RENDER_ENV.from_string(template_str)
        return tmpl.render(**_inject_secret_proxy(context))
    except SecurityError as e:
        log.error(f"[Flows.Evaluator] Blocked unsafe Jinja2 expression: {e}")
        return ""
    except Exception as e:
        log.warning(f"[Flows.Engine] Jinja2 render error: {e}")
        return template_str


def render_params(params: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    """
    Recursively render all string values in a params dict.
    Lists and nested dicts are traversed depth-first.
    """
    result = {}
    for k, v in params.items():
        if isinstance(v, str):
            result[k] = render(v, context)
        elif isinstance(v, dict):
            result[k] = render_params(v, context)
        elif isinstance(v, list):
            result[k] = [
                render(i, context) if isinstance(i, str)
                else (render_params(i, context) if isinstance(i, dict) else i)
                for i in v
            ]
        else:
            result[k] = v
    return result


def eval_condition(condition: str, context: Dict[str, Any], *, strict: bool = True) -> bool:
    """
    Evaluate a Jinja2 boolean condition against the flow context inside a sandbox.

    - Python internals (`__class__`, `__subclasses__`, etc.) are blocked by
      `SandboxedEnvironment` and return `False` with a security log.
    - When `strict=True` (default), referencing an undefined variable raises
      `ValueError` so typos like `tmep > 25` surface as step errors instead of
      silently routing to `else`.
    - Numeric strings in the context are auto-coerced for loose comparisons
      (e.g. "10" > 5 works as expected).
    """
    clean_cond = str(condition or "").replace("{{", "").replace("}}", "").strip()
    if not clean_cond:
        return False

    # Auto-coerce types in context to allow loose comparisons
    eval_ctx: Dict[str, Any] = {}
    for k, v in context.items():
        if isinstance(v, str):
            v_lower = v.lower()
            if v_lower in ("true", "false"):
                eval_ctx[k] = (v_lower == "true")
            else:
                try:
                    eval_ctx[k] = float(v) if "." in v else int(v)
                except ValueError:
                    eval_ctx[k] = v
        else:
            eval_ctx[k] = v

    eval_ctx = _inject_secret_proxy(eval_ctx)
    env = _SAFE_STRICT_ENV if strict else _SAFE_RENDER_ENV
    try:
        tmpl = env.from_string(f"{{% if {clean_cond} %}}true{{% else %}}false{{% endif %}}")
        rendered = tmpl.render(**eval_ctx)
        return rendered.strip() == "true"
    except SecurityError as e:
        log.error(f"[Flows.Evaluator] Blocked unsafe condition '{clean_cond}': {e}")
        return False
    except UndefinedError as e:
        msg = f"Undefined variable in condition '{clean_cond}': {e}"
        log.error(f"[Flows.Evaluator] {msg}")
        raise ValueError(msg) from e
    except Exception as e:
        msg = f"Invalid condition expression '{clean_cond}': {e}"
        log.error(f"[Flows.Evaluator] {msg}")
        if strict:
            raise ValueError(msg) from e
        return False
