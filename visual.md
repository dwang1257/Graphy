# Visualizing code on Graphy graphs

Graphy already draws the LeetCode test-case structure (binary tree, N-ary tree, linked list, random pointer list, grid, graph).
This note is how that picture follows **the code in the editor**, without asking people to sprinkle debug prints.

## Constraint

The judge runs on LeetCode’s servers.
The panel only has:

- the parsed panes (`a`, `b`, …) and their nodes (`a0`, `a1`, …)
- whatever a **Run** puts on stdout
- the editor buffer (for signatures, not execution)

So “run my code on this graph” has to mean: execute the real solution somewhere, emit a cheap trace, paint it on the SVG we already laid out.

## Approaches we considered

| Approach | Runs their code? | Cost |
| --- | --- | --- |
| **A. Print protocol**: user writes `#graphy current 4` | Yes | Noisy; they have to touch the solution |
| **B. Inject a tracer on Run** | Yes | Rewrite `typed_code` on `interpret_solution` only |
| **C. Local VM** (Pyodide / eval) | Yes, one language | New runtime inside the extension |
| **D. Recipe walker** | No, standard BFS/invert/etc. | Fast, can lie |

**B is the one we shipped next.**
A already exists as a fallback.
C and D stay future work.

## What shipped

### 1. Manual stdout protocol (fallback)

Any language.
When the Run output has no automatic trace line, Graphy parses lines like:

```text
#graphy current n0
#graphy visit n0
#graphy walk n1 n3
#graphy enqueue n1
#graphy dequeue n1
#graphy frontier n1 n2
#graphy clear
```

Each line must start with `#graphy`, and the prefix and verbs are case-insensitive.
`curr` and `c` are aliases for `current`, and `v` is an alias for `visit`.
`walk` moves the current marker and visits in one step.
One line may hold several verbs, such as `#graphy current 3 visit 3`.

Refs are resolved in this order (`parseManualText` and `manualResolver` in `src/core/trace.ts`):

- `r,c`, `r.c` or `@r,c` is a cell of the first grid pane, and a pane prefix such as `b2,3` picks another grid.
- A label matches the first visible node with that label, then the first graph node with it.
- `n2` or `@2` is node index 2 of pane `a` (`a2`).
- A scene id such as `b3` is used as is when that node exists.

The manual protocol cannot change topology.
Topology changes come only from the automatic tracer below.

Playback is a scrubber under the graph.
Highlights are CSS on the SVG.
Walk-only frames keep the current layout, and frames that change topology re-run Graphviz and FLIP-animate nodes to their new positions while deleted nodes fade out.

Current = solid accent, visited = soft fill, frontier = dashed outline.

### 2. Automatic Python tracer (no editor comments)

On **Run** (`interpret_solution`), not Submit, and only while the Graphy panel is open:

1. If `lang` is `python3`, `instrumentRunBody` appends a tracer marked `GRAPHY_TRACE_V2` (`GRAPHY_TRACE_MARK` in `src/main-world/instrument.ts`) to `typed_code` in the request body.
   Python 2 (`python`) and every other language are sent unchanged.
2. The editor buffer is never modified; only the outgoing Run request is rewritten.
3. In the judge, the tracer wraps the public `Solution` methods.
4. On entry it tags `TreeNode`s with the same **level-order ids** Graphy uses (`a0` is the root, and null children still consume an index).
   `ListNode` chains, including random pointer lists, are tagged along `.next` with the same ids as `parseLinkedLists` and `parseRandomList` (head = `a0`), and cycles stop when a node is seen again.
   N-ary `Node`s with a `children` list are tagged in breadth-first order with the same ids as `parseNaryTree` (root = `a0`).
   The first step binds each tagged argument to its Graphy pane by parameter name, and list arguments also by their labels.
   Nodes created during the run get `z` ids (`z0`, `z1`, …) the first time the tracer sees them.
5. `sys.settrace` watches locals and records ops when they point at a tagged node, a grid cell or a graph node.
   Grid and graph walks are described in "Grid tracing" and "Graph tracing" below.
6. After each line (and on unwind) tree, list and random pointers are snapshotted, and link ops are emitted when an edge changes.
   N-ary `children` lists are compared the same way and emit a children op when they change.
   A node is visited when a pointer lands on it or its `val` is read; on entry only the first argument counts.
   Deques and lists the code pops from are the frontier, and sets of nodes are visited.
