import { Window } from "happy-dom";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { DARK, DEFAULT_SETTINGS, EMPTY_LIBRARY, LIGHT, resolveTheme, type Settings, type Theme } from "../settings/schema.js";
import { hexToHsv, hsvToHex } from "./colorMath.js";
import { readImageDataUrl } from "./imageUpload.js";
import { DRAWER_EXIT_MS, SettingsDrawer, UNDO_MS, type SettingsUpdate } from "./SettingsDrawer.js";
import { STYLE_DRAWER_ID } from "./styleOptions.js";

const PICKED_IMAGE = "data:image/webp;base64,BBBB";

vi.mock("./imageUpload.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./imageUpload.js")>()),
  readImageDataUrl: vi.fn(async () => PICKED_IMAGE),
}));

let dom: Window;
let container: HTMLDivElement;

beforeEach(() => {
  vi.mocked(readImageDataUrl).mockClear();
  vi.useFakeTimers();
  dom = new Window();
  vi.stubGlobal("window", dom);
  vi.stubGlobal("document", dom.document);
  vi.stubGlobal("navigator", dom.navigator);
  vi.stubGlobal("HTMLElement", dom.HTMLElement);
  vi.stubGlobal("Element", dom.Element);
  vi.stubGlobal("Node", dom.Node);
  for (const handler of ["ondragenter", "ondragover", "ondragleave", "ondrop"]) {
    Object.defineProperty(dom.HTMLElement.prototype, handler, { value: null, writable: true, configurable: true });
  }
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  render(null, container);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

type OnChange = Mock<(update: SettingsUpdate) => void>;

function apply(onChange: OnChange, start: Settings = DEFAULT_SETTINGS): Settings {
  return onChange.mock.calls.reduce<Settings>((current, [update]) => (typeof update === "function" ? update(current) : update), start);
}

async function mount(options: { settings?: Settings; page?: Theme; onClose?: () => void } = {}) {
  const onChange: OnChange = vi.fn();
  const onClose = options.onClose ?? vi.fn();
  const settings = options.settings ?? DEFAULT_SETTINGS;
  const activePalette = resolveTheme(settings.mode, options.page ?? "dark");
  await act(async () => {
    render(<SettingsDrawer settings={settings} activePalette={activePalette} onChange={onChange} onClose={onClose} />, container);
  });
  const dialog = container.querySelector<HTMLElement>("[role=dialog]");
  if (!dialog) throw new Error("drawer did not render");
  return { dialog, onChange, onClose };
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (element) => element.getAttribute("aria-label") === label || element.textContent?.trim() === label,
  );
  if (!found) throw new Error(`no button ${label}`);
  return found;
}

async function click(element: Element): Promise<void> {
  await act(async () => {
    element.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, cancelable: true }) as unknown as Event);
  });
}

async function key(target: EventTarget, name: string): Promise<KeyboardEvent> {
  const event = new dom.KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }) as unknown as KeyboardEvent;
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}

async function input(element: HTMLInputElement, value: string): Promise<void> {
  await act(async () => {
    element.value = value;
    element.dispatchEvent(new dom.Event("input", { bubbles: true }) as unknown as Event);
  });
}

async function drag(target: Element, type: string, dataTransfer: { types: string[]; files: File[] }): Promise<Event> {
  const event = new dom.Event(type, { bubbles: true, cancelable: true }) as unknown as Event;
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}

function section(title: "Background" | "Nodes"): HTMLElement {
  const found = container.querySelector<HTMLElement>(`section[aria-label='${title}']`);
  if (!found) throw new Error(`no ${title} section`);
  return found;
}

function fillKinds(title: "Background" | "Nodes"): Array<[string | null, string | null]> {
  return Array.from(section(title).querySelectorAll(".fill-picker .segment")).map((element) => [
    element.textContent,
    element.getAttribute("aria-pressed"),
  ]);
}

