import { ROUTES } from "../src/app/routes.js";
import { buildPath } from "../src/router/path.js";

/** 每个路由参数的样例值，对应占位数据里存在的条目。 */
export const SAMPLE_PARAMS: Record<string, string> = {
  groupId: "g1",
  photoId: "p1",
  messageId: "m1",
  memberId: "m2",
  codeId: "c1",
  targetType: "message",
  token: "t1",
  itemId: "i1",
  entryId: "e1",
  kind: "photo",
  targetId: "p1",
};

export const SAMPLE_PATHS = ROUTES.map((route) => ({ route, path: buildPath(route.path, SAMPLE_PARAMS) }));
