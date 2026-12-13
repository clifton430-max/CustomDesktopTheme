import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { DesktopCompanion, DesktopWallpaper, DesktopWidgets } from "./features/Desktop";
import { native } from "./lib/api";
import { followPower } from "./power/power";
import "./index.css";

const label = native ? getCurrentWebviewWindow().label : "main";
const Root = label.startsWith("wallpaper-") ? DesktopWallpaper : label === "companion" ? DesktopCompanion : label === "widgets" ? DesktopWidgets : App;
document.documentElement.dataset.window = label.replace(/-\d+$/, "");
followPower(label);

createRoot(document.getElementById("root")!).render(<StrictMode><Root /></StrictMode>);
