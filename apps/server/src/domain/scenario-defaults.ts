/**
 * 题库和 AI 动态出题（FEY-C-106）的默认值，不依赖别的模块，config.ts 读环境变量时用。
 */

/** 新题被几个不同的人举报就下架（FEY_SCENARIO_REPORT_THRESHOLD 可改）。新题没经过人审，默认一次就下。 */
export const DEFAULT_SCENARIO_REPORT_THRESHOLD = 1;
/** 默认每 24 小时生成一批，每批 5 道（FEY_SCENARIO_GENERATION_INTERVAL_HOURS、FEY_SCENARIO_GENERATION_BATCH_SIZE 可改）。 */
export const DEFAULT_GENERATION_INTERVAL_HOURS = 24;
export const DEFAULT_GENERATION_BATCH_SIZE = 5;
/** 每批最多几道：一次请求的输出有上限，太多容易截断。 */
export const MAX_GENERATION_BATCH_SIZE = 10;
/** 一次生成请求最多等多久（FEY_SCENARIO_GENERATION_TIMEOUT_MS 可改）。 */
export const DEFAULT_GENERATION_TIMEOUT_MS = 180_000;