7. Repeat ops for the same current node or cell are dropped.
8. At the end of each traced call the tracer prints one line that starts with the private-use sentinel `U+E000`.
9. `src/main-world/inject.ts` strips sentinel lines from the `/check` response, so the LeetCode console never shows them, and hands the raw stdout to the panel.
10. `buildTrace` turns the line for the selected case into frames, and the overlay and morph path lights and reshapes the graph.

Invert Binary Tree, linked-list walks, and grid/graph cell walks then work with a clean editor: hit Run, scrub the walk.
Tree children slide when swaps happen, and unlinking a child fades that subtree.
Lists light up as `curr`/`head`/`p`/`q` walk the chain.
Grids show written values, the BFS/DFS frontier and every coordinate pair the code indexes with.

Other languages need the manual protocol, which can mark walks but not topology changes.

#### Trace line format

A trace line is `U+E000`, a call counter, then space-separated steps (`parseAutoLine` in `src/core/trace.ts`).
Each step is a comma-separated list of ops applied together as one frame.
A `~` step means the tracer hit a limit, and playback shows the trace as truncated.

Refs are `3` (node 3 of pane `a`), `b3` (node 3 of pane `b`), `1.2` or `b1.2` (a grid cell), `$label` (a graph node) and `-` (null).

| Op | Meaning |
| --- | --- |
| `ref` | Mark a node or cell visited |
| `-ref` | Clear a node's or cell's visited mark |
| `@name=ref` | Move the current marker to a ref and point a named pointer at it (`@a:b=r.c` shows as `a,b`); `@=ref` moves only the marker and `@name=-` clears the pointer |
| `&+ref` / `&-ref` | Add to or remove from the frontier |
| `:t=root` / `:lb=list2=1\|2` | Bind a traced argument (`t` tree, `l` list, `n` N-ary tree) to the pane with that parameter name; list bindings also carry the chain's labels |
| `id<ref` / `id>ref` | Set a tree node's left or right child, or a list node's random (`<`) or next (`>`) pointer |
| `id*ref\|ref` / `id*-` | Replace an N-ary node's children in order, or clear them |
| `id=value` / `r.c=value` | Write a node's or cell's label |
| `+tz0=value` / `+lz0=value` / `+nz0=value` | Allocate a tree, list or N-ary node |
| `!id` | Delete a node |
| `^id` / `^-` | Mark the returned node; nodes it cannot reach are dimmed |
| `%name:ref=value` | Write a named value beside a node or cell |

Labels and values are cut to 12 characters.
Traces longer than 256 KiB are ignored, and playback stops at 4,000 frames.

### 3. Grid tracing

The first rectangular `List[List[...]]` argument becomes the traced grid.
A list of equal-length strings is traced as a grid only when its parameter has a grid name such as `grid` or `board`.
Cell refs are `r.c`, optionally prefixed by the pane letter (`b1.2`).

- Values: the grid is diffed against a snapshot on every line, and each changed cell emits `r.c=value` plus a first-write visit.
- Returned grids: when the method returns a different grid of the same shape, its differing cells are written in the final frame.
- Frontier: deques and lists the code pops from emit `&+r.c` / `&-r.c`.
  The cell inside each entry comes from the pair the source unpacks or pushes (`d, r, c = q.popleft()`, `heappush(pq, (d, (r, c)))`); without one, heap entries use the last two fields.
- Visited: sets of `(r, c)` and boolean matrices of the grid's shape mark cells visited, on the grid their pairs index.
  Removing a cell from the set, setting it back to `False` or restoring its original value emits `-r.c`.
- Pointers are only drawn for pairs that index an input grid, so `dp[i][j]` or `res[j][i]` pairs are not plotted.
- Pointers: coordinate pairs come from the solution source via `ast`: `grid[a][b]`, `(a, b)` tuples, `a, b = q.popleft()` and `for a, b in ...` targets.
  A pair is emitted as `@a:b=r.c` (shown as `a,b`) when a line that indexes with it runs, or on the line after it is assigned.
  When another pair moves, pairs whose values changed without being used are dropped, so Spiral Matrix shows `top,j`, then `i,right`, and so on.
  Names the source never pairs fall back to `r`/`c`, `i`/`j`, `row`/`col`, `x`/`y` and prefixed forms such as `nr`/`nc`; delta names like `dr`/`dc` are skipped.
