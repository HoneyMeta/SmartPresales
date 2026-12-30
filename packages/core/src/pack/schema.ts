// Product pack: everything needed to demo one piece of software. Packs hold data only (YAML, documents, images) and never code.
//
//   <pack>/pack.yaml            manifest (this file: PackManifest)
//   <pack>/scripts/*.yaml       demo scripts (DemoScript)
//   <pack>/knowledge/**         documents for the knowledge base
//   <pack>/qa.yaml              fixed answers and sensitive topics (QaFile)
//   <pack>/checklists/*.yaml    go-live checklists (Checklist)
//   <pack>/pages.yaml           pages that may be opened to answer a question (PagesFileSchema)
//   <pack>/assets/**            fallback images
import { z } from 'zod';

// ───────────── locators ─────────────
export interface Locator {
  /** data-testid / data-test / data-tour value, or "attr=value" for another attribute */
  testid?: string;
  css?: string;
  /** ARIA role, usually with name */
  role?: string;
  /** accessible name (substring, case-insensitive; exact: true for a full match) */
  name?: string;
  /** visible text of the element itself */
  text?: string;
  /** form control by its label text */
  label?: string;
  placeholder?: string;
  xpath?: string;
  exact?: boolean;
  /** 0-based index among visible matches; -1 = last */
  nth?: number;
  /** search only inside this element */
  within?: Locator;
}
export const LocatorSchema: z.ZodType<Locator> = z.lazy(() =>
  z.strictObject({
    testid: z.string().optional(), css: z.string().optional(), role: z.string().optional(), name: z.string().optional(),
    text: z.string().optional(), label: z.string().optional(), placeholder: z.string().optional(), xpath: z.string().optional(),
    exact: z.boolean().optional(), nth: z.number().int().optional(), within: LocatorSchema.optional(),
  }).refine((l) => !!(l.testid || l.css || l.role || l.name || l.text || l.label || l.placeholder || l.xpath), { message: '定位方式不能为空' }),
);
/** One locator or several tried in order. A bare string is a CSS selector. */
export type Target = string | Locator | (string | Locator)[];
export const TargetSchema: z.ZodType<Target> = z.union([z.string().min(1), LocatorSchema, z.array(z.union([z.string().min(1), LocatorSchema])).min(1)]);
export const toLocators = (t: Target): Locator[] => (Array.isArray(t) ? t : [t]).map((x) => (typeof x === 'string' ? { css: x } : x));

// ───────────── conditions ─────────────
export interface Condition {
  visible?: Target;
  hidden?: Target;
  /** text shown anywhere on the page (substring) */
  text?: string;
  /** substring of the current URL, or /regex/ */
  url?: string;
  value?: { target: Target; equals?: string; contains?: string };
  all?: Condition[];
  any?: Condition[];
  not?: Condition;
}
export const ConditionSchema: z.ZodType<Condition> = z.lazy(() =>
  z.strictObject({
    visible: TargetSchema.optional(), hidden: TargetSchema.optional(), text: z.string().optional(), url: z.string().optional(),
    value: z.strictObject({ target: TargetSchema, equals: z.string().optional(), contains: z.string().optional() }).optional(),
    all: z.array(ConditionSchema).optional(), any: z.array(ConditionSchema).optional(), not: ConditionSchema.optional(),
  }),
);

