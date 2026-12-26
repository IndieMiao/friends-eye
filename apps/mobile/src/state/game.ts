import { GAME_ACTIVE_PHASES, type GameSnapshot, type GameState } from "@friends-eye/shared";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import type { ApiResult } from "../api/client.js";
import { fetchGame, fetchGroupGame } from "../api/game.js";
import { CHAT_POLL_MS, nudgeTimeline } from "../pages/timelineData.js";
import { draftKeys, writeDraft } from "./drafts.js";

/**
 * 群活动「这关怎么过？」在本机的状态（FEY-C-101）：只放服务端快照，按对局的版本号收，旧的丢掉；
 * 倒计时和演绎进度都按服务端时间算（快照里的 serverTime 校正本机时钟）。
 * 面板开着时约 2 秒读一次快照，收起就停；面板收起时跟着群聊补拉的节奏读，到了截止时间再读一次。
 */

/** 面板开着时多久读一次快照（毫秒）。 */
export const GAME_PANEL_POLL_MS = 2000;

/** 截止时间过了多久再读一次（毫秒）：服务端每秒推进一次，等它推进完。 */
export const GAME_DEADLINE_SLACK_MS = 700;

export interface HeldGame {
  game: GameState;
  me: GameSnapshot["me"];
  /** 服务端时间 − 本机时间（毫秒），收到快照时算。 */
  offsetMs: number;
}

const games = new Map<string, HeldGame>();
/** 群里进行中的那一局；null 是读过、没有；没读过不在表里。 */
const activeOf = new Map<string, string | null>();
/** 读不到的对局（过了回看期、不在这个群）。 */
const missing = new Set<string>();
/** 最近一次读快照有没有连上，按群记。 */
const offline = new Map<string, boolean>();
const listeners = new Set<() => void>();
let version = 0;

function emit() {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const isActive = (game: GameState) => GAME_ACTIVE_PHASES.includes(game.phase);

/**
 * 收下一份快照：版本号比手上的小就丢掉（晚到的旧响应）；一样大时换成新的（“我”的那部分可能变了）。
 * fromGroup：来自“本群当前对局”的接口，game 为 null 说明群里现在没有进行中的。
 */
export function acceptSnapshot(groupId: string, snapshot: GameSnapshot, fromGroup = false): void {
  const offsetMs = Date.parse(snapshot.serverTime) - Date.now();
  const { game } = snapshot;
  if (!game) {
    if (fromGroup && activeOf.get(groupId) !== null) {
      activeOf.set(groupId, null);
      emit();
    }
    return;
  }
  const held = games.get(game.id);
  if (held && held.game.revision > game.revision) return;
  // 截止了的轮次（判定、揭晓、作废）不再收答案：本机的答题草稿清掉。
  for (const round of game.rounds)
    if (round.status !== "answering" || !isActive(game)) writeDraft(draftKeys.game(game.id, round.id), null);
  const wasActive = held ? isActive(held.game) : false;
  games.set(game.id, { game, me: snapshot.me, offsetMs });
  missing.delete(game.id);
  if (isActive(game)) activeOf.set(groupId, game.id);
  else if (activeOf.get(groupId) === game.id || fromGroup) activeOf.set(groupId, null);
  // 刚结算的：战报是新的一条消息，让群聊马上补拉，不等下一轮。
  if (wasActive && game.phase === "settled") nudgeTimeline(groupId);
  emit();
}

function noteResult(groupId: string, result: ApiResult<unknown>) {
  const down = !result.ok && result.error.error === "network";
  if ((offline.get(groupId) ?? false) !== down) {
    offline.set(groupId, down);
    emit();
  }
}

/** 读本群当前的对局。 */
export async function loadGroupGame(groupId: string): Promise<void> {
  const result = await fetchGroupGame(groupId);
  noteResult(groupId, result);
  if (result.ok) acceptSnapshot(groupId, result.data, true);
}

/** 读某一局；读不到（不在这个群、过了回看期）记下来，卡片按“已结束”显示。 */
export async function loadGame(groupId: string, gameId: string): Promise<void> {
  const result = await fetchGame(groupId, gameId);
  noteResult(groupId, result);
  if (result.ok) acceptSnapshot(groupId, result.data);
  else if (result.status === 404 || result.status === 403) {
    missing.add(gameId);
    emit();
  }
}

function useStoreVersion(): number {
  return useSyncExternalStore(subscribe, () => version);
}

export function useGame(gameId: string | null): HeldGame | null {
  useStoreVersion();
  return gameId ? (games.get(gameId) ?? null) : null;
}

export function useGameMissing(gameId: string): boolean {
  useStoreVersion();
  return missing.has(gameId);
}

/** 群里进行中的那一局；还没读过时为 undefined。 */
export function useActiveGame(groupId: string): HeldGame | null | undefined {
  useStoreVersion();
  const id = activeOf.get(groupId);
  if (id === undefined) return undefined;
  return id ? (games.get(id) ?? null) : null;
}

export function useGameOffline(groupId: string): boolean {
  useStoreVersion();
  return offline.get(groupId) ?? false;
}

/** 按服务端时间的“现在”（毫秒）。 */
export function serverNow(held: Pick<HeldGame, "offsetMs">): number {
  return Date.now() + held.offsetMs;
}

/** 截止时间还剩多少秒（不小于 0），没有截止时间为 null。 */
export function secondsLeft(held: HeldGame, now = serverNow(held)): number | null {
  if (!held.game.deadlineAt) return null;
  return Math.max(0, Math.ceil((Date.parse(held.game.deadlineAt) - now) / 1000));
}

/** 每隔 ms 毫秒重画一次（倒计时、演绎）；enabled 为 false 时不走。 */
export function useTicker(ms: number, enabled = true): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), ms);
    return () => window.clearInterval(timer);
  }, [ms, enabled]);
  return tick;
}

