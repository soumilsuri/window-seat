/** Everything from a chat goes through here. Nothing in a chat may ever run on the page. */
export const esc = (t) => String(t ?? "").replace(/[&<>"'`]/g, (c) => `&#${c.charCodeAt(0)};`);
