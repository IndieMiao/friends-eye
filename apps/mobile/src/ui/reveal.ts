/** reveal 时和导航栏、输入条之间留的空（像素），等于 --space-4。 */
const REVEAL_GAP = 16;

/** 把某一条滚到底部输入条上方能看见的位置（顶部导航栏下面），已经看得见就不动。 */
export function reveal(element: Element | null): void {
  if (!element) return;
  const rect = element.getBoundingClientRect();
  const footer = document.querySelector(".page-footer")?.getBoundingClientRect().top ?? window.innerHeight;
  const header = document.querySelector(".navbar")?.getBoundingClientRect().bottom ?? 0;
  const gap = REVEAL_GAP;
  const below = rect.bottom + gap - footer;
  if (below > 0) {
    // 太高放不下时让顶部对齐导航栏下沿，至少看得到开头和作者。
    window.scrollBy(0, Math.min(below, rect.top - header - gap));
    return;
  }
  const above = header + gap - rect.top;
  if (above > 0) window.scrollBy(0, -above);
}