/**
 * 群聊页开着时读对局：进来读一次本群当前的；面板开着（panelGameId）时每 2 秒读那一局，收起就停，
 * 改成跟群聊补拉一样 15 秒读一次本群当前的；到了截止时间、切回前台时各读一次。
 */
export function useGamePolling(groupId: string, panelGameId: string | null): void {
  const active = useActiveGame(groupId);
  const deadline = active?.game.deadlineAt ?? null;
  const offsetMs = active?.offsetMs ?? 0;
  const read = useCallback(() => {
    if (document.visibilityState === "hidden") return;
    if (panelGameId) void loadGame(groupId, panelGameId);
    else void loadGroupGame(groupId);
  }, [groupId, panelGameId]);
  // 面板开着的是已经结束的一局（看完整战报）：读一次就够了，不再 2 秒轮询一个不会再变的快照（V-186 建议）。
  const panelHeld = useGame(panelGameId);
  const panelEnded = panelHeld !== null && !isActive(panelHeld.game);
  useEffect(() => {
    // 进群、打开面板、收起面板时都先读一次实时状态，再按各自的间隔读。
    read();
    if (panelEnded) return;
    const timer = window.setInterval(read, panelGameId ? GAME_PANEL_POLL_MS : CHAT_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") read();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [read, panelGameId, panelEnded]);

  // 面板收起时，到截止时间读一次：报名卡、活动条跟上阶段变化。
  useEffect(() => {
    if (panelGameId || !deadline) return;
    const wait = Date.parse(deadline) - (Date.now() + offsetMs) + GAME_DEADLINE_SLACK_MS;
    const timer = window.setTimeout(() => void loadGroupGame(groupId), Math.max(0, wait));
    return () => window.clearTimeout(timer);
  }, [groupId, panelGameId, deadline, offsetMs]);
}

/** 时间线上的报名卡、战报：手上没有这一局时读一次。 */
export function useGameLoaded(groupId: string, gameId: string): void {
  const held = useGame(gameId);
  const gone = useGameMissing(gameId);
  const need = !held && !gone;
  useEffect(() => {
    if (need) void loadGame(groupId, gameId);
  }, [need, groupId, gameId]);
}

/** 交卷用的请求编号：同一轮同一份答案重发时用同一个，服务端认出是同一次提交（FEY-C-100）。 */
const requestIds = new Map<string, { text: string | null; id: string }>();

export function answerRequestId(roundId: string, text: string | null): string {
  const kept = requestIds.get(roundId);
  if (kept && kept.text === text) return kept.id;
  const id = `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  requestIds.set(roundId, { text, id });
  return id;
}

/** 本局已经确认过“交卷后不能修改”：之后几轮直接交，不再打断（设计说明第 9 节）。 */
const confirmedGames = new Set<string>();

export const needsSubmitConfirm = (gameId: string): boolean => !confirmedGames.has(gameId);

export function noteSubmitConfirmed(gameId: string): void {
  confirmedGames.add(gameId);
}

/** 测试用：清空本机记着的对局。 */
export function resetGameStore(): void {
  games.clear();
  activeOf.clear();
  missing.clear();
  offline.clear();
  requestIds.clear();
  confirmedGames.clear();
  emit();
}
