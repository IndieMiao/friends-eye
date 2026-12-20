export type Params = Readonly<Record<string, string>>;

function segments(path: string): string[] {
  return path.split("/").filter((part) => part !== "");
}

/** 去掉多余的结尾斜杠，"/" 保持不变。 */
export function normalizePath(pathname: string): string {
  const parts = segments(pathname);
  return parts.length === 0 ? "/" : `/${parts.join("/")}`;
}

/** 按 `/groups/:groupId` 这样的模式匹配路径，匹配上返回参数，否则返回 null。 */
export function matchPath(pattern: string, pathname: string): Params | null {
  const want = segments(pattern);
  const got = segments(pathname);
  if (want.length !== got.length) return null;
  const params: Record<string, string> = {};
  for (const [index, part] of want.entries()) {
    const value = got[index] ?? "";
    if (part.startsWith(":")) {
      try {
        params[part.slice(1)] = decodeURIComponent(value);
      } catch {
        return null;
      }
    } else if (part !== value) {
      return null;
    }
  }
  return params;
}

/** 把模式里的 `:name` 换成参数值。缺参数时抛错，避免拼出错误地址。 */
export function buildPath(pattern: string, params: Params = {}): string {
  const parts = segments(pattern).map((part) => {
    if (!part.startsWith(":")) return part;
    const value = params[part.slice(1)];
    if (value === undefined) throw new Error(`路径 ${pattern} 缺少参数 ${part.slice(1)}`);
    return encodeURIComponent(value);
  });
  return `/${parts.join("/")}`;
}
