import type { GameStage } from "@friends-eye/shared";

/**
 * 「这关怎么过？」的题目（FEY-C-100）。题库由 FEY-C-103 起草，这里先放几道原创占位题把流程跑通；
 * 题库接入后实现 ScenarioSource 换掉 PLACEHOLDER_SCENARIOS 即可。
 */
export interface GameScenario {
  id: string;
  version: number;
  /** 题名，短。 */
  title: string;
  /** 给玩家看的题面。 */
  prompt: string;
  /** 内部判定要点，只给裁判，不下发给手机。 */
  judgeNotes: string;
  /** 题库（FEY-C-103、FEY-C-106）的题才有：目标、硬规则、可用条件，一起发给裁判。占位题没有。 */
  goal?: string;
  rule?: string;
  conditions?: readonly string[];
  /**
   * 演绎的舞台和题面里提到的道具（FEY-C-108），随题目发给裁判，剧情只能用这些道具。
   * 题库的题还没写舞台，用 bareStage()：没有道具，只有出口。
   */
  stage: GameStage;
}

/** 没写舞台的题用的舞台：没有专门的场景素材，没有道具，只有门。 */
export function bareStage(): GameStage {
  return { id: "", props: [], exits: ["door"] };
}

/** 题库里一道题的完整内容（FEY-C-103 定下的格式）。 */
export interface BankScenario {
  /** 人写题库里的题号；新题没有。 */
  no?: number;
  id: string;
  version: number;
  difficulty: string;
  flavor: string;
  sample?: boolean;
  title: string;
  /** 给玩家看的题面。 */
  scene: string;
  goal: string;
  rule: string;
  conditions: readonly string[];
  /** 至少两种可行解，只给裁判和运营者看。 */
  solutions: readonly { answer: string; why: string }[];
  judgingPoints: readonly string[];
  invalidExample?: { answer: string; verdict: string; reasonCode: string; why: string };
}

/** 题目的难度和口味（FEY-C-103）。 */
export const SCENARIO_DIFFICULTIES = ["易", "中", "难"] as const;
export const SCENARIO_FLAVORS = ["生活", "文字游戏", "脑洞", "童话"] as const;

export interface ScenarioSource {
  /** 当前可用的全部题目（开局从这里抽）。 */
  list(): readonly GameScenario[];
  /** 按编号和版本找一道题，下架了的也找得到（已经开局的轮次判定时用）；没有就用 list() 里找。 */
  find?(id: string, version: number): GameScenario | undefined;
}

export const PLACEHOLDER_SCENARIOS: readonly GameScenario[] = [
  {
    id: "placeholder_lost_found",
    version: 1,
    title: "失物招领处",
    prompt:
      "午夜，你被锁在一间会说话的失物招领处。门上写着「只有被主人认领的失物才能出去」。屋里只有一台广播、一卷标签纸和一部能打给朋友的电话。你怎么办？",
    judgeNotes: "要说明自己怎样成为失物并被认领，允许文字游戏。",
    stage: {
      id: "lost_found",
      props: [
        { id: "radio", name: "广播" },
        { id: "label_tape", name: "标签纸" },
        { id: "phone", name: "电话" },
      ],
      exits: ["door"],
    },
  },
  {
    id: "placeholder_laughing_bus",
    version: 1,
    title: "只收笑声的公交车",
    prompt: "末班车只收笑声当车费。车上所有人都在睡觉，你只有一只橡皮鸭和一部手机。怎么上车？",
    judgeNotes: "需要产生笑声，题目没有要求必须由乘客发笑。",
    stage: {
      id: "laughing_bus",
      props: [
        { id: "rubber_duck", name: "橡皮鸭" },
        { id: "phone", name: "手机" },
        { id: "fare_box", name: "投币箱" },
      ],
      exits: ["door"],
    },
  },
  {
    id: "placeholder_monday_museum",
    version: 1,
    title: "周一博物馆",
    prompt: "你被收进了「周一博物馆」，管理员只放假日展品离开。你有一本日历和一台标签机。怎么出去？",
    judgeNotes: "要说明怎样让管理员把你认作假日展品。",
    stage: {
      id: "monday_museum",
      props: [
        { id: "calendar", name: "日历" },
        { id: "label_maker", name: "标签机" },
        { id: "showcase", name: "展柜" },
      ],
      exits: ["door"],
    },
  },
  {
    id: "placeholder_reverse_elevator",
    version: 1,
    title: "说反话的电梯",
    prompt: "电梯会执行你口头指令的反义，按钮坏了。你在一楼，要去二楼。怎么去？",
    judgeNotes: "要利用反向指令，或说明合理的替代路径。",
    stage: { id: "reverse_elevator", props: [{ id: "buttons", name: "按钮" }], exits: ["door"] },
  },
  {
    id: "placeholder_shy_bridge",
    version: 1,
    title: "怕生的吊桥",
    prompt: "一座吊桥只让它认识的人通过，见到陌生人就把桥板收起来。你带着一本相册和一支马克笔。怎么过桥？",
    judgeNotes: "要说明怎样让吊桥认识你，或绕开它的识别。",
    stage: {
      id: "shy_bridge",
      props: [
        { id: "photo_album", name: "相册" },
        { id: "marker", name: "马克笔" },
        { id: "bridge_plank", name: "桥板" },
      ],
      exits: ["door"],
    },
  },
  {
    id: "placeholder_quiet_library",
    version: 1,
    title: "禁止出声的图书馆",
    prompt:
      "图书馆的大门只在听到「请开门」三个字时打开，可馆里任何出声的人都会被书架夹住。你有一张便利贴和一台旧收音机。怎么出去？",
    judgeNotes: "要让门听到这三个字，又不能由自己出声。",
    stage: {
      id: "quiet_library",
      props: [
        { id: "sticky_note", name: "便利贴" },
        { id: "old_radio", name: "旧收音机" },
        { id: "bookshelf", name: "书架" },
      ],
      exits: ["door"],
    },
  },
];

export const placeholderScenarios: ScenarioSource = { list: () => PLACEHOLDER_SCENARIOS };

/**
 * 给一局选 count 道不重复的题：先从本群最近几局没用过的题里随机挑，不够再从用过的里补。
 * 题库总数不够 count 道时报错（配置错误）。
 */
export function pickScenarios(
  source: ScenarioSource,
  count: number,
  recentlyUsed: ReadonlySet<string>,
  random: () => number,
): GameScenario[] {
  const all = source.list();
  if (all.length < count) throw new Error(`题库只有 ${all.length} 道题，一局要 ${count} 道`);
  const fresh = shuffle(
    all.filter((s) => !recentlyUsed.has(s.id)),
    random,
  );
  const used = shuffle(
    all.filter((s) => recentlyUsed.has(s.id)),
    random,
  );
  return [...fresh, ...used].slice(0, count);
}

function shuffle<T>(items: T[], random: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}
