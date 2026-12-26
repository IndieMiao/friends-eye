import { GAME_API_PATHS, type GameAnswerResponse, type GameSnapshot } from "@friends-eye/shared";
import { type ApiResult, api } from "./client.js";

/** 群活动「这关怎么过？」的接口（FEY-C-100）：都返回操作后的快照，只含我有权看的内容。 */

/** 本群进行中的对局；没有时 game 为 null。 */
export const fetchGroupGame = (groupId: string): Promise<ApiResult<GameSnapshot>> =>
  api(GAME_API_PATHS.groupGame(groupId));

/** 某一局的快照（进行中的，或结束后回看期内的）。 */
export const fetchGame = (groupId: string, gameId: string): Promise<ApiResult<GameSnapshot>> =>
  api(GAME_API_PATHS.game(groupId, gameId));

/** 发起一局并自动报名；群里已有进行中的就返回那一局。 */
export const createGame = (groupId: string): Promise<ApiResult<GameSnapshot>> =>
  api(GAME_API_PATHS.groupGame(groupId), { method: "POST", body: {} });

export type GameAction = "join" | "leave" | "start" | "cancel";

/** 报名、退出（报名期退出报名，开局后退出本局）、开始、取消。 */
export const gameAction = (groupId: string, gameId: string, action: GameAction): Promise<ApiResult<GameSnapshot>> =>
  api(GAME_API_PATHS[action](groupId, gameId), { method: "POST", body: {} });

/** 交卷（text）或跳过（skip）。requestId 每次提交生成一次，重发同一份时带同一个。 */
export const submitGameAnswer = (
  groupId: string,
  gameId: string,
  body: { roundId: string; requestId: string } & ({ text: string } | { skip: true }),
): Promise<ApiResult<GameAnswerResponse>> => api(GAME_API_PATHS.answers(groupId, gameId), { body });
