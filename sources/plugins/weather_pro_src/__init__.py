"""Weather Pro plugin package init."""
from pathlib import Path


def register_weather_pro_locales() -> None:
    """Register weather_pro locales/ directory with Hecos global i18n translator."""
    try:
        from hecos.core.i18n.translator import register_package_locales

        locales_dir = Path(__file__).resolve().parent / "locales"
        if locales_dir.is_dir():
            register_package_locales(str(locales_dir))
    except Exception:
        pass


register_weather_pro_locales()
