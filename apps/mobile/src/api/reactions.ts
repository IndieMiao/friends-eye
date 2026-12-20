import {
  type Codeword,
  type CodewordListResponse,
  REACTION_API_PATHS,
  type ReactionRosterResponse,
  type ReactionStateResponse,
  type ReactionTarget,
  type SaveCodewordRequest,
  type SuperReactionQuota,
  type SuperReactionResponse,
  type SuperSeenResponse,
} from "@friends-eye/shared";
import { type ApiResult, api } from "./client.js";

/** 点一个表情；之前点过的不重复计。返回这条内容最新的回应条。 */
export const react = (
  groupId: string,
  target: ReactionTarget,
  emoji: string,
): Promise<ApiResult<ReactionStateResponse>> =>
  api(REACTION_API_PATHS.reactions(groupId, target.type, target.id), { body: { emoji } });

/** 撤回自己点的这个表情；没点过也算成功。 */
export const withdrawReaction = (
  groupId: string,
  target: ReactionTarget,
  emoji: string,
): Promise<ApiResult<ReactionStateResponse>> =>
  api(REACTION_API_PATHS.withdraw(groupId, target.type, target.id), { body: { emoji } });

/** 发一个超级回应：同时算一次这个表情的普通回应，用掉今天的一次。返回最新的回应条和我今天剩下的次数。 */
export const sendSuperReaction = (
  groupId: string,
  target: ReactionTarget,
  emoji: string,
): Promise<ApiResult<SuperReactionResponse>> =>
  api(REACTION_API_PATHS.superReaction(groupId, target.type, target.id), { body: { emoji } });

/** 我今天的超级回应次数。 */
export const fetchSuperQuota = (): Promise<ApiResult<SuperReactionQuota>> => api(REACTION_API_PATHS.mySuperReactions);

/** 记下我在这个群看过这些超级回应，跟着账号存（FEY-C-37）；已记过的不重复记。 */
export const recordSuperSeen = (groupId: string, ids: string[]): Promise<ApiResult<SuperSeenResponse>> =>
  api(REACTION_API_PATHS.superSeen(groupId), { body: { ids } });

/** 作者关闭或重新打开这条内容的回应。 */
export const setReactionsClosed = (
  groupId: string,
  target: ReactionTarget,
  closed: boolean,
): Promise<ApiResult<ReactionStateResponse>> =>
  api(REACTION_API_PATHS.closed(groupId, target.type, target.id), { method: "PUT", body: { closed } });

/** 作者移除某个表情：所有人点的这个表情都去掉，之后也不能再点。 */
export const removeReaction = (
  groupId: string,
  target: ReactionTarget,
  emoji: string,
): Promise<ApiResult<ReactionStateResponse>> =>
  api(REACTION_API_PATHS.remove(groupId, target.type, target.id), { body: { emoji } });

/** 回应名单：按表情分组。 */
export const fetchRoster = (groupId: string, target: ReactionTarget): Promise<ApiResult<ReactionRosterResponse>> =>
  api(REACTION_API_PATHS.reactions(groupId, target.type, target.id));

export const fetchCodewords = (groupId: string): Promise<ApiResult<CodewordListResponse>> =>
  api(REACTION_API_PATHS.codewords(groupId));

export const createCodeword = (groupId: string, body: SaveCodewordRequest): Promise<ApiResult<Codeword>> =>
  api(REACTION_API_PATHS.codewords(groupId), { body });

export const updateCodeword = (
  groupId: string,
  codewordId: string,
  body: SaveCodewordRequest,
): Promise<ApiResult<Codeword>> => api(REACTION_API_PATHS.codeword(groupId, codewordId), { method: "PUT", body });

export const deleteCodeword = (groupId: string, codewordId: string): Promise<ApiResult<void>> =>
  api(REACTION_API_PATHS.codeword(groupId, codewordId), { method: "DELETE" });
