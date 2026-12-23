import { describe, expect, it } from "vitest";
import { postTime, timeMarks } from "../src/pages/chatText.js";

/** 按本地时区造时间（月份从 1 起），测试和手机所在时区无关。 */
const at = (month: number, day: number, hour: number, minute: number, second = 0, year = 2026) =>
  new Date(year, month - 1, day, hour, minute, second).toISOString();

/** 今天是 2026 年 12 月 22 日，周二（c86-sheet-time.png 示例里的“今天”）。 */
const NOW = new Date(2026, 11, 22, 10, 0);

const item = (id: string, createdAt: string) => ({ id, createdAt });

/** 每条上面显示什么：插时间行的写时间，不插的写“—”。 */
function shown(items: readonly { id: string; createdAt: string }[], starts: readonly string[] = []) {
  const marks = timeMarks(items, starts);
  return items.map((entry) => (marks.has(entry.id) ? postTime(entry.createdAt, NOW) : "—"));
}

describe("postTime：聊天时间的格式（规范第 6.14 节）", () => {
  it.each([
    ["今天", at(12, 22, 9, 5), "09:05"],
    ["今天零点", at(12, 22, 0, 1), "00:01"],
    ["昨天", at(12, 21, 22, 14), "昨天 22:14"],
    ["昨天深夜", at(12, 21, 23, 58), "昨天 23:58"],
    ["2 天前", at(12, 20, 15, 30), "周日 15:30"],
    ["3 天前", at(12, 19, 15, 30), "周六 15:30"],
    ["6 天前", at(12, 16, 8, 0), "周三 08:00"],
    ["7 天前写日期", at(12, 15, 15, 30), "12月15日 15:30"],
    ["今年更早", at(12, 3, 15, 30), "12月3日 15:30"],
    ["往年带年份和时分", at(12, 3, 15, 30, 0, 2025), "2025年12月3日 15:30"],
  ])("%s → %s", (_case, iso, text) => {
    expect(postTime(iso, NOW)).toBe(text);
  });

  it("跨年按自然日算：1 月 2 日看去年 12 月 31 日是昨天的前一天，写周几", () => {
    const newYear = new Date(2026, 0, 2, 9, 0);
    expect(postTime(at(1, 1, 20, 0), newYear)).toBe("昨天 20:00");
    expect(postTime(at(12, 31, 20, 0, 0, 2025), newYear)).toBe("周三 20:00");
    expect(postTime(at(12, 26, 20, 0, 0, 2025), newYear)).toBe("2025年12月26日 20:00");
  });

  it("时间读不出来时不写", () => {
    expect(postTime("not a date", NOW)).toBe("");
  });
});

