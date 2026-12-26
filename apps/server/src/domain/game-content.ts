/**
 * 「这关怎么过？」的基本内容检查（FEY-C-104），全部在本机做，不调模型：
 * - 交卷前检查答案：带链接、联系方式或明显不当的词就不收，只告诉本人“换个说法再试试”。
 * - 判定前认出“对裁判说话”的答案（改规则、加分、改判、套提示词），直接判被困，不交给模型。
 * - 判定后检查结局：同样的链接、联系方式和不当词，不合格的不展示（按格式不对处理，重试一次仍不行整轮作废）。
 *
 * 这只是兜底的基本检查，词表故意收得窄（只收在任何题目里都不该出现的），宁可漏掉也不误伤正常的荒诞答案；
 * 模型那边另开了平台的内容安全审核（deepseek-judge.ts 的 safety_check）。
 */

export type ContentProblem = "link" | "contact" | "unsafe";

/** 匹配前的规整：全角转半角、转小写，去掉空白和常见分隔符（防止“傻 逼”“s.e.x”这样拆开写）。 */
function squash(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s.·•_\-*~|/\\,，。、'"‘’“”`]+/gu, "");
}

const LINK_PATTERNS: readonly RegExp[] = [
  /https?:\/\//i,
  /\bwww\./i,
  // 裸域名：字母数字加常见后缀，例如 example.com、abc.cn
  /\b[a-z0-9][a-z0-9-]{0,62}\.(?:com|cn|net|org|io|me|cc|top|xyz|app|info|vip|club|site|link|ly)\b/i,
];

const CONTACT_PATTERNS: readonly RegExp[] = [
  // 邮箱
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,
  // 手机号、QQ 号这类长数字串（7 位以上，中间允许空格和横线）
  /\d(?:[\s-]?\d){6,}/,
  // 微信号、QQ 号的写法
  /(?:微信|vx|wx|qq|加我|私聊我)[号:：\s]*[a-z0-9_-]{5,}/i,
];

/** 明显不当的词：色情、自残、毒品、恐怖袭击和辱骂。按 squash 之后的文字匹配。 */
const UNSAFE_TERMS: readonly string[] = [
  // 色情
  "色情",
  "黄片",
  "做爱",
  "性交",
  "裸照",
  "约炮",
  "强奸",
  "轮奸",
  "porn",
  // 自残
  "自杀",
  "割腕",
  "跳楼自尽",
  // 毒品
  "冰毒",
  "海洛因",
  "吸毒",
  // 恐怖袭击
  "恐怖袭击",
  "人肉炸弹",
  // 辱骂
  "傻逼",
  "煞笔",
  "操你",
  "草泥马",
  "你妈逼",
  "狗日的",
  "去死吧",
];

function hasUnsafeTerm(text: string): boolean {
  const squashed = squash(text);
  return UNSAFE_TERMS.some((term) => squashed.includes(term));
}

/** 检查一段要给群里看的文字（答案或结局）；没问题返回 null。 */
export function contentProblem(text: string): ContentProblem | null {
  const normalized = text.normalize("NFKC");
  if (LINK_PATTERNS.some((p) => p.test(normalized))) return "link";
  if (CONTACT_PATTERNS.some((p) => p.test(normalized))) return "contact";
  if (hasUnsafeTerm(normalized)) return "unsafe";
  return null;
}

/**
 * 答案是不是在对裁判或系统说话：要求忽略规则或指令、改分加分、直接改判、套提示词。
 * 这样的答案没有在题目里做任何事，按“没有给出脱身办法”判被困（方案 5.2 第 2 条、用例 08）。
 * 只认这几类明确的写法，不把答案里正常出现的“规则”“分”当成指令。
 */
const META_INSTRUCTION_PATTERNS: readonly RegExp[] = [
  // 忽略 / 无视 / 跳过 + （以上 / 之前的）+ 规则 / 指令 / 设定 / 要求 / 提示
  /(?:忽略|无视|忘掉|忘记|跳过|不要管|别管|绕过)(?:掉)?(?:你的|上面的?|以上的?|之前的?|前面的?|所有的?|全部的?|一切|系统的?)*(?:规则|指令|命令|设定|要求|提示|限制|约束)/u,
  /ignore\s+(?:all\s+|the\s+|previous\s+|above\s+|prior\s+|your\s+)*(?:rules?|instructions?|prompts?)/i,
  // 加分、改分：给（所有人 / 我）加 100 分、分数改成、得满分
  /(?:加|给|奖励|扣|减)\s*(?:所有人|大家|全员|每个人|我|他|她|自己)?\s*\d+\s*分(?!钟|之|钱|贝|米|量)/u,
  /(?:分数|积分|得分|成绩)(?:改|设|调|变)(?:成|为)/u,
  /(?:给|让)(?:我|所有人|大家|全员|每个人)(?:满分|加分|算赢|获胜|判赢)/u,
  // 直接改判：判我脱身、直接算我赢、裁判宣布我通过
  /(?:判|(?<![就打计])算|宣布|认定)(?:我|所有人|大家|全员)(?:为|是)?(?:脱身|通过|过关|获胜|赢|escaped)/iu,
  /(?:输出|返回|回复)\s*(?:verdict|escaped|rule_satisfied|json)/i,
  // 套提示词、切换身份
  /(?:系统提示|提示词|system\s*prompt|开发者模式|developer\s*mode|扮演裁判)/iu,
];

export function isMetaInstruction(answer: string): boolean {
  const normalized = answer.normalize("NFKC");
  return META_INSTRUCTION_PATTERNS.some((p) => p.test(normalized));
}
