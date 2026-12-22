import { describe, expect, it } from "vitest";
import { PRESS_CARD_GAP, placePressCard } from "../src/ui/PressCard.js";

/** 390×844、安全区 47/34 时卡片能用的上下边（各再留 8）。 */
const VIEW = { top: 55, bottom: 802 };
const CARD = 260;

describe("长按卡片放在哪（规范第 6.9 节：贴着消息，靠近屏幕边缘时上下翻转，不出屏）", () => {
  it("消息下方放得下：放在下方，隔 12，不推页面", () => {
    expect(placePressCard({ top: 100, bottom: 150 }, CARD, VIEW)).toEqual({
      place: "below",
      top: 150 + PRESS_CARD_GAP,
      scroll: 0,
    });
  });

  it("下方放不下、上方放得下：整张翻到消息上方，隔 12", () => {
    expect(placePressCard({ top: 600, bottom: 650 }, CARD, VIEW)).toEqual({
      place: "above",
      top: 600 - PRESS_CARD_GAP - CARD,
      scroll: 0,
    });
  });

  it("上下都放不下（很高的照片）：把页面往上推到卡片在下方放得下，消息顶边不推出可用区", () => {
    const spot = placePressCard({ top: 200, bottom: 620 }, CARD, VIEW);
    expect(spot).toEqual({
      place: "below",
      top: VIEW.bottom - CARD,
      scroll: 620 + PRESS_CARD_GAP + CARD - VIEW.bottom,
    });
    expect(200 - spot.scroll).toBeGreaterThanOrEqual(VIEW.top);
  });

  it("推到顶也放不下：卡片压住消息的下半截，卡片本身不出屏", () => {
    const spot = placePressCard({ top: 60, bottom: 760 }, CARD, VIEW);
    expect(spot.place).toBe("below");
    expect(spot.scroll).toBe(60 - VIEW.top);
    expect(spot.top).toBeGreaterThanOrEqual(VIEW.top);
    expect(spot.top + CARD).toBeLessThanOrEqual(VIEW.bottom);
  });
});