async function choose(title: "Background" | "Nodes", kind: "Image" | "Color"): Promise<void> {
  const segment = Array.from(section(title).querySelectorAll(".fill-picker .segment")).find((element) => element.textContent === kind);
  if (!segment) throw new Error(`no ${kind} segment`);
  await click(segment);
}

async function openCustom(name: string): Promise<HTMLElement> {
  const chip = container.querySelector(`[role=group][aria-label='${name} presets'] .color-chip-custom`);
  if (!chip) throw new Error(`no custom chip for ${name}`);
  await click(chip);
  const panel = container.querySelector<HTMLElement>(`#${chip.getAttribute("aria-controls")}`);
  if (!panel) throw new Error(`no custom panel for ${name}`);
  return panel;
}

async function live(start: Settings, page: Theme = "dark") {
  const state = { settings: start };
  const activePalette = resolveTheme(start.mode, page);
  const onChange: OnChange = vi.fn((update: SettingsUpdate) => {
    state.settings = typeof update === "function" ? update(state.settings) : update;
    render(<SettingsDrawer settings={state.settings} activePalette={activePalette} onChange={onChange} onClose={vi.fn()} />, container);
  });
  await act(async () => {
    render(<SettingsDrawer settings={start} activePalette={activePalette} onChange={onChange} onClose={vi.fn()} />, container);
  });
  return state;
}

async function pickFile(input: HTMLInputElement, file: File): Promise<void> {
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new dom.Event("change", { bubbles: true }) as unknown as Event);
  });
  await act(async () => {});
}

const IMAGE_A = "data:image/png;base64,AAAA";
const IMAGE_B = "data:image/png;base64,BBBA";

function withBackgrounds(dark: string | null, library: string[]): Settings {
  return {
    ...DEFAULT_SETTINGS,
    dark: { ...DARK, backgroundImage: dark },
    library: { ...EMPTY_LIBRARY, backgroundImage: library },
  };
}

async function finishExit(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(DRAWER_EXIT_MS);
  });
}

