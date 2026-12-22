# Hecos Builder Studio

Visual IDE inside Hecos WebUI for creating, validating, inspecting, and compiling signed `.hpkg` packages.

## Key Features

- **Visual Manifest Editor**: Edit package metadata, config panels, widgets, dependencies, and `[guide]` entries without manual TOML syntax errors.
- **One-Click Build & Sign**: Compiles and cryptographically signs `.hpkg` packages using your trusted Hecos keys.
- **Capability Inspector**: Preview auto-generated LLM tools, slash commands, and package file hashes before publishing.

## Usage

- Open **Central Hub → Builder Studio** (or Package Manager → Builder tab) to create or rebuild packages.

## Configuration & Dependencies

- Uses the signing key pair configured in `hecos/data/trusted_keys/`.
