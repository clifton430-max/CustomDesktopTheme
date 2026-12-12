import { PencilSimple, Plus, PersonSimpleRun, Trash } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { pickAndReceive } from "../App";
import { Button, Confirm, IconButton } from "../design/ui";
import { fileUrl, type Asset, type Recipe } from "../lib/api";
import { activate, activeTheme, assetById, attempt, createCharacter, createTheme, deleteAsset, go, openCharacter, useStudio } from "../store";
import { useSprite } from "../stage/SpritePlayer";
import { ResultBar } from "./skills/ResultBar";
import { ThemeStage } from "./ThemeStage";
import { WatchingEyes } from "./WatchingEyes";

export function Home() {
  const { themes, characters, assets } = useStudio();
  const theme = useStudio(activeTheme);
  const [doomed, setDoomed] = useState<Asset | null>(null);
  const palette = assetById({ assets }, theme?.doc.paletteId)?.analysis?.swatches ?? [];
  const uploads = assets.filter((a) => !/ (icon|frames)\.png$/.test(a.name)); // made here, not uploaded
  const recent = [...themes].sort((a, b) => b.updated - a.updated).slice(0, 12);

  return (
    <div className="relative h-full overflow-hidden">
      {theme && <div className="absolute inset-0"><ThemeStage key={theme.id} theme={theme} companion={false} /></div>}
      <div className="absolute inset-0 overflow-y-auto">
        <section className={`flex min-h-[88%] flex-col justify-end px-10 pt-24 pb-8 ${theme ? "bg-[linear-gradient(to_top,var(--ground),transparent_26%),radial-gradient(48%_42%_at_0%_100%,var(--ground),transparent)]" : ""}`}>
          {theme ? (
            <div className="flex items-end justify-between gap-8">
              <div className="min-w-0">
                <h1 className="truncate pb-1 text-7xl">{theme.name}</h1>
                <div className="mt-4 flex h-3 w-80 max-w-full overflow-hidden rounded-ui" role="img" aria-label="Colors in this theme">
                  {palette.map((s) => <span key={s.hex} style={{ background: s.hex, flexGrow: Math.max(s.share, 0.05) }} />)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <ResultBar className="rounded-ui bg-ground/80" result={{ kind: "theme", theme, character: characters.find((c) => c.id === theme.doc.companion?.characterId) }} />
                <Button icon={<PencilSimple size={18} />} onClick={() => go("creator")}>Edit theme</Button>
                <Button look="primary" icon={<Plus size={18} weight="bold" />} onClick={pickAndReceive}>New theme</Button>
              </div>
            </div>
          ) : (
            <div className="my-auto flex items-center justify-between gap-12">
              <div className="max-w-xl">
              <h1 className="text-6xl">Start with a picture you love</h1>
              <p className="mt-5 mb-7 max-w-lg text-lg text-muted">
                Drop a drawing, photo, GIF or video anywhere in this window. Its colors and mood become your desktop theme, and this studio changes to match.
              </p>
              <Button look="primary" className="h-11 px-5 text-base" icon={<Plus size={18} weight="bold" />} onClick={pickAndReceive}>Choose a picture</Button>
              </div>
              <WatchingEyes />
            </div>
          )}
        </section>

        {(themes.length > 0 || assets.length > 0) && (
          <div className="space-y-9 bg-ground px-10 pt-3 pb-12">
            {themes.length > 0 && (
              <Shelf title="Recent themes" action={themes.length > 4 && <Button look="quiet" onClick={() => go("library")}>All themes</Button>}>
                {recent.map((t) => (
                  <Thumb key={t.id} label={t.name} asset={assetById({ assets }, t.doc.wallpaperId)} wide
                    selected={t.id === theme?.id} onClick={() => activate(t.id)} onDoubleClick={() => go("creator")} />
                ))}
              </Shelf>
            )}
            <Shelf title="Characters" action={<Button look="quiet" onClick={() => go("character")}>Character Studio</Button>}>
              {characters.length ? characters.slice(0, 12).map((c) => (
                <button key={c.id} onClick={() => openCharacter(c.id)} className="group w-32 shrink-0 text-left">
                  <span className="grid h-32 place-items-end justify-center overflow-hidden rounded-ui bg-panel p-3 transition-colors group-hover:bg-raised">
                    <StillSprite assetId={c.doc.assetId} recipe={c.doc.recipe} />
                  </span>
                  <span className="mt-2 block truncate">{c.name}</span>
                </button>
              )) : <p className="text-muted">No characters yet. Turn any upload into a pixel companion with the runner button below it.</p>}
            </Shelf>
            {uploads.length > 0 && (
              <Shelf title="Recent uploads">
                {uploads.slice(0, 20).map((a) => (
                  <div key={a.id} className="group relative">
                    <Thumb label={a.name} asset={a} onClick={() => void createTheme([a])} title="Make a theme from this" />
                    <span className="absolute top-1.5 right-1.5 flex gap-0.5 rounded-ui bg-panel opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                      <IconButton label="Make a character from this" onClick={() => void createCharacter(a)}><PersonSimpleRun size={17} /></IconButton>
                      <IconButton label="Delete upload" onClick={() => setDoomed(a)}><Trash size={17} /></IconButton>
                    </span>
                  </div>
                ))}
              </Shelf>
            )}
          </div>
        )}
      </div>
      {doomed && (
        <Confirm title="Delete this upload?" body={`${doomed.name} will be removed from the studio. Your original file stays where it is.`} action="Delete upload"
          onConfirm={() => void attempt(() => deleteAsset(doomed.id))} onClose={() => setDoomed(null)} />
      )}
    </div>
  );
}

function StillSprite({ assetId, recipe }: { assetId: string; recipe: Recipe }) {
  const { sprite } = useSprite(assetId, recipe, 0);
  return sprite && <img src={sprite.still} alt="" className="h-26 max-w-full object-contain object-bottom" style={{ imageRendering: "pixelated" }} />;
}

function Shelf({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-3 flex h-9 items-center justify-between"><h2 className="text-2xl">{title}</h2>{action}</div>
      <div className="-mx-1 flex gap-4 overflow-x-auto px-1 pt-1 pb-2">{children}</div>
    </section>
  );
}

export function Thumb({ label, asset, wide, selected, ...rest }: {
  label: string; asset: Asset | null; wide?: boolean; selected?: boolean; title?: string; onClick: () => void; onDoubleClick?: () => void;
}) {
  return (
    <button {...rest} aria-pressed={selected} className={`group/thumb block shrink-0 text-left ${wide ? "w-60" : "w-40"}`}>
      <span className={`block overflow-hidden rounded-ui bg-raised ${wide ? "h-34" : "h-24"} ${selected ? "outline-2 outline-offset-2 outline-accent" : ""}`}>
        {asset?.thumb && <img src={fileUrl(asset.thumb)} alt="" loading="lazy" className="size-full object-cover transition-transform duration-500 group-hover/thumb:scale-105" />}
      </span>
      <span className={`mt-2 block truncate ${wide ? "" : "text-muted"}`}>{label}</span>
    </button>
  );
}
