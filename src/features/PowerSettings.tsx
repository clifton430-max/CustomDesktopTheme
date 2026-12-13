/** When the desktop rests, how fast it moves, and how it saves battery. */
import { useEffect, useState } from "react";
import { Button, Choice, Slider, Toggle } from "../design/ui";
import { desktop, native } from "../lib/api";
import { USUAL, usePower, type Part, type Rest } from "../power/power";
import { setPower } from "../store";
import { Row } from "./Settings";

const NAMES: { part: Part; label: string }[] = [
  { part: "wallpaper", label: "Wallpaper" }, { part: "video", label: "Video and GIFs" }, { part: "effects", label: "Effects and moving layers" },
  { part: "character", label: "Character" }, { part: "widgets", label: "Widgets" }, { part: "sound", label: "Background sound" },
];
const seconds = (v: number) => (v < 1 ? "Right away" : v === 1 ? "1 second" : `${v} seconds`);
const minutes = (v: number) => (!v ? "Never" : v === 1 ? "After 1 minute" : `After ${v} minutes`);

/** One sentence about what the real desktop is doing at this moment. */
export function describe(rest: Rest | null): string {
  const phases = Object.entries(rest?.phases ?? {});
  if (!rest || !phases.length) return "No theme is on your desktop right now.";
  const name = (key: string) => (key === "widgets" ? "widgets" : key === "companion" ? "character" : phases.filter(([k]) => k.startsWith("wallpaper-")).length > 1 ? `wallpaper ${Number(key.split("-")[1]) + 1}` : "wallpaper");
  const list = (phase: string) => phases.filter(([, p]) => p === phase).map(([k]) => name(k)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const say = (names: string[], what: string) => (names.length ? `${names.join(", ")} ${what}` : "");
  const all = phases.every(([, p]) => p === "live") ? "everything is running" : [say(list("live"), "running"), say(list("paused"), "paused"), say(list("released"), "paused with memory freed")].filter(Boolean).join("; ");
  return `Right now: ${all}${rest.saving ? ", saving battery" : ""}.`;
}

export function PowerSettings() {
  const o = usePower((s) => s.settings), desk = usePower((s) => s.desk), [themed, setThemed] = useState(false);
  useEffect(() => {
    if (!native) return;
    const take = (id: string | null) => setThemed(!!id);
    void desktop.state().then((s) => take(s.themeId));
    return desktop.onChange((s) => take(s.themeId));
  }, []);
  const usual = (Object.keys(USUAL) as (keyof typeof USUAL)[]).every((k) => o[k] === USUAL[k]);
  return (
    <>
      <Row title="Rest while covered" body="Stops your desktop theme when other windows are in front of it, when an app is full screen, and while your Mac is locked or asleep. It carries on from the same spot when you can see it again. Making themes and exporting never stop.">
        <div className="w-12"><Toggle label="" name="Rest while covered" checked={o.enabled} onChange={(enabled) => setPower({ enabled })} /></div>
      </Row>
      {o.enabled && (
        <div className="mb-8 rounded-ui bg-panel px-6 py-5">
          <p role="status" className="mb-5 text-muted">{describe(themed ? desk : null)}</p>
          <div className="grid grid-cols-2 gap-x-12 gap-y-7">
            <div>
              <h3 className="mb-2 text-lg">What may rest</h3>
              {NAMES.map(({ part, label }) => <Toggle key={part} label={label} checked={o[part]} onChange={(on) => setPower({ [part]: on })} />)}
            </div>
            <div className="space-y-4">
              <h3 className="text-lg">When</h3>
              <Slider label="Wait first" min={0} max={30} step={1} value={o.delay} show={seconds} onChange={(delay) => setPower({ delay })} />
              <Slider label="Free up memory" min={0} max={60} step={1} value={o.release} show={minutes} onChange={(release) => setPower({ release })} />
              <div><p className="mb-1.5">Counts as covered</p><Choice label="Counts as covered" value={o.cover < 100 ? "most" : "all"} onChange={(v) => setPower({ cover: v === "all" ? 100 : USUAL.cover })} options={[{ value: "most", label: "Nearly all" }, { value: "all", label: "Completely" }]} /></div>
              <Toggle label="A full screen app rests every screen" checked={o.fullscreen} onChange={(fullscreen) => setPower({ fullscreen })} />
            </div>
            <div className="space-y-4">
              <h3 className="text-lg">Frames per second</h3>
              <Slider label="Wallpaper" min={15} max={60} step={5} value={o.fps} onChange={(fps) => setPower({ fps })} />
              <Slider label="Effects" min={10} max={60} step={5} value={o.effectsFps} onChange={(effectsFps) => setPower({ effectsFps })} />
            </div>
            <div className="space-y-4">
              <h3 className="text-lg">Save battery</h3>
              <Choice label="Save battery" value={o.saver} onChange={(saver) => setPower({ saver })} options={[{ value: "never", label: "Never" }, { value: "lowPower", label: "Low Power Mode" }, { value: "battery", label: "On battery" }]} />
              {o.saver !== "never" && <>
                <Slider label="Frames per second then" min={5} max={30} step={5} value={o.saverFps} onChange={(saverFps) => setPower({ saverFps })} />
                <Toggle label="Hold video and effects still" checked={o.saverStill} onChange={(saverStill) => setPower({ saverStill })} />
              </>}
            </div>
          </div>
          {!usual && <Button look="quiet" className="mt-4 -ml-3" onClick={() => setPower(USUAL)}>Back to the usual settings</Button>}
        </div>
      )}
    </>
  );
}
