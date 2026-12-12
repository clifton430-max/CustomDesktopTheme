/** Skills as text people and other tools can read. */
import type { Reference, Rule, SkillDoc } from "./model";
import { blankSkill } from "./model";

export function slugOf(name: string): string {
  const s = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60).replace(/-+$/, "");
  return s || "skill";
}
const line = (t: string) => t.replace(/\s+/g, " ").trim();
const list = (rules: Rule[]) => rules.map((r) => `- ${line(r.text)}`).join("\n");
const quoted = (t: string) => JSON.stringify(line(t));

export const fileOf = (r: Reference, i: number) => `${i + 1}-${slugOf(r.label || "reference")}.png`;

function settings(d: SkillDoc): string[] {
  const r = d.parts.recipe;
  return [
    ...(r ? [`Sprite height: ${r.height} px`, `Colors: ${r.colors}`, `Dark outline: ${r.outline ? "yes" : "no"}`, `Dithering: ${r.dither ? "yes" : "no"}`,
      ...r.clips.map((c) => `Animation "${line(c.name)}": ${c.motion}, ${c.frames} frames at ${c.fps} frames a second`)] : []),
    ...(d.parts.palette?.length ? [`Palette: ${d.parts.palette.join(", ")}`] : []),
  ];
}

function body(name: string, d: SkillDoc, pictures: string[]): string {
  const parts = [`# ${line(name)}`, line(d.description)];
  if (d.rules.length) parts.push(`## Do\n\n${list(d.rules)}`);
  if (d.avoid.length) parts.push(`## Avoid\n\n${list(d.avoid)}`);
  const s = settings(d);
  if (s.length) parts.push(`## Settings that worked\n\n${s.map((x) => `- ${x}`).join("\n")}`);
  if (pictures.length) parts.push(`## Reference pictures\n\nLook at these before starting.\n\n${d.references.map((r, i) => `- \`${pictures[i]}\`: ${r.likeness ? "shows a subject to keep recognizable. Match its" : "a style example. Take only its"} ${line(r.qualities) || "overall style"}${r.likeness ? "" : ". Don't copy its subject"}.`).join("\n")}`);
  return parts.filter(Boolean).join("\n\n") + "\n";
}

/** For people, and for opening in another copy of the studio. */
export const toMarkdown = (name: string, d: SkillDoc) => `---\nname: ${quoted(name)}\ndescription: ${quoted(d.description)}\ncategory: ${quoted(d.category)}\ntags: ${quoted(d.tags.join(", "))}\n---\n\n${body(name, d, [])}`;

/**
 * Claude Code's format: the name matches the folder, and the description says when to use it.
 * These are art instructions for an assistant to follow, not code for this app.
 */
export function toClaudeSkill(name: string, d: SkillDoc): { slug: string; text: string; references: { assetId: string; name: string }[] } {
  const slug = slugOf(name), references = d.references.map((r, i) => ({ assetId: r.assetId, name: fileOf(r, i) }));
  const when = `${line(d.description) || `Art direction: ${line(name)}.`} Use when creating or prompting for ${d.category.toLowerCase()}${d.tags.length ? ` with a ${d.tags.slice(0, 4).join(", ")} look` : ""}.`.slice(0, 1000);
  return { slug, references, text: `---\nname: ${slug}\ndescription: ${quoted(when)}\n---\n\n${body(name, d, references.map((r) => `references/${r.name}`))}` };
}

/** Reads our own Markdown back, and gets what it can from anyone else's. */
export function fromMarkdown(text: string, fallback: string): { name: string; doc: SkillDoc } {
  const doc = blankSkill(), head = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text), rest = head ? text.slice(head[0].length) : text;
  const field = (k: string) => {
    const v = new RegExp(`^${k}:\\s*(.+)$`, "m").exec(head?.[1] ?? "")?.[1]?.trim() ?? "";
    if (v.startsWith('"')) { try { return String(JSON.parse(v)); } catch { /* not quoted the way we do it */ } }
    return v.replace(/^['"]|['"]$/g, "");
  };
  let section: "rules" | "avoid" | null = "rules", title = "";
  for (const raw of rest.split("\n")) {
    const h = /^(#{1,6})\s+(.+)$/.exec(raw), b = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/.exec(raw);
    if (h) {
      if (h[1] === "#") title ||= h[2].trim();
      section = /avoid|don.?t|never/i.test(h[2]) ? "avoid" : /setting|reference|picture|example/i.test(h[2]) ? null : "rules";
    } else if (b && section) doc[section].push({ text: b[1].trim().slice(0, 300), basis: "you" });
  }
  doc.description = field("description").slice(0, 400);
  doc.category = field("category") || doc.category;
  doc.tags = field("tags").split(",").map((t) => t.trim()).filter(Boolean);
  return { name: title || field("name") || fallback, doc };
}