describe("SettingsDrawer", () => {
  it("is a labelled non-modal dialog that focuses the active theme on open", async () => {
    const { dialog } = await mount();

    expect(dialog.id).toBe(STYLE_DRAWER_ID);
    expect(dialog.hasAttribute("aria-modal")).toBe(false);
    expect(container.querySelector(`#${dialog.getAttribute("aria-labelledby")}`)?.textContent).toBe("Style");
    expect(document.activeElement).toBe(button("Auto"));
    expect(dialog.querySelector("header [role=group]")?.getAttribute("aria-label")).toBe("Theme");
  });

  it("offers auto, light, and dark modes and edits the page theme's palette in auto", async () => {
    const { onChange } = await mount({ page: "light" });
    await choose("Nodes", "Color");
    const modes = Array.from(container.querySelectorAll("header [role=group] button"));
    expect(modes.map((element) => element.textContent)).toEqual(["Auto", "Light", "Dark"]);
    expect(modes.map((element) => element.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    expect(button("Reset Light theme").getAttribute("aria-disabled")).toBe("true");

    await click(button("Aubergine"));
    const next = apply(onChange);
    expect(next.mode).toBe("auto");
    expect(next.light.nodeFill).not.toBe(LIGHT.nodeFill);
    expect(next.dark).toBe(DEFAULT_SETTINGS.dark);
  });

  it("offers exactly three node shapes and three edge lines", async () => {
    await mount();
    const options = (label: string) =>
      Array.from(container.querySelectorAll(`[role=group][aria-label='${label}'] button`)).map((element) => element.textContent);

    expect(options("Node shape")).toEqual(["Circle", "Square", "Diamond"]);
    expect(options("Edge line")).toEqual(["Solid", "Dashed", "Dotted"]);
  });

  it("closes on Escape after the exit animation and returns focus to the trigger", async () => {
    const trigger = document.createElement("button");
    document.body.append(trigger);
    trigger.focus();
    const onClose = vi.fn();
    const { dialog } = await mount({ onClose });

    await key(document.body, "Escape");
    expect(dialog.classList.contains("is-closing")).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    await finishExit();
    expect(onClose).toHaveBeenCalledOnce();

    await act(async () => {
      render(null, container);
    });
    expect(document.activeElement).toBe(trigger);
  });

  it("light-dismisses on outside pointerdown but ignores the drawer and title bar", async () => {
    const titlebar = document.createElement("div");
    titlebar.className = "titlebar";
    const stage = document.createElement("div");
    document.body.append(titlebar, stage);
    const onClose = vi.fn();
    const { dialog } = await mount({ onClose });
    const pointerdown = (target: Element) =>
      act(async () => {
        target.dispatchEvent(new dom.PointerEvent("pointerdown", { bubbles: true }) as unknown as Event);
      });

    await pointerdown(dialog);
    await pointerdown(titlebar);
    await finishExit();
    expect(onClose).not.toHaveBeenCalled();

    await pointerdown(stage);
    await finishExit();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("closes when another title bar popover opens so they never stack", async () => {
    const titlebar = document.createElement("div");
    titlebar.className = "titlebar";
    const suggest = document.createElement("button");
    suggest.className = "suggest";
    titlebar.append(suggest);
    document.body.append(titlebar);
    const onClose = vi.fn();
    await mount({ onClose });

    await act(async () => {
      suggest.dispatchEvent(new dom.PointerEvent("pointerdown", { bubbles: true }) as unknown as Event);
    });
    await finishExit();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("owns the toggle click so the trigger closes it with the exit animation", async () => {
    const toggleClick = vi.fn();
    const toggle = document.createElement("button");
    toggle.setAttribute("aria-controls", STYLE_DRAWER_ID);
    toggle.addEventListener("click", toggleClick);
    document.body.append(toggle);
    const onClose = vi.fn();
    await mount({ onClose });

    await click(toggle);
    expect(toggleClick).not.toHaveBeenCalled();
    await finishExit();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("applies segment, switch, and theme changes through updaters", async () => {
    const { onChange } = await mount();

    await click(button("Diamond"));
    await click(button("Dashed"));
    await click(button("Light"));
    await click(container.querySelector("label[for='graphy-style-arrowheads']") as Element);

    const next = apply(onChange);
    expect(onChange.mock.calls.every(([update]) => typeof update === "function")).toBe(true);
    expect(next.layout.nodeShape).toBe("diamond");
    expect(next.layout.edgeStyle).toBe("dashed");
    expect(next.mode).toBe("light");
    expect(next.layout.showArrowheads).toBe(false);
    expect(container.querySelector("[role=switch]")?.getAttribute("aria-checked")).toBe("true");
  });

  it("returns the same settings object when a segment is already selected", async () => {
    const { onChange } = await mount();

    await click(button("Circle"));
    expect(apply(onChange)).toBe(DEFAULT_SETTINGS);
  });

  it("gives each color picker its own accessible names", async () => {
    await mount();
    await choose("Background", "Color");
    await choose("Nodes", "Color");
    const names = (selector: string) =>
      Array.from(container.querySelectorAll(selector)).map((element) => element.getAttribute("aria-label"));
    expect(names(".color-chips[role=group]")).toEqual(["Background color presets", "Node color presets", "Edge color presets"]);

    for (const name of ["Background color", "Node color", "Edge color"]) await openCustom(name);
    expect(names("input.color-hex")).toEqual(["Background color hex", "Node color hex", "Edge color hex"]);
    expect(names(".color-hue")).toEqual(["Background color hue", "Node color hue", "Edge color hue"]);
    expect(names(".color-area[role=slider]")).toEqual([
      "Background color saturation and brightness",
      "Node color saturation and brightness",
      "Edge color saturation and brightness",
    ]);
  });

  it("orders the sections background, nodes, edges, then display", async () => {
    await mount();
    const titles = Array.from(container.querySelectorAll("h3.style-group-title")).map((element) => element.textContent);
    expect(titles).toEqual(["Background", "Nodes", "Edges", "Display"]);
  });

  it("offers an image or color fill for the background and nodes, opening on the image tab", async () => {
    await mount();
    const groups = Array.from(container.querySelectorAll(".fill-picker > [role=group]")).map((element) => element.getAttribute("aria-label"));

    expect(groups).toEqual(["Background fill", "Node fill"]);
    expect(fillKinds("Background")).toEqual([["Image", "true"], ["Color", "false"]]);
    expect(fillKinds("Nodes")).toEqual([["Image", "true"], ["Color", "false"]]);
    expect(section("Nodes").querySelector(".specimens + .fill-picker")).not.toBeNull();
  });

  it("reopens on the color tab after someone set aside their images for a color", async () => {
    await mount({ settings: withBackgrounds(null, [IMAGE_A]) });

    expect(fillKinds("Background")).toEqual([["Image", "false"], ["Color", "true"]]);
    expect(fillKinds("Nodes")).toEqual([["Image", "true"], ["Color", "false"]]);
  });

  it("asks for a first image when the image tab has no recent images", async () => {
    const { onChange } = await mount();

    const boxes = section("Background").querySelectorAll("label.image-drop");
    expect(boxes).toHaveLength(1);
    expect(boxes[0]?.textContent).toBe("Drop an image hereor click to choose a file");
    expect(boxes[0]?.querySelector("input[type=file]")?.getAttribute("aria-label")).toBe("Choose background image");
    expect(section("Background").querySelector("button")).toBe(section("Background").querySelector(".segment"));
    expect(section("Background").querySelector("#graphy-style-background-color")).toBeNull();
    expect(apply(onChange)).toEqual(DEFAULT_SETTINGS);
  });

  it("applies a chosen file to the active theme and keeps it as a recent image", async () => {
    const state = await live(DEFAULT_SETTINGS);
    const file = new File(["bg"], "bg.png", { type: "image/png" });

    await pickFile(section("Background").querySelector<HTMLInputElement>("input[type=file]")!, file);

    expect(readImageDataUrl).toHaveBeenCalledWith(file, "backgroundImage");
    expect(state.settings.dark.backgroundImage).toBe(PICKED_IMAGE);
    expect(state.settings.light.backgroundImage).toBeNull();
    expect(state.settings.library.backgroundImage).toEqual([PICKED_IMAGE]);
    const tiles = section("Background").querySelectorAll(".image-tile-pick");
    expect(Array.from(tiles).map((tile) => tile.getAttribute("aria-pressed"))).toEqual(["true"]);
    expect(section("Background").querySelector("label.image-tile-add input[type=file]")).not.toBeNull();
  });

  it("shows recent images as tiles and selects one without reordering them", async () => {
    const state = await live(withBackgrounds(IMAGE_B, [IMAGE_A, IMAGE_B]));
    const tiles = () => Array.from(section("Background").querySelectorAll<HTMLButtonElement>(".image-tile-pick"));

    expect(fillKinds("Background")).toEqual([["Image", "true"], ["Color", "false"]]);
    expect(tiles().map((tile) => [tile.getAttribute("aria-label"), tile.getAttribute("aria-pressed")])).toEqual([
      ["Background image 1", "false"],
      ["Background image 2", "true"],
    ]);

    await click(tiles()[0]!);

    expect(state.settings.dark.backgroundImage).toBe(IMAGE_A);
    expect(state.settings.library.backgroundImage).toEqual([IMAGE_A, IMAGE_B]);
    expect(tiles().map((tile) => tile.getAttribute("aria-pressed"))).toEqual(["true", "false"]);
  });

  it("switches to color without losing the image and switches back to the newest recent image", async () => {
    const state = await live(withBackgrounds(IMAGE_B, [IMAGE_A, IMAGE_B]));

    await choose("Background", "Color");
    expect(state.settings.dark.backgroundImage).toBeNull();
    expect(state.settings.library.backgroundImage).toEqual([IMAGE_A, IMAGE_B]);
    expect(section("Background").querySelector(".color-chips")).not.toBeNull();

    await choose("Background", "Image");
    expect(state.settings.dark.backgroundImage).toBe(IMAGE_A);
  });

  it("removes a recent image everywhere it is used and stays on the image tab", async () => {
    const start = { ...withBackgrounds(IMAGE_A, [IMAGE_A, IMAGE_B]), light: { ...LIGHT, backgroundImage: IMAGE_A } };
    const state = await live(start);

    await click(button("Remove background image 1"));

    expect(state.settings.library.backgroundImage).toEqual([IMAGE_B]);
    expect(state.settings.dark.backgroundImage).toBeNull();
    expect(state.settings.light.backgroundImage).toBeNull();
    expect(fillKinds("Background")).toEqual([["Image", "true"], ["Color", "false"]]);
    expect(section("Background").querySelectorAll(".image-tile")).toHaveLength(1);
  });

  it("shapes node image tiles like the current node shape", async () => {
    await mount({
      settings: {
        ...DEFAULT_SETTINGS,
        layout: { ...DEFAULT_SETTINGS.layout, nodeShape: "diamond" },
        dark: { ...DARK, nodeBackgroundImage: IMAGE_A },
        library: { ...EMPTY_LIBRARY, nodeBackgroundImage: [IMAGE_A] },
      },
    });
    const tiles = section("Nodes").querySelector(".image-tiles");

    expect(tiles?.getAttribute("data-shape")).toBe("diamond");
    expect(tiles?.getAttribute("aria-label")).toBe("Recent node images");
  });

  it("reports an image it could not read next to the picker", async () => {
    vi.mocked(readImageDataUrl).mockRejectedValueOnce(new Error("Choose an image file."));
    await live(DEFAULT_SETTINGS);
    const field = section("Nodes").querySelector<HTMLInputElement>("input[type=file]")!;

    await pickFile(field, new File(["x"], "notes.txt", { type: "text/plain" }));

    expect(section("Nodes").querySelector("[role=alert]")?.textContent).toBe("Choose an image file.");
    expect(field.getAttribute("aria-invalid")).toBe("true");
  });

  it("turns the background and nodes sections into drop targets while files are dragged over the drawer", async () => {
    const { dialog } = await mount();

    const enter = await drag(dialog, "dragenter", { types: ["Files"], files: [] });
    expect(enter.defaultPrevented).toBe(true);
    expect(section("Background").querySelector(".drop-target-hint")?.textContent).toBe("Drop to set the background image");
    expect(section("Nodes").querySelector(".drop-target-hint")?.textContent).toBe("Drop to fill nodes with this image");
    expect(container.querySelectorAll(".drop-target")).toHaveLength(2);

    await drag(dialog, "dragleave", { types: ["Files"], files: [] });
    expect(container.querySelector(".drop-target")).toBeNull();
  });

  it("ignores drags that carry no files", async () => {
    const { dialog } = await mount();

    const enter = await drag(dialog, "dragenter", { types: ["text/plain"], files: [] });
    expect(enter.defaultPrevented).toBe(false);
    expect(container.querySelector(".drop-target")).toBeNull();
  });

  it("fills nodes with an image dropped on the node target", async () => {
    const state = await live(DEFAULT_SETTINGS);
    const file = new File(["node"], "node.png", { type: "image/png" });
    await drag(container.querySelector("[role=dialog]")!, "dragenter", { types: ["Files"], files: [file] });
    const target = section("Nodes").querySelector(".drop-target")!;

    await drag(target, "dragover", { types: ["Files"], files: [file] });
    expect(target.hasAttribute("data-over")).toBe(true);
    const drop = await drag(target, "drop", { types: ["Files"], files: [file] });
    await act(async () => {});

    expect(drop.defaultPrevented).toBe(true);
    expect(container.querySelector(".drop-target")).toBeNull();
    expect(readImageDataUrl).toHaveBeenCalledWith(file, "nodeBackgroundImage");
    expect(state.settings.dark.nodeBackgroundImage).toBe(PICKED_IMAGE);
    expect(state.settings.library.nodeBackgroundImage).toEqual([PICKED_IMAGE]);
    expect(fillKinds("Nodes")).toEqual([["Image", "true"], ["Color", "false"]]);
  });

  it("swallows file drops that miss a target so the panel never opens the file", async () => {
    const { dialog } = await mount();

    const drop = await drag(dialog, "drop", { types: ["Files"], files: [new File(["x"], "x.png", { type: "image/png" })] });

    expect(drop.defaultPrevented).toBe(true);
    expect(readImageDataUrl).not.toHaveBeenCalled();
  });

  it("writes colors to the active theme only and reports every hue change", async () => {
    const { onChange } = await mount();
    await choose("Nodes", "Color");
    const hue = (await openCustom("Node color")).querySelector<HTMLInputElement>(".color-hue");
    if (!hue) throw new Error("no hue slider");

    await input(hue, "10");
    await input(hue, "120");
    await input(hue, "200");

    expect(onChange).toHaveBeenCalledTimes(3);
    const next = apply(onChange);
    expect(next.dark.nodeFill).toBe(hsvToHex({ ...hexToHsv(DARK.nodeFill), h: 200 }));
    expect(next.light).toBe(DEFAULT_SETTINGS.light);
  });

  it("shows the presets and a custom color square, and marks the custom square for any other color", async () => {
    await mount({ settings: { ...DEFAULT_SETTINGS, dark: { ...DARK, edgeColor: "#123456" } } });
    const chips = Array.from(container.querySelectorAll("[role=group][aria-label='Edge color presets'] .color-chip"));

    expect(chips.map((chip) => chip.getAttribute("aria-label"))).toEqual([
      "Stone", "Ink", "Plum", "Ash", "Lilac", "Rust", "Custom color #123456",
    ]);
    expect(chips.filter((chip) => chip.getAttribute("aria-pressed") === "true")).toEqual([]);
    expect(chips.at(-1)?.hasAttribute("data-active")).toBe(true);
    expect(chips.at(-1)?.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelector(".color-custom")).toBeNull();
  });

  it("moves saturation and brightness from the keyboard in the custom picker", async () => {
    const state = await live(DEFAULT_SETTINGS);
    const area = (await openCustom("Edge color")).querySelector<HTMLElement>(".color-area");
    if (!area) throw new Error("no color area");
    expect(area.getAttribute("aria-valuetext")).toBe("Saturation 6%, brightness 56%");

    const event = await key(area, "ArrowRight");
    expect(event.defaultPrevented).toBe(true);
    await key(area, "ArrowUp");

    expect(area.getAttribute("aria-valuetext")).toBe("Saturation 7%, brightness 57%");
    expect(state.settings.dark.edgeColor).not.toBe(DARK.edgeColor);
    expect(state.settings.light).toBe(DEFAULT_SETTINGS.light);
  });

  it("applies typed hex only when valid and flags invalid drafts instead of reverting them", async () => {
    const { onChange } = await mount();
    await openCustom("Edge color");
    const field = container.querySelector<HTMLInputElement>("#graphy-style-edge-color");
    if (!field) throw new Error("no hex field");

    await input(field, "#12");
    expect(onChange).not.toHaveBeenCalled();
    expect(field.getAttribute("aria-invalid")).toBe("false");
    await key(field, "Enter");
    expect(field.value).toBe("#12");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(onChange).not.toHaveBeenCalled();

    await input(field, "#12zz");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector(".color-field-flag")).not.toBeNull();

    await act(async () => {
      field.dispatchEvent(new dom.FocusEvent("blur") as unknown as Event);
    });
    expect(field.value).toBe("#12zz");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(onChange).not.toHaveBeenCalled();

    await input(field, "#00ff00ff");
    await key(field, "Enter");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(onChange).not.toHaveBeenCalled();

    await input(field, " #00ff00 ");
    expect(apply(onChange).dark.edgeColor).toBe("#00ff00");
    onChange.mockClear();

    await input(field, "#abc");
    expect(onChange).not.toHaveBeenCalled();
    await key(field, "Enter");
    expect(apply(onChange).dark.edgeColor).toBe("#aabbcc");

    await input(field, "#A0B1C2");
    expect(apply(onChange).dark.edgeColor).toBe("#a0b1c2");
  });

  it("stores a typed node fill", async () => {
    const { onChange } = await mount();
    await choose("Nodes", "Color");
    const field = (await openCustom("Node color")).querySelector<HTMLInputElement>("input.color-hex");
    if (!field) throw new Error("no hex field");

    await input(field, "#ff00ff");
    expect(apply(onChange).dark).toEqual({ ...DARK, nodeFill: "#ff00ff" });
  });

  it("lets Escape revert a hex draft without closing the drawer", async () => {
    const onClose = vi.fn();
    await mount({ onClose });
    await choose("Background", "Color");
    await openCustom("Background color");
    const field = container.querySelector<HTMLInputElement>("#graphy-style-background-color");
    if (!field) throw new Error("no hex field");

    await input(field, "#0");
    const event = await key(field, "Escape");
    expect(event.defaultPrevented).toBe(true);
    expect(field.value).toBe(DARK.background);
    await finishExit();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("marks the preset matching the current color", async () => {
    await mount();
    await choose("Background", "Color");
    await choose("Nodes", "Color");
    const pressed = Array.from(container.querySelectorAll(".color-chip[aria-pressed='true']")).map((swatch) =>
      swatch.getAttribute("aria-label"),
    );
    expect(pressed).toEqual(["Ink", "Aubergine", "Ash"]);
  });

  it("resets only the active theme's colors and offers undo", async () => {
    const custom: Settings = {
      ...DEFAULT_SETTINGS,
      mode: "light",
      layout: { ...DEFAULT_SETTINGS.layout, nodeShape: "diamond" },
      light: { ...LIGHT, nodeFill: "#123456", background: "#654321" },
      dark: { ...DARK, edgeColor: "#abcdef" },
    };
    const { onChange } = await mount({ settings: custom });
    const reset = button("Reset Light theme");
    expect(reset.getAttribute("aria-disabled")).toBe("false");

    await click(reset);
    const afterReset = apply(onChange, custom);
    expect(afterReset.light).toEqual(LIGHT);
    expect(afterReset.dark).toBe(custom.dark);
    expect(afterReset.layout).toBe(custom.layout);

    await act(async () => {
      render(<SettingsDrawer settings={afterReset} activePalette="light" onChange={onChange} onClose={vi.fn()} />, container);
    });
    expect(container.querySelector(".style-drawer-status")?.textContent).toBe("Light colors restored to defaults.");
    await click(button("Undo reset"));
    expect(apply(onChange, custom).light).toEqual(custom.light);
  });

  it("still expires a pending undo after the other theme's disabled reset is clicked", async () => {
    const custom: Settings = { ...DEFAULT_SETTINGS, mode: "light", light: { ...LIGHT, nodeFill: "#123456" } };
    const { onChange } = await mount({ settings: custom });
    await click(button("Reset Light theme"));
    const afterReset = apply(onChange, custom);
    const show = async (activePalette: Theme): Promise<void> => {
      await act(async () => {
        render(<SettingsDrawer settings={afterReset} activePalette={activePalette} onChange={onChange} onClose={vi.fn()} />, container);
      });
    };

    await show("dark");
    await click(button("Reset Dark theme"));
    await act(async () => {
      vi.advanceTimersByTime(UNDO_MS);
    });
    await show("light");

    expect(container.querySelector(".style-drawer-status")?.textContent).toBe("");
    expect(button("Reset Light theme").getAttribute("aria-disabled")).toBe("true");
  });

  it("disables reset when the active theme already uses defaults", async () => {
    const { onChange } = await mount();
    const reset = button("Reset Dark theme");

    expect(reset.getAttribute("aria-disabled")).toBe("true");
    await click(reset);
    expect(onChange).not.toHaveBeenCalled();
  });
});
