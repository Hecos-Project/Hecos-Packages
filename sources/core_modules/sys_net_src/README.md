# Hecos Sys Net & Proactive Network Sentinel

Advanced networking diagnostics and background network watchdog for Hecos.

## Key Features

- **Network Diagnostics**: Public IP lookup, local interface details, proxy check, ping latency test, traceroute, and local LAN device scan.
- **Proactive Network Watchdog**: Monitors internet connectivity loss/recovery and notifies Proactive Companion automatically.
- **LAN ARP Guard**: Detects known MAC addresses joining or leaving your local network (e.g., Smart TV, smartphone, workstation).

## Commands & Voice Examples

| Command | Aliases | Description |
| :--- | :--- | :--- |
| `/ip` | `/public_ip`, `/mio_ip` | Display current public IP address |
| `/net_info` | `/rete`, `/ipconfig` | Inspect local network adapters & gateway |

- **Voice / Chat**: *"What is my public IP?"*, *"Scan my local network"*, *"Ping google.com"*.

## Configuration & Dependencies

- Required dependency for **Proactive Companion → Network & LAN Presence** rules.
- Zero external cloud keys required.
