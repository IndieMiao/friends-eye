import { invalidInput } from "./errors.js";

/** 去掉首尾空白，检查长度（按字符计）和控制字符，返回规整后的文字。 */
export function cleanText(value: string, label: string, maxLength: number): string {
  const trimmed = value.normalize("NFC").trim();
  const length = [...trimmed].length;
  if (length === 0) throw invalidInput(`${label}不能为空`);
  if (length > maxLength) throw invalidInput(`${label}最多 ${maxLength} 个字`);
  if (/\p{Cc}/u.test(trimmed.replace(/\n/g, ""))) throw invalidInput(`${label}里有不能显示的字符`);
  return trimmed;
}

/** 单行文字（昵称、群名）不许换行。 */
export function cleanLine(value: string, label: string, maxLength: number): string {
  const cleaned = cleanText(value, label, maxLength);
  if (cleaned.includes("\n")) throw invalidInput(`${label}不能换行`);
  return cleaned;
}

/** 一个系统 Emoji：Unicode 推荐的 Emoji（含肤色、多人组合、旗帜、键帽），不收文字和多个表情。 */
// 编译目标是 ES2023，不认 v 标志的正则字面量；Node 24 运行时支持，所以用构造函数。
// biome-ignore lint/complexity/useRegexLiterals: 见上
const SINGLE_EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v");

export function cleanEmoji(value: string): string {
  const emoji = value.trim();
  if (!SINGLE_EMOJI.test(emoji)) throw invalidInput("请选一个表情");
  return emoji;
}
