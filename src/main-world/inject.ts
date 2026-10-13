import {
  MAX_CODE_LENGTH,
  MAX_LANG_LENGTH,
  MAX_SLUG_LENGTH,
  MAX_SNAPSHOT_CASE_LENGTH,
  PAGE_CHANNEL,
  isPageControlMessage,
  pageClearMessage,
  type Snapshot,
  type SnapshotParam,
} from "../shared/protocol.js";
import { stripCheckBody } from "../core/traceWire.js";
import { instrumentRunBody } from "./instrument.js";
import {
  QUESTION_QUERY,
  editCacheKey,
  parseEditCache,
  parseQuestion,
  questionFromGraphql,
  questionFromNextData,
  snapshotParams,
  splitDataInput,
  type QuestionData,
} from "./question.js";
import { extractRunStdout, extractRunStdoutByCase } from "./runResult.js";

interface MonacoModel {
  getValue(): string;
  getLanguageId(): string;
  onDidChangeContent(listener: (event: { isFlush: boolean }) => void): unknown;
}

interface MonacoEditorApi {
  getEditors(): Array<{ getModel(): MonacoModel | null }>;
  getModels(): MonacoModel[];
  onDidCreateModel(listener: (model: MonacoModel) => void): unknown;
  onDidChangeModelLanguage(listener: () => void): unknown;
}

interface MonacoApi {
  editor?: MonacoEditorApi;
}

interface ProblemState {
  slug: string;
  lineCount: number | null;
  examples: string[];
  params?: SnapshotParam[];
  manual?: boolean;
  loaded: boolean;
  loading: boolean;
  queue: Promise<void>;
  snapshot: Snapshot | null;
  posted: Snapshot | null;
  latestRun: number;
}

interface RunRequest {
  dataInput: string;
  code?: string;
  lang?: string;
}

interface PendingRun {
  sequence: number;
  state: ProblemState;
  snapshot: Snapshot | null;
}

const LOAD_ERROR = "Couldn't load this problem's testcases. Press Run to capture them.";
const TOO_LARGE_ERROR = "This testcase is too large to draw.";
const FALLBACK_LANG = "cpp";
const QUESTION_TIMEOUT_MS = 10_000;
const RUN_URL = /\/interpret_solution\/?$|\/interpret_solution\//;
const CHECK_URL = /\/submissions\/detail\/([^/?]+)\/check\/?/;
const IN_FLIGHT = new Set(["PENDING", "STARTED"]);
const MAX_PENDING_RUNS = 32;
const REFRESH_DELAY_MS = 150;

let problem: ProblemState | null = null;
let tracingEnabled = false;
let hooksActive = false;
let nextRunSequence = 0;
const pendingRuns = new Map<number, PendingRun>();
const pendingResults = new Map<string, PendingRun>();
let storagePatched = false;
let monacoWatched = false;
let watchedEditor: MonacoEditorApi | undefined;
let refreshTimer: ReturnType<typeof setTimeout> | undefined;

function onPageMessage(event: MessageEvent): void {
  if (event.source !== window) return;
  if (event.origin !== location.origin) return;
  if (!isPageControlMessage(event.data)) return;
  if (event.data.type === "trace") {
    tracingEnabled = event.data.enabled;
    return;
  }
  if (event.data.enabled) activate();
  else deactivate();
}

window.addEventListener("message", onPageMessage);

function codeModel(): MonacoModel | undefined {
  try {
    return (window as { monaco?: MonacoApi }).monaco?.editor
      ?.getEditors()
      .map((editor) => editor.getModel())
      .find((model): model is MonacoModel => !!model && model.getLanguageId() !== "plaintext" && model.getValue() !== "");
  } catch {
    return undefined;
  }
}

function captureCode(): string {
  return codeModel()?.getValue() ?? "";
}

function slugOf(): string {
  const slug = location.pathname.match(/\/problems\/([^/]+)/)?.[1] ?? "";
  return slug.length <= MAX_SLUG_LENGTH ? slug : "";
}

function isLang(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_LANG_LENGTH;
}

function langOf(requested?: string): string {
  if (isLang(requested)) return requested;
  const fromEditor = codeModel()?.getLanguageId();
  return isLang(fromEditor) ? fromEditor : FALLBACK_LANG;
}

