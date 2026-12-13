/** Claude's opinion next to the finished desktop, with fixes to accept and earlier versions to return to. */
import { ArrowCounterClockwise, ArrowLeft, Check, Eyes, Quotes } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useAi } from "../ai";
import { Button, field, IconButton } from "../design/ui";
import { isQuick, LABELS } from "../eyes/fix";
import { accept, checkClaude, deedFor, goBack, loadPoints, look, quickOnes, useEyes, wordsFor } from "../eyes/store";
import { activeTheme, assetById, go, useStudio } from "../store";
import { useThemeSkin } from "../widgets/WidgetView";
import { DesktopButton } from "./DesktopButton";
import { ScreenCanvas } from "./ScreenCanvas";
import { Pic } from "./skills/SkillEditor";
import { NeedsTheme } from "./WidgetStudio";

export const CLAUDE_HELP: Record<string, string> = {
  missing: "Claude looks through Claude Code, which isn't on this Mac. Install it from claude.com/claude-code, sign in there with your plan, then check again.",
  signedOut: "Claude Code is installed but not signed in. Open Claude Code, or run claude in Terminal, and sign in there. Then check again.",
  noPlan: "Claude Code is signed in without a Claude plan, so a look could cost extra. Sign in there with your Pro or Max plan, then check again.",
};
const when = (t: number) => new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function SecondEyes() {
  const theme = useStudio(activeTheme);
  if (!theme) return <NeedsTheme title="Claude needs a theme to look at" body="Start one from a picture, and come back when there is something to check." />;
  return <View key={theme.id} />;
}