- The frontier is cleared when the traced call returns.

The panel rewrites cell text centered in place, swaps the cell fill between filled and empty from the new value, outlines cells held by named pointers, and fills the current one.
A pointer legend row above the playback controls lists each pair with its cell for the shown step.

### 4. Graph tracing

Edge lists (`edges`, `prerequisites`, `times`, `flights`, ...), adjacency lists (`graph`, `rooms`, uneven `List[List[int]]`), adjacency matrices (`isConnected`) and `Node` graphs become a Graph pane.
The name lists live in `src/core/parse/graph.ts` and are interpolated into the Python tracer, so detection and tracing agree.
A count parameter (`n`, `numCourses`, ...) adds isolated nodes, 1-indexed when an endpoint equals the count.
Undirected graphs are laid out with neato; directed graphs and mixed scenes keep dot.

Graph refs are `$label`, resolved by the panel to the node with that label, so the tracer never needs the pane's ids.

- Pointers: names the source uses as a single subscript (`adj[u]`, `indeg[nxt]`), loop targets over adjacency (`for v in g[u]`) and edge-list unpacking emit `@name=$label`.
  Loop-only names are shown only while their loop runs.
- Frontier: deques and lists the code pops from; heap entries use their last field.
- Visited: sets of nodes and boolean lists indexed by node; removals emit `-$label`.
- Values: lists and dicts indexed by node names (`indeg`, `dist`, `color`, `parent`, `low`) emit `%name:$label=value`; the panel writes the most recently changed one beside each node and names it in the legend row.
- `Node` objects are tagged by identity at entry, so `cur` and `nei` resolve even when the code never reads `.val`.

The edge between the current node and another pointed node is highlighted, and badges and values are placed in the free space around each node, away from its edges.

## Node id contract

Each pane gets a letter (`a`, `b`, …) and its node ids are that letter plus an index.
Binary-tree ids are **level-order array indices**, not "nth live node":

```text
[4,2,7,1,3,6,9]  →  a0=4 a1=2 a2=7 a3=1 a4=3 a5=6 a6=9
[3,9,20,null,null,15,7]  →  a0=3 a1=9 a2=20 a5=15 a6=7
```

The tracer's BFS must use the same cursor rules as `parseBinaryTree`.
Object identity stays on the tagged `TreeNode` for the whole run, so pointer swaps change topology, not ids.
Grid cells are `a1.2` (pane, row, column), and graph nodes are addressed by label as `$label`.

## Files

- `src/core/trace.ts` - parse the trace line or manual protocol into frames, resolve refs, carry `links` / `deleted`
- `src/core/traceWire.ts` - sentinel, trace line extraction, stripping trace lines from `/check` bodies
- `src/core/traceCases.ts` - pick the trace text for the selected test case
- `src/core/scene.ts` - scene topology (`initialTopology`, `visibleIds`, `layoutKeyOf`) and the DOT scene model
- `src/core/parse/binaryTree.ts`, `src/core/parse/naryTree.ts`, `src/core/parse/linkedList.ts`, `src/core/parse/randomList.ts`, `src/core/parse/graph.ts` - the id contract the tracer mirrors
- `src/main-world/instrument.ts` - Python tracer and Run-body rewrite
- `src/main-world/inject.ts` - apply the rewrite on fetch/XHR Run and strip trace lines from responses
- `src/main-world/runResult.ts` - pull stdout out of `/check`
- `src/panel/traceOverlay.ts` - mark SVG nodes / matrix cells
- `src/panel/graphMorph.ts` - FLIP slide between Graphviz layouts
- `src/panel/TracePlayback.tsx` - play / step / scrub
- `src/panel/GraphView.tsx` - apply overlay / morph after layout
- `src/core/dot/emit.ts` - `graphy://cell/<pane>/<r>/<c>` hrefs on matrix cells

## What this does not do yet

- Auto-trace Python 2, C++, Java, JS or any language other than `python3`
- Topology changes from the manual protocol
- Submit (payload is never rewritten)

## Later, if we outgrow inject-on-Run

- **JS injector** on the same hook
- **Local replay** when we want step-through without a judge round-trip
- **Input vs output morph** from the return value (no trace needed)
