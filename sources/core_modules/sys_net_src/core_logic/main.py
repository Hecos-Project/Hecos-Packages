"""Modulo principale del plugin Sys_Net. Gestione di Rete e DNS."""
import subprocess
import sys
import re
import os
import ctypes

try:
    from hecos.core.logging import logger
    from hecos.core.i18n import translator
    from app.config import ConfigManager
    from hecos.core.system.os_adapter import OSAdapter
except ImportError:
    class DummyLogger:
        def debug(self, *args, **kwargs): print("[SYS_NET]", *args)
        def info(self, *args, **kwargs): print("[SYS_NET_INFO]", *args)
        def error(self, *args, **kwargs): print("[SYS_NET_ERR]", *args)
    logger = DummyLogger()
    class DummyTranslator:
        def t(self, key, **kwargs): return key
    translator = DummyTranslator()
    class DummyConfig:
        def get_plugin_config(self, tag, key, default): return default
    def FakeConfigManager(): return DummyConfig()
    ConfigManager = FakeConfigManager

def is_admin():
    """Returns True if Hecos is running with Windows Administrator privileges."""
    try:
        return ctypes.windll.shell32.IsUserAnAdmin() != 0
    except:
        return False

class SysNetTools:
    """
    Plugin: Sys_Net
    Advanced networking tools for Hecos. Allows the AI to map the local network,
    check public IP, ping servers, and actively modify DNS configuration to bypass
    censorship or regional blocks.
    """

    def __init__(self):
        self.tag = "SYS_NET"
        self.desc = "Strumenti di rete avanzati: IP, Ping, Stato Proxy, Mappatura LAN e VPN/DNS."
        self.status = "Online"
        self.slash_commands = [
            {
                "id": "ip",
                "aliases": ["/ip", "/public_ip", "/mio_ip"],
                "description": "Check current public outbound IP address.",
                "usage": "/ip",
                "example": "/ip",
                "icon": "🌐",
                "category": "PLUGINS",
                "plugin_tag": "SYS_NET",
                "method": "slash_ip",
                "args_schema": {"raw_args": "str?"},
                "requires_auth": "any",
                "requires_args": False,
                "output_target": "chat",
            },
            {
                "id": "net_info",
                "aliases": ["/net_info", "/rete", "/ipconfig"],
                "description": "Show local IPv4, Subnet, Gateway, DNS, and Hecos proxy configuration.",
                "usage": "/net_info",
                "example": "/net_info",
                "icon": "🖧",
                "category": "PLUGINS",
                "plugin_tag": "SYS_NET",
                "method": "slash_net_info",
                "args_schema": {"raw_args": "str?"},
                "requires_auth": "any",
                "requires_args": False,
                "output_target": "chat",
            },
            {
                "id": "proxy_status",
                "aliases": ["/proxy_status", "/stato_proxy"],
                "description": "Check Hecos proxy status and verify outgoing IP.",
                "usage": "/proxy_status",
                "example": "/proxy_status",
                "icon": "🛡️",
                "category": "PLUGINS",
                "plugin_tag": "SYS_NET",
                "method": "slash_proxy_status",
                "args_schema": {"raw_args": "str?"},
                "requires_auth": "any",
                "requires_args": False,
                "output_target": "chat",
            },
            {
                "id": "ping",
                "aliases": ["/ping"],
                "description": "Run a network ping test to a domain or IP address.",
                "usage": "/ping <host>",
                "example": "/ping google.com",
                "icon": "📡",
                "category": "PLUGINS",
                "plugin_tag": "SYS_NET",
                "method": "slash_ping",
                "args_schema": {"target": "str"},
                "requires_auth": "any",
                "requires_args": True,
                "output_target": "chat",
            },
            {
                "id": "lan_scan",
                "aliases": ["/lan_scan", "/arp_scan"],
                "description": "Scan the local LAN via ARP to list connected devices.",
                "usage": "/lan_scan",
                "example": "/lan_scan",
                "icon": "🔎",
                "category": "PLUGINS",
                "plugin_tag": "SYS_NET",
                "method": "slash_lan_scan",
                "args_schema": {"raw_args": "str?"},
                "requires_auth": "any",
                "requires_args": False,
                "output_target": "chat",
            },
            {
                "id": "speedtest",
                "aliases": ["/speedtest", "/internet_speed"],
                "description": "Measure current internet download/upload speed.",
                "usage": "/speedtest",
                "example": "/speedtest",
                "icon": "fas fa-gauge-high",
                "category": "PLUGINS",
                "plugin_tag": "SYS_NET",
                "method": "slash_speedtest",
                "args_schema": {"raw_args": "str?"},
                "requires_auth": "any",
                "requires_args": False,
                "output_target": "chat",
            },
            {
                "id": "lan_devices",
                "aliases": ["/lan_devices", "/dispositivi_lan"],
                "description": "List detected LAN devices with name, IP, MAC, and trusted status.",
                "usage": "/lan_devices",
                "example": "/lan_devices",
                "icon": "fas fa-network-wired",
                "category": "PLUGINS",
                "plugin_tag": "SYS_NET",
                "method": "slash_lan_devices",
                "args_schema": {"raw_args": "str?"},
                "requires_auth": "any",
                "requires_args": False,
                "output_target": "chat",
            },
            {
                "id": "lan_trust",
                "aliases": ["/lan_trust", "/trust_device", "/lan_allow"],
                "description": "Mark a LAN device as trusted (allowlisted) by name, IP, or MAC. Optional alias with 'as <name>'.",
                "usage": "/lan_trust <name|ip|mac> [as <alias>]",
                "example": "/lan_trust TV Lab",
                "icon": "fas fa-shield-halved",
                "category": "PLUGINS",
                "plugin_tag": "SYS_NET",
                "method": "slash_lan_trust",
                "args_schema": {"raw_args": "str"},
                "requires_auth": "any",
                "requires_args": True,
                "output_target": "chat",
            },
            {
                "id": "lan_untrust",
                "aliases": ["/lan_untrust", "/untrust_device"],
                "description": "Remove a LAN device from the trusted allowlist by name, IP, or MAC.",
                "usage": "/lan_untrust <name|ip|mac>",
                "example": "/lan_untrust TV Lab",
                "icon": "fas fa-shield",
                "category": "PLUGINS",
                "plugin_tag": "SYS_NET",
                "method": "slash_lan_untrust",
                "args_schema": {"raw_args": "str"},
                "requires_auth": "any",
                "requires_args": True,
                "output_target": "chat",
            },
            {
                "id": "lan_rename",
                "aliases": ["/lan_rename", "/rename_device"],
                "description": "Assign a friendly alias to a LAN device (e.g. /lan_rename 192.168.1.6 TV Lab).",
                "usage": "/lan_rename <ip|mac|old_name> <new_name>",
                "example": "/lan_rename 192.168.1.6 TV Lab",
                "icon": "fas fa-tag",
                "category": "PLUGINS",
                "plugin_tag": "SYS_NET",
                "method": "slash_lan_rename",
                "args_schema": {"raw_args": "str"},
                "requires_auth": "any",
                "requires_args": True,
                "output_target": "chat",
            },
        ]
        
        self.config_schema = {
            "proxy_enabled": {
                "type": "bool",
                "default": False,
                "description": "Attiva o disattiva globalmente l'utilizzo del proxy configurato."
            },
            "proxy_url": {
                "type": "str",
                "default": "socks5://localhost:9150",
                "description": "URL completo del Proxy (es. socks5://127.0.0.1:9150 o http://ip:port)."
            }
        }

    def _get_proxy_url(self) -> str:
        """Helper: returns the configured proxy_url from SYS_NET settings if enabled."""
        try:
            cfg = ConfigManager()
            is_enabled = cfg.get_plugin_config(self.tag, "proxy_enabled", False)
            if not is_enabled:
                return ""
            return cfg.get_plugin_config(self.tag, "proxy_url", "").strip()
        except:
            return ""

    # --- PHASE 1: NETWORK AWARENESS (READING) ---

    def get_public_ip(self) -> str:
        """
        Interrogates an external service to find the current public outbound IP address.
        Useful to verify if a VPN is active or to know the internet location of the system.
        """
        logger.debug(f"PLUGIN_{self.tag}", "Fetching public IP...")
        try:
            import urllib.request
            req = urllib.request.Request("https://api.ipify.org")
            with urllib.request.urlopen(req, timeout=5) as response:
                ip = response.read().decode("utf-8")
                return f"Il mio indirizzo IP pubblico attuale è: {ip}"
        except Exception as e:
            logger.error(f"Failed to fetch public IP: {e}")
            return f"Errore nel recuperare l'IP pubblico: {e}"

    def get_proxy_status(self) -> str:
        """
        Reports the current proxy configuration status in Hecos, including the URL and whether it is active.
        Also verifies the live outgoing IP with and without the proxy to confirm if it is working.
        """
        proxy_url = self._get_proxy_url()
        logger.debug(f"PLUGIN_{self.tag}", f"Checking proxy status: {proxy_url!r}")

        if not proxy_url:
            # Try to get direct IP for reference
            try:
                import urllib.request
                ip = urllib.request.urlopen("https://api.ipify.org", timeout=5).read().decode()
            except:
                ip = "(non disponibile)"
            return (
                f"**Stato Proxy Hecos: DISATTIVO** ❌\n"
                f"Nessun proxy configurato in Hecos. Le richieste usano la connessione diretta.\n"
                f"IP pubblico corrente (connessione diretta): `{ip}`\n\n"
                f"Per attivare un proxy, vai su Impostazioni → Sys Net e inserisci un URL proxy."
            )

        # Parse the proxy URL for display
        try:
            import re
            m = re.match(r'^(\w+)://(?:[^@]+@)?([^:/]+):(\d+)$', proxy_url)
            if m:
                proto, host, port = m.group(1), m.group(2), m.group(3)
                proxy_display = f"{proto}://{host}:{port}"
            else:
                proxy_display = proxy_url
        except:
            proxy_display = proxy_url

        # Try to reach ipify through the configured proxy
        try:
            import requests
            proxies = {"http": proxy_url, "https": proxy_url}
            r = requests.get("https://api.ipify.org?format=json", proxies=proxies, timeout=10)
            if r.status_code == 200:
                ip_via_proxy = r.json().get('ip', 'N/A')
                return (
                    f"**Stato Proxy Hecos: ATTIVO** ✅\n"
                    f"Proxy configurato: `{proxy_display}`\n"
                    f"IP pubblico in uscita (via proxy): `{ip_via_proxy}`\n"
                    f"Il proxy funziona correttamente. Gemini e altri provider IA utilizzeranno questo IP."
                )
            else:
                return (
                    f"**Stato Proxy Hecos: ERRORE** ⚠️\n"
                    f"Proxy configurato: `{proxy_display}`\n"
                    f"Il proxy ha risposto con codice HTTP {r.status_code}. Verificare l'indirizzo."
                )
        except Exception as e:
            return (
                f"**Stato Proxy Hecos: IRRAGGIUNGIBILE** ❌\n"
                f"Proxy configurato: `{proxy_display}`\n"
                f"Impossibile connettersi al proxy. Dettaglio errore: {e}\n"
                f"Verificare che il servizio proxy sia avviato e l'indirizzo sia corretto."
            )

    def get_network_info(self) -> str:
        """
        Runs ipconfig to extract local IPv4, Subnet, Default Gateway, and active DNS servers.
        Provides a comprehensive overview of the current adapter's configuration.
        """
        logger.debug(f"PLUGIN_{self.tag}", "Reading local IP config...")
        try:
            cmd = OSAdapter.get_network_info_cmd()
            output = subprocess.check_output(cmd, shell=True, text=True, errors='replace', stderr=subprocess.STDOUT)
            
            cfg_proxy = self._get_proxy_url()
            proxy_info = f"\nHecos Configured Proxy (Active): {cfg_proxy if cfg_proxy else 'None'}"
            
            if OSAdapter.get_os() != 'windows':
                return output[:2000] + proxy_info

            # We filter for the active adapter (ones that have IPv4 Address) on Windows
            lines = output.split('\n')
            results = []
            
            adapter_name = ""
            for line in lines:
                l = line.strip()
                if not l: continue
                # Match adapter name e.g. "Wireless LAN adapter Wi-Fi:"
                if not l.startswith(" ") and l.endswith(":"):
                    adapter_name = l[:-1]
                if "IPv4" in l or "Gateway" in l or "DNS Servers" in l and "IPv6" not in l:
                    results.append(f"[{adapter_name}] {l}")
            
            cfg_proxy = self._get_proxy_url()
            proxy_info = f"\nHecos Configured Proxy (Active): {cfg_proxy if cfg_proxy else 'None'}"
            
            if not results:
                return output[:1000] + proxy_info
            return "Local Network Configuration:\n" + "\n".join(results) + proxy_info
        except Exception as e:
            return f"Error fetching local network info: {e}"

    def test_proxy(self) -> str:
        """
        Tests the configured Proxy by attempting to reach an external service and reports the visible IP.
        Useful to verify if the proxy configuration bypasses geographic blocks successfully.
        """
        return self.get_proxy_status()

    def ping_test(self, target: str) -> str:
        """
        Executes a network ping test to the specified target (IP or domain).
        Useful to check latency or verify if a domain/server is reachable.
        
        :param target: The domain name (e.g., 'google.com') or IP address to ping.
        """
        logger.debug(f"PLUGIN_{self.tag}", f"Pinging {target}...")
        try:
            target = re.sub(r'[^a-zA-Z0-9.-]', '', target) # Sanitize input
            if not target: return "Invalid target"
            
            cmd = OSAdapter.get_ping_cmd(target, count=4)
            output = subprocess.check_output(cmd, shell=True, text=True, errors='replace', stderr=subprocess.STDOUT)
            return output
        except subprocess.CalledProcessError as e:
            return f"Ping failed or destination unreachable:\n{e.output}"
        except Exception as e:
            return f"Error executing ping: {e}"

    def scan_local_network(self) -> str:
        """
        Executes an ARP scan ('arp -a') to discover active devices connected to the same LAN.
        """
        logger.debug(f"PLUGIN_{self.tag}", "Scanning local network (ARP)...")
        try:
            cmd = OSAdapter.get_arp_cmd()
            output = subprocess.check_output(cmd, shell=True, text=True, errors='replace', stderr=subprocess.STDOUT)
            return output
        except subprocess.CalledProcessError as e:
            return f"ARP scan failed:\n{e.output}"
        except Exception as e:
            return f"Error scanning network: {e}"

    # --- PHASE 2: DNS MANAGEMENT (WRITING - ADMIN REQUIRED) ---

    def _get_active_interface(self) -> str:
        """Helper: returns the exact name of the active network interface (e.g. 'Wi-Fi' or 'Ethernet')."""
        try:
            # netsh interface show interface -> extracts the "Connected" one
            output = subprocess.check_output("netsh interface show interface", shell=True, text=True)
            for line in output.split('\n'):
                if "Connected" in line or "Connesso" in line:
                    # columns are Admin State, State, Type, Interface Name
                    parts = re.split(r'\s{2,}', line.strip())
                    if len(parts) >= 4:
                        return parts[-1]
            return "Wi-Fi" # Safe fallback
        except:
            return "Wi-Fi"

    def set_dns_servers(self, primary: str, secondary: str) -> str:
        """
        Changes the DNS servers of the active network adapter to bypass ISP level blocking.
        Requires Hecos to be running as Administrator!
        Common safe DNS: 8.8.8.8/8.8.4.4 (Google), 1.1.1.1/1.0.0.1 (Cloudflare).
        
        :param primary: The primary DNS IPv4 address.
        :param secondary: The secondary DNS IPv4 address.
        """
        if OSAdapter.get_os() != 'windows':
            return "ERROR: DNS configuration is currently supported only on Windows."
            
        if not is_admin():
            logger.warning("[SysNet] Attempted to change DNS without Admin privileges.")
            return "PERMISSION DENIED: Modifying DNS requires Hecos to be running as Windows Administrator. Please restart Hecos as Admin."

        interface = self._get_active_interface()
        logger.info(f"[SysNet] Changing DNS for interface '{interface}' to {primary}, {secondary}")
        
        try:
            # Set primary
            cmd1 = f'netsh interface ipv4 set dnsservers name="{interface}" static {primary} primary'
            subprocess.check_output(cmd1, shell=True, text=True, stderr=subprocess.STDOUT)
            
            # Set secondary
            if secondary:
                cmd2 = f'netsh interface ipv4 add dnsservers name="{interface}" {secondary} index=2'
                subprocess.check_output(cmd2, shell=True, text=True, stderr=subprocess.STDOUT)
                
            return f"SUCCESS: DNS servers for '{interface}' explicitly set to {primary} and {secondary}."
        except subprocess.CalledProcessError as e:
            return f"Error setting DNS (Is the interface name correct?): {e.output}"
        except Exception as e:
            return f"Fatal error setting DNS: {e}"

    def reset_dns(self) -> str:
        """
        Restores the DNS configuration of the active network adapter back to DHCP (automatic).
        Requires Hecos to be running as Administrator!
        """
        if OSAdapter.get_os() != 'windows':
            return "ERROR: DNS configuration is currently supported only on Windows."

        if not is_admin():
            logger.warning("[SysNet] Attempted to reset DNS without Admin privileges.")
            return "PERMISSION DENIED: Resetting DNS requires Hecos to be running as Windows Administrator."

        interface = self._get_active_interface()
        logger.info(f"[SysNet] Resetting DNS for interface '{interface}' to DHCP (Automatic)")
        
        try:
            cmd = f'netsh interface ipv4 set dnsservers name="{interface}" source=dhcp'
            subprocess.check_output(cmd, shell=True, text=True, stderr=subprocess.STDOUT)
            return f"SUCCESS: DNS configuration for '{interface}' restored to Automatic (DHCP)."
        except subprocess.CalledProcessError as e:
            return f"Error resetting DNS: {e.output}"

    def traceroute(self, host: str) -> str:
        """
        Performs a traceroute to show the network path and latency to a host.
        Useful for diagnosing routing issues or high-latency connections.
        :param host: Domain or IP address to trace (e.g., 'google.com', '8.8.8.8').
        """
        host = host.strip()
        logger.info(f"[SYS_NET] traceroute: {host}")
        try:
            if sys.platform == "win32":
                cmd = ["tracert", "-d", "-w", "1000", "-h", "20", host]
            else:
                cmd = ["traceroute", "-n", "-m", "20", host]
            output = subprocess.check_output(
                cmd, text=True, stderr=subprocess.STDOUT,
                errors="replace", timeout=60
            )
            return f"Traceroute to {host}:\n{output[:3000]}"
        except subprocess.TimeoutExpired:
            return f"[SYS_NET] Traceroute timeout — {host} took too long to respond."
        except Exception as e:
            return f"[SYS_NET] Traceroute error: {e}"

    def check_internet_speed(self) -> str:
        """
        Tests the current internet download and upload speed.
        Uses speedtest-cli if available, otherwise falls back to a timed CDN download.
        """
        logger.info("[SYS_NET] check_internet_speed started")

        # Attempt 1: official speedtest-cli
        try:
            import speedtest
            st = speedtest.Speedtest(secure=True)
            st.get_best_server()
            st.download()
            st.upload()
            r = st.results.dict()
            dl = r["download"] / 1_000_000
            ul = r["upload"] / 1_000_000
            ping = r["ping"]
            isp = r.get("client", {}).get("isp", "unknown")
            return (
                f"🌐 Internet Speed Test (speedtest-cli)\n"
                f"  Download : {dl:.1f} Mbps\n"
                f"  Upload   : {ul:.1f} Mbps\n"
                f"  Ping     : {ping:.0f} ms\n"
                f"  ISP      : {isp}"
            )
        except ImportError:
            pass
        except Exception as e:
            logger.error(f"[SYS_NET] speedtest error: {e}")

        # Fallback: timed download from Cloudflare CDN (10 MB file)
        try:
            import urllib.request
            import time as _time
            test_url = "https://speed.cloudflare.com/__down?bytes=10000000"
            start = _time.perf_counter()
            with urllib.request.urlopen(test_url, timeout=30) as resp:
                data = resp.read()
            elapsed = _time.perf_counter() - start
            mb = len(data) / 1_048_576
            mbps = (mb * 8) / elapsed
            return (
                f"🌐 Internet Speed (CDN fallback — Cloudflare 10 MB)\n"
                f"  Download : {mbps:.1f} Mbps\n"
                f"  Note     : Upload not measured (install speedtest-cli for full test)\n"
                f"  Cmd      : pip install speedtest-cli"
            )
        except Exception as e:
            return f"[SYS_NET] Speed test failed: {e}"

    # --- DIRECT SLASH COMMAND HANDLERS ---

    def slash_ip(self, raw_args: str = "") -> str:
        return self.get_public_ip()

    def slash_net_info(self, raw_args: str = "") -> str:
        return self.get_network_info()

    def slash_proxy_status(self, raw_args: str = "") -> str:
        return self.get_proxy_status()

    def slash_ping(self, target: str = "8.8.8.8") -> str:
        t = (target or "8.8.8.8").strip().strip("\"'")
        return self.ping_test(t)

    def slash_lan_scan(self, raw_args: str = "") -> str:
        return self.scan_local_network()

    def slash_speedtest(self, raw_args: str = "") -> str:
        return self.check_internet_speed()

    def slash_lan_devices(self, raw_args: str = "") -> str:
        return self.list_lan_known_devices()

    def slash_lan_trust(self, raw_args: str = "") -> str:
        txt = str(raw_args or "").strip().strip("\"'")
        if not txt:
            return "Usage: /lan_trust <name|ip|mac> [as <alias>]"
        m = re.match(r"^(.*?)\s+(?:as|come)\s+(.+)$", txt, re.I)
        if m:
            return self.trust_lan_device(m.group(1).strip(), name=m.group(2).strip())
        return self.trust_lan_device(txt)

    def slash_lan_untrust(self, raw_args: str = "") -> str:
        txt = str(raw_args or "").strip().strip("\"'")
        if not txt:
            return "Usage: /lan_untrust <name|ip|mac>"
        return self.untrust_lan_device(txt)

    def slash_lan_rename(self, raw_args: str = "") -> str:
        txt = str(raw_args or "").strip()
        parts = txt.split(None, 1)
        if len(parts) < 2:
            return "Usage: /lan_rename <ip|mac|old_name> <new_name>"
        return self.rename_lan_device(parts[0].strip(), parts[1].strip().strip("\"'"))

    # --- PROACTIVE NETWORK WATCHDOG HELPERS ---

    def _get_watchdog(self):
        try:
            from ..watchdog import get_network_watchdog  # type: ignore
            return get_network_watchdog()
        except Exception:
            from hecos.hpm.sys_net.watchdog import get_network_watchdog
            return get_network_watchdog()

    @staticmethod
    def _norm_mac(val: str) -> str:
        return str(val or "").strip().lower().replace("-", ":")

    def _resolve_lan_device(self, target: str):
        """Find a LAN device by MAC, IP, alias, hostname, or device_name."""
        raw = str(target or "").strip()
        if not raw:
            return None, "Missing device target (name, IP, or MAC)."
        low = raw.lower()
        norm_mac = self._norm_mac(raw)
        is_mac_like = bool(re.fullmatch(r"[0-9a-f]{2}(?::[0-9a-f]{2}){5}", norm_mac))

        devs = []
        try:
            devs = list(self._get_watchdog().get_known_devices() or [])
        except Exception:
            devs = []

        alias_map = {}
        try:
            from hecos.core.proactive import load_companion_config
            cfg = load_companion_config()
            alias_map = {self._norm_mac(k): str(v).strip() for k, v in (cfg.network_watchdog.device_names or {}).items()}
        except Exception:
            pass

        # 1. Exact MAC match
        if is_mac_like:
            for d in devs:
                if self._norm_mac(d.get("mac", "")) == norm_mac:
                    return d, ""
            return {"mac": norm_mac, "ip": "", "device_name": alias_map.get(norm_mac, "")}, ""

        # 2. Exact IP match
        for d in devs:
            if str(d.get("ip") or "").strip().lower() == low:
                return d, ""

        # 3. Exact name / alias / hostname match
        for d in devs:
            names = [d.get("alias"), d.get("device_name"), d.get("hostname")]
            if any(str(n or "").strip().lower() == low for n in names if n):
                return d, ""
        for mac, alias in alias_map.items():
            if alias.lower() == low:
                return {"mac": mac, "ip": "", "device_name": alias}, ""

        # 4. Partial substring match on name / alias / hostname
        matches = [
            d for d in devs
            if any(low in str(n or "").lower() for n in (d.get("alias"), d.get("device_name"), d.get("hostname")) if n)
        ]
        if len(matches) == 1:
            return matches[0], ""
        if len(matches) > 1:
            opts = ", ".join(f"{m.get('device_name') or m.get('ip')} ({m.get('mac')})" for m in matches[:5])
            return None, f"Multiple LAN devices match '{raw}': {opts}. Specify IP or MAC."
        return None, f"No LAN device found matching '{raw}'. Run /lan_devices to see detected devices."

    def _sync_companion_lan_config(self, cfg) -> None:
        from hecos.core.proactive import save_companion_config, get_proactive_engine
        save_companion_config(cfg)
        try:
            get_proactive_engine().sync_sensors_with_config(cfg)
        except Exception as exc:
            logger.debug(f"[SysNet] Sensor sync skipped: {exc}")

    def get_watchdog_status(self) -> str:
        """Returns the live status of the Sys Net proactive network sentinel and LAN ARP guard."""
        try:
            wd = self._get_watchdog()
            st = wd.get_status()
            return (
                f"Sys Net Watchdog Status:\n"
                f"  Running: {st.get('running')}\n"
                f"  Online: {st.get('online')}\n"
                f"  Public IP: {st.get('public_ip') or 'unknown'}\n"
                f"  Poll Interval: {st.get('poll_interval_sec')}s\n"
                f"  ARP Guard: {st.get('arp_enabled')} (known devices: {st.get('known_lan_devices')})"
            )
        except Exception as e:
            return f"[SYS_NET] Watchdog status unavailable: {e}"

    def list_lan_known_devices(self) -> str:
        """Lists LAN devices tracked by the Sys Net ARP guard with names, IP, MAC, and trust status."""
        try:
            wd = self._get_watchdog()
            devs = wd.get_known_devices()
            if not devs:
                return "No LAN devices recorded by ARP guard yet."
            lines = ["### Detected LAN Devices", "", "| Name | IP | MAC | Status | Source |", "|------|----|-----|--------|--------|"]
            for d in devs:
                name = str(d.get("device_name") or d.get("alias") or d.get("hostname") or "—").strip()
                if d.get("is_random_mac"):
                    name = f"{name} *(private MAC)*" if name != "—" else "*(private MAC)*"
                status_txt = "Trusted" if d.get("trusted") else "Untrusted"
                src = str(d.get("name_source") or "—")
                lines.append(f"| {name} | `{d.get('ip') or '-'}` | `{d.get('mac') or '-'}` | {status_txt} | {src} |")
            return "\n".join(lines)
        except Exception as e:
            return f"[SYS_NET] Could not list LAN devices: {e}"

    def trust_lan_device(self, target: str, name: str = "") -> str:
        """Marks a LAN device as trusted (persisted in companion.yaml) by name, IP, or MAC. Optional friendly alias."""
        try:
            dev, err = self._resolve_lan_device(target)
            if not dev:
                return f"[SYS_NET] {err}"
            mac = self._norm_mac(dev.get("mac", ""))
            clean_name = str(name or "").strip()[:80]
            label = clean_name or str(dev.get("device_name") or dev.get("hostname") or mac).strip()

            wd = self._get_watchdog()
            wd.trust_device(mac)
            if clean_name and hasattr(wd, "set_device_name"):
                wd.set_device_name(mac, clean_name)

            try:
                from hecos.core.proactive import load_companion_config
                cfg = load_companion_config()
                if mac not in [self._norm_mac(m) for m in cfg.network_watchdog.trusted_macs]:
                    cfg.network_watchdog.trusted_macs.append(mac)
                if clean_name:
                    cfg.network_watchdog.device_names[mac] = clean_name
                self._sync_companion_lan_config(cfg)
            except Exception as exc:
                logger.warning(f"[SysNet] Could not persist trusted MAC in companion.yaml: {exc}")

            return f"Trusted LAN device: **{label}** (`{mac}`){' (saved as alias)' if clean_name else ''}."
        except Exception as e:
            return f"[SYS_NET] Could not trust device '{target}': {e}"

    def untrust_lan_device(self, target: str) -> str:
        """Removes a LAN device from the trusted allowlist (persisted in companion.yaml) by name, IP, or MAC."""
        try:
            dev, err = self._resolve_lan_device(target)
            if not dev:
                return f"[SYS_NET] {err}"
            mac = self._norm_mac(dev.get("mac", ""))
            label = str(dev.get("device_name") or dev.get("hostname") or mac).strip()

            wd = self._get_watchdog()
            if hasattr(wd, "untrust_device"):
                wd.untrust_device(mac)

            try:
                from hecos.core.proactive import load_companion_config
                cfg = load_companion_config()
                cfg.network_watchdog.trusted_macs = [
                    m for m in cfg.network_watchdog.trusted_macs if self._norm_mac(m) != mac
                ]
                self._sync_companion_lan_config(cfg)
            except Exception as exc:
                logger.warning(f"[SysNet] Could not persist untrusted MAC in companion.yaml: {exc}")

            return f"Removed from trusted LAN devices: **{label}** (`{mac}`)."
        except Exception as e:
            return f"[SYS_NET] Could not untrust device '{target}': {e}"

    def rename_lan_device(self, target: str, name: str) -> str:
        """Assigns or clears a friendly alias for a LAN device (persisted in companion.yaml)."""
        try:
            dev, err = self._resolve_lan_device(target)
            if not dev:
                return f"[SYS_NET] {err}"
            mac = self._norm_mac(dev.get("mac", ""))
            clean_name = str(name or "").strip()[:80]

            wd = self._get_watchdog()
            if hasattr(wd, "set_device_name"):
                wd.set_device_name(mac, clean_name)

            try:
                from hecos.core.proactive import load_companion_config
                cfg = load_companion_config()
                if clean_name:
                    cfg.network_watchdog.device_names[mac] = clean_name
                else:
                    cfg.network_watchdog.device_names.pop(mac, None)
                self._sync_companion_lan_config(cfg)
            except Exception as exc:
                logger.warning(f"[SysNet] Could not persist device alias in companion.yaml: {exc}")

            if clean_name:
                return f"Renamed LAN device `{mac}` to **{clean_name}**."
            return f"Cleared custom alias for LAN device `{mac}`."
        except Exception as e:
            return f"[SYS_NET] Could not rename device '{target}': {e}"


