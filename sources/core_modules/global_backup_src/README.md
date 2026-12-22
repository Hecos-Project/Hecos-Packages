# Hecos Global Backup

Centralized backup and restore orchestrator for Hecos Core and all installed HPM packages.

## Key Features

- **Automatic HPM Discovery**: Scans every installed package's `hpkg_manifest.toml` for `[backup] enabled = true` and includes its data automatically.
- **Selective Backup & Restore**: Choose exactly which modules, configurations, personas, and databases to include in each archive.
- **Snapshot Integrity**: Exports portable archives with timestamped metadata for safe rollback or PC migration.

## Usage & Voice Examples

- Open **Central Hub → Global Backup** to run one-click backups, inspect past archives, or restore individual modules.
- **Voice / Chat**: *"Run a full Hecos backup"* or *"Show my backup settings"*.

## Configuration & Dependencies

- Backups are stored inside Hecos's managed backup directory.
- Third-party packages opt in automatically by implementing the `[backup]` contract documented in `DEVELOPMENT_RULES.md`.
