# Theme files

A `.cdtheme` file is a zip holding one theme and everything it needs.

```
theme.json                      the theme, its characters, and a list of its pictures
assets/<id>/original.<ext>      each picture, GIF, video or sound
assets/<id>/still.png           the still frame of a video
sprites/<id>/sheet.png, .json   finished sprite sheets, for use in other programs
```

`theme.json`:

| Field | Meaning |
| --- | --- |
| `format` | `1`. A studio refuses a higher number and asks the person to update. |
| `theme` | `id`, `name`, and `doc`, which is `ThemeDoc` in `src/lib/api.ts`: wallpaper, colors, lettering, eyes, layers, widgets, companion and layout |
| `characters` | The same three fields, with `CharacterDoc` |
| `assets` | `id`, `name`, `kind` (`image`, `gif`, `video`, `audio`) and `ext` |

The `sprites` folder is a convenience. Importing ignores it and renders again from the source picture.

Fonts aren't included, because every studio ships the same ones. The app's own background sounds aren't either; only sound files the person added are.

## Changing the format

Add optional fields freely. Give each a default in `src/lib/normalize.ts`, which completes every theme as it loads, so older files keep working. Raise `format` only when an older studio would misread the file.

## Privacy

Exporting removes the weather widget's place, and the camera, time and location details inside JPEG photos. To-dos are never included. Everything else goes as it is: notes, countdowns, speech, the brief, picture names, and any details stored inside PNG, WebP or video files.

## Importing from strangers

`src-tauri/src/archive.rs` reads only files named in the manifest, accepts only ids and extensions the studio would write itself, limits sizes, decodes every picture again, gives everything new ids, and removes what it added if anything fails. `normalize.ts` then drops or repairs every value that isn't valid.
