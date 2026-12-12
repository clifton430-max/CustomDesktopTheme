/** The instant icon set: a folder in the theme's colours with one emblem each. Drawn here, sent nowhere. */
import { ArrowFatLineDown, FileText, FolderSimpleStar, GameController, Heart, ImageSquare, MusicNotes, PlayCircle, Wrench, type Icon } from "@phosphor-icons/react";
import { renderToStaticMarkup } from "react-dom/server";
import { toHex, toLch, type Skin } from "../design/skin";
import type { Slot } from "../lib/api";

export const SLOT_NAMES: Record<Slot, string> = {
  folder: "Folder", documents: "Documents", pictures: "Pictures", music: "Music", videos: "Videos", downloads: "Downloads", projects: "Projects", games: "Games", favorites: "Favorites",
};
const EMBLEMS: Record<Slot, Icon | null> = {
  folder: null, documents: FileText, pictures: ImageSquare, music: MusicNotes, videos: PlayCircle, downloads: ArrowFatLineDown, projects: Wrench, games: GameController, favorites: Heart,
};
export const IconSign = FolderSimpleStar;

function folder(skin: Skin, slot: Slot): string {
  const [l, c, h] = toLch(skin.colors.accent);
  const shade = (by: number, chroma = c) => toHex([Math.min(0.95, Math.max(0.12, l + by)), chroma, h]);
  const r = 14 + skin.radius * 2.2; // the theme's own corners
  const Emblem = EMBLEMS[slot];
  const emblem = Emblem && renderToStaticMarkup(<Emblem x={166} y={206} size={180} weight="fill" color={shade(-0.46, c * 0.6)} />);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
    <defs><linearGradient id="f" x2="0" y2="1"><stop stop-color="${shade(0.1)}"/><stop offset="1" stop-color="${shade(-0.06)}"/></linearGradient></defs>
    <path d="M${36 + r} 84H190q16 0 27 12l24 26H${476 - r}a${r} ${r} 0 0 1 ${r} ${r}V300H36V${84 + r}a${r} ${r} 0 0 1 ${r} ${-r}Z" fill="${shade(-0.2)}"/>
    <rect x="62" y="146" width="388" height="90" rx="${Math.min(r, 20)}" fill="${shade(0.24, c * 0.25)}"/>
    <rect x="36" y="166" width="440" height="268" rx="${r}" fill="url(#f)"/>
    <path d="M${36 + r} 168H${476 - r}" stroke="${shade(0.2, c * 0.6)}" stroke-width="4" stroke-linecap="round"/>
    ${emblem ?? ""}
  </svg>`;
}

/** PNG data for one icon, without the "data:" prefix. */
export async function drawIcon(skin: Skin, slot: Slot): Promise<string> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(folder(skin, slot))}`;
  await img.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: 512, height: 512 });
  canvas.getContext("2d")!.drawImage(img, 0, 0, 512, 512);
  return canvas.toDataURL("image/png").split(",")[1];
}
