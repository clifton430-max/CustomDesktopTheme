import { useEffect, useState, type ReactNode } from "react";
import type { Mode } from "../design/skin";
import { checkClaude, setWishes, useEyes } from "../eyes/store";
import { PowerSettings } from "./PowerSettings";
import { CLAUDE_HELP } from "./SecondEyes";
import { checkAccount, connect, useAi } from "../ai";
import { Button, Choice, Toggle } from "../design/ui";
import { api, atLogin, native, pickPath, type AsepriteStatus } from "../lib/api";
import { attempt, setMode, useStudio } from "../store";

export function Settings() {
  const mode = useStudio((s) => s.mode);
  const [ase, setAse] = useState<AsepriteStatus | null>(null);
  const [login, setLogin] = useState(false);
  const { account, checking, waiting } = useAi();
  const { status: claude, checking: looking, wishes } = useEyes();
  useEffect(() => {
    void attempt(api.aseprite).then(setAse);
    if (native) void attempt(atLogin.get).then((on) => setLogin(!!on));
  }, []);
  const resets = account?.resetsAt ? new Date(account.resetsAt * 1000).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" }) : null;
  const chatgpt = !account ? "Checking your connection."
    : account.access === "missing" ? "Wallpapers and characters are made with your own ChatGPT plan. Install the ChatGPT app from chatgpt.com/download, sign in there, then check again."
    : account.access === "signedOut" ? "Connect your own ChatGPT plan to make wallpapers and characters. This signs in Codex on this computer, the part of ChatGPT that other apps can use."
    : `Connected with your ${account.plan ? account.plan[0].toUpperCase() + account.plan.slice(1) : "ChatGPT"} plan.${account.usedPercent !== null ? ` ${Math.round(account.usedPercent)}% of the current limit is used${resets ? `, and it resets ${resets}` : ""}.` : ""} Pictures are sent only when you choose Create or Find eyes.`;

  const choose = () => attempt(async () => {
    const path = await pickPath("Choose the Aseprite program", false);
    if (path) setAse(await api.setAsepritePath(path));
  });

  return (
    <div className="h-full overflow-y-auto px-10 py-8">
      <h1 className="mb-8 text-5xl">Settings</h1>
      <div className="max-w-3xl">
        <Row title="Light or dark" body="The studio normally goes light or dark with the theme's picture.">
          <div className="w-80"><Choice<Mode> label="Light or dark" value={mode} onChange={setMode} options={[{ value: "picture", label: "Match picture" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} /></div>
        </Row>
        <PowerSettings />
        <Row title="Aseprite" body={!ase ? "Looking for Aseprite…" : ase.found
          ? `${ase.found.version} is ready. Found at ${ase.found.path}`
          : ase.configured ? `The program at ${ase.configured} no longer works. Choose it again, or let the studio search.`
            : "Aseprite wasn't found. Install it from aseprite.org or Steam, or choose the program yourself. Exporting sprite sheets, GIFs and .aseprite files works without it."}>
          <div className="flex gap-2">
            {ase?.configured && <Button look="quiet" onClick={() => attempt(async () => setAse(await api.setAsepritePath(null)))}>Find automatically</Button>}
            <Button onClick={choose}>Choose program</Button>
          </div>
        </Row>
        <Row title="ChatGPT" body={chatgpt}>
          <div className="flex gap-2">
            <Button look="quiet" disabled={checking} onClick={() => void checkAccount()}>{checking ? "Checking" : "Check again"}</Button>
            {account?.access === "signedOut" && <Button look="primary" disabled={waiting} onClick={() => void connect()}>{waiting ? "Waiting for browser" : "Connect"}</Button>}
          </div>
        </Row>
        <Row title="Claude" body={!claude ? "Checking for Claude Code." : claude.access === "ready" ? `Connected through Claude Code with your ${claude.plan ? claude.plan[0].toUpperCase() + claude.plan.slice(1) : "Claude"} plan. Claude looks at finished desktops and compares them with your own words. It only suggests changes; you accept them.` : CLAUDE_HELP[claude.access]}>
          {claude?.access === "ready" ? (
            <div className="w-72"><Toggle label="Look after each generation" checked={wishes.auto} onChange={(auto) => setWishes({ auto })} /><Toggle label="Study saved skills" checked={wishes.studies} onChange={(studies) => setWishes({ studies })} /></div>
          ) : <Button disabled={looking} onClick={() => void checkClaude()}>{looking ? "Checking" : "Check again"}</Button>}
        </Row>
        {native ? (
          <Row title="Open at login" body="Puts your theme back on the desktop when you start your computer, without opening the studio.">
            <div className="w-12"><Toggle label="" name="Open at login" checked={login} onChange={(on) => void attempt(async () => { await atLogin.set(on); setLogin(await atLogin.get()); })} /></div>
          </Row>
        ) : null}
      </div>
    </div>
  );
}

export function Row({ title, body, children }: { title: string; body: string; children?: ReactNode }) {
  return (
    <section className="flex items-center justify-between gap-10 border-t border-line/60 py-6">
      <div className="min-w-0"><h2 className="text-2xl">{title}</h2><p className="mt-1.5 max-w-md text-muted [overflow-wrap:anywhere] select-text">{body}</p></div>
      {children && <div className="shrink-0">{children}</div>}
    </section>
  );
}