function View() {
  const theme = useStudio(activeTheme)!, assets = useStudio((s) => s.assets);
  const { status, checking, looking, opinion, error, done, points } = useEyes(), job = useAi((s) => s.job);
  const skin = useThemeSkin(theme, assetById({ assets }, theme.doc.paletteId));
  const [focus, setFocus] = useState(""), [tab, setTab] = useState<"opinion" | "earlier">("opinion");
  useEffect(() => { void loadPoints(theme.id); if (!status) void checkClaude(); }, []);
  const { brief, record } = wordsFor(theme), quick = opinion ? quickOnes(opinion, done, theme) : [], ready = status?.access === "ready";

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <ScreenCanvas theme={theme} skin={skin} selected={null} onSelect={() => {}} onWidget={() => {}} still />
        <div className="flex h-14 shrink-0 items-center gap-2 border-t border-line/60 px-4">
          <IconButton label="Back to Theme Creator" onClick={() => go("creator")}><ArrowLeft size={18} /></IconButton>
          <p className="truncate text-muted">{looking ? "Claude is looking at this" : job ? "ChatGPT is drawing the change" : "Your desktop as it will look"}</p>
          <span className="flex-1" /><DesktopButton theme={theme} />
        </div>
      </div>
      <aside className="flex w-[400px] shrink-0 flex-col border-l border-line/60 bg-panel">
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          <div className="flex items-center gap-2"><Eyes size={26} weight="duotone" className="text-accent" /><h1 className="flex-1 text-3xl">Second eyes</h1></div>
          <div className="mt-4 flex gap-2.5 text-muted"><Quotes size={18} weight="fill" className="mt-0.5 shrink-0" />
            <p className="select-text">{brief || "You wrote no brief, so Claude compares with your pictures."}{brief && !record && <span className="block text-sm">From this theme's brief. What you wrote for the original wasn't recorded.</span>}</p></div>
          <div className="mt-5 flex gap-1" role="tablist">
            {([["opinion", "Claude's view"], ["earlier", `Earlier versions${points.length ? ` (${points.length})` : ""}`]] as const).map(([id, label]) => (
              <button key={id} role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={`h-8 rounded-ui px-3 ${tab === id ? "bg-raised" : "text-muted hover:text-ink"}`}>{label}</button>
            ))}
          </div>

          {tab === "opinion" && (
            <div className="mt-4">
              {!ready ? (
                <div className="space-y-3"><p className="text-muted">{status ? CLAUDE_HELP[status.access] : checking ? "Looking for Claude Code" : "Claude Code didn't answer."}</p><Button disabled={checking} onClick={() => void checkClaude()}>{checking ? "Checking" : "Check again"}</Button></div>
              ) : looking ? (
                <div role="status"><p className="mb-2">Comparing it with what you asked for</p><div className="h-1 overflow-hidden rounded-full bg-line"><div className="sweep h-full w-1/3 bg-accent" /></div></div>
              ) : error ? <p role="alert" className="text-danger">{error}</p> : opinion ? (
                <>
                  <p className="text-lg leading-snug select-text">{opinion.summary}</p>
                  <div className="mt-3 flex items-center gap-3"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-line"><div className="h-full bg-accent" style={{ width: `${Math.min(10, Math.max(0, opinion.matches)) * 10}%` }} /></div><span className="text-sm text-muted">Fits your words {opinion.matches} of 10</span></div>
                  {opinion.good.length > 0 && <ul className="mt-4 space-y-1">{opinion.good.map((g) => <li key={g} className="flex gap-2"><Check size={16} weight="bold" className="mt-1 shrink-0 text-accent" />{g}</li>)}</ul>}
                  {quick.length > 1 && <Button look="primary" className="mt-5 w-full" onClick={() => void accept(theme.id, quick)}>Make the {quick.length} quick fixes</Button>}
                  <ol className="mt-3">
                    {opinion.findings.map((f, i) => {
                      const deed = deedFor(theme, f), finished = done.includes(i);
                      return (
                        <li key={i} className={`border-t border-line/60 py-3.5 ${finished ? "opacity-60" : ""}`}>
                          <h2 className="text-lg">{f.title}</h2>
                          <p className="text-muted select-text">{f.why}</p>
                          {f.change.kind === "redraw" && deed && <p className="mt-1.5 text-sm select-text">To ChatGPT: {f.change.instruction}</p>}
                          {finished ? <p className="mt-2 text-sm">Done</p> : deed && <Button look={isQuick(f.change) ? "solid" : "quiet"} className="mt-2.5" disabled={!!job && !isQuick(f.change)} onClick={() => void accept(theme.id, [i])}>{LABELS[f.change.kind]}</Button>}
                        </li>
                      );
                    })}
                  </ol>
                  {!opinion.findings.length && <p className="mt-4 text-muted">Nothing to fix.</p>}
                </>
              ) : <p className="text-muted">Claude compares your finished desktop with your own words and pictures. ChatGPT never sees the finished desktop, only what it draws.</p>}
            </div>
          )}
          {tab === "earlier" && (
            <div className="mt-4">
              <p className="mb-3 text-sm text-muted">Kept before every new picture and every fix. Going back keeps the current version here too.</p>
              {points.map((p) => (
                <div key={p.id} className="flex items-center gap-3 border-t border-line/60 py-2">
                  {p.theme.wallpaperId ? <Pic id={p.theme.wallpaperId} className="h-11 w-18! shrink-0" /> : <span className="h-11 w-18 shrink-0 rounded-ui bg-raised" />}
                  <span className="min-w-0 flex-1"><span className="block truncate" title={p.name}>{p.name}</span><span className="block text-sm text-muted">{when(p.created)}</span></span>
                  <IconButton label={`Go back to ${p.name}`} disabled={!!job} onClick={() => void goBack(theme.id, p.id)}><ArrowCounterClockwise size={17} /></IconButton>
                </div>
              ))}
              {!points.length && <p className="text-muted">Nothing has changed this theme since restore points were added.</p>}
            </div>
          )}
        </div>
        {ready && tab === "opinion" && (
          <form className="space-y-2 border-t border-line/60 px-6 py-4" onSubmit={(e) => { e.preventDefault(); void look(theme, focus).then(() => setFocus("")); }}>
            <textarea aria-label="Ask Claude something" rows={2} maxLength={600} value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="Anything to look at in particular?" className={`${field} resize-none py-2`} />
            <Button type="submit" look={opinion && !focus.trim() ? "solid" : "primary"} className="w-full" disabled={looking || !!job}>{opinion ? "Look again" : "Let Claude look"}</Button>
            <p className="text-sm text-muted">Sends this preview with your widgets, your words and your pictures to Anthropic, and counts toward your Claude plan.</p>
          </form>
        )}
      </aside>
    </div>
  );
}
