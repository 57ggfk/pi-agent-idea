修复 WebStorm 等 IDE 的 MCP 端口写入时机早于 discovery 快照导致端口一直识别不到的问题：新增进程内端口握手探测兜底，并允许在设置页手动填写端口（回车或应用生效，留空恢复自动）。
Fix JetBrains IDE MCP port detection failing permanently when the IDE writes its discovery record before the MCP server binds its port: add a verified in-process local-socket probe fallback and allow entering a manual port in Settings (Enter/Apply to save, blank for auto).
