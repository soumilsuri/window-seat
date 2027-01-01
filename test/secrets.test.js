import assert from "node:assert/strict";
import { test } from "node:test";
import { hideAll, hideSecrets } from "../src/secrets.js";

// Built from pieces so that secret scanners don't flag this file.
const fake = {
  openai: "sk-" + "proj-abcDEF1234567890abcDEF1234567890",
  anthropic: "sk-" + "ant-api03-abcDEF1234567890abcDEF",
  stripe: "sk_" + "live_51HabcDEF1234567890",
  github: "ghp_" + "abcDEF1234567890abcDEF1234567890abcd",
  githubNew: "github_pat_" + "11ABCDEFG0abcdefghijkl_mnopqrstuv",
  gitlab: "glpat-" + "abcDEF1234567890abcd",
  aws: "AKIA" + "ABCDEFGHIJKLMNOP",
  google: "AIza" + "SyAbcDEF1234567890abcDEF1234567890",
  slack: "xoxb-" + "123456789012-abcdefGHIJKL",
  npm: "npm_" + "abcDEF1234567890abcDEF1234567890abcd",
  huggingface: "hf_" + "abcDEF1234567890abcDEF123456",
  neon: "npg_" + "abcDEF123456",
  supabase: "sbp_" + "abcdef1234567890abcdef",
  notion: "secret_" + "abcDEF1234567890abcDEF",
  telegram: "123456789:" + "AAabcdefghijklmnopqrstuvwxyz_123456",
  slackHook: "https://hooks.slack.com/services/" + "T000/B000/abcdef123456",
  jwt: "eyJ" + "hbGciOiJIUzI1NiJ9.eyJ" + "zdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N",
};
const inPlace = {
  password: ["DB_PASSWORD=hunter2hunter2", "hunter2hunter2"],
  json: ['{"apiKey": "q9w8e7r6t5y4u3i2"}', "q9w8e7r6t5y4u3i2"],
  yaml: ["client_secret: 'zxcvbnm123456'", "zxcvbnm123456"],
  url: ["postgres://admin:s3cretpw@db.example/shop", "s3cretpw"],
  header: ["Authorization: Bearer abcdefghijklmnopqrstuv", "abcdefghijklmnopqrstuv"],
  accessKey: ["aws_secret_access_key = wJalrXUtnFEMIK7MDENGbPxRfiCY", "wJalrXUtnFEMIK7MDENGbPxRfiCY"],
  token: ["export GH_TOKEN=abcdef0123456789", "abcdef0123456789"],
  escaped: ['{\\"password\\":\\"hunter2hunter\\"}', "hunter2hunter"],
  flag: ["mysql --password hunter2hunter", "hunter2hunter"],
  keyFlag: ["python client.py --key ab_xyzQWE7rTy_uiopLKJ", "ab_xyzQWE7rTy_uiopLKJ"],
  curl: ["curl -s -u admin:pw12 https://x.example", "pw12"],
  spaces: ['password = "my pass word"', "my pass word"],
  phrase: ["passphrase=correcthorse", "correcthorse"],
  cookie: ["Cookie: session=abcdef123456", "abcdef123456"],
  secondCookie: ["Cookie: theme=dark; sid=abcdef123456", "abcdef123456"],
  anyKey: ["FAL_KEY=1234abcd-1234-abcd:99887766", "1234abcd-1234-abcd"],
  azure: ["AccountKey=abcd1234abcd1234abcd==", "abcd1234abcd1234"],
  link: ["https://maps.example/x?key=abcd1234abcd", "abcd1234abcd"],
  gitUrl: ["git clone https://abcd1234abcd1234abcd@github.com/a/b", "abcd1234abcd1234abcd"],
  rawHeader: ["Authorization: ApiKey abcdef1234567", "abcdef1234567"],
  docker: ['"auth": "dXNlcjpwYXNz"', "dXNlcjpwYXNz"],
  mysql: ["mysql -u root -phunter22 shop", "hunter22"],
  setx: ["setx API_KEY abcdef123", "abcdef123"],
  dbAt: ["postgres://admin:p@ss12@db.example/shop", "p@ss12"],
  said: ["my password is hunter22x", "hunter22x"],
  pgp: ["-----BEGIN PGP PRIVATE KEY BLOCK-----\nabcd\n-----END PGP PRIVATE KEY BLOCK-----", "abcd"],
  key: ["-----BEGIN RSA PRIVATE KEY-----\nMIIEow\nabc\n-----END RSA PRIVATE KEY-----", "MIIEow"],
};

test("40 kinds of key never come through", () => {
  for (const [kind, key] of Object.entries(fake)) assert.ok(!hideSecrets(`use ${key} here`).includes(key), kind);
  for (const [kind, [text, key]] of Object.entries(inPlace)) assert.ok(!hideSecrets(text).includes(key), kind);
});

test("ordinary text and code stay readable", () => {
  for (const text of [
    "Reset your password on the account page.",
    "const token = process.env.GH_TOKEN;",
    "password: string;",
    "const token = createToken(user);",
    "npm test --token-limit 5000",
    "The password is required.",
    "primaryKey: customer_id_with_long_name",
    "Authorization: Bearer $TOKEN",
    "tokens used: 22494",
    "https://example.com/a?b=c",
    "The secret is to start small.",
  ]) assert.equal(hideSecrets(text), text);
});

test("the name stays, so the reader knows what was hidden", () => {
  assert.equal(hideSecrets("DB_PASSWORD=hunter2hunter2"), "DB_PASSWORD=[hidden]");
});

test("every string inside a session is covered", () => {
  const out = hideAll({ messages: [{ n: 1, text: `key ${fake.openai}` }], ok: true });
  assert.deepEqual(out, { messages: [{ n: 1, text: "key [hidden]" }], ok: true });
});

test("long odd text doesn't slow it down", () => {
  const start = Date.now();
  hideSecrets("a-".repeat(100_000));
  assert.ok(Date.now() - start < 1500);
});
