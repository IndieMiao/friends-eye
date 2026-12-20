/**
 * 通讯录邀请在手机上的部分（FEY-C-30 设计说明“状态与保存”、FEY-C-31“服务器不收号码”）：
 * - 浏览器自带的联系人选择器：页面打开时就检测有没有，有就走安卓 P 组，没有就走 iPhone Q 组；
 * - 挑出来的人只在内存里交给下一页，离开就没了，不保存；
 * - 生成后的邀请在本机记下名字（和号码、链接、内测码，用来“再发”），服务器只存邀请本身；
 *   邀请不再有效时只留名字，链接、内测码和号码随即删掉；
 * - 新账号第一次进群后的“邀请几位朋友”提示，只在本机记一次。
 */

export interface PickedContact {
  name: string;
  /** 一个人可能有多个号码，默认用第一个。 */
  phones: string[];
}

interface ContactAddress {
  name?: string[];
  tel?: string[];
}

interface ContactsManager {
  select(properties: string[], options?: { multiple?: boolean }): Promise<ContactAddress[]>;
}

function contactsManager(): ContactsManager | null {
  const nav = navigator as Navigator & { contacts?: ContactsManager };
  return "ContactsManager" in window && nav.contacts && typeof nav.contacts.select === "function" ? nav.contacts : null;
}

/** 浏览器有没有联系人选择器（安卓 Chrome 80 起有；iPhone 默认没有）。 */
export function hasContactPicker(): boolean {
  return contactsManager() !== null;
}

/** 弹出浏览器自带的选择器挑人，只请求姓名和电话、可多选；什么都不选、被拒或出错都返回空名单。必须在点按里调用。 */
export async function pickContacts(): Promise<PickedContact[]> {
  const manager = contactsManager();
  if (!manager) return [];
  try {
    const picked = await manager.select(["name", "tel"], { multiple: true });
    return picked.flatMap((contact) => {
      const phones = (contact.tel ?? []).map((tel) => tel.trim()).filter(Boolean);
      const name = (contact.name ?? []).map((item) => item.trim()).find(Boolean) ?? phones[0];
      return name ? [{ name, phones }] : [];
    });
  } catch {
    return [];
  }
}

let handoff: PickedContact[] | null = null;

/** 在一页挑好人、到下一页确认名单：只放在内存里，下一页取走就清空。 */
export function handOffPicks(picks: PickedContact[]): void {
  handoff = picks;
}

/** 下一页读名单（渲染时可能读两次，不清空）。 */
export function peekPicks(): PickedContact[] {
  return handoff ?? [];
}

/** 下一页读完后清空，离开再回来名单不保留。 */
export function takePicks(): PickedContact[] {
  const picks = handoff ?? [];
  handoff = null;
  return picks;
}

/** 号码的后 4 位，名单里写“尾号 5521”。 */
export function phoneTail(phone: string): string {
  return phone.replace(/\D/g, "").slice(-4);
}

/** 本机记下的一份通讯录邀请。 */
export interface LocalInvite {
  inviteId: string;
  groupId: string;
  name: string;
  phone?: string | null;
  linkPath?: string;
  code?: string;
}

const INVITES_KEY = "fey.contactInvites";
const PROMPT_PREFIX = "fey.invitePrompt.";

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readLocalInvites(): Record<string, LocalInvite> {
  try {
    const raw = storage()?.getItem(INVITES_KEY);
    const value: unknown = raw ? JSON.parse(raw) : {};
    return value && typeof value === "object" ? (value as Record<string, LocalInvite>) : {};
  } catch {
    return {};
  }
}

function writeLocalInvites(invites: Record<string, LocalInvite>): void {
  try {
    storage()?.setItem(INVITES_KEY, JSON.stringify(invites));
  } catch {
    // 存不下时“我发出的”只显示“邀请 · 时间”，照样能撤销。
  }
}

export function saveLocalInvites(invites: LocalInvite[]): void {
  const all = readLocalInvites();
  for (const invite of invites) all[invite.inviteId] = invite;
  writeLocalInvites(all);
}

/** 不再有效的邀请只留名字：链接、内测码和号码用不上了，删掉。 */
export function forgetInactive(inactiveIds: readonly string[]): void {
  const all = readLocalInvites();
  let changed = false;
  for (const id of inactiveIds) {
    const local = all[id];
    if (local && (local.phone || local.linkPath || local.code)) {
      all[id] = { inviteId: local.inviteId, groupId: local.groupId, name: local.name };
      changed = true;
    }
  }
  if (changed) writeLocalInvites(all);
}

/** 新账号凭邀请第一次进群时记下：进群后提示一次“邀请几位朋友”。 */
export function markInvitePrompt(groupId: string): void {
  try {
    storage()?.setItem(`${PROMPT_PREFIX}${groupId}`, "true");
  } catch {
    // 存不下就不提示，以后在 群设置 › 邀请朋友 照样能用。
  }
}

export function hasInvitePrompt(groupId: string): boolean {
  return storage()?.getItem(`${PROMPT_PREFIX}${groupId}`) === "true";
}

export function clearInvitePrompt(groupId: string): void {
  storage()?.removeItem(`${PROMPT_PREFIX}${groupId}`);
}
