import { describe, expect, it } from "vitest";
import { fromMarkdown, slugOf, toClaudeSkill, toMarkdown } from "./markdown";
import { blankSkill, type SkillDoc } from "./model";

const doc: SkillDoc = {
  ...blankSkill(), description: 'Use for "small" sprites: crisp ones.', category: "Pixel Art", tags: ["pixel", "crisp"], rules: [{ text: "Clean  pixel\nedges", basis: "reading" }], avoid: [{ text: "Blur", basis: "you" }],
  references: [{ assetId: "x", qualities: "outline", likeness: false, label: "../Girl One" }], parts: { palette: ["#112233"] },
};

describe("skills as text", () => {
  it("come back from our own Markdown", () => {
    const back = fromMarkdown(toMarkdown("Crisp Pixels", doc), "file");
    expect(back.name).toBe("Crisp Pixels");
    expect([back.doc.description, back.doc.category, back.doc.tags]).toEqual([doc.description, "Pixel Art", ["pixel", "crisp"]]);
    expect([back.doc.rules, back.doc.avoid].map((r) => r.map((x) => x.text))).toEqual([["Clean pixel edges"], ["Blur"]]);
  });
  it("follow Claude Code's rules for names and files", () => {
    const c = toClaudeSkill("Crisp Pixels & más!", doc);
    expect(c.slug).toBe("crisp-pixels-mas");
    expect(c.text).toMatch(/^---\nname: crisp-pixels-mas\ndescription: "Use for \\"small\\" sprites/);
    expect(c.references).toEqual([{ assetId: "x", name: "1-girl-one.png" }]);
    expect(c.text).toContain("`references/1-girl-one.png`: a style example. Take only its outline. Don't copy its subject.");
    expect(/^description: (.*)$/m.exec(c.text)![1].length).toBeLessThan(1024);
    expect([slugOf("日本"), slugOf("a".repeat(90)).length]).toEqual(["skill", 60]);
  });
  it("read someone else's file", () => {
    const f = fromMarkdown("# Ink look\n\nSome text\n\n## Steps\n1. Thick lines\n* Two tones\n## Never\n- Gradients\n## References\n- a.png", "ink");
    expect([f.name, f.doc.rules.length, f.doc.avoid[0].text]).toEqual(["Ink look", 2, "Gradients"]);
  });
});
