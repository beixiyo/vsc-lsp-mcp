import _mcpBundleZhCn from '../l10n/mcp.l10n.zh-cn.json'

const mcpBundleZhCn = _mcpBundleZhCn as Record<string, string>

export function translateMcp(
  locale: string,
  key: string,
  args?: Record<string, string | number>,
): string {
  // 源码模板字符串在 Windows 上包含 CRLF，而 bundle key 来自 JSON（仅 LF）
  // 归一化后再查表，确保跨平台翻译正确
  const normalizedKey = key.replace(/\r\n/g, '\n')
  const template = locale === 'zh-cn' ? (mcpBundleZhCn[normalizedKey] || key) : key
  if (!args)
    return template

  return template.replace(/\{(\w+)\}/g, (_, name) =>
    String(args[name] ?? `{${name}}`))
}