function post(snapshot: Snapshot): void {
  window.postMessage({ channel: PAGE_CHANNEL, type: "snapshot", payload: snapshot }, location.origin);
}

function postClear(): void {
  window.postMessage(pageClearMessage(), location.origin);
}

function enqueue(state: ProblemState, task: () => void | Promise<void>): void {
  state.queue = state.queue
    .then(() => (problem === state ? task() : undefined))
    .catch(() => undefined);
}

function publishState(state: ProblemState): void {
  if (!hooksActive || problem !== state || !state.snapshot || state.posted === state.snapshot) return;
  state.posted = state.snapshot;
  post(state.snapshot);
}

function commit(state: ProblemState, snapshot: Snapshot): void {
  state.snapshot = snapshot;
  publishState(state);
}

function snapshotOf(
  state: ProblemState,
  source: Snapshot["source"],
  cases: string[],
  code: string,
  lang: string,
): Snapshot {
  const fits = cases.every((entry) => entry.length <= MAX_SNAPSHOT_CASE_LENGTH);
  const snapshot: Snapshot = {
    cases: fits ? cases : [],
    code: code.length <= MAX_CODE_LENGTH ? code : "",
    lang,
    slug: state.slug,
    source,
    at: Date.now(),
  };
  const params = snapshotParams(state, code, lang);
  if (params) snapshot.params = params;
  if (!fits) snapshot.captureError = TOO_LARGE_ERROR;
  return snapshot;
}

function sameCases(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((entry, index) => entry === right[index]);
}

function nextData(): unknown {
  const fromWindow = (window as { __NEXT_DATA__?: unknown }).__NEXT_DATA__;
  if (fromWindow !== undefined) return fromWindow;
  try {
    const text = document.getElementById("__NEXT_DATA__")?.textContent;
    return text ? (JSON.parse(text) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

function pageFetch(): typeof window.fetch {
  return networkPatched ? nativeFetch : window.fetch;
}

async function fetchQuestion(slug: string): Promise<QuestionData | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QUESTION_TIMEOUT_MS);
  try {
    const response = await pageFetch().call(window, "/graphql", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: QUESTION_QUERY, variables: { titleSlug: slug } }),
      signal: controller.signal,
    });
    if (!response.ok) return null;
    return questionFromGraphql(await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readQuestion(slug: string): Promise<QuestionData | null> {
  return questionFromNextData(nextData(), slug) ?? (await fetchQuestion(slug));
}

function editedCases(slug: string, lineCount: number | null): string[] | null {
  try {
    return parseEditCache(sessionStorage.getItem(editCacheKey(slug)), lineCount);
  } catch {
    return null;
  }
}

function load(state: ProblemState): void {
  state.loading = true;
  enqueue(state, async () => {
    const data = await readQuestion(state.slug);
    if (problem !== state) return;
    state.loading = false;
    const question = data ? parseQuestion(data) : null;
    state.loaded = question !== null;
    state.lineCount = question?.lineCount ?? null;
    state.examples = question?.cases ?? [];
    if (question?.params) state.params = question.params;
    else delete state.params;
    state.manual = question?.manual === true;
    if (state.snapshot?.source === "network") return;
    const cases = editedCases(state.slug, state.lineCount) ?? state.examples;
    const snapshot = snapshotOf(state, "editor", cases, captureCode(), langOf());
    if (cases.length === 0) snapshot.captureError = LOAD_ERROR;
    commit(state, snapshot);
  });
}

function problemFor(slug: string): ProblemState {
  if (problem?.slug === slug) return problem;
  if (problem) postClear();
  clearPending();
  problem = {
    slug,
    lineCount: null,
    examples: [],
    loaded: false,
    loading: false,
    queue: Promise.resolve(),
    snapshot: null,
    posted: null,
    latestRun: -1,
  };
  return problem;
}

function ensureLoaded(state: ProblemState): void {
  if (!state.loaded && !state.loading) load(state);
}

function refreshEdits(state: ProblemState): void {
  const current = state.snapshot;
  if (!current) return;
  const cases = editedCases(state.slug, state.lineCount) ?? (current.source === "editor" ? state.examples : current.cases);
  const fresh = snapshotOf(state, "editor", cases, captureCode(), langOf());
  const same = sameCases(fresh.cases, current.cases);
  if (same && fresh.lang === current.lang && fresh.code === current.code) return;
  commit(state, same ? { ...current, code: fresh.code, lang: fresh.lang, params: fresh.params, at: fresh.at } : fresh);
}

function scheduleRefresh(): void {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    const state = problem;
    if (hooksActive && state) enqueue(state, () => refreshEdits(state));
  }, REFRESH_DELAY_MS);
}

