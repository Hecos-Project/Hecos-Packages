# Hecos MCP Bridge

Bridge for **Model Context Protocol (MCP)** servers, allowing Hecos to discover and call external tools seamlessly.

## Key Features

- **Multi-Server Management**: Configure and run multiple local (`stdio`) or remote (`SSE`/`HTTP`) MCP servers side by side.
- **Dynamic Tool Discovery**: Automatically maps exposed MCP tools into `MCP_*` functions usable by Hecos's agent loop.
- **Per-Server Control**: Enable, disable, or test connectivity for each server independently.

## Usage & Voice Examples

- Open **Central Hub → MCP Bridge** to add a server command, arguments, and environment variables.
- **Voice / Chat**: *"List active MCP servers"* or invoke any connected server's capability naturally in chat.

## Configuration & Dependencies

- Requires Node.js (`npx`) or Python (`uvx`/`python`) depending on the external MCP server you attach.
