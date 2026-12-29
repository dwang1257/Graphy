import { Window } from "happy-dom";
import { createRef, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import type { ParseFailure } from "../core/types.js";
import { CustomInput, customErrorId } from "./CustomInput.js";
import type { CustomDraft, CustomField, DraftUpdate } from "./customCase.js";

let dom: Window;
let container: HTMLDivElement;

beforeEach(() => {
  dom = new Window();
  vi.stubGlobal("window", dom);
  vi.stubGlobal("document", dom.document);
  vi.stubGlobal("navigator", dom.navigator);
  vi.stubGlobal("HTMLElement", dom.HTMLElement);
  vi.stubGlobal("Node", dom.Node);
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  render(null, container);
  vi.unstubAllGlobals();
});

function field(overrides: Partial<CustomField> = {}): CustomField {
  return {
    name: "root",
    type: "TreeNode",
    placeholder: "[1,2,3,null,4]",
    value: "",
    kind: "auto",
    scalar: false,
    removable: false,
    ...overrides,
  };
}

async function mount(fields: CustomField[], canAddField = false, failures?: ParseFailure[]) {
  const handlers = {
    onDraft: vi.fn<(update: DraftUpdate) => void>(),
    onApply: vi.fn(),
  };
  const inputRef = createRef<HTMLTextAreaElement>();
  await act(async () => {
    render(<CustomInput fields={fields} canAddField={canAddField} failures={failures} inputRef={inputRef} {...handlers} />, container);
  });
  const textareas = [...container.querySelectorAll<HTMLTextAreaElement>("textarea")];
  const selects = [...container.querySelectorAll<HTMLSelectElement>("select")];
  return { ...handlers, inputRef, textareas, selects };
}

function drafted(onDraft: Mock<(update: DraftUpdate) => void>, draft: CustomDraft = { values: [], kinds: [] }): CustomDraft {
  const update = onDraft.mock.lastCall?.[0];
  if (!update) throw new Error("no draft update");
  return update(draft, null);
}

async function keydown(target: HTMLTextAreaElement, init: { key: string; shiftKey?: boolean }) {
  const event = new window.KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}

async function paste(target: HTMLTextAreaElement, text: string) {
  const event = new window.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { getData: () => text } });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}

const LCA_FIELDS = [
  field({ value: "[3,5,1]", detected: "binary-tree" }),
  field({ name: "p", placeholder: "[1,2,3,null,4]", value: "5" }),
  field({ name: "q", kind: "none" }),
  field({ name: "grid", type: "character[][]", kind: "matrix" }),
];