describe("timeMarks：哪几条上面插时间行（规范第 6.14 节，c86-sheet-time.png 判断表）", () => {
  // 判断表：今天是周二，按时间先后。
  const TABLE = [
    item("xiaolu", at(12, 19, 9, 12)), // 周六 09:12 小鹿
    item("qiqi", at(12, 21, 23, 58)), // 周一 23:58 七七
    item("me1", at(12, 22, 0, 1)), // 周二 00:01 我
    item("me2", at(12, 22, 0, 3)), // 周二 00:03 我
    item("ayou1", at(12, 22, 9, 12)), // 周二 09:12 阿柚
    item("ayou2", at(12, 22, 9, 16)), // 周二 09:16 阿柚
  ];

  it("判断表逐条：周六 09:12 / 昨天 23:58 / 00:01 / — / 09:12 / —", () => {
    expect(shown(TABLE)).toEqual(["周六 09:12", "昨天 23:58", "00:01", "—", "09:12", "—"]);
  });

  it.each([
    ["周六 09:12 小鹿", 0, "屏幕第一条，插", "周六 09:12"],
    ["周一 23:58 七七", 1, "离上次显示的周六 09:12 超过 5 分钟，插", "昨天 23:58"],
    ["周二 00:01 我", 2, "跨天，只隔 3 分钟也插", "00:01"],
    ["周二 00:03 我", 3, "离 00:01 只有 2 分钟，不插", "—"],
    ["周二 09:12 阿柚", 4, "离上次显示的 00:01 超过 5 分钟，插", "09:12"],
    ["周二 09:16 阿柚", 5, "离上次显示的 09:12 只有 4 分钟，不插", "—"],
  ])("%s：%s", (_message, index, _why, text) => {
    expect(shown(TABLE)[index]).toBe(text);
  });

  it("从上一次显示的时间算，不是从上一条消息算", () => {
    // 每条只隔 3 分钟，但 09:06 离上次显示的 09:00 已经 6 分钟。
    const items = [
      item("a", at(12, 22, 9, 0)),
      item("b", at(12, 22, 9, 3)),
      item("c", at(12, 22, 9, 6)),
      item("d", at(12, 22, 9, 9)),
    ];
    expect(shown(items)).toEqual(["09:00", "—", "09:06", "—"]);
  });

  it("超过 5 分钟才插：正好隔 5 分钟不插，多一秒就插", () => {
    expect(shown([item("a", at(12, 22, 9, 0)), item("b", at(12, 22, 9, 5))])).toEqual(["09:00", "—"]);
    expect(shown([item("a", at(12, 22, 9, 0)), item("b", at(12, 22, 9, 5, 1))])).toEqual(["09:00", "09:05"]);
  });

  it("跨天：23:58 → 00:01 一定插", () => {
    expect(shown([item("a", at(12, 21, 23, 58)), item("b", at(12, 22, 0, 1))])).toEqual(["昨天 23:58", "00:01"]);
  });

  it("往上翻加载更早的：每批第一条都插，已经显示的时间行不变、不重复", () => {
    // 打开时读到的一页：09:12、09:20。
    const latest = [item("z", at(12, 22, 9, 12)), item("w", at(12, 22, 9, 20))];
    expect(shown(latest, ["z"])).toEqual(["09:12", "09:20"]);
    // 往上翻一页：09:00、09:10。和 09:12 只隔 2 分钟，09:12 那一行照样留着。
    const older = [item("x", at(12, 22, 9, 0)), item("y", at(12, 22, 9, 10))];
    expect(shown([...older, ...latest], ["z", "x"])).toEqual(["09:00", "09:10", "09:12", "09:20"]);
    // 再往上翻一页：08:58，和 09:00 只隔 2 分钟，前两批的时间行都不动。
    const oldest = [item("v", at(12, 22, 8, 58))];
    expect(shown([...oldest, ...older, ...latest], ["z", "x", "v"])).toEqual([
      "08:58",
      "09:00",
      "09:10",
      "09:12",
      "09:20",
    ]);
  });

  it("往上翻的一批里单独按 5 分钟算", () => {
    const latest = [item("z", at(12, 22, 9, 30))];
    const older = [item("x", at(12, 22, 9, 0)), item("y", at(12, 22, 9, 2)), item("u", at(12, 22, 9, 8))];
    expect(shown([...older, ...latest], ["z", "x"])).toEqual(["09:00", "—", "09:08", "09:30"]);
  });

  it("新消息到来：接着最新一批往下算，已经显示的时间行不变，也不受往上翻的影响", () => {
    const older = [item("x", at(12, 22, 9, 0)), item("y", at(12, 22, 9, 10))];
    const latest = [item("z", at(12, 22, 9, 12)), item("w", at(12, 22, 9, 14))];
    const starts = ["z", "x"];
    expect(shown([...older, ...latest], starts)).toEqual(["09:00", "09:10", "09:12", "—"]);
    // 09:16 离上次显示的 09:12 只有 4 分钟，不插；09:18 离 09:12 已经 6 分钟，插。
    const fresh = [item("n1", at(12, 22, 9, 16)), item("n2", at(12, 22, 9, 18))];
    expect(shown([...older, ...latest, ...fresh], starts)).toEqual(["09:00", "09:10", "09:12", "—", "—", "09:18"]);
  });

  it("读到的一页是空的：之后来的第一条消息插时间", () => {
    expect(shown([item("a", at(12, 22, 9, 0))], [])).toEqual(["09:00"]);
  });
});