# Export the tools
tools = SysNetTools()

def info():
    return {"tag": tools.tag, "desc": tools.desc}

def status():
    return tools.status

def execute(comando: str) -> str:
    """Compatibilità legacy (tag-based): smista comandi testuali ai nuovi metodi."""
    c = comando.strip()
    c_lower = c.lower()

    if c_lower in ("get_public_ip", "ip", "public_ip", "mio_ip"):
        return tools.get_public_ip()
    elif c_lower in ("get_proxy_status", "proxy_status", "stato_proxy", "test_proxy", "testa_proxy", "testa_connessione_proxy"):
        return tools.get_proxy_status()
    elif c_lower in ("get_network_info", "network_info", "rete", "network"):
        return tools.get_network_info()
    elif c_lower in ("scan_local_network", "scan", "scan_lan", "arp", "scansione"):
        return tools.scan_local_network()
    elif c_lower.startswith("ping:") or c_lower.startswith("ping_test:"):
        target = c.split(":", 1)[1].strip()
        return tools.ping_test(target)
    elif c_lower.startswith("traceroute:") or c_lower.startswith("tracert:"):
        target = c.split(":", 1)[1].strip()
        return tools.traceroute(target)
    elif c_lower in ("speed", "speed_test", "check_internet_speed", "internet_speed"):
        return tools.check_internet_speed()
    elif c_lower.startswith("set_dns:"):
        parts = c.split(":", 1)[1].strip().split(",")
        primary = parts[0].strip() if parts else ""
        secondary = parts[1].strip() if len(parts) > 1 else ""
        return tools.set_dns_servers(primary, secondary)
    elif c_lower in ("reset_dns", "dhcp_dns"):
        return tools.reset_dns()

    return f"Errore: Comando '{comando}' non riconosciuto nel plugin {tools.tag}. Usa i Function Tools nativi."

def get_plugin():
    return tools