describe("CustomInput", () => {
  it("renders one labelled row per field with type hints and placeholders", async () => {
    const { textareas, inputRef } = await mount(LCA_FIELDS);

    expect(textareas).toHaveLength(4);
    expect(textareas.map((area) => area.getAttribute("rows"))).toEqual(["1", "1", "1", "1"]);
    expect(textareas[0]?.getAttribute("placeholder")).toBe("[1,2,3,null,4]");
    expect(inputRef.current).toBe(textareas[0]);

    const labels = [...container.querySelectorAll<HTMLLabelElement>("label.custom-param-name")];
    expect(labels.map((label) => label.textContent)).toEqual(["rootTreeNode", "pTreeNode", "qTreeNode", "gridcharacter[][]"]);
    expect(labels.map((label) => label.getAttribute("for"))).toEqual(textareas.map((area) => area.id));
    expect(new Set(textareas.map((area) => area.id)).size).toBe(4);
  });

  it("reflects detection in the auto option and shows explicit choices", async () => {
    const { selects } = await mount(LCA_FIELDS);

    expect([...selects[0]!.options].map((option) => option.textContent)).toEqual([
      "Auto (Binary tree)",
      "None",
      "Binary tree",
      "N-ary tree",
      "Linked list",
      "Random pointer list",
      "Grid",
      "Directed graph",
      "Undirected graph",
    ]);
    expect([...selects[1]!.options][0]?.textContent).toBe("Auto");
    expect(selects[2]?.value).toBe("none");
    expect(selects[0]?.getAttribute("aria-label")).toBe("Structure for root: Auto (Binary tree)");
    expect([...container.querySelectorAll(".custom-kind-value")].map((node) => node.textContent)).toEqual([
      "Auto (Binary tree)",
      "Auto",
      "None",
      "Grid",
    ]);
  });

  it("reports kind changes per field", async () => {
    const { selects, onDraft } = await mount(LCA_FIELDS);

    await act(async () => {
      selects[1]!.value = "linked-list";
      selects[1]!.dispatchEvent(new window.Event("change", { bubbles: true }));
    });

    expect(onDraft).toHaveBeenCalledOnce();
    expect(drafted(onDraft)).toEqual({ values: [], kinds: ["auto", "linked-list"] });
  });

  it("applies on Enter in any field and keeps Shift+Enter as a newline", async () => {
    const { textareas, onApply } = await mount(LCA_FIELDS);

    const plain = await keydown(textareas[2]!, { key: "Enter" });
    expect(onApply).toHaveBeenCalledOnce();
    expect(plain.defaultPrevented).toBe(true);

    const shifted = await keydown(textareas[1]!, { key: "Enter", shiftKey: true });
    expect(onApply).toHaveBeenCalledOnce();
    expect(shifted.defaultPrevented).toBe(false);
  });

  it("reports typed text per field and applies from the single Draw button", async () => {
    const { textareas, onDraft, onApply } = await mount(LCA_FIELDS);

    await act(async () => {
      textareas[1]!.value = "7";
      textareas[1]!.dispatchEvent(new window.Event("input", { bubbles: true }));
    });
    expect(drafted(onDraft)).toEqual({ values: ["", "7"], kinds: [] });

    const buttons = container.querySelectorAll<HTMLButtonElement>("button[type=submit]");
    expect(buttons).toHaveLength(1);
    await act(async () => {
      buttons[0]?.click();
    });
    expect(onApply).toHaveBeenCalledOnce();
  });

  it("spreads a multi-value paste across fields", async () => {
    const { textareas, onDraft } = await mount(LCA_FIELDS);

    const event = await paste(textareas[0]!, "[3,5,1]\n5\n1");

    expect(event.defaultPrevented).toBe(true);
    expect(onDraft).toHaveBeenCalledOnce();
    expect(drafted(onDraft)).toEqual({ values: ["[3,5,1]", "5", "1"], kinds: [] });
  });

  it("hides the structure picker for scalar params", async () => {
    const { selects } = await mount([field(), field({ name: "k", type: "integer", scalar: true })]);

    expect(selects).toHaveLength(1);
    expect(container.querySelectorAll(".custom-param")).toHaveLength(2);
  });

  it("leaves a single-value paste to the browser", async () => {
    const { textareas, onDraft } = await mount(LCA_FIELDS);

    const event = await paste(textareas[0]!, "[1,2,3]");

    expect(event.defaultPrevented).toBe(false);
    expect(onDraft).not.toHaveBeenCalled();
  });

  it("hides add and remove controls for fixed signature fields", async () => {
    await mount(LCA_FIELDS);

    expect(container.querySelector(".custom-add")).toBeNull();
    expect(container.querySelector(".custom-param-remove")).toBeNull();
  });

  it("adds and removes free-form fields", async () => {
    const fields = [
      field({ name: "arg 1", type: "", removable: true }),
      field({ name: "arg 2", type: "", removable: true }),
    ];
    const { onDraft } = await mount(fields, true);
    const two: CustomDraft = { values: ["x", "y"], kinds: [] };

    expect(container.querySelector(".custom-param-type")).toBeNull();

    await act(async () => {
      container.querySelector<HTMLButtonElement>(".custom-add")?.click();
    });
    expect(onDraft).toHaveBeenCalledOnce();
    expect(drafted(onDraft, two)).toEqual({ values: ["x", "y", ""], kinds: ["auto", "auto", "auto"] });

    const remove = container.querySelectorAll<HTMLButtonElement>(".custom-param-remove");
    expect(remove[1]?.getAttribute("aria-label")).toBe("Remove arg 2");
    await act(async () => {
      remove[1]?.click();
    });
    expect(onDraft).toHaveBeenCalledTimes(2);
    expect(drafted(onDraft, two)).toEqual({ values: ["x"], kinds: ["auto"] });
  });
});

describe("CustomInput focus", () => {
  function renderFields(fields: CustomField[], canAddField: boolean, handlers: Record<string, () => void>) {
    render(
      <CustomInput
        fields={fields}
        canAddField={canAddField}
        onDraft={handlers.draft ?? vi.fn()}
        onApply={vi.fn()}
      />,
      container,
    );
  }

  it("focuses the new field once it renders after Add input", async () => {
    const one = [field({ name: "arg 1", type: "" })];
    const two = [...one, field({ name: "arg 2", type: "" })];
    let added = false;
    await act(async () => {
      renderFields(one, true, { draft: () => { added = true; } });
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>(".custom-add")?.click();
    });
    expect(added).toBe(true);
    expect(document.activeElement).not.toBe(container.querySelectorAll("textarea")[0]);

    await act(async () => {
      renderFields(two, true, {});
    });
    expect(document.activeElement).toBe(container.querySelectorAll("textarea")[1]);
  });

  it("focuses the last filled field after a capped multi-value paste", async () => {
    await act(async () => {
      renderFields(LCA_FIELDS, false, {});
    });

    await paste(container.querySelectorAll("textarea")[1]!, "1\n2\n3\n4\n5");

    expect(document.activeElement).toBe(container.querySelectorAll("textarea")[3]);
  });

  it("ties canvas errors to the fields they are about", async () => {
    const { textareas } = await mount([field(), field({ name: "p" }), field({ name: "q" })], false, [
      { paramName: "p", reason: "p is not a valid binary tree." },
      { paramName: "input", reason: "Unclosed delimiter '['." },
    ]);

    expect(textareas.map((textarea) => textarea.getAttribute("aria-describedby"))).toEqual([
      customErrorId(1),
      `${customErrorId(0)} ${customErrorId(1)}`,
      customErrorId(1),
    ]);
    expect(textareas.map((textarea) => textarea.getAttribute("aria-invalid"))).toEqual(["false", "true", "false"]);
  });

  it("leaves fields undescribed without errors", async () => {
    const { textareas } = await mount([field()]);
    expect(textareas[0]!.hasAttribute("aria-describedby")).toBe(false);
    expect(textareas[0]!.getAttribute("aria-invalid")).toBe("false");
  });
});
