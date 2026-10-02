#!/bin/bash
# Claude 桌面版 chrome-devtools MCP 入口（claude_desktop_config.json 引用此文件）。
# 立即 exec 为 node，模式选择与日志见 chrome-devtools-mcp-launcher.mjs。
NODE_BIN="/Users/weiliuxing/.local/share/mise/installs/node/lts/bin"
export PATH="${NODE_BIN}:/usr/bin:/bin:/usr/sbin:/sbin"
export CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS=1 CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1
exec "${NODE_BIN}/node" "$(cd "$(dirname "$0")" && pwd)/chrome-devtools-mcp-launcher.mjs"
