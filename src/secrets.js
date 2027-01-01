const HIDDEN = "[hidden]";

const WHOLE = [
  /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*/g,
  /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant|or|svcacct)?[-_]?[A-Za-z0-9_-]{16,}/g,
  /\b(?:gh[pousr]_|github_pat_|glpat-|npm_|hf_|xox[abeoprs]-|shpat_|dop_v1_|SG\.|AIza|ya29\.|whsec_|gsk_|r8_|lin_api_|ntn_|pplx-|xai-|npg_|sbp_|vercel_blob_rw_|dp\.pt\.|secret_|key-)[\w.-]{12,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g,
  /\bhttps:\/\/(?:hooks\.slack\.com\/(?:services|workflows)|(?:\w+\.)?discord(?:app)?\.com\/api\/webhooks)\/[\w/-]{16,}/g,
];
const NAME = String.raw`[\w-]{0,40}(?:pass(?:word|wd|phrase|code)?|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credentials?)`;
const CODE = String.raw`(?!\s|\[hidden\]|process\.|os\.|env\b|import\.|req(?:uest)?\.|this\.|self\.|config\.|settings\.|\$\{?|<|(?:null|undefined|true|false|none|string|str)\b|[A-Za-z_$][\w$.]*\()`;
// Keeps the name so a reader still understands what was there.
const VALUE = [
  new RegExp(String.raw`(${NAME}\\?["']?\s*[:=]\s*(\\?["']))${CODE}(?:(?!\2)[^\n]){6,200}(?=\2)`, "gi"),
  new RegExp(String.raw`(${NAME}\\?["']?\s*[:=]\s*(\\?["'])?)${CODE}[^\s"'\`,;)}\]\\]{6,}`, "gi"),
  /(--?(?:password|passwd|pass|token|secret|api-?key)[ =]+["']?)(?![$<[-])[^\s"']{6,}/gi,
  /(--[\w-]*key[ =]+["']?)(?=[^\s"']*\d)[^\s"']{12,}/gi,
  /(\bcurl\b[^\n|;&]*?\s(?:-u|--user)\s+["']?[^\s:"']+:)[^\s"']{2,}/gi,
  /(\b(?:set-)?cookie["']?\s*:\s*["']?)[\w.-]{1,60}=[^\n"']{6,}/gi,
  // Any NAME_KEY with a long value that has a number in it.
  /(\b[A-Za-z0-9_]{0,60}(?:_KEY|[a-z]Key)\\?["']?\s*[:=]\s*\\?["']?)(?=[^\s"']*\d)[A-Za-z0-9+/=_.:-]{16,}/g,
  /([?&](?:key|sig|signature|auth|code)=)[^\s&"'#]{8,}/gi,
  /(\bhttps?:\/\/)[A-Za-z0-9_-]{16,}(?=@)/g,
  /(["']auth["']\s*:\s*["'])[A-Za-z0-9+/=]{8,}/g,
  /(\b(?:mysql|mysqldump|mariadb|sshpass)\b[^\n|;&]*?\s-p\s?)(?!\s|\$)[^\s"']{4,}/g,
  /(\bsetx?\s+[\w-]*(?:KEY|TOKEN|SECRET|PASSWORD)\s+["']?)[^\s"']{6,}/gi,
  /(\bConvertTo-SecureString\s+(?:-String\s+)?["'])[^"'\n]+/gi,
  /(\bpassword\s+(?:is|was)\s+["']?)(?=\S*\d)[^\s"']{6,}/gi,
  /(\bauthorization\\?["']?\s*[:=]\s*\\?["']?(?:(?:bearer|basic|token|apikey|digest)\s+)?)(?!\$|\[hidden|(?:bearer|basic|token|apikey|digest)\b)[^\s"'`,;\\]{8,}/gi,
  /(\bbearer\s+)[A-Za-z0-9._~+/-]{20,}=*/gi,
  /(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s:/@"']{0,80}:)[^\s/"']{3,}(?=@)/gi,
];

export function hideSecrets(text) {
  if (typeof text !== "string" || !text) return text;
  for (const re of WHOLE) text = text.replace(re, HIDDEN);
  for (const re of VALUE) text = text.replace(re, (_, name) => name + HIDDEN);
  return text;
}

/** Hides secrets in every string of a value, in place of the original strings. */
export function hideAll(value) {
  if (typeof value === "string") return hideSecrets(value);
  if (Array.isArray(value)) return value.map(hideAll);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, hideAll(v)]));
  return value;
}
