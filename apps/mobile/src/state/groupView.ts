/**
 * 群聊页每个群记住的展示模式和位置（FEY-C-10 v1.2 M3、M4）：只存在本机（localStorage），不跨设备同步，
 * 换手机后回到默认的聊天模式。切换时立即记下，不需要保存按钮。
 */

export type GroupViewId = "timeline" | "wall";

/** 新进的群、从没切换过的群用哪种模式。 */
export const DEFAULT_GROUP_VIEW: GroupViewId = "timeline";

/** 停在哪条内容：时间线条目的编号和时间（那条被撤回了，就按时间找相邻的一条）。 */
export interface ViewAnchor {
  itemId: string;
  createdAt: string;
}

export interface GroupViewMemory {
  view: GroupViewId;
  /** 每种模式里停在哪条；没有记录（或停在最新处）时为空：聊天回到最下面，照片墙回到最上面。 */
  anchors: Partial<Record<GroupViewId, ViewAnchor | null>>;
  /** 照片墙里看到过的最新一张：比它新的算“新照片”，顶部提示“↑ N 张新照片”。 */
  wallSeen: ViewAnchor | null;
}

const PREFIX = "fey.groupView.";
const VIEWS: readonly GroupViewId[] = ["timeline", "wall"];

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function isAnchor(value: unknown): value is ViewAnchor {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ViewAnchor).itemId === "string" &&
    typeof (value as ViewAnchor).createdAt === "string"
  );
}

/** 读这个群记下的模式和位置；没有、读不出来或内容不对时按新群处理。 */
export function readGroupView(groupId: string): GroupViewMemory {
  const fresh: GroupViewMemory = { view: DEFAULT_GROUP_VIEW, anchors: {}, wallSeen: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(storage()?.getItem(PREFIX + groupId) ?? "null");
  } catch {
    return fresh;
  }
  if (typeof parsed !== "object" || parsed === null) return fresh;
  const raw = parsed as Partial<Record<keyof GroupViewMemory, unknown>>;
  const anchors: GroupViewMemory["anchors"] = {};
  if (typeof raw.anchors === "object" && raw.anchors !== null) {
    for (const view of VIEWS) {
      const anchor = (raw.anchors as Record<string, unknown>)[view];
      if (isAnchor(anchor)) anchors[view] = { itemId: anchor.itemId, createdAt: anchor.createdAt };
    }
  }
  return {
    view: VIEWS.includes(raw.view as GroupViewId) ? (raw.view as GroupViewId) : DEFAULT_GROUP_VIEW,
    anchors,
    wallSeen: isAnchor(raw.wallSeen) ? { itemId: raw.wallSeen.itemId, createdAt: raw.wallSeen.createdAt } : null,
  };
}

/** 改一部分再存回去。存不进去（隐私模式、空间满）时静默放弃：只是下次回不到原处。 */
export function updateGroupView(groupId: string, change: (memory: GroupViewMemory) => GroupViewMemory): void {
  try {
    storage()?.setItem(PREFIX + groupId, JSON.stringify(change(readGroupView(groupId))));
  } catch {
    // 位置只是锦上添花。
  }
}

export function saveGroupViewMode(groupId: string, view: GroupViewId): void {
  updateGroupView(groupId, (memory) => ({ ...memory, view }));
}

export function saveViewAnchor(groupId: string, view: GroupViewId, anchor: ViewAnchor | null): void {
  updateGroupView(groupId, (memory) => ({ ...memory, anchors: { ...memory.anchors, [view]: anchor } }));
}

export function saveWallSeen(groupId: string, seen: ViewAnchor): void {
  updateGroupView(groupId, (memory) => ({ ...memory, wallSeen: seen }));
}

/** 按时间比先后，同一时刻按编号：a 比 b 新时为正。 */
export function compareAnchor(a: ViewAnchor, b: ViewAnchor): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0;
}