// ───────────── actions ─────────────
const common = {
  /** when to run, for timing "with": sentence index of the narration (0-based), or a share of its length written as "50%".
   * Actions run in the order they are written: one without `at` follows the action before it, at the start when there is none. */
  at: z.union([z.number().int().min(0), z.string().regex(/^\d{1,3}%$/)]).optional(),
  /** a failure is ignored */
  optional: z.boolean().optional(),
  if: ConditionSchema.optional(),
  unless: ConditionSchema.optional(),
  /** this action changes data in the demo system: never repeated on resume, never improvised by the model */
  writes: z.boolean().optional(),
  timeout: z.number().int().positive().optional(),
};
/** Where the demo software keeps its API token when it does not use cookies: value of storage[key] sent as `<header>: <prefix><value>`. */
export const StorageAuthSchema = z.strictObject({ store: z.enum(['localStorage', 'sessionStorage']).default('localStorage'), key: z.string(), header: z.string().default('Authorization'), prefix: z.string().default('Bearer ') });
export type StorageAuth = z.infer<typeof StorageAuthSchema>;
export const ActionSchema = z.discriminatedUnion('do', [
  z.strictObject({ do: z.literal('goto'), url: z.string(), ...common }),
  z.strictObject({ do: z.literal('click'), target: TargetSchema, count: z.number().int().min(1).max(3).optional(), button: z.enum(['left', 'right']).optional(), ...common }),
  z.strictObject({ do: z.literal('type'), target: TargetSchema, text: z.string(), clear: z.boolean().optional(), enter: z.boolean().optional(), ...common }),
  z.strictObject({ do: z.literal('select'), target: TargetSchema, option: z.string(), ...common }),
  z.strictObject({ do: z.literal('press'), keys: z.string(), ...common }),
  z.strictObject({ do: z.literal('hover'), target: TargetSchema, ...common }),
  z.strictObject({ do: z.literal('scroll'), target: TargetSchema.optional(), to: z.enum(['top', 'bottom', 'center']).optional(), by: z.number().optional(), ...common }),
  z.strictObject({ do: z.literal('highlight'), target: TargetSchema, caption: z.string().optional(), style: z.enum(['ring', 'spotlight']).optional(), ...common }),
  z.strictObject({ do: z.literal('unhighlight'), ...common }),
  z.strictObject({ do: z.literal('closeDialogs'), ...common }),
  z.strictObject({ do: z.literal('wait'), ms: z.number().int().positive().max(60000).optional(), for: ConditionSchema.optional(), ...common }),
  /** read one record over HTTP (GET, pack hosts only, from the demo page) and keep fields as variables: { workOrder: "items.0.id" }.
   *  A field missing from the reply is a failure (code no_data) and saves nothing. `auth` is filled in by the engine from pack.yaml. */
  z.strictObject({ do: z.literal('fetch'), url: z.string(), save: z.record(z.string(), z.string()), auth: StorageAuthSchema.optional(), ...common }),
]);
export type Action = z.infer<typeof ActionSchema>;

// ───────────── scripts ─────────────
export const PointSchema = z.strictObject({ text: z.string(), target: TargetSchema.optional(), click: TargetSchema.optional() });
export type Point = z.infer<typeof PointSchema>;

export const StepSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  /** narration: spoken and shown as subtitles */
  say: z.string().default(''),
  /** prompt for our own people only */
  cue: z.string().optional(),
  /** before: act, then talk · with: at the same time · after: talk, then act */
  timing: z.enum(['before', 'with', 'after']).default('with'),
  actions: z.array(ActionSchema).default([]),
  /** key points highlighted one after another while talking */
  points: z.array(PointSchema).default([]),
  /** what the page must show once the actions are done */
  check: ConditionSchema.optional(),
  onFail: z.enum(['fallback', 'skip', 'stop']).default('fallback'),
  /** image under assets/ shown when the step cannot be performed */
  fallbackImage: z.string().optional(),
  /** must be covered; reported when skipped */
  must: z.boolean().optional(),
  /** likely questions with answers, shown to our people and used first when answering. A question may be put in several ways, as in qa.yaml */
  qa: z.array(z.strictObject({ q: z.union([z.string(), z.array(z.string()).min(1)]), a: z.string() })).default([]),
  /** hands-on training: the learner does it, the system verifies it */
  train: z.strictObject({ task: z.string(), target: TargetSchema.optional(), expect: ConditionSchema, hint: z.string().optional() }).optional(),
});
export type Step = z.infer<typeof StepSchema>;

export const SectionSchema = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  /** page state at the start of the section; used to re-enter after an interruption */
  enter: z.strictObject({ url: z.string().optional(), actions: z.array(ActionSchema).default([]), check: ConditionSchema.optional() }).optional(),
  steps: z.array(StepSchema).min(1),
});
export type Section = z.infer<typeof SectionSchema>;

export const ScriptSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  title: z.string().min(1),
  desc: z.string().default(''),
  audience: z.string().default(''),
  industry: z.string().default(''),
  minutes: z.number().positive().optional(),
  /** read the key points aloud after the narration, each with its highlight */
  readPoints: z.boolean().optional(),
  /** makes real entries on purpose. On a site of the team it is only offered at the pack's `practiceSite` */
  practice: z.boolean().optional(),
  vars: z.record(z.string(), z.string()).default({}),
  sections: z.array(SectionSchema).min(1),
}).superRefine((s, ctx) => {
  const seen = new Set<string>();
  for (const sec of s.sections) for (const st of sec.steps) {
    if (seen.has(st.id)) ctx.addIssue({ code: 'custom', message: `步骤 id 重复：${st.id}` });
    seen.add(st.id);
  }
});
export type DemoScript = z.infer<typeof ScriptSchema>;

