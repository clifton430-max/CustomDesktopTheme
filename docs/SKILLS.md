# Skills, memory and records

**A skill** says how to make something well: rules, things to avoid, example pictures and saved settings.
**A memory** is one general like or dislike.
**A record** is everything known about one generation.

These are instructions for the picture generator inside this app. They are not Claude Code skills, which instruct a coding assistant. A skill can be *saved as* a Claude Code `SKILL.md` folder, for use there; the app never reads that folder back.

## Who does the studying

The original request named Claude. The app has no Claude connection: it works through the person's ChatGPT plan, so ChatGPT studies results, improves wording and suggests memories. It all goes through the `Provider` trait in `src-tauri/src/ai/`, so another service can take over without changing skills.

## Facts and readings

| Sign | Meaning | Comes from |
| --- | --- | --- |
| File | Recorded by the app | Prompts, model, sprite settings, changes made by hand |
| Eye | Read from the pictures | ChatGPT's view of why a result works |
| Pencil | Written by you | Your words and ticks |

The app never asks the model for settings, and tells it not to state any. What the provider doesn't report, such as the image model's name or a seed, is shown as not reported.

## How skills are chosen

`src/skills/select.ts` is pure and tested. The list on screen before a generation is the list that is sent.

1. Switched-off skills are dropped, always, even if locked or in an active collection.
2. A skill must advise the kind of work being made.
3. Skills that contradict the brief are left out, unless locked. The prompt also says the brief wins.
4. *Any subject* skills apply. *Matching looks* skills need a word in common with the brief or theme, a lock, or an active collection.
5. Skills that disagree with a more important one are left out.
6. At most four skills, eight memories and two example pictures go to one kind of work.

With nothing chosen, prompts are identical to version 1.0.0. `src-tauri/src/ai/baseline.json` holds those, and a test compares them.

## The 1.0 baseline

On first start the app writes the skill **Studio baseline 1.0** and one saved record per existing generated theme.

**Directly supported by the code**, so listed as facts in the skill: studying references before drawing; separate requests for wallpaper, character, layers and icons; the brief winning over references; large clear irises right of center; a quiet left third; one sheet of six poses; transparent backgrounds for layers and icons; nine icons sharing one folder; 96 px sprites with up to 32 colors; eyes located in the finished wallpaper.

**Inferred, so not in the skill as facts:** that the results feel gothic or cozy, that line weight or light is what makes them appealing, and that the six-pose sheet is why characters look consistent. Studying a result produces readings like these, marked with the eye.

**Unknown:** the exact prompts behind themes made before 1.1. The app didn't keep them. Their records say so, and *Make again* starts over from the same brief and pictures.

## Records

The last 40 are kept. Saved ones stay, hold on to their pictures, and include the theme and character setup at that moment. *Make again* sends the recorded requests word for word. *Make similar* adds one sentence asking for a variation. Neither can promise the same picture.

## Aseprite scripts

A skill can hold a Lua script. It runs only when the person presses Run, and only if its SHA-256 matches the text they approved. The check is in Rust (`aseprite.rs`), not only in the interface. Imported scripts are never approved. Scripts run on a copy, and can still do anything else the person can, which the app says before asking.

## Files

`.cdskill` is a zip: `skills.json`, readable Markdown, and the pictures. Anything shaped like an API key is replaced with `[removed]` whenever a skill, record or Markdown file is saved. Imported skills arrive switched off.

## Storage

Tables `skills`, `collections`, `memories`, `snapshots` and `feedback` share the layout of `themes`. `skill_versions` keeps every saved state. `skill_usage` counts use separately, so using a skill doesn't look like changing it. How a theme uses skills is in the theme (`skills` in `ThemeDoc`) and is left out when the theme is shared.
