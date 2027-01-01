/** The simple way to check a job: ask a fresh chat. We measure ourselves against it. */
const text = { type: "string" };
export const plainShape = {
  type: "object", additionalProperties: false, required: ["items"],
  properties: { items: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "detail"], properties: { title: text, detail: text } } } },
};
export const PLAIN = "Look at this finished job. Did it do everything I asked? Did it skip anything? Did it decide anything for me without asking? Did it ask me something I missed? Give one item for each problem or decision I should know about. An empty list is fine.";

export function askFresh(session, { runner, project, model }) {
  const asked = session.messages.filter((m) => m.who === "user").map((m) => m.text).join("\n\n");
  return runner.run({ prompt: `${PLAIN}\n\nWhat I asked:\n${asked}\n\nWhat the agent told me at the end:\n${session.finalReport}\n\nThe project is in ${project}. You can read it.`, shape: plainShape, cwd: project, project, model });
}
