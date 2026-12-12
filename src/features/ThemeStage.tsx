import type { Theme } from "../lib/api";
import { Backdrop } from "../layers/Backdrop";
import { Companion } from "../stage/SpritePlayer";
import { assetById, useStudio } from "../store";
import { useThemeSkin } from "../widgets/WidgetView";

/** A theme running as it would on the desktop: live picture, its layers, and the companion. */
export function ThemeStage({ theme, companion = true }: { theme: Theme; companion?: boolean }) {
  const assets = useStudio((s) => s.assets);
  const skin = useThemeSkin(theme, assetById({ assets }, theme.doc.paletteId));
  const c = theme.doc.companion;
  const character = useStudio((s) => s.characters.find((x) => x.id === c?.characterId));
  return (
    <div className="relative size-full overflow-hidden">
      <Backdrop theme={theme} assets={assets} skin={skin} />
      {companion && c && !c.hidden && character && <Companion character={character} clip={c.clip} side={c.side} scale={c.scale} />}
    </div>
  );
}