function patchStorage(): void {
  if (storagePatched || typeof Storage === "undefined") return;
  storagePatched = true;
  const { setItem, removeItem } = Storage.prototype;
  const watched = (key: string) => hooksActive && problem && key === editCacheKey(problem.slug);
  Storage.prototype.setItem = function patchedSetItem(this: Storage, key: string, value: string) {
    setItem.call(this, key, value);
    if (watched(key)) scheduleRefresh();
  };
  Storage.prototype.removeItem = function patchedRemoveItem(this: Storage, key: string) {
    removeItem.call(this, key);
    if (watched(key)) scheduleRefresh();
  };
}

function watchEditor(api: MonacoApi | undefined): void {
  const editor = api?.editor;
  if (!editor || editor === watchedEditor) return;
  watchedEditor = editor;
  const watchModel = (model: MonacoModel) => model.onDidChangeContent((event) => {
    if (event.isFlush) scheduleRefresh();
  });
  try {
    editor.getModels().forEach(watchModel);
    editor.onDidCreateModel((model) => {
      watchModel(model);
      scheduleRefresh();
    });
    editor.onDidChangeModelLanguage(scheduleRefresh);
  } catch {
    return;
  }
}

function watchMonaco(): void {
  if (monacoWatched) return;
  monacoWatched = true;
  let api = (window as { monaco?: MonacoApi }).monaco;
  if (api) {
    watchEditor(api);
    return;
  }
  Object.defineProperty(window, "monaco", {
    configurable: true,
    enumerable: true,
    get: () => api,
    set: (value: MonacoApi) => {
      api = value;
      watchEditor(value);
    },
  });
}

function parseRunBody(body: unknown): RunRequest | null {
  if (typeof body !== "string") return null;
  const parsed = parseObject(body);
  if (!parsed || typeof parsed.data_input !== "string") return null;
  const run: RunRequest = { dataInput: parsed.data_input };
  if (typeof parsed.typed_code === "string") run.code = parsed.typed_code;
  if (typeof parsed.lang === "string") run.lang = parsed.lang;
  return run;
}

function captureRun(body: unknown): number | undefined {
  const run = parseRunBody(body);
  const slug = slugOf();
  if (!run || !slug) return undefined;
  const state = problemFor(slug);
  ensureLoaded(state);
  const sequence = nextRunSequence;
  nextRunSequence += 1;
  const pending: PendingRun = { sequence, state, snapshot: null };
  pendingRuns.set(sequence, pending);
  trimPending();
  enqueue(state, () => {
    const cases = splitDataInput(run.dataInput, state.lineCount) ?? state.snapshot?.cases ?? [];
    pending.snapshot = snapshotOf(state, "network", cases, run.code ?? captureCode(), langOf(run.lang));
    state.latestRun = sequence;
    commit(state, pending.snapshot);
  });
  return sequence;
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? { ...value } : null;
}

function parseObject(text: string): Record<string, unknown> | null {
  try {
    return asObject(JSON.parse(text));
  } catch {
    return null;
  }
}

async function readResponseJson(response: Response): Promise<Record<string, unknown> | null> {
  try {
    return asObject(await response.clone().json());
  } catch {
    return null;
  }
}

function interpretIdOf(body: Record<string, unknown> | null): string | undefined {
  const id = body?.interpret_id;
  return typeof id === "string" && id.length > 0 ? id : undefined;
}

function dropOldestPending(): void {
  let oldest: { map: Map<unknown, PendingRun>; key: unknown; sequence: number } | undefined;
  for (const [key, pending] of pendingRuns) {
    if (!oldest || pending.sequence < oldest.sequence) {
      oldest = { map: pendingRuns, key, sequence: pending.sequence };
    }
  }
  for (const [key, pending] of pendingResults) {
    if (!oldest || pending.sequence < oldest.sequence) {
      oldest = { map: pendingResults, key, sequence: pending.sequence };
    }
  }
  if (oldest) oldest.map.delete(oldest.key);
}

