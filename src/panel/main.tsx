import { render } from "preact";
import { App } from "./App.js";
import { preload } from "./graphviz.js";
import { applyHintedTheme } from "./useHostChannel.js";
import "./tokens.css";
import "./styles.css";

applyHintedTheme();
preload();

render(<App />, document.getElementById("app")!);
