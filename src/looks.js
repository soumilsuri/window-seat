/** How a review is shown. Each mode has its own settings, and the person can change any of them. */
export const MODES = ["adhd", "lazy", "nerd"];
export const NAMES = { adhd: "ADHD", lazy: "Lazy", nerd: "Nerd" };
export const ABOUT = { adhd: "drawings, one problem at a time", lazy: "short text in plain words", nerd: "everything, with files and proof" };
const DEFAULTS = {
  adhd: { items: 5, proof: "off", words: "plain" },
  lazy: { items: 5, proof: "off", words: "plain" },
  nerd: { items: "all", proof: "on", words: "technical" },
};
export const SETTINGS = {
  items: { about: "how many problems to show: a number, or all", read: (v) => (v === "all" ? v : /^[1-9]\d?$/.test(v) ? Number(v) : null) },
  proof: { about: "show the proof at once: on or off", read: (v) => (["on", "off"].includes(v) ? v : null) },
  words: { about: "plain or technical", read: (v) => (["plain", "technical"].includes(v) ? v : null) },
};

/** The mode in use and the settings of all three. Anything odd in the settings file is ignored. */
export function looksOf(state = {}) {
  const all = {};
  for (const m of MODES) {
    all[m] = { ...DEFAULTS[m] };
    for (const [k, v] of Object.entries(state.looks?.[m] ?? {})) if (SETTINGS[k]?.read(String(v)) != null) all[m][k] = SETTINGS[k].read(String(v));
  }
  return { mode: MODES.includes(state.mode) ? state.mode : "lazy", all };
}