function trimPending(): void {
  while (pendingRuns.size + pendingResults.size > MAX_PENDING_RUNS) dropOldestPending();
}

function clearPending(): void {
  pendingRuns.clear();
  pendingResults.clear();
}

function rememberInterpretId(body: Record<string, unknown> | null, sequence: number): void {
  const pending = pendingRuns.get(sequence);
  if (!pending) return;
  pendingRuns.delete(sequence);
  const id = interpretIdOf(body);
  if (!id) return;
  pendingResults.set(id, pending);
  trimPending();
}

function completeRun(url: string, body: Record<string, unknown> | null): void {
  const state = body?.state;
  if (typeof state !== "string" || IN_FLIGHT.has(state)) return;
  const checkId = CHECK_URL.exec(url)?.[1];
  if (!checkId) return;
  const pending = pendingResults.get(checkId);
  if (!pending) return;
  pendingResults.delete(checkId);
  const stdout = extractRunStdout(body);
  const stdoutByCase = extractRunStdoutByCase(body);
  enqueue(pending.state, () => {
    if (!pending.snapshot || pending.sequence !== pending.state.latestRun) return;
    const snapshot: Snapshot = { ...pending.snapshot, at: Date.now() };
    if (stdout !== undefined) snapshot.stdout = stdout;
    if (stdoutByCase !== undefined) snapshot.stdoutByCase = stdoutByCase;
    commit(pending.state, snapshot);
  });
}

function outgoingRun<T>(body: T): T | string {
  return (tracingEnabled ? instrumentRunBody(body) : null) ?? body;
}

function prepareRun<T>(body: T): { sequence: number | undefined; body: T | string } {
  try {
    return { sequence: captureRun(body), body: outgoingRun(body) };
  } catch {
    return { sequence: undefined, body };
  }
}

function rememberRun(request: Promise<Response>, sequence: number | undefined): void {
  if (sequence === undefined) return;
  void request
    .then(async (response) => rememberInterpretId(await readResponseJson(response), sequence))
    .catch(() => undefined);
}

async function fetchRequestRun(
  self: typeof globalThis,
  input: Request,
  init: RequestInit | undefined,
): Promise<Response> {
  let text: string | undefined;
  try {
    text = await input.clone().text();
  } catch {
    text = undefined;
  }
  const run = prepareRun(text);
  let request: Promise<Response> | undefined;
  if (typeof run.body === "string" && run.body !== text) {
    try {
      request = nativeFetch.call(self, new Request(input, { body: run.body }), init);
    } catch {
      request = undefined;
    }
  }
  request ??= nativeFetch.call(self, input, init);
  rememberRun(request, run.sequence);
  return request;
}

function fetchRun(
  self: typeof globalThis,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): Promise<Response> {
  if (input instanceof Request && init?.body === undefined) return fetchRequestRun(self, input, init);
  const run = prepareRun(init?.body);
  const request = nativeFetch.call(self, input, run.body !== init?.body && init ? { ...init, body: run.body } : init);
  rememberRun(request, run.sequence);
  return request;
}

