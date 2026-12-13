# Architecture

```
src/                    React UI
  lib/api.ts            typed calls to the native side; shell/browser differences
  store.ts              app state, autosave, uploads
  design/skin.ts        picture measurements -> colors, lettering, corners
  sound/                synth.ts makes every built-in sound; player.ts plays a theme's mix
  stage/                live wallpaper (WebGL) and sprite playback; no studio knowledge
  layers/               the backdrop: wallpaper adjustments, layers, effects and their camera motion
  eyes/                 Claude's suggestions (fix.ts is pure) and restore points
  skills/               what skills are, how they are chosen, and what is saved (see SKILLS.md)
  power/                when things may move; every animation runs through it
  widgets/              widget kinds, their live data and how they look; used by studio and desktop
  features/             one file per screen
src-tauri/src/          native core; only lib.rs and desktop/ know about Tauri
  api.rs                every operation, as one typed request enum
  ai/                   Provider trait, the ChatGPT provider (codex.rs), the pipeline (theme.rs),
                        Claude (claude.rs) and what it is asked (review.rs)
  desktop/              wallpaper and companion windows; macos.rs holds the system calls, power.rs
                        the rules for resting
  awake.rs              keeps macOS from slowing down work the person started
  store.rs              SQLite
  skillfile.rs          skills as files
  archive.rs            saving and opening theme files
  icons.rs              folder icons: keeping, applying, restoring
  live.rs               weather, music, system load and to-dos for widgets
  media.rs              uploads and previews
  analysis.rs, color.rs palette and light, in OKLab
  sprite/               cutout or poses -> pixelate -> motion -> export, ase
  aseprite.rs           find and launch Aseprite
src-tauri/examples/bridge.rs   development only
```

## Decisions

**Image processing is in Rust, not Python.** Everything so far is small enough that a Python sidecar would only add a second runtime to bundle and sign. If a cutout or generation model needs Python later, it belongs behind a new module next to `sprite/`.

**Video needs no FFmpeg yet.** The webview captures the still frame with the system's decoder. FFmpeg becomes necessary when the app has to encode video.

**Themes are versioned JSON documents.** `ThemeDoc` in `api.ts` has a `schemaVersion` and is stored whole, so it can become the `theme.json` of an exported archive. Add optional fields freely; raise the version only when an old document would be misread.

**The skin never trades readability for fidelity.** Hue comes from the picture and lightness steps are fixed. `skin.test.ts` checks contrast for every mode against awkward palettes. Add a palette there if one ever looks wrong.

**Motion poses the whole sprite.** That guarantees identical proportions and palette across frames. Feet alternate only if the sprite has a gap between them.

**`.aseprite` files are written directly** (`sprite/ase.rs`), so they don't depend on Aseprite. A test opens one with the real program when it is installed. Opening a character always writes a new file, so hand edits are never overwritten.

**Codex runs with every tool switched off.** It is a coding agent and loads the person's own configuration, which may include tools that run programs. References are untrusted input. `ai/codex.rs` disables each configured tool server by name, checks that none is connected before sending anything, uses a read-only thread, and ends the session if a tool call appears. Keep all four when changing it.

**Characters are drawn as one sheet of six poses.** Separate requests drift in proportions and outfit. `sprite/poses.rs` splits the sheet, scales every pose by the standing one, shares one palette, and lines up the heads.

**The desktop windows reuse studio components.** `features/Desktop.tsx` mounts the same `Stage` as the preview. The native side sends it the cursor, since a window behind the icons gets no mouse events. The companion's window ignores the mouse and asks for it only while the cursor is over a solid pixel.

**Widget positions are fractions of the free space.** 0 is flush with the left or top, 1 with the right or bottom, so a layout fits any screen and nothing can land outside it.

**To-dos belong to the person, not the theme.** They are stored once and changed one at a time in `live.rs`, so ticking a task on the desktop can't overwrite edits made in the studio.

**Stored documents are never trusted.** `normalize.ts` turns anything into a complete, valid theme when it loads, in the studio and in the desktop windows. One bad value must not stop the library from opening.

**Layers follow the wallpaper's camera.** `Stage.tsx` exports where the camera looks and how far that slides the picture, and `Backdrop.tsx` moves each layer by that amount times its depth. If the camera changes, change it there so both stay together.

**The canvas is a true-size screen, scaled down.** Theme Editor and Widget Studio share `ScreenCanvas.tsx`, which draws with the same components as the desktop.

