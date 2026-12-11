JetBrains IDE 的 MCP 注册改为会话级：只对本 IDE 启动的 pi 会话有效，会话结束即失效，不再写全局 mcp.json 或影响其他 IDE。
JetBrains MCP registration is now session-scoped: available only to pi sessions started from this IDE, gone when the session ends, never written to global mcp.json or other IDEs.
