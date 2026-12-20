import {
  type Codeword,
  type CodewordListResponse,
  REACTION_API_PATHS,
  type ReactionRosterResponse,
  type ReactionStateResponse,
  type ReactionTarget,
  type SaveCodewordRequest,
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
