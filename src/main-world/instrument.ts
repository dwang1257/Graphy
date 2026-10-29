import { COUNT_NAMES, EDGE_NAMES, GRAPH_NAMES } from "../core/parse/graph.js";
import { MATRIX_NAMES } from "../core/parse/matrix.js";
import { CELL_LIMIT, NODE_LIMIT } from "../core/limits.js";
import { MAX_TRACE_FRAMES } from "../core/trace.js";
import { PYTHON_SENTINEL } from "../core/traceWire.js";

export const GRAPHY_TRACE_MARK = "GRAPHY_TRACE_V2";
export const MAX_TRACE_STEPS = MAX_TRACE_FRAMES - 3;
export const MAX_TRACE_LINES = 100_000;

const py = (names: readonly string[]): string => JSON.stringify(names);

export const PYTHON_TRACER = `
# ${GRAPHY_TRACE_MARK}
def __graphy_install(G):
    import sys
    import builtins
    import functools
    from collections import deque
    from operator import is_
    from time import perf_counter

    S = "${PYTHON_SENTINEL}"
    LET = "abcdefghijklmnopqrstuvwxy"
    MAX_INPUT = ${NODE_LIMIT}
    MAX_CELLS = ${CELL_LIMIT}
    MAX_ALLOC = ${NODE_LIMIT * 2}
    MAX_STEPS = ${MAX_TRACE_STEPS}
    MAX_LINES = ${MAX_TRACE_LINES}
    MAX_SCAN = 1024
    MIN_MEMO = 16
    MAX_MEMO = 1024
    BUDGET = 0.25
    HEADROOM = 32
    WATCH = frozenset(("val", "left", "right", "next", "random", "children"))
    LINKS = ("left", "right", "next", "random")
    TREE = {"left": "<", "right": ">"}
    LIST = {"next": ">", "random": "<"}
    AXES = (("row", "col"), ("r", "c"), ("i", "j"), ("x", "y"))
    DELTAS = frozenset(("d", "dd", "delta", "off", "offset", "dir", "step", "move"))
    HEAP = frozenset(("heappush", "heappop", "heappushpop", "heapreplace", "heapify"))
    PREFIXES = frozenset(("", "n", "nn", "new", "next", "nxt", "s", "src", "start", "e", "end", "dst", "t", "target", "cur", "curr", "prev", "p", "old", "mid", "top", "bot", "bottom"))
    EDGES = frozenset(${py(EDGE_NAMES)})
    GRAPHS = frozenset(${py(GRAPH_NAMES)})
    COUNTS = frozenset(${py(COUNT_NAMES)})
    MATRICES = frozenset(${py(MATRIX_NAMES)})
    TR = {9: 95, 10: 95, 11: 95, 12: 95, 13: 95, 32: 95, 44: 95, 57344: 95}
    KEYS = {c: "%%%02X" % c for c in (9, 10, 11, 12, 13, 32, 37, 44, 61, 57344)}
    MISSING = object()
    NONE = frozenset()
    FN = type(__graphy_install)
    HOME = sys._getframe(2)
    FILE = HOME.f_code.co_filename
    FIRST = HOME.f_lineno
    SKIP = set()
    METHODS = []
    WRAPS = []
    raw = object.__getattribute__

    class State(object):
        pass

    st = State()
    st.ast = None
    st.on = False
    st.busy = False
    st.depth = 0
    st.calls = 0
    st.patched = []
    st.saved = None
    st.memo = {}
    st.deadline = 0

    def reset(args):
        st.ids = {}
        st.keep = []
        st.kinds = {}
        st.visited = set()
        st.held = {}
        st.where = {}
        st.pending = []
        st.steps = []
        st.nsteps = 0
        st.lines = 0
        st.alloc = 0
        st.dead = set()
        st.live = set()
        st.shown = {}
        st.front = set()
        st.fframe = None
        st.lastf = None
        st.linked = False
        st.mutated = False
        st.grids = []
        st.pgrid = {}
        st.gnames = {}
        st.graphed = False
        st.glabels = set()
        st.nsnap = {}
        st.nraw = {}
        st.cshown = {}
        st.chold = {}
        st.ccur = None
        st.cframe = None
        st.cline = None
        st.heaps = {}
        st.closing = False
        st.cut = False
        st.top = None
        st.decl = []
        st.pframe = None
        st.args = args
        st.inputs = set(id(a) for a in args)
        st.me = args[0] if args else None
        st.kids = {}

    reset(())

    def dict_of(o):
        try:
            d = raw(o, "__dict__")
        except Exception:
            return None
        return d if type(d) is dict else None

    def shape(o):
        d = dict_of(o)
        if d is None or "val" not in d:
            return None
        if "left" in d or "right" in d:
            return "t"
        if "next" in d:
            return "l"
        if "children" in d:
            return "n"
        return None

    def learn(cls, k):
        if cls not in st.kinds and isinstance(cls, type) and cls.__module__ != "builtins":
            st.kinds[cls] = k

    def label(v, n=12, tr=TR):
        if v is MISSING:
            return ""
        try:
            s = v if type(v) is str else str(v)
        except Exception:
            s = "?"
        return s[:n].translate(tr)

    def gkey(v):
        return label(v, None, KEYS)

    def emit(op):
        if st.on or st.closing:
            st.pending.append(op)

    def flush():
        if st.pending:
            st.nsteps += 1
            st.steps.append(",".join(st.pending))
            st.pending = []
            if st.on and st.nsteps > MAX_STEPS:
                halt()

    def tag(o, r, k):
        st.ids[id(o)] = r
        st.keep.append(o)
        learn(type(o), k)

    def tag_tree(root, p):
        tag(root, p + "0", "t")
        n = 1
        cursor = 1
        q = deque([root])
        while q:
            d = dict_of(q.popleft()) or {}
            for f in ("left", "right"):
                c = d.get(f)
                slot = cursor
                cursor += 1
                if c is None or id(c) in st.ids or shape(c) is None:
                    continue
                tag(c, p + str(slot), "t")
                q.append(c)
                n += 1
                if n > MAX_INPUT:
                    return n
        return n

    def tag_nary(root, p):
        tag(root, p + "0", "n")
        seen = [root]
        q = deque(seen)
        while q and len(seen) <= MAX_INPUT:
            for c in kid_list(dict_of(q.popleft()) or {}):
                if c is not None and id(c) not in st.ids and shape(c) == "n":
                    tag(c, p + str(len(seen)), "n")
                    seen.append(c)
                    q.append(c)
        for o in seen:
            d = dict_of(o) or {}
            st.kids[st.ids[id(o)]] = kid_state(d, kid_refs(d, False))
        return len(seen)

    def kid_list(d):
        c = d.get("children")
        return c if type(c) is list or type(c) is tuple else ()

    def kid_state(d, s):
        c = d.get("children")
        return d, c, c[:] if type(c) is list else None, s

    def kid_refs(d, make):
        out = []
        for c in kid_list(d):
            cr = (ensure(c) if make else st.ids.get(id(c))) if type(c) in st.kinds else None
            if cr is not None:
                out.append(cr)
        return "|".join(out) or "-"

    def relink(d, r):
        s = kid_refs(d, True)
        old = st.kids.get(r)
        st.kids[r] = kid_state(d, s)
        if (old[3] if old else "-") == s:
            return
        emit(r + "*" + s)
        st.linked = True
        st.mutated = True

    def kids():
        if not st.alloc and not st.ast.kw:
            return
        moved = [r for r, (d, c, old, _) in st.kids.items() if d.get("children") is not c or (type(c) is list and c != old)]
        for r in moved:
            relink(st.kids[r][0], r)

    def tag_chain(o, p, k, out):
        n = 0
        while o is not None and id(o) not in st.ids and shape(o) == "l":
            d = dict_of(o) or {}
            tag(o, p + str(k), "l")
            out.append(label(d.get("val", MISSING)).replace("|", "_"))
            k += 1
            n += 1
            if n > MAX_INPUT:
                break
            o = d.get("next")
        return k, n

    def bind(k, p, name, out):
        if out == []:
            return
        s = ":" + k + p + "=" + (name if name.isascii() and name.isidentifier() else "")
        st.decl.append(s if out is None else s + "=" + "|".join(out))

    def is_grid(a, name=""):
        if type(a) is not list or not a:
            return False
        t = type(a[0])
        if t is not list and (t is not str or not a[0] or name not in MATRICES):
            return False
        w = len(a[0])
        return all(type(r) is t and len(r) == w for r in a)

    def graphish(name, a):
        if type(a) is not list or not all(type(r) is list for r in a):
            return False
        if name in EDGES:
            return all(2 <= len(r) <= 3 for r in a)
        if name in GRAPHS:
            n = len(a)
            return all(type(x) is int and 0 <= x <= n for r in a for x in r)
        return ragged(a)

    def ragged(a):
        if type(a) is not list or len(a) < 2 or not all(type(r) is list for r in a):
            return False
        if len(set(len(r) for r in a)) < 2:
            return False
        n = len(a)
        return all(type(x) is int and 0 <= x <= n for r in a for x in r)

    def tag_graph(o):
        q = deque([o])
        n = 0
        while q:
            x = q.popleft()
            if id(x) in st.ids:
                continue
            d = dict_of(x) or {}
            lb = gkey(d.get("val", MISSING))
            st.ids[id(x)] = "$" + lb
            st.keep.append(x)
            st.glabels.add(lb)
            n += 1
            if n > MAX_INPUT:
                return False
            for y in d.get("neighbors") or ():
                if id(y) not in st.ids:
                    q.append(y)
        return True

    def graph_labels(name, a):
        edges = name in EDGES
        for i in range(len(a)):
            row = a[i]
            if not edges:
                st.glabels.add(str(i))
            if type(row) is not list:
                continue
            for x in (row[:2] if edges else row):
                if type(x) is int or type(x) is str:
                    st.glabels.add(gkey(x))

    def tag_args(args, names):
        total = 0
        for i in range(1, min(len(args), len(LET) + 1)):
            a = args[i]
            p = LET[i - 1] if i > 1 else ""
            name = names[i] if i < len(names) else ""
            k = shape(a)
            if k == "t":
                if id(a) not in st.ids:
                    total += tag_tree(a, p)
                    bind("t", p, name, None)
            elif k == "n":
                if id(a) not in st.ids:
                    total += tag_nary(a, p)
                    bind("n", p, name, None)
            elif k == "l":
                out = []
                total += tag_chain(a, p, 0, out)[1]
                bind("l", p, name, out)
            elif type(a) is list and a and len(a) <= MAX_INPUT and all(e is None or shape(e) == "l" for e in a):
                k = 0
                out = []
                for e in a:
                    if e is not None:
                        k, n = tag_chain(e, p, k, out)
                        total += n
                bind("l", p, name, out)
            elif type(a) is not list and "neighbors" in (dict_of(a) or ()):
                if not tag_graph(a):
                    return False
                st.graphed = True
            elif graphish(name, a):
                if len(a) <= MAX_INPUT * 4:
                    graph_labels(name, a)
                    st.graphed = True
            elif is_grid(a, name) and sum(len(r) for r in a) <= MAX_CELLS:
                g = grid_of(a, p)
                st.grids.append(g)
                st.gnames[name] = g
            if total > MAX_INPUT:
                return False
        if st.graphed:
            for i in range(1, min(len(args), len(names))):
                v = args[i]
                if names[i] in COUNTS and type(v) is int and 0 <= v <= MAX_INPUT:
                    st.glabels.update(str(x) for x in range(v + 1))
        return True

    def prepare():
        if st.ast is None:
            st.ast = analyze()
        for key, bases in st.ast.bases.items():
            best = None
            for nm, cnt in bases.items():
                g = st.gnames.get(nm) or st.gnames.get(st.ast.alias.get(nm))
                if g is not None and (best is None or cnt > best[0]):
                    best = (cnt, g)
            if best is not None:
                st.pgrid[key] = best[1]

    def names_node(fn):
        try:
            ann = str(fn.__annotations__.get("return"))
        except Exception:
            return False
        return "TreeNode" in ann or "ListNode" in ann

    def alloc(o, k, v):
        if st.alloc >= MAX_ALLOC:
            halt()
            return None
        r = "z" + str(st.alloc)
        st.alloc += 1
        st.ids[id(o)] = r
        st.keep.append(o)
        st.mutated = True
        emit("+" + k + r + "=" + label(v))
        return r

    def arrow(k, f):
        if k == "t":
            return TREE.get(f)
        return LIST.get(f)

    def ensure(o):
        r = st.ids.get(id(o))
        if r is not None:
            return r
        k = st.kinds.get(type(o))
        d = dict_of(o)
        if k is None or d is None:
            return None
        r = alloc(o, k, d.get("val", MISSING))
        todo = [(o, r, k)] if r is not None else []
        while todo:
            x, xr, xk = todo.pop()
            if xk == "n":
                relink(dict_of(x) or {}, xr)
                continue
            xd = dict_of(x) or {}
            for f in LINKS:
                ch = arrow(xk, f)
                c = xd.get(f)
                if ch is None or c is None:
                    continue
                cr = st.ids.get(id(c))
                if cr is None:
                    ck = st.kinds.get(type(c))
                    cd = dict_of(c)
                    if ck is None or cd is None:
                        continue
                    cr = alloc(c, ck, cd.get("val", MISSING))
                    if cr is None:
                        return r
                    todo.append((c, cr, ck))
                emit(xr + ch + cr)
        return r

    def wrote(o, k, name, value, first):
        r = st.ids.get(id(o))
        if r is None:
            d = dict_of(o) or {}
            r = alloc(o, k, value if name == "val" else d.get("val", MISSING))
            if r is None or name == "val":
                return
        elif name == "val":
            emit(r + "=" + label(value))
            return
        if name == "children":
            relink(dict_of(o) or {}, r)
            return
        ch = arrow(k, name)
        if ch is None:
            return
        if value is None:
            if not first:
                emit(r + ch + "-")
                st.linked = True
            return
        c = ensure(value)
        if c is not None:
            emit(r + ch + c)
            st.linked = True
            st.mutated = True

    def hooks(k, osa, fallback):
        def graphy_get(self):
            try:
                v = raw(self, "__dict__")["val"]
            except KeyError:
                if fallback is MISSING:
                    raise AttributeError("val")
                v = fallback
            if st.on and not st.busy:
                r = st.ids.get(id(self))
                if r is not None:
                    visit(r)
            return v

        def graphy_put(self, v):
            raw(self, "__dict__")["val"] = v

        def graphy_drop(self):
            del raw(self, "__dict__")["val"]

        def graphy_set(self, name, value):
            if not st.on or st.busy or name not in WATCH:
                osa(self, name, value)
                return
            st.busy = True
            try:
                d = dict_of(self)
                old = MISSING if d is None else d.get(name, MISSING)
                osa(self, name, value)
                if old is not value:
                    try:
                        wrote(self, k, name, value, old is MISSING)
                    except Exception:
                        halt()
            finally:
                st.busy = False

        return property(graphy_get, graphy_put, graphy_drop), graphy_set

    def patch():
        for cls, k in list(st.kinds.items()):
            d = cls.__dict__
            if "__slots__" in d:
                continue
            for v in d.values():
                if type(v) is FN:
                    SKIP.add(id(v.__code__))
            saved_val = d.get("val", MISSING)
            saved_set = d.get("__setattr__", MISSING)
            prop, setter = hooks(k, cls.__setattr__, saved_val)
            try:
                setattr(cls, "val", prop)
                setattr(cls, "__setattr__", setter)
            except Exception:
                restore(cls, saved_val, saved_set)
                continue
            st.patched.append((cls, saved_val, saved_set))

    def restore(cls, saved_val, saved_set):
        for name, saved in (("val", saved_val), ("__setattr__", saved_set)):
            try:
                if saved is MISSING:
                    if name in cls.__dict__:
                        delattr(cls, name)
                else:
                    setattr(cls, name, saved)
            except Exception:
                pass

    def unpatch():
        while st.patched:
            restore(*st.patched.pop())

    def stop():
        if st.on:
            st.on = False
            sys.settrace(st.saved)
        st.saved = None
        st.memo = {}
        unpatch()

    def halt():
        if st.on:
            flush()
            st.cut = True
            stop()

    def gather(v, out, deep):
        t = type(v)
        if t in st.kinds:
            out.append(v)
        elif deep and (t is list or t is tuple or t is set or t is frozenset or t is deque):
            if len(v) <= MAX_SCAN:
                for e in v:
                    gather(e, out, deep - 1)
        elif deep and t is dict:
            if len(v) <= MAX_SCAN:
                for kk, e in v.items():
                    gather(kk, out, deep - 1)
                    gather(e, out, deep - 1)

    def reach(roots):
        seen = set()
        kinds = st.kinds
        while roots:
            o = roots.pop()
            i = id(o)
            if i in seen:
                continue
            seen.add(i)
            d = dict_of(o)
            if d is None:
                continue
            for f in LINKS:
                c = d.get(f)
                if c is not None and type(c) in kinds:
                    roots.append(c)
            roots.extend(c for c in kid_list(d) if type(c) in kinds)
        return seen

    def liveness(f, ret):
        roots = []
        for a in st.args[1:]:
            gather(a, roots, 2)
        me = dict_of(st.me)
        if me:
            for v in me.values():
                gather(v, roots, 2)
        g = f
        while g is not None and g is not st.top:
            for v in g.f_locals.values():
                gather(v, roots, 2)
            g = g.f_back
        if ret is not None:
            roots.append(ret)
        seen = reach(roots)
        dead = st.dead
        live = st.live
        for i, r in st.ids.items():
            if i in seen:
                dead.discard(r)
                live.add(r)
            elif r not in dead and (r[0] != "z" or (f is not None and r in live)):
                dead.add(r)
                emit("!" + r)

    def contents(v):
        n = len(v)
        if n == 0 or n > MAX_SCAN:
            return None
        kinds = st.kinds
        first = next(iter(v))
        if type(first) not in kinds and not (type(first) is tuple and any(type(x) in kinds for x in first)):
            return None
        ids = st.ids
        found = set()
        for e in v:
            r = ids.get(id(e))
            if r is not None:
                found.add(r)
            elif type(e) is tuple and len(e) <= 4:
                for x in e:
                    r = ids.get(id(x))
                    if r is not None:
                        found.add(r)
        return found

    def scan(fn, v, *arg):
        n = len(v)
        if n < MIN_MEMO or n > MAX_SCAN:
            return fn(v, *arg)
        key = (id(v), fn, arg)
        nids = len(st.ids)
        c = st.memo.get(key)
        if c is not None and c[0] is v and c[2] == nids and c[1] == v:
            return c[3]
        r = fn(v, *arg)
        if len(st.memo) >= MAX_MEMO:
            st.memo = {}
        st.memo[key] = (v, v.copy() if hasattr(v, "copy") else v, nids, r)
        return r

    def on_line(f):
        st.lines += 1
        if st.lines > MAX_LINES or (st.lines & 255 == 0 and perf_counter() > st.deadline):
            halt()
            return
        loc = f.f_locals
        ids = st.ids
        gridded = bool(st.grids)
        graphed = st.graphed
        if gridded:
            diff()
        if st.kids:
            kids()
        A = st.ast
        M = {}
        fr = set()
        held = {}
        heap = None
        for k, v in loc.items():
            r = ids.get(id(v))
            if r is not None:
                if k != "self" and k.isascii() and k.isidentifier():
                    M[k] = r
                continue
            t = type(v)
            if graphed and (t is int or t is str) and k in A.nodes:
                lb = gkey(v)
                if lb in st.glabels and within(A, k, f.f_lineno):
                    M[k] = "$" + lb
                continue
            if (t is list or t is deque or t is set or t is tuple) and id(v) not in st.inputs:
                if not v:
                    if k in st.held:
                        held[k] = NONE
                    continue
                popped = t is deque or k in A.popped
                found = scan(contents, v)
                if found:
                    if t is set:
                        held[k] = found
                    elif popped:
                        fr |= found
                elif graphed:
                    x = scan(nodeset, v, False) if t is set else flags(v) if t is list else None
                    if x is not None:
                        held[k] = x
                    elif popped:
                        if heap is None:
                            heap = heapy(f.f_code)
                        fr |= scan(nodeset, v, heap) or NONE
                elif gridded:
                    g, path = where(k)
                    x = scan(cellset, v, (g, None, False)) if t is set else marks(v, g) if t is list else None
                    if x is not None:
                        held[k] = x
                    elif popped:
                        if heap is None:
                            heap = heapy(f.f_code)
                        fr |= scan(cellset, v, (g, path, heap)) or NONE
        lost = False
        shown = st.shown
        heads = A.heads.get(f.f_lineno)
        if heads:
            for k in heads:
                if k in shown:
                    M[k] = shown[k]
                else:
                    M.pop(k, None)
        if M != shown:
            added = [k for k in M if shown.get(k) != M[k]]
            if added or f is st.pframe:
                if st.lastf is None:
                    added.reverse()
                for k in shown:
                    if k not in M:
                        emit("@" + k + "=-")
                for k in added:
                    emit("@" + k + "=" + M[k])
                news = set(M.values())
                lost = any(r not in news for r in shown.values())
                st.shown = M
                st.pframe = f
        if held:
            track(held)
        for k, r in M.items():
            if r[0] != "$" and shown.get(k) != r:
                visit(r)
            if st.lastf is None:
                break
        if gridded:
            cells(loc, f)
        if graphed:
            notes(loc)
        if fr or f is st.fframe:
            front = st.front
            if fr != front:
                for r in sorted(front - fr):
                    emit("&-" + r)
                for r in sorted(fr - front):
                    emit("&+" + r)
                st.front = fr
            st.fframe = f
        switched = f is not st.lastf
        st.lastf = f
        if st.linked or (st.mutated and (lost or switched)):
            st.linked = False
            liveness(f, None)
        flush()

    def unpoint():
        for k in list(st.shown) + list(st.cshown):
            emit("@" + k + "=-")
        st.shown = {}
        st.cshown = {}
        st.chold = {}

    def visit(c):
        if c not in st.visited:
            st.visited.add(c)
            emit(c)

    def unvisit(c):
        if c in st.visited and not any(c in refs for refs in st.held.values()):
            st.visited.discard(c)
            emit("-" + c)

    def track(held):
        hs = st.held
        gone = set()
        new = set()
        for k, refs in held.items():
            old = hs.get(k, NONE)
            if old is refs or old == refs:
                continue
            hs[k] = refs
            gone |= old - refs
            new |= refs - old
        for c in sorted(gone):
            unvisit(c)
        for c in sorted(new):
            visit(c)

    def where(k):
        w = st.where.get(k)
        if w is None:
            g = path = None
            for key, p in st.ast.used.get(k, ()):
                if key not in st.ast.akeys:
                    continue
                if g is None:
                    g = st.pgrid.get(key)
                if path is None:
                    path = p
            w = (g or st.grids[0], path)
            st.where[k] = w
        return w

    def within(A, k, line):
        spans = A.scoped.get(k)
        return spans is None or any(a <= line <= b for a, b in spans)

    def grid_of(a, p):
        g = State()
        g.obj = a
        g.pane = p
        g.snap = [r[:] if type(r) is list else r for r in a]
        g.orig = list(g.snap)
        return g

    def cid(g, r, c):
        return g.pane + str(r) + "." + str(c)

    def diff():
        for g in st.grids:
            obj = g.obj
            snap = g.snap
            for ri in range(min(len(obj), len(snap))):
                row = obj[ri]
                old = snap[ri]
                if row == old:
                    continue
                o = g.orig[ri]
                for ci in range(min(len(row), len(old))):
                    if row[ci] != old[ci]:
                        c = cid(g, ri, ci)
                        emit(c + "=" + label(row[ci]))
                        if ci < len(o) and row[ci] == o[ci]:
                            unvisit(c)
                        else:
                            visit(c)
                snap[ri] = row[:] if type(row) is list else row

    def inside(g, r, c):
        snap = g.snap
        return type(r) is int and type(c) is int and 0 <= r < len(snap) and 0 <= c < len(snap[r])

    def heapy(code):
        h = st.heaps.get(code)
        if h is None:
            h = not HEAP.isdisjoint(code.co_names)
            st.heaps[code] = h
        return h

    def at(e, path):
        for i in path[:-1]:
            if (type(e) is not tuple and type(e) is not list) or len(e) <= i:
                return None
            e = e[i]
        j = path[-1]
        if (type(e) is not tuple and type(e) is not list) or len(e) <= j + 1:
            return None
        return e[j], e[j + 1]

    def cellset(v, w):
        n = len(v)
        if n == 0 or n > MAX_SCAN:
            return None
        g, path, heap = w
        snap = g.snap
        width = len(snap[0]) if snap else 0
        out = set()
        m = None
        for e in v:
            t = type(e)
            if t is not tuple and t is not list:
                return None
            if m is None:
                m = len(e)
                if m < 2 or m > 4 or (t is list and n == len(snap) and m == width):
                    return None
            elif len(e) != m:
                return None
            if path is not None:
                rc = at(e, path)
                if rc is None:
                    return None
                r, c = rc
            else:
                r, c = (e[m - 2], e[m - 1]) if heap and m > 2 else (e[0], e[1])
            if not inside(g, r, c):
                return None
            out.add(cid(g, r, c))
        return out

    def marks(v, g):
        snap = g.snap
        n = len(v)
        if not v or n != len(snap) or type(v[0]) is not list or not v[0] or type(v[0][0]) is not bool:
            return None
        key = (id(v), g)
        c = st.memo.get(key)
        if c is None or c[0] is not v:
            if len(st.memo) >= MAX_MEMO:
                st.memo = {}
            c = st.memo[key] = [v, [None] * n, [NONE] * n, NONE]
        rows = c[1]
        if v != rows:
            sets = c[2]
            for ri in range(n):
                row = v[ri]
                if row != rows[ri]:
                    if type(row) is not list:
                        return None
                    rows[ri] = row[:]
                    sets[ri] = frozenset(cid(g, ri, ci) for ci in range(min(len(row), len(snap[ri]))) if row[ci] is True)
            c[3] = NONE.union(*sets)
        return c[3]

    def nodeset(v, heap):
        n = len(v)
        if n == 0 or n > MAX_SCAN:
            return None
        ids = st.ids
        out = set()
        for e in v:
            r = ids.get(id(e))
            if r is None:
                t = type(e)
                if t is tuple or t is list:
                    if not e:
                        return None
                    e = e[-1] if heap else e[0]
                    t = type(e)
                    r = ids.get(id(e))
                if r is None:
                    if t is not int and t is not str:
                        return None
                    lb = gkey(e)
                    if lb not in st.glabels:
                        return None
                    r = "$" + lb
            out.add(r)
        return out

    def flags(v):
        if not v or type(v[0]) is not bool or len(v) > MAX_SCAN:
            return None
        out = set()
        for i in range(len(v)):
            if v[i] is True:
                lb = str(i)
                if lb in st.glabels:
                    out.add("$" + lb)
        return out

    def same(a, b):
        return a is b or (a is not None and b is not None and len(a) == len(b) and all(map(is_, a, b)))

    def notes(loc):
        snaps = st.nsnap
        raws = st.nraw
        for k in st.ast.keyed:
            v = loc.get(k)
            if v is None or id(v) in st.inputs:
                continue
            if type(v) is list:
                if len(v) > MAX_SCAN or (v and type(v[0]) is bool):
                    continue
                ks = None
                vs = v
            elif isinstance(v, dict):
                if len(v) > MAX_SCAN:
                    continue
                ks = v
                vs = v.values()
            else:
                continue
            rw = raws.get(k)
            if rw is not None and same(rw[0], ks) and same(rw[1], vs):
                continue
            ks = None if ks is None else list(ks)
            vs = list(vs)
            raws[k] = (ks, vs)
            items = enumerate(vs) if ks is None else zip(ks, vs)
            cur = {}
            for key, val in items:
                tv = type(val)
                if tv is not int and tv is not float and tv is not str:
                    cur = None
                    break
                tk = type(key)
                if tk is int or tk is str:
                    lb = gkey(key)
                    if lb in st.glabels:
                        cur[lb] = label(val)
            if cur is None:
                continue
            old = snaps.get(k)
            if old == cur:
                continue
            old = old or {}
            for lb, s in cur.items():
                if old.get(lb) != s:
                    emit("%" + k + ":$" + lb + "=" + s)
            for lb in old:
                if lb not in cur:
                    emit("%" + k + ":$" + lb + "=")
            snaps[k] = cur

    def axis(name):
        for a, b in AXES:
            if name.endswith(a):
                return name[:-len(a)].rstrip("_").lower() not in DELTAS
        return True

    def analyze():
        import ast
        import inspect
        import textwrap
        A = State()
        A.axes = []
        A.loads = {}
        A.stores = {}
        A.bases = {}
        A.nodes = set()
        A.keyed = set()
        A.popped = set()
        A.deep = False
        A.kw = False
        A.scoped = {}
        A.heads = {}
        A.used = {}
        bound = set()
        strong = set()
        subs = []
        edged = set()
        alias = {}

        def name(e):
            return e.id if isinstance(e, ast.Name) else None

        def source(e):
            if isinstance(e, ast.Subscript) and isinstance(e.slice, ast.Slice):
                return source(e.value)
            if isinstance(e, ast.Call):
                f = e.func
                if isinstance(f, ast.Attribute) and f.attr == "copy" and not e.args:
                    return source(f.value)
                return source(e.args[0]) if owner_of(f) in ("list", "deepcopy") and len(e.args) == 1 else None
            if isinstance(e, ast.ListComp) and len(e.generators) == 1:
                g = e.generators[0]
                return source(g.iter) if name(g.target) and source(e.elt) == g.target.id else None
            return name(e)

        def leaves(t):
            if isinstance(t, ast.Name):
                return [t.id]
            if isinstance(t, (ast.Tuple, ast.List)):
                out = []
                for e in t.elts:
                    out.extend(leaves(e))
                return out
            return []

        def heapcall(f):
            return name(f) in HEAP or (isinstance(f, ast.Attribute) and f.attr in HEAP)

        def owner_of(e):
            return e.attr if isinstance(e, ast.Attribute) else name(e)

        def slots(e, path, out):
            if not isinstance(e, (ast.Tuple, ast.List)):
                return
            elts = e.elts
            for i in range(len(elts)):
                x = elts[i]
                if isinstance(x, (ast.Tuple, ast.List)):
                    slots(x, path + (i,), out)
                elif i + 1 < len(elts) and name(x) and name(elts[i + 1]):
                    out.append((name(x) + ":" + name(elts[i + 1]), path + (i,)))

        def entry(k, e):
            if k:
                slots(e, (), A.used.setdefault(k, []))

        def seed(k, e):
            if isinstance(e, ast.Call) and e.args:
                seed(k, e.args[0])
            elif isinstance(e, (ast.List, ast.Set, ast.Tuple)) and e.elts:
                entry(k, e.elts[0])

        def pair(elts, line, book, owner):
            if len(elts) != 2:
                return
            a, b = name(elts[0]), name(elts[1])
            if not a or not b or a == b or not axis(a) or not axis(b):
                return
            key = a + ":" + b
            if key not in A.bases:
                A.bases[key] = {}
                A.axes.append(key)
            if owner:
                A.bases[key][owner] = A.bases[key].get(owner, 0) + 1
                A.used.setdefault(owner, []).append((key, None))
            if book is A.loads:
                strong.add(key)
            book.setdefault(line, set()).add(key)

        for fn in METHODS:
            try:
                tree = ast.parse(textwrap.dedent(inspect.getsource(fn)))
            except Exception:
                A.kw = True
                continue
            base = fn.__code__.co_firstlineno - 1
            for n in ast.walk(tree):
                line = base + getattr(n, "lineno", 0)
                val = getattr(n, "value", None)
                if (isinstance(n, ast.Attribute) and n.attr == "children" and not isinstance(n.ctx, ast.Load)) or (isinstance(val, ast.Attribute) and val.attr == "children" and (isinstance(n, (ast.Attribute, ast.Assign, ast.NamedExpr)) or (isinstance(n, ast.Subscript) and not isinstance(n.ctx, ast.Load)))):
                    A.kw = True
                if isinstance(n, ast.Subscript):
                    i = name(n.slice)
                    if i:
                        subs.append((name(n.value), i))
                    if isinstance(n.value, ast.Subscript):
                        A.deep = True
                        pair((n.value.slice, n.slice), line, A.loads, owner_of(n.value.value))
                elif isinstance(n, ast.Tuple) and isinstance(n.ctx, ast.Load):
                    pair(n.elts, line, A.loads, None)
                elif isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Tuple):
                    if isinstance(n.value, ast.Call):
                        pair(n.targets[0].elts, line, A.stores, None)
                        c = n.value.func
                        if isinstance(c, ast.Attribute) and c.attr in ("pop", "popleft"):
                            entry(name(c.value), n.targets[0])
                        elif heapcall(c) and n.value.args:
                            entry(name(n.value.args[0]), n.targets[0])
                    elif isinstance(n.value, ast.Subscript) and name(n.value.value) in EDGES:
                        A.nodes.update(leaves(n.targets[0])[:2])
                elif isinstance(n, ast.Assign) and len(n.targets) == 1 and isinstance(n.targets[0], ast.Name):
                    seed(n.targets[0].id, n.value)
                    s = source(n.value)
                    if s and s != n.targets[0].id:
                        alias[n.targets[0].id] = s
                elif isinstance(n, ast.For):
                    span = (line, base + (n.end_lineno or n.lineno))
                    targets = leaves(n.target)
                    for v in targets:
                        A.scoped.setdefault(v, []).append(span)
                    A.heads.setdefault(line, set()).update(targets)
                    it = n.iter
                    fname = name(it.func) if isinstance(it, ast.Call) else None
                    if fname == "enumerate" and it.args and name(it.args[0]) in EDGES:
                        edged.update(targets[:1])
                    if fname not in ("enumerate", "zip") and isinstance(n.target, ast.Tuple):
                        pair(n.target.elts, line, A.stores, None)
                    if fname in ("sorted", "zip", "reversed", "list") and it.args:
                        it = it.args[0]
                    if isinstance(it, ast.Subscript):
                        A.nodes.update(targets[:1])
                    elif name(it) in EDGES:
                        A.nodes.update(targets[:2])
                elif isinstance(n, ast.Call):
                    f = n.func
                    if isinstance(f, ast.Attribute) and f.attr in ("pop", "popleft") and name(f.value):
                        A.popped.add(f.value.id)
                    elif heapcall(f) and n.args and name(n.args[0]):
                        A.popped.add(n.args[0].id)
                        if len(n.args) > 1:
                            entry(n.args[0].id, n.args[1])
                    elif isinstance(f, ast.Attribute) and f.attr in ("append", "appendleft", "add", "remove", "discard") and n.args:
                        entry(name(f.value), n.args[0])
            for n in ast.walk(tree):
                if isinstance(n, ast.arg):
                    bound.add(n.arg)
                elif isinstance(n, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
                    for t in (n.targets if isinstance(n, ast.Assign) else [n.target]):
                        bound.update(leaves(t))
                elif isinstance(n, ast.NamedExpr):
                    bound.update(leaves(n.target))
        for v in bound:
            A.scoped.pop(v, None)
        A.alias = {}
        for k in alias:
            v = k
            for _ in alias:
                v = alias.get(v, v)
            A.alias[k] = v
        A.axes = [k for k in A.axes if k in strong]
        A.akeys = set(A.axes)
        edged.update(i for owner, i in subs if owner in EDGES)
        for owner, i in subs:
            if owner not in EDGES and i != "_" and i not in edged:
                A.nodes.add(i)
        for owner, i in subs:
            if owner and owner not in EDGES and i in A.nodes:
                A.keyed.add(owner)
        return A

    def pairs(loc):
        out = {}
        used = set()
        first = st.grids[0]
        for key in st.ast.axes:
            a, b = key.split(":")
            rv = loc.get(a)
            cv = loc.get(b)
            if type(rv) is int and type(cv) is int:
                g = st.pgrid.get(key)
                if g is not None:
                    out[key] = cid(g, rv, cv) if inside(g, rv, cv) else None
                used.add(a)
                used.add(b)
        for k, rv in loc.items():
            if type(rv) is not int or k in used or not st.ast.deep:
                continue
            for a, b in AXES:
                if not k.endswith(a):
                    continue
                pre = k[:-len(a)]
                if pre.rstrip("_").lower() not in PREFIXES:
                    break
                for k2 in (pre + b, k.replace(a, b)):
                    cv = loc.get(k2)
                    if type(cv) is int and k2 not in used:
                        out[k + ":" + k2] = cid(first, rv, cv) if inside(first, rv, cv) else None
                        break
                break
        return out

    def cells(loc, f):
        A = st.ast
        line = f.f_lineno
        after = A.stores.get(st.cline, ()) if st.cframe is f else ()
        now = A.loads.get(line, ())
        st.cframe = f
        st.cline = line
        found = pairs(loc)
        shown = st.cshown
        hold = st.chold
        st.chold = {}
        moves = []
        gone = []
        stale = []
        lead = st.ccur in now
        for k, v in found.items():
            if v is None:
                if k in shown:
                    gone.append(k)
                continue
            if k in A.akeys:
                if k in now or k in after:
                    if shown.get(k) != v or (k in now and not lead):
                        moves.append(k)
                elif k in shown and shown[k] != v:
                    stale.append(k)
            elif shown.get(k) != v:
                if hold.get(k) == v:
                    moves.append(k)
                else:
                    st.chold[k] = v
        if moves:
            gone.extend(k for k in shown if k not in found)
            gone.extend(stale)
            moves.sort(key=lambda k: k in now)
        for k in gone:
            if k in shown:
                del shown[k]
                emit("@" + k + "=-")
        for k in moves:
            shown[k] = found[k]
            st.ccur = k
            emit("@" + k + "=" + found[k])

    def commit():
        for k, v in st.chold.items():
            st.cshown[k] = v
            st.ccur = k
            emit("@" + k + "=" + v)
        st.chold = {}

    def ltrace(frame, event, arg):
        if not st.on:
            return None
        if event == "return":
            st.level -= 1
        if st.busy:
            return ltrace
        if event == "line":
            st.busy = True
            try:
                on_line(frame)
            except Exception:
                halt()
            finally:
                st.busy = False
        elif event == "return" and frame.f_back is st.top:
            unpoint()
        elif event == "return":
            if st.grids and st.chold:
                commit()
            flush()
        return ltrace

    def rtrace(frame, event, arg):
        if not st.on:
            return None
        if event == "return":
            st.level -= 1
            if not st.busy:
                flush()
        return rtrace

    def gtrace(frame, event, arg):
        c = frame.f_code
        if c.co_filename != FILE or c.co_firstlineno >= FIRST:
            return None
        st.level += 1
        if st.level > sys.getrecursionlimit() - HEADROOM:
            halt()
            return None
        return rtrace if id(c) in SKIP else ltrace

    def begin(fn, args, frame):
        reset(args)
        for name, k in (("TreeNode", "t"), ("ListNode", "l")):
            learn(G.get(name), k)
        code = fn.__code__
        if not tag_args(args, code.co_varnames[:code.co_argcount]):
            return
        active = bool(st.grids) or st.graphed
        if not st.kinds and not active:
            return
        if not st.ids and not active and not names_node(fn):
            return
        prepare()
        patch()
        st.top = frame
        st.level = 0
        while frame is not None:
            st.level += 1
            frame = frame.f_back
        st.saved = sys.gettrace()
        st.on = True
        st.deadline = perf_counter() + BUDGET
        sys.settrace(gtrace)

    def settle(ret):
        for g in st.grids:
            snap = g.snap
            if len(ret) != len(snap) or any(len(ret[ri]) != len(snap[ri]) for ri in range(len(snap))):
                continue
            for k in list(st.cshown):
                emit("@" + k + "=-")
            st.cshown = {}
            for ri in range(len(snap)):
                for ci in range(len(snap[ri])):
                    if ret[ri][ci] != snap[ri][ci]:
                        emit(cid(g, ri, ci) + "=" + label(ret[ri][ci]))
            return

    def close_grids(ret):
        if st.grids:
            diff()
            commit()
            if is_grid(ret) and all(ret is not g.obj for g in st.grids):
                settle(ret)

    def finish(fn, ret, ok):
        cut = st.cut
        st.closing = (st.on or cut) and ok
        stop()
        try:
            if st.closing and cut:
                close_grids(ret)
            elif st.closing:
                if st.kids:
                    kids()
                for r in sorted(st.front):
                    emit("&-" + r)
                st.front = set()
                close_grids(ret)
                if ret is not None and type(ret) in st.kinds:
                    r = ensure(ret)
                    if r is not None:
                        liveness(None, ret)
                        emit("^" + r)
                elif ret is None and names_node(fn):
                    liveness(None, None)
                    emit("^-")
                elif st.linked:
                    liveness(None, None)
            flush()
            if st.steps:
                builtins.print(S + str(st.calls) + " " + " ".join(([",".join(st.decl)] if st.decl else []) + st.steps + (["~"] if cut else [])))
        except Exception:
            pass
        finally:
            st.calls += 1
            reset(())

    def swap(on):
        for name, fn, w in WRAPS:
            setattr(sol, name, w if on else fn)

    def wrap(fn):
        def __graphy_wrapped(*args, **kwargs):
            if st.depth:
                return fn(*args, **kwargs)
            st.depth = 1
            swap(False)
            ok = False
            ret = None
            try:
                try:
                    begin(fn, args, sys._getframe())
                except Exception:
                    stop()
                ret = fn(*args, **kwargs)
                ok = True
                return ret
            except BaseException as e:
                e.__traceback__ = e.__traceback__.tb_next
                raise
            finally:
                st.depth = 0
                swap(True)
                finish(fn, ret, ok)
        try:
            functools.update_wrapper(__graphy_wrapped, fn)
        except Exception:
            pass
        return __graphy_wrapped

    sol = G.get("Solution")
    if not isinstance(sol, type):
        return
    for name, attr in list(vars(sol).items()):
        if type(attr) is FN:
            METHODS.append(attr)
            if not name.startswith("_"):
                WRAPS.append((name, attr, wrap(attr)))
    swap(True)

__graphy_install(globals())
`;

export function instrumentPython(code: string): string {
  if (code.includes(GRAPHY_TRACE_MARK)) return code;
  const line = `exec(compile(${JSON.stringify(PYTHON_TRACER)}, "<graphy>", "exec"))`;
  return code.endsWith("\n") ? `${code}${line}\n` : `${code}\n${line}`;
}

export function instrumentRunBody(body: unknown): string | null {
  if (typeof body !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== "object" || parsed === null) return null;
    const run: Record<string, unknown> = { ...parsed };
    const code = run.typed_code;
    if (typeof code !== "string" || run.lang !== "python3" || code.includes(GRAPHY_TRACE_MARK)) return null;
    return JSON.stringify({ ...run, typed_code: instrumentPython(code) });
  } catch {
    return null;
  }
}
