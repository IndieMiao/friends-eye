/**
 * 「这关怎么过？」的题库（FEY-C-106）：存在 game_scenarios 表里。
 *
 * - 人写的 100 道题（FEY-C-103，game-bank.ts）在后端启动时导入（seedCuratedScenarios），已有的按版本号更新，不重复导入。
 * - AI 动态出题（scenario-generator.ts）检查通过的候选题标为“新题”（source=generated）存进来。
 * - 每局开局照常从题库抽题（DbScenarioSource.list 只给 status=active 的），不在对局中现场生成。
 * - 玩家可以举报某一轮的题目（reportScenario）；新题被不同的人举报到门槛就下架，之后的对局不会再抽到。
 *   人写的题只记下举报，由运营者决定（admin scenarios remove）。已经开局的轮次照常进行。
 */
import { and, asc, count, eq, ne, sql } from "drizzle-orm";
import type { Db } from "../db/index.js";
import { gameScenarios, scenarioReports } from "../db/schema.js";
import type { Q } from "./accounts.js";
import { CURATED_SCENARIOS } from "./game-bank.js";
import { type BankScenario, bareStage, type GameScenario, type ScenarioSource } from "./game-scenarios.js";
import { visibleRound } from "./games.js";
import { DEFAULT_SCENARIO_REPORT_THRESHOLD } from "./scenario-defaults.js";
import { randomId } from "./secrets.js";

export { SCENARIO_DIFFICULTIES, SCENARIO_FLAVORS } from "./game-scenarios.js";
export type { BankScenario };
export { DEFAULT_SCENARIO_REPORT_THRESHOLD };

/** 规整题名，用来判重：全角转半角、转小写，去掉空白和标点。 */
export function titleKey(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "");
}

type ScenarioRow = typeof gameScenarios.$inferSelect;

/** 判定要点合成一段给裁判。 */
function judgeNotesOf(points: readonly string[]): string {
  return points.join("；");
}

export function toGameScenario(
  row: Pick<BankScenario, "id" | "version" | "title" | "scene" | "goal" | "rule" | "conditions" | "judgingPoints">,
): GameScenario {
  return {
    id: row.id,
    version: row.version,
    title: row.title,
    prompt: row.scene,
    judgeNotes: judgeNotesOf(row.judgingPoints),
    goal: row.goal,
    rule: row.rule,
    conditions: row.conditions,
    stage: bareStage(),
  };
}

/** 把一道题（人写的或新题）的内容变成表里的一行。 */
export function scenarioValues(
  scenario: BankScenario,
  source: ScenarioRow["source"],
  now: Date,
  batchId: string | null = null,
): typeof gameScenarios.$inferInsert {
  return {
    id: scenario.id,
    version: scenario.version,
    source,
    status: "active",
    title: scenario.title,
    titleKey: titleKey(scenario.title),
    scene: scenario.scene,
    goal: scenario.goal,
    rule: scenario.rule,
    conditions: [...scenario.conditions],
    solutions: scenario.solutions.map((s) => ({ answer: s.answer, why: s.why })),
    judgingPoints: [...scenario.judgingPoints],
    difficulty: scenario.difficulty,
    flavor: scenario.flavor,
    batchId,
    createdAt: now,
  };
}

/** 导入时因为题名和题库里别的题重复而没导入（或没更新）的人写题。 */
export interface SkippedCuratedScenario {
  id: string;
  title: string;
  /** 题库里已经占了这个题名的题。 */
  conflictId: string;
}

/**
 * 导入人写的题库：没有的插入；版本号比库里新的更新内容（不改上下架状态）；其余不动。返回插入和更新了几道。
 * 后端每次启动都调，重复调用不会重复导入。
 *
 * 题名（规整后）在题库里唯一。人写题的题名和库里别的题（例如已入库的 AI 新题）重复时，这道题跳过不导入、不更新，
 * 记在 skipped 里由调用方记告警，其余照常导入；不让整个导入失败、后端起不来（FEY-C-110）。
 */
export function seedCuratedScenarios(
  db: Db,
  now: Date,
  bank: readonly BankScenario[] = CURATED_SCENARIOS,
): { inserted: number; updated: number; skipped: SkippedCuratedScenario[] } {
  return db.transaction(
    (tx) => {
      let inserted = 0;
      let updated = 0;
      const skipped: SkippedCuratedScenario[] = [];
      for (const scenario of bank) {
        const existing = tx
          .select({ version: gameScenarios.version })
          .from(gameScenarios)
          .where(eq(gameScenarios.id, scenario.id))
          .get();
        if (existing && existing.version >= scenario.version) continue;
        const values = scenarioValues(scenario, "curated", now);
        const conflict = tx
          .select({ id: gameScenarios.id })
          .from(gameScenarios)
          .where(and(eq(gameScenarios.titleKey, values.titleKey), ne(gameScenarios.id, scenario.id)))
          .get();
        if (conflict) {
          skipped.push({ id: scenario.id, title: scenario.title, conflictId: conflict.id });
          continue;
        }
        if (!existing) {
          tx.insert(gameScenarios).values(values).run();
          inserted++;
        } else {
          const { status: _status, createdAt: _createdAt, ...content } = values;
          tx.update(gameScenarios).set(content).where(eq(gameScenarios.id, scenario.id)).run();
          updated++;
        }
      }
      return { inserted, updated, skipped };
    },
    { behavior: "immediate" },
  );
}

