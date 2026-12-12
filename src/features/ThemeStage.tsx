import { fileUrl, type Theme } from "../lib/api";
import { Companion } from "../stage/SpritePlayer";
import { Stage } from "../stage/Stage";
import { assetById, useStudio } from "../store";

/** A theme running as it would on the desktop: live picture plus companion. */
export function ThemeStage({ theme, companion = true }: { theme: Theme; companion?: boolean }) {
  const wallpaper = useStudio((s) => assetById(s, theme.doc.wallpaperId));
  const c = theme.doc.companion;
  const character = useStudio((s) => s.characters.find((x) => x.id === c?.characterId));
  if (!wallpaper) return null;
  return (
    <div className="relative size-full overflow-hidden">
      <Stage src={fileUrl(wallpaper.file)} video={wallpaper.kind === "video"} scene={theme.doc.scene} />
      {companion && c && character && <Companion character={character} clip={c.clip} side={c.side} scale={c.scale} />}
    </div>
  );
}