function cleanedResponse(response: Response, body: Record<string, unknown>): Response {
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  const cleaned = new Response(JSON.stringify(body), {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
  Object.defineProperty(cleaned, "url", { value: response.url, configurable: true });
  Object.defineProperty(cleaned, "redirected", { value: response.redirected, configurable: true });
  return cleaned;
}

async function fetchCheck(
  self: typeof globalThis,
  url: string,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
): Promise<Response> {
  const response = await nativeFetch.call(self, input, init);
  let body: Record<string, unknown> | null;
  try {
    body = parseObject(await response.clone().text());
    completeRun(url, body);
  } catch {
    return response;
  }
  const cleaned = body ? stripCheckBody(body) : null;
  return cleaned ? cleanedResponse(response, cleaned) : response;
}

type Getter = (this: XMLHttpRequest) => unknown;

function nativeGetter(target: object, name: "response" | "responseText"): Getter | undefined {
  for (let proto: object | null = Object.getPrototypeOf(target); proto; proto = Object.getPrototypeOf(proto)) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    if (descriptor) return descriptor.get;
  }
  return undefined;
}

function rawResponse(xhr: XMLHttpRequest, name: "response" | "responseText"): unknown {
  const getter = nativeGetter(xhr, name);
  return getter ? getter.call(xhr) : xhr[name];
}

function cleanText(text: string): string {
  const body = parseObject(text);
  const cleaned = body ? stripCheckBody(body) : null;
  return cleaned ? JSON.stringify(cleaned) : text;
}

function memo<T>(clean: (raw: T) => T): (raw: T) => T {
  let last: { raw: T; clean: T } | undefined;
  return (raw) => {
    if (last && last.raw === raw) return last.clean;
    last = { raw, clean: clean(raw) };
    return last.clean;
  };
}

function stripXhr(xhr: XMLHttpRequest): void {
  const text = memo<string>(cleanText);
  const value = memo<unknown>((raw) => {
    if (typeof raw === "string") return text(raw);
    const body = asObject(raw);
    return (body && stripCheckBody(body)) ?? raw;
  });
  try {
    Object.defineProperty(xhr, "responseText", {
      configurable: true,
      get() {
        const raw = rawResponse(xhr, "responseText");
        return typeof raw === "string" ? text(raw) : raw;
      },
    });
    Object.defineProperty(xhr, "response", {
      configurable: true,
      get() {
        const raw = rawResponse(xhr, "response");
        return xhr.responseType === "" || xhr.responseType === "text" || xhr.responseType === "json" ? value(raw) : raw;
      },
    });
  } catch {
    return;
  }
}

function xhrBody(xhr: XMLHttpRequest): Record<string, unknown> | null {
  if (xhr.responseType === "json") return asObject(rawResponse(xhr, "response"));
  if (xhr.responseType === "" || xhr.responseType === "text") {
    const text = rawResponse(xhr, "responseText");
    return typeof text === "string" ? parseObject(text) : null;
  }
  return null;
}

let networkPatched = false;
let nativeFetch: typeof window.fetch;
let nativeOpen: typeof XMLHttpRequest.prototype.open;
let nativeSend: typeof XMLHttpRequest.prototype.send;
let xhrUrls = new WeakMap<XMLHttpRequest, string>();

function patchNetwork(): void {
  if (networkPatched) return;
  nativeFetch = window.fetch;
  window.fetch = function patched(this: typeof globalThis, input: RequestInfo | URL, init?: RequestInit) {
    const url = requestUrl(input);
    if (CHECK_URL.test(url)) return fetchCheck(this, url, input, init);
    if (hooksActive && RUN_URL.test(url)) return fetchRun(this, input, init);
    return nativeFetch.call(this, input, init);
  };

  nativeOpen = XMLHttpRequest.prototype.open;
  nativeSend = XMLHttpRequest.prototype.send;
  xhrUrls = new WeakMap<XMLHttpRequest, string>();

  XMLHttpRequest.prototype.open = function open(this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
    xhrUrls.set(this, String(url));
    return (nativeOpen as (...args: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;

  XMLHttpRequest.prototype.send = function send(this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
    const url = xhrUrls.get(this) ?? "";
    const isCheck = CHECK_URL.test(url);
    if (isCheck) stripXhr(this);
    if (!hooksActive) return nativeSend.call(this, body);
    const isRun = RUN_URL.test(url);
    const run = isRun ? prepareRun(body) : { sequence: undefined, body };

    if (isRun || isCheck) {
      this.addEventListener("load", () => {
        try {
          const parsed = xhrBody(this);
          if (isRun) {
            if (run.sequence !== undefined) rememberInterpretId(parsed, run.sequence);
          } else {
            completeRun(url, parsed);
          }
        } catch {
          return;
        }
      }, { once: true });
    }
    return nativeSend.call(this, run.body ?? null);
  };
  networkPatched = true;
}

function activate(): void {
  const slug = slugOf();
  if (!slug) return;
  if (hooksActive && problem?.slug === slug) return;
  hooksActive = true;
  patchNetwork();
  patchStorage();
  watchMonaco();
  const state = problemFor(slug);
  ensureLoaded(state);
  enqueue(state, () => {
    refreshEdits(state);
    publishState(state);
  });
}

function deactivate(): void {
  if (!hooksActive) return;
  hooksActive = false;
  clearPending();
  if (problem) problem.posted = null;
  postClear();
}