/** 导入人写题库时跳过的题，写成一条告警。 */
export function skippedCuratedWarning(skipped: readonly SkippedCuratedScenario[]): string {
  const list = skipped.map((s) => `${s.id}「${s.title}」（和 ${s.conflictId} 重名）`).join("、");
  return `人写题库有 ${skipped.length} 道题和题库里已有的题重名，没有导入或更新：${list}。改个题名后重启即可导入。`;
}

/** 题库里全部题名的规整形式（含下架的），出新题时判重用。 */
export function existingTitleKeys(q: Q): Set<string> {
  return new Set(
    q
      .select({ key: gameScenarios.titleKey })
      .from(gameScenarios)
      .all()
      .map((r) => r.key),
  );
}

/** 题库里的全部题名（含下架的），出新题时告诉模型别重复。 */
export function existingTitles(q: Q): string[] {
  return q
    .select({ title: gameScenarios.title })
    .from(gameScenarios)
    .orderBy(asc(gameScenarios.createdAt), asc(gameScenarios.id))
    .all()
    .map((r) => r.title);
}

/** 从题库里随机挑几道人写的题当出题的格式样例。 */
export function sampleCurated(q: Q, n: number, random: () => number): BankScenario[] {
  const rows = q
    .select()
    .from(gameScenarios)
    .where(and(eq(gameScenarios.source, "curated"), eq(gameScenarios.status, "active")))
    .orderBy(asc(gameScenarios.id))
    .all();
  const picked: BankScenario[] = [];
  const pool = [...rows];
  while (picked.length < n && pool.length > 0) {
    const [row] = pool.splice(Math.floor(random() * pool.length), 1);
    if (row) picked.push(row);
  }
  return picked;
}

/** 开局从数据库题库抽题：只给上架的；判定时按编号找，下架的也找得到。 */
export class DbScenarioSource implements ScenarioSource {
  constructor(private readonly db: Db) {}

  list(): readonly GameScenario[] {
    return this.db
      .select()
      .from(gameScenarios)
      .where(eq(gameScenarios.status, "active"))
      .orderBy(asc(gameScenarios.id))
      .all()
      .map(toGameScenario);
  }

  find(id: string, version: number): GameScenario | undefined {
    const row = this.db
      .select()
      .from(gameScenarios)
      .where(and(eq(gameScenarios.id, id), eq(gameScenarios.version, version)))
      .get();
    return row ? toGameScenario(row) : undefined;
  }
}

/** 下架一道题；已经下架或没有这道题返回 false。 */
export function removeScenario(q: Q, id: string, reason: "report" | "operator", now: Date): boolean {
  const result = q
    .update(gameScenarios)
    .set({ status: "removed", removedAt: now, removedReason: reason })
    .where(and(eq(gameScenarios.id, id), eq(gameScenarios.status, "active")))
    .run();
  return result.changes > 0;
}

/** 运营者把下架的题重新上架；没有这道题或本来就在架上返回 false。 */
export function restoreScenario(q: Q, id: string): boolean {
  const result = q
    .update(gameScenarios)
    .set({ status: "active", removedAt: null, removedReason: null })
    .where(and(eq(gameScenarios.id, id), eq(gameScenarios.status, "removed")))
    .run();
  return result.changes > 0;
}

export interface ScenarioReportResult {
  /** 这次是新记下的（同一人重复举报同一道题为 false）。 */
  created: boolean;
}

/**
 * 玩家举报某一轮的题目：只能举报自己看得到的、已经开始的轮次（visibleRound）。同一人对同一道题只记一次。
 * 新题被不同的人举报到 threshold 次就下架；人写的题只记下，由运营者处理。结果不告诉举报人题目有没有下架。
 */
export function reportScenario(
  db: Db,
  input: { groupId: string; gameId: string; roundId: string; userId: string },
  threshold: number,
  now: Date,
): ScenarioReportResult {
  return db.transaction(
    (tx) => {
      const round = visibleRound(tx, input.groupId, input.gameId, input.roundId, input.userId, now);
      const inserted = tx
        .insert(scenarioReports)
        .values({
          id: randomId(),
          scenarioId: round.scenarioId,
          gameId: round.gameId,
          roundNo: round.roundNo,
          reporterId: input.userId,
          createdAt: now,
        })
        .onConflictDoNothing()
        .run();
      if (inserted.changes === 0) return { created: false };
      const scenario = tx
        .select({ source: gameScenarios.source })
        .from(gameScenarios)
        .where(eq(gameScenarios.id, round.scenarioId))
        .get();
      if (scenario?.source === "generated") {
        const reporters =
          tx.select({ n: count() }).from(scenarioReports).where(eq(scenarioReports.scenarioId, round.scenarioId)).get()
            ?.n ?? 0;
        if (reporters >= threshold) removeScenario(tx, round.scenarioId, "report", now);
      }
      return { created: true };
    },
    { behavior: "immediate" },
  );
}

/** 题库概况：按来源和状态各多少道（运营命令用）。 */
export function bankSummary(q: Q): { source: string; status: string; n: number }[] {
  return q
    .select({ source: gameScenarios.source, status: gameScenarios.status, n: sql<number>`count(*)` })
    .from(gameScenarios)
    .groupBy(gameScenarios.source, gameScenarios.status)
    .orderBy(asc(gameScenarios.source), asc(gameScenarios.status))
    .all();
}