// ───────────── fixed answers ─────────────
export const QaFileSchema = z.strictObject({
  /** approved answers, matched before the knowledge base */
  answers: z.array(z.strictObject({ id: z.string(), q: z.array(z.string()).min(1), a: z.string(), tags: z.array(z.string()).default([]) })).default([]),
  /** topics that only ever get the fixed reply (price, delivery dates, contract terms, competitors …) */
  sensitive: z.array(z.strictObject({ topic: z.string(), keywords: z.array(z.string()).min(1), reply: z.string() })).default([]),
  /** said when nothing in the knowledge base answers the question */
  unknownReply: z.string().default('这个我手头没有准话，先记下来，请我们的同事给您准确答复。'),
});
export type QaFile = z.infer<typeof QaFileSchema>;
/** Sent along with a new edition of the documents, so that the approved answers never lag behind them. */
export const KnowledgeExtraSchema = z.object({
  qa: QaFileSchema.refine((q) => q.answers.length <= 1000 && new Set(q.answers.map((a) => a.id)).size === q.answers.length),
  terms: z.array(z.string()).max(3000), synonyms: z.array(z.array(z.string()).min(2)).max(1000),
});
export type KnowledgeExtra = z.infer<typeof KnowledgeExtraSchema>;

// ───────────── directory of pages ─────────────
/** Pages of the software that may be opened to answer a question on the spot. Opening them must not change anything. */
export const PagesFileSchema = z.array(z.strictObject({ url: z.string().min(1), title: z.string().min(1), /** where in the menu */ where: z.string().default(''), desc: z.string().default(''),
  /** For a page that is empty until a record is named: looks one up first and puts it into the {name} in `url`. */
  lookup: z.strictObject({ url: z.string().min(1), save: z.record(z.string(), z.string()) }).optional() }));
export type PageEntry = z.infer<typeof PagesFileSchema>[number];

// ───────────── checklists ─────────────
export const ChecklistSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  desc: z.string().default(''),
  groups: z.array(z.strictObject({
    title: z.string(),
    items: z.array(z.strictObject({
      id: z.string(),
      title: z.string(),
      how: z.string().default(''),
      owner: z.string().default(''),
      /** training: "<scriptId>" or "<scriptId>#<stepId>" */
      training: z.string().optional(),
      /** automatic check through the product's MCP server */
      auto: z.strictObject({ tool: z.string(), args: z.record(z.string(), z.unknown()).default({}), path: z.string().optional(), op: z.enum(['exists', '>=', '>', '==', 'contains']).default('exists'), value: z.union([z.string(), z.number()]).optional() }).optional(),
    })).min(1),
  })).min(1),
});
export type Checklist = z.infer<typeof ChecklistSchema>;

// ───────────── manifest ─────────────
export const PackSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().min(1),
  version: z.string().regex(/^\d+\.\d+\.\d+/),
  desc: z.string().default(''),
  vendor: z.string().default(''),
  license: z.string().default(''),
  /** default address of the demo instance; each computer can override it */
  baseUrl: z.string().url(),
  /** further hosts the demo may open; the host of baseUrl is always allowed */
  hosts: z.array(z.string()).default([]),
  /** demonstration site whose data may be changed by the scripts marked `practice` */
  practiceSite: z.string().url().optional(),
  login: z.strictObject({
    /** shown when the page is signed in */
    check: ConditionSchema,
    url: z.string().default('/'),
    /** fields for automatic sign-in to the demo instance; the password itself is kept on the computer, never in the pack */
    user: TargetSchema.optional(), password: TargetSchema.optional(), submit: TargetSchema.optional(),
    defaultUser: z.string().optional(),
    /** shown next to the account fields, e.g. where the public demo account is documented */
    note: z.string().optional(),
  }).optional(),
  /** where a page says what it is: circled while a step or an answer names nothing on the page */
  heading: TargetSchema.optional(),
  /** token for `fetch` actions when the software does not use cookies */
  apiAuth: StorageAuthSchema.optional(),
  /** puts the demo data back; commands and file restores are set per computer, not in the pack */
  reset: z.strictObject({ method: z.enum(['POST', 'PUT', 'DELETE']).default('POST'), url: z.string(), body: z.unknown().optional() }).optional(),
  /** words the voice reads wrongly: MES → M E S */
  pronunciations: z.array(z.strictObject({ from: z.string(), to: z.string() })).default([]),
  /** product terms for word segmentation and speech recognition */
  terms: z.array(z.string()).default([]),
  /** groups of words that mean the same in this product */
  synonyms: z.array(z.array(z.string()).min(2)).default([]),
  mcp: z.strictObject({ url: z.string(), note: z.string().default('') }).optional(),
});
export type PackManifest = z.infer<typeof PackSchema>;

export interface Pack {
  dir: string;
  manifest: PackManifest;
  scripts: DemoScript[];
  qa: QaFile;
  checklists: Checklist[];
  pages: PageEntry[];
  /** absolute paths under knowledge/ */
  knowledge: string[];
}

export const allSteps = (s: DemoScript) => s.sections.flatMap((sec, si) => sec.steps.map((step, i) => ({ section: sec, sectionIndex: si, step, indexInSection: i })));
