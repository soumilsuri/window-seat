/** Strict JSON Schemas: every field required, nothing extra. Codex only accepts them that way. */
const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const list = (items) => ({ type: "array", items });
const str = { type: "string" };
const maybe = (type) => ({ type: [type, "null"] });
const oneOf = (...values) => ({ type: "string", enum: values });

const KINDS = ["build", "answer", "dont", "how"];
const RESULTS = ["proven", "built_not_checked", "not_working", "not_done", "went_against", "dropped", "couldnt_check"];
export const UNDO = ["cannot", "outside_help", "takes_work", "easy"];
const CAUSES = ["ignored", "lost", "not_told", "no_check", "nobody_said", "unknown"];

const proof = list(obj({ n: maybe("integer"), file: maybe("string"), quote: str }));

export const checklistShape = obj({
  goals: list(obj({ id: str, title: str })),
  lines: list(obj({ id: str, goal: str, kind: oneOf(...KINDS), text: str, quote: str, n: { type: "integer" }, paths: list(str) })),
  left_out: list(obj({ n: { type: "integer" }, reason: oneOf("talk", "replaced", "no_room"), about: str })),
});

export const judgeShape = obj({
  summary: str,
  lines: list(obj({ id: str, result: oneOf(...RESULTS), why: str, cause: oneOf(...CAUSES), proof })),
  choices: list(obj({
    title: str, why_it_matters: str,
    kind: oneOf("choice", "new_part", "side_effect"),
    settled: oneOf("nobody", "project_followed", "project_differs"),
    undo: oneOf(...UNDO), noticeable: { type: "boolean" },
    options: list(str), before: maybe("string"), after: maybe("string"),
    say_next_time: maybe("string"), proof,
  })),
  missed_questions: list(obj({ question: str, went_with: str, proof })),
  still_open: list(obj({ title: str, why: str, line: maybe("string"), proof })),
  nobody_checked: list(str),
});

/** Lazy mode: everything in one answer. Plain code turns it into the same parts as the full review. */
const LAZY_TYPES = ["open", "you", "against", "missed", "choice", "not_working", "not_done", "built_not_checked"];
export const lazyShape = obj({
  summary: str,
  items: list(obj({ type: oneOf(...LAZY_TYPES), title: str, why: str, quote: str, paths: list(str), options: list(str), undo: oneOf(...UNDO), proof })),
  nobody_checked: list(str),
});

export const compareShape = obj({
  summary: str,
  answers: list(obj({ id: str, answered: { type: "boolean" }, quote: str, why: str })),
  mismatches: list(obj({ claim: str, line: maybe("string"), note: str })),
  for_you: list(obj({ title: str, why: str, quote: str })),
});

const ICON_NAMES = ["person", "robot", "chat", "phone", "screen", "page", "folder", "data", "money", "mail", "lock", "search", "test", "launch", "clock", "tool", "list", "picture", "sound", "link", "key", "group", "home", "chart"];
const icon = oneOf(...ICON_NAMES);
export const pictureShape = obj({
  headline: str,
  boxes: list(obj({ id: str, label: str, icon, items: list(str) })),
  arrows: list(obj({ from: str, to: str })),
  cards: list(obj({ item: str, short: str, what: str, fix: str, who: oneOf("agent", "you"), tech: str, scene: list(obj({ label: str, icon })), hit: { type: "integer" } })),
});

export const recheckShape = obj({
  items: list(obj({ id: str, result: oneOf("fixed", "not_fixed", "couldnt_check"), why: str })),
  removed: list(str),
});

/** Small validator for the schemas above. Returns a list of problems, empty when valid. */
export function problems(value, shape, at = "answer") {
  const types = [shape.type].flat();
  const actual = value === null ? "null" : Array.isArray(value) ? "array" : Number.isInteger(value) ? "integer" : typeof value;
  if (!types.includes(actual)) return [`${at} should be ${types.join(" or ")}, not ${actual}`];
  if (value === null) return [];
  if (shape.enum && !shape.enum.includes(value)) return [`${at} should be one of ${shape.enum.join(", ")}`];
  if (actual === "array") return value.flatMap((v, i) => problems(v, shape.items, `${at}[${i}]`));
  if (actual === "object")
    return shape.required.flatMap((k) => (k in value ? problems(value[k], shape.properties[k], `${at}.${k}`) : [`${at}.${k} is missing`]));
  return [];
}
