# CustomDesktopTheme

A desktop studio that turns a picture, GIF or video into a theme. The studio itself takes on the colors, lettering and light of whatever you give it.

## Make your first theme

**1.** Choose a picture or drop it onto the dashboard. The studio picks colors and lettering from the image.

![Dashboard showing the Alpine Dusk landscape and its color palette](docs/screenshots/dashboard.png)

**2.** Open **Theme Editor** to add text, shapes or effects on the left. Choose an accent color and adjust the lettering on the right.

![Theme Editor with layer tools on the left and theme colors on the right](docs/screenshots/editor.png)

## Run it

Needs Node 22+, Rust 1.94+ and the [Tauri system requirements](https://tauri.app/start/prerequisites/) for your OS.

```sh
npm install
npm run app          # development
npm run app:build    # tests, then builds the installable app
npm test             # UI and native tests
```

The finished disk image is in `src-tauri/target/release/bundle/dmg`. Open it and drag the app into Applications. It needs macOS 13.3 or later and a Mac with Apple silicon.

The app isn't signed with an Apple developer certificate. On the Mac that built it, it just opens. Anyone else has to allow it once in System Settings, under Privacy & Security. Build files can grow to many gigabytes; `cargo clean --manifest-path src-tauri/Cargo.toml` removes them.

Aseprite is optional. The studio finds standard and Steam installs by itself; any other location can be set in Settings. Without it, sprite sheets, GIFs and `.aseprite` files still export.

To work on the UI in an ordinary browser, run `npm run bridge` and `npm run dev`, then open http://localhost:1420. The bridge serves the real native code on localhost and is not part of the shipped app.

## Making pictures with ChatGPT

Wallpapers and characters are made with the person's own ChatGPT plan. There are no API keys.

1. Install the [ChatGPT app](https://chatgpt.com/download) and sign in.
2. In Theme Creator, write a brief and choose **Create with ChatGPT**. If it offers **Connect ChatGPT**, do that first.

The studio talks to Codex, the part of the ChatGPT app that other programs can use. It never sees the sign-in itself. References and the brief are sent to OpenAI only when you choose **Create** or **Find eyes**.

**Before selling or hosting this app:** OpenAI allows this connection for local and open-source apps and [not for commercial or hosted ones](https://learn.chatgpt.com/docs/app-server#auth-endpoints). Their commercial route, Sign in with ChatGPT, [doesn't support image generation](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) as of December 2026. A commercial version needs another `Provider`, such as an image API with its own key.

## Claude as second eyes

ChatGPT draws; Claude checks. After a generation, Claude gets a picture of the finished desktop, your own words exactly as you typed them, and your reference pictures. It says how well they match and suggests fixes: moving, hiding or restyling things, going back to an earlier version, or a new instruction for ChatGPT. Nothing changes until you accept it.

It runs the [Claude Code](https://claude.com/claude-code) program already on your Mac, signed in with your own Pro or Max plan, with every tool switched off. The app never sees that sign-in. Looks count toward your plan. The picture includes your widgets, so notes and to-dos in them are sent to Anthropic too.

**Before giving this app to others:** people may use Claude Code with their own plan, but Anthropic [doesn't allow apps](https://code.claude.com/docs/en/legal-and-compliance) to offer Claude sign-in or to use plans on behalf of their users. A shared version needs an API key in `src-tauri/src/ai/claude.rs` instead.

## Going back

A theme is kept before new pictures arrive and before every fix. **Earlier versions**, beside Claude's view, brings any of the last 30 back, and going back can itself be undone.

## Skills and memory

Beside every result are like, dislike and a bookmark. The bookmark saves it as a skill in one click; Claude (or ChatGPT) then studies why it works, and leaves out what belongs only to that character. Skills are picked automatically when they fit, shown before you generate, and can be switched off, locked to a theme, grouped, tested side by side, and shared. **Skills & Memory** also holds your general preferences and a record of how each result was made. Details: [docs/SKILLS.md](docs/SKILLS.md).

## Editing frames

In Character Studio, **Edit frames** opens the current animation. Keys: B pencil, E eraser, G fill, I pick a color (or hold Option), V move, `[` and `]` brush size, `,` and `.` previous and next frame.

**Open in Aseprite** makes a copy for Aseprite. Save it there, come back, and **Use changes from Aseprite** appears. Only the animations you changed are replaced. **Open animation** reads `.aseprite` files (Aseprite needed), sprite sheets with their `.json`, and GIFs. Animations are matched by name.

## On the desktop (Mac)

**Put on desktop** in Theme Creator places the live wallpaper behind your icons on every screen and the character on the main one. Choose in Theme Creator whether it is always visible or walks behind your windows. Drag the character to move it, click it for a reaction, and leave the mouse still for a minute and it naps. Everything around the character stays clickable.

Widgets sit just above the icons, on the main screen. Buttons and checkboxes work there; everywhere else clicks reach the icons underneath. The music widget asks once for permission to control Music or Spotify. Weather comes from [Open-Meteo](https://open-meteo.com), which is free for non-commercial use and receives only the place you pick.

**Icons** puts themed icons on folders you choose. A folder's earlier icon is kept and comes back with **Restore all folders**; do that before deleting the app. Apps and system folders are left alone, because changing them can break them.

**Sounds** gives each theme a background mix: rain, fireplace, wind, waves, night, a music box, and your own files. They are made by the app, so there are no recordings to license. Your character can make a noise when clicked and babble when it speaks. Sounds play only while the theme is on the desktop, stop when the display sleeps, and can be muted from the menu bar.

Closing the studio leaves the theme running; the eyes in the menu bar bring the studio back or take the theme off. The Mac's own wallpaper setting is never changed, so quitting restores it. **Open at login** is in Settings.

## Performance and battery

The desktop stops when nobody can see it: while other windows cover it, behind a full screen app, and while the Mac is locked or asleep. Drawing, video, effects, widgets and the character really stop, so the app uses next to no processor time. After five minutes of that it also gives back pictures and graphics memory. When the desktop shows again, everything carries on from where it was.

Each screen is judged separately, and so are the widgets and a character that stands behind windows. A character that is always visible keeps going until the screen is off or an app is full screen.

**Settings** has a switch for each part, the waiting time, when to free memory, how much must be covered, frame rates, and what to do on battery or in Low Power Mode. Background sound keeps playing unless you let it rest too. If you switch a part off there, macOS itself may still stop it behind windows that cover the screen completely.

Making themes, exporting and everything else you start never pause, and macOS is asked not to slow them down.

## Status

| Area | Works | Remaining |
| --- | --- | --- |
| Foundation | App shell, picture-driven design system, light/dark, SQLite storage, autosave, uploads by picker or drop | |
| Dashboard | Live theme preview, recent themes, characters, uploads | |
| Theme Creator | References, brief, ChatGPT wallpaper and character, automatic eye finding, progress and stop, earlier wallpapers kept, accent, lettering, corners, camera, companion preview | More than one variation at a time |
| Character Studio | Six drawn poses from ChatGPT, or outline and background removal from any picture; 8 motions, playback, frame editor (pencil, eraser, fill, move, timing, undo), PNG/JSON/GIF/`.aseprite` export, edit in Aseprite and bring the changes back, open sprite sheets and GIFs | Selecting and copying part of a frame |
| Library | Search, rename, duplicate, delete, collections, preview, save a theme as one file and open it elsewhere ([format](docs/THEME_FORMAT.md)) | |
| Second eyes | Claude compares the finished desktop with your own words and suggests fixes to accept; restore points | Checking the real desktop after it is in place |
| Skills & Memory | Save any result as a skill, study by Claude or ChatGPT, automatic choice with reasons, collections, versions, side-by-side tests, memories with three learning modes, records with make again and make similar, import and export | Advice for widgets and layouts, which aren't generated; those skills carry settings instead |
| Icons | Nine folder icons per theme, illustrated by ChatGPT or drawn instantly in the theme's colors; put on real folders, updated when the theme changes, fully restorable | Single icons from your own pictures, app icons |
| Sounds | Six built-in background sounds to mix, your own files, character noises and babble, mute | |
| Desktop on Mac | Live wallpaper on all screens and spaces, widgets, roaming and talking character, rest while covered, battery saving, restore on launch, menu bar item, open at login | Per-screen themes and widgets |
| Theme Editor | Picture, text, shape and effect layers with depth; drag, resize, turn, reorder, hide, lock; wallpaper adjustments; layers drawn by ChatGPT; undo and redo | Grouping, selecting several layers |
| Widget Studio | Clock, calendar, weather, music, to-do, countdown, system, speech, note; drag to arrange, undo and redo, full styling, lines written by ChatGPT | Album art, picture widget |

macOS has no supported way for an app to change the system cursor, so cursor themes aren't planned for the Mac.

Very low quality sound files (8 kHz, like old voice recordings) longer than two minutes are silent on the Mac, because of its web engine.

GIF wallpapers show their first frame; GIFs added as layers move. Falling petals and other effects keep the processor working while they show, around 15 to 20% of one core, and nothing while covered. Moving the mouse turns the wallpaper, which costs up to about a third of a core while it moves and almost nothing when it stops. Video playback depends on the formats the operating system supports.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how it fits together.
