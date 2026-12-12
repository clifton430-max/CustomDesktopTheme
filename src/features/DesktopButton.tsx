import { Desktop as DesktopIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { Button } from "../design/ui";
import { desktop, type DesktopState, type Theme } from "../lib/api";
import { attempt, flushAll } from "../store";

export function DesktopButton({ theme }: { theme: Theme }) {
  const [state, setState] = useState<DesktopState | null>(null);
  useEffect(() => { void desktop.state().then(setState, () => {}); return desktop.onChange(setState); }, []);
  if (!state?.supported) return null;
  const on = state.themeId === theme.id;
  return on
    ? <Button icon={<DesktopIcon size={18} />} onClick={() => void attempt(desktop.hide)}>Take off desktop</Button>
    : <Button look="primary" icon={<DesktopIcon size={18} />} disabled={!theme.doc.wallpaperId} onClick={() => void flushAll().then(() => attempt(() => desktop.show(theme.id)))}>Put on desktop</Button>;
}