**Every folder icon can be undone.** `icons.rs` records a folder before changing it and copies any icon it already had. It never touches bundles or system folders. The nine slots are the same in every theme, so switching themes can re-dress the same folders.

**Hand-drawn frames sit inside a clip.** `drawn` in a clip points to a picture with the frames side by side, and to how long each stays. Rendering uses it instead of the motion, so playback, export, the desktop and theme files need no special cases. Frames of every size are put on one canvas, standing on the same ground line.

**Frame strips are never overwritten.** Each save in the editor adds a new picture and then removes the one before, so Cancel, copies of a character and other themes keep what they point to.

**Coming back from Aseprite compares pixels.** A clip that looks the same stays generated and keeps its sliders. The file's path names a folder on this computer, so exporting a theme removes it.

**Built-in sounds are arithmetic.** `sound/synth.ts` is pure and seeded, so tests measure loudness, clipping and the loop seam. Add a sound there and to `SoundStudio.tsx`.

**Short sound files are decoded whole, long ones streamed.** WebKit leaves about half a second of silence when it repeats a stream. A watchdog restarts streams that stall. Test sound in the packaged app as well as a browser: they differ.

**The widgets window plays the background,** because there is exactly one of it however many screens there are.

**The wallpaper is drawn no finer than its picture.** `Stage.tsx` limits its resolution to slightly more than the image has. On a Retina screen that avoids most of the work.

**Release builds hide paths.** `scripts/release.sh` removes the builder's folder names from the program and fails if any are left.

**Skills only ever add to a prompt.** `ai/guide.rs` appends them after the app's own wording, and `baseline.json` guards that wording. Change a prompt on purpose, then record the baseline again.

**Claude suggests, the app acts.** `ai/review.rs` offers a fixed list of changes. `eyes/fix.ts` turns an accepted one into a plain edit, refuses anything that points at nothing, and passes the result through `normalize.ts`. Claude has no tools, and `ai/claude.rs` ends the run if one appears.

**The finished desktop is photographed by the web view itself** (`picture_of`), so it needs no screen recording permission and can't see other windows. A browser can't do this, so test reviews in the packaged app.

**Aseprite jobs take turns.** Two copies starting at once can block each other for good. Start it only through `aseprite.rs`.

**No helper programs for anything that repeats.** macOS shows a helper such as `osascript` in the Dock under this app's name while it runs, so the music widget made an icon come and go every four seconds. `live.rs` runs AppleScript inside the app, on one thread of its own.

**Folder icons and AppleScript take turns** (`turns.rs`). Both rely on an old part of macOS with one shared state, and overlapping damages icons.

**The desktop rests, and only the desktop.** `desktop/mod.rs` sleeps until macOS reports something: a window's visibility, another app coming or going, a click, a lock, sleep, a screen or the battery. It then compares window positions with the desktop and sends each window a phase: live, paused or released. `desktop/power.rs` holds the rules without any system calls, so they are tested directly. Reading window positions needs no permission, as long as nobody asks for titles.

**macOS's own visibility report isn't enough.** It says nothing when a window covers everything except the menu bar, which is the usual case, and it flickers while windows move. So coverage is also calculated, and nothing rests for less than 0.6 seconds. Only layer 0 counts, because other apps stretch invisible overlays across the screen on higher ones. A check every few seconds catches the rare change that isn't reported.

**Animations go through `loop` and `later`** (`power/power.ts`), never straight to `requestAnimationFrame` or `setTimeout`. They stop, keep to the frame rate, and carry on without a jump. CSS animations need a `data-part`. Anything that skips this keeps running behind windows.

**A released wallpaper is a photograph of its last frame.** The canvas leaves, the photograph stays until the new canvas has drawn. The canvas has no size once it has left the page, so `Stage.tsx` remembers it; without that the photograph is black.

**The studio window is made when it's first needed.** A theme that starts at login then costs about 130 MB less. The app can therefore be without any window, so only an explicit quit ends it.

## Where the next stages attach

- **Another AI service:** implement `Provider` and `Session` in `ai/`, and choose it in `Studio::open`. Keep any key in the OS keychain, never in the UI.
- **Windows:** replace `desktop/unsupported.rs` with a version that parents the wallpaper window to WorkerW and reads the cursor.
- **A new widget:** add its options to `WidgetOptions` in `api.ts`, a default in `widgets/model.ts`, a component in `widgets/content.tsx`, and its settings in `WidgetStudio.tsx`. TypeScript reports whichever is missing.
