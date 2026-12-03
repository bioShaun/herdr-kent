// Agents in grouped or priority views; parents take their most urgent sub-agent's place.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, checking, settings } from "herdr";
import { iconChip } from "./icon-chip.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;
// A row in the priority view reads "space · detail". The detail is drawn only where it can
// say something: with less room than this (about seven characters), or less than all of it
// takes, the space name keeps the line. The tooltip has the detail either way.
const DETAIL_MIN = 56;
const LONG_NAME = 16;
const REVEAL_MACHINE_KEY = "kent.reveal-machine";
const MIGRATE_RETRY = 5000;
// A 13px Latin glyph is about 7.8 wide; CJK and emoji take a full em (about 13).
// Before the row reports its real room, this keeps a short CJK detail from being
// treated as if it had Latin's narrower width.
const CHAR = 7.8;
const charPx = (cp) => {
  if (cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f)) return 0;
  if ((cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x1ab0 && cp <= 0x1aff)
    || (cp >= 0x1dc0 && cp <= 0x1dff) || (cp >= 0x20d0 && cp <= 0x20ff)
    || (cp >= 0xfe20 && cp <= 0xfe2f)) return 0;
  return ((cp >= 0x1100 && cp <= 0x115f)
    || cp === 0x2329 || cp === 0x232a
    || (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f)
    || (cp >= 0xac00 && cp <= 0xd7a3)
    || (cp >= 0xf900 && cp <= 0xfaff)
    || (cp >= 0xfe10 && cp <= 0xfe19)
    || (cp >= 0xfe30 && cp <= 0xfe6f)
    || (cp >= 0xff00 && cp <= 0xff60)
    || (cp >= 0xffe0 && cp <= 0xffe6)
    || (cp >= 0x1f000 && cp <= 0x1faff)
    || (cp >= 0x20000 && cp <= 0x3fffd)) ? 13 : CHAR;
};
const textPx = (text) => {
  let px = 0;
  for (const ch of text) px += charPx(ch.codePointAt(0));
  return px;
};

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  const isNarrow = (width ?? Infinity) < 160;
  if (!isNarrow) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !isNarrow);
  run("layout.resize", { id: "sidebar", px: isNarrow ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

// Drops what an agent puts before its title: a status glyph or spinner and the separator
// after it ("✦  Working", "⠋ - Thinking"), and Codex's blinking "[ ! ] " / "[ . ] " mark.
// Stops at an opening bracket or quote, so a title that starts with one ("[web] login") keeps it,
// and at an emoji ("🔴 login", "❤️ deploy"), except for known status marks.
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]\uFE0F?(?=\s)|(?!(?:\p{Emoji}\uFE0F|[#*]\u20E3))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((l?.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== (l?.terminal ?? l?.address) && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
// A kept sub-agent (one with a pane) is in agents() too: it keeps its own status, done included.
const kidStatus = (k, listed) => {
  if (listed.has(k.address)) return listed.get(k.address);
  const s = k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
  { id: "machine", label: "Grouped by machine", icon: "server" },
];

function machineOf(a) {
  return typeof a?.address === "string" && a.address.includes("/") ? a.address.split("/")[0] : null;
}

function machineTitle(a) {
  return machineOf(a) ?? "This computer";
}

function revealAgentMachine(a) {
  setShared(REVEAL_MACHINE_KEY, { machine: machineOf(a), at: Date.now() });
}
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// Program artwork uses the same visible-bound icon chip as Kent's spaces rows.
// No explicit color: tintable glyphs follow the chip's own theme rule, exactly
// as in the spaces list, so the same program reads the same in both lists.
function icon(p, t, size) {
  return iconChip(p, t, { slot: size + 4, max: size + 2 });
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    // Folded sub-agents and groups survive restarts. A stale id is harmless: it
    // simply matches nothing in the next list.
    try {
      const saved = JSON.parse(localStorage.getItem("folded") ?? "[]");
      this.folded = new Set(Array.isArray(saved) ? saved.filter((id) => typeof id === "string") : []);
    } catch { this.folded = new Set(); }
    // Each agent's last state and when it changed (ms), kept across restarts.
    try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    try { this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]"); } catch { this.pendingPins = []; }
    if (!Array.isArray(this.pendingPins)) this.pendingPins = [];
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    // Address -> when this session last tried to migrate it to the core.
    this.migratingPins = new Map();
    // What each row leaves after its space name (the layout reports it), and the unit the
    // layout reports sizes in, by the 28px time box.
    this.room = new Map();
    this.pxScale = 0;
    if (!checking()) cx.timer.every(30000, (cx) => cx.notify());
  }

  saveFolded() {
    try { localStorage.setItem("folded", JSON.stringify([...this.folded])); } catch {}
  }

  // What the row leaves after its name, for the detail: the layout reports the detail's box
  // once laid out, empty or filled. The unit of reported sizes is read two ways by the kit's
  // notes, so the time box's known 28px is the yardstick. A change redraws the row.
  detailRoom(address, size, cx) {
    this.room ??= new Map();
    const scale = this.pxScale || Number(settings().zoom) || 1;
    const room = size.width / scale;
    if (Math.abs(room - (this.room.get(address) ?? -1)) < 0.5) return;
    if (this.room.size > 2000) this.room.clear();
    this.room.set(address, room);
    cx.notify();
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin. A failed
  // write is retried: the old Set kept the address forever after one attempt.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const now = Date.now();
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      const attempted = this.migratingPins.get(address);
      if (attempted === undefined || now - attempted > MIGRATE_RETRY) {
        this.migratingPins.set(address, now);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (!pending.length) this.migratingPins.clear();
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  rank(a) {
    return RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(29)
        .px(8)
        .gap(8)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(13).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  peek(addr, focus = addr) {
    const live = terminals().some((terminal) => terminal.address === addr && terminal.state === "live");
    if (live) run("terminal.peek", { terminal: addr });
    else run("pane.focus", { terminal: focus });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(kidsByParent, addr, lead = [], seen = new Set([addr])) {
    const kids = kidsByParent.get(addr) ?? [];
    return kids.flatMap((k, i) => {
      if (seen.has(k.address)) return [];
      const nextSeen = new Set(seen);
      nextSeen.add(k.address);
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(kidsByParent, k.address, [...lead, last ? "" : "│"], nextSeen),
      ];
    });
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, t, 14);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .when(!on, (el) => el.hover((s) => s.bg(t.hover)))
      .on_click(() => (this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address)))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    const kidsByParent = new Map();
    for (const k of all) {
      if (k.state !== "live" || !k.parent) continue;
      let group = kidsByParent.get(k.parent);
      if (!group) kidsByParent.set(k.parent, group = []);
      group.push(k);
    }
    const treeCache = new Map();
    const subsOf = (addr) => {
      let cached = treeCache.get(addr);
      if (!cached) treeCache.set(addr, cached = this.tree(kidsByParent, addr));
      return cached;
    };
    // A kept sub-agent (one with a pane) is in agents() too: where a tree shows
    // it, it gets no row of its own, unless it's pinned.
    const nested = new Set(collapsed ? [] : list.flatMap((a) => subsOf(a.address).map((s) => s.t.address)));
    list = list.filter((a) => a.pinned || !nested.has(a.address));
    const tabCounts = new Map();
    for (const a of list) tabCounts.set(a.tab, (tabCounts.get(a.tab) ?? 0) + 1);
    const byPriority = sort.id === "priority";
    const byMachine = sort.id === "machine";
    // A helper's done is its own row's news: it doesn't pull a working parent out of Working.
    const kidRank = (k) => { const s = kidStatus(k, this.listed); return RANK[s === "done" ? "idle" : s] ?? 0; };
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...subsOf(a.address).map((s) => kidRank(s.t)))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    if (byMachine) {
      list = [...list].sort((x, y) => {
        const mx = machineTitle(x);
        const my = machineTitle(y);
        if (mx === my) return 0;
        if (mx === "This computer") return -1;
        if (my === "This computer") return 1;
        return mx.localeCompare(my);
      });
    }
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);
    list = [...pinned, ...rest];
    setAgentOrder(list.map((a) => a.address));

    const withKids = (a, i) => {
      const subs = collapsed ? [] : subsOf(a.address);
      const r = row(a, i, subs);
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          this.saveFolded();
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const rowInfo = new Map(list.map((a) => {
      const machine = machineOf(a);
      const more = detail.get(a.address);
      const full = byPriority || byMachine || a.pinned;
      const name = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      const tail = a.address.includes("/") ? a.address.slice(a.address.indexOf("/") + 1) : a.address;
      return [a.address, {
        machine,
        more,
        full,
        name,
        key: JSON.stringify([machine ?? "", name]),
        candidates: [more, label(a), a.pane_name, a.tab_name, tail],
      }];
    }));
    const peersByName = new Map();
    for (const a of list) {
      const info = rowInfo.get(a.address);
      const rows = peersByName.get(info.key);
      if (rows) rows.push(a);
      else peersByName.set(info.key, [a]);
    }
    const candidateSets = new Map(list.map((a) => [a.address, new Set(rowInfo.get(a.address).candidates)]));

    const row = (a, i, subs = []) => {
      const pic = icon(a.program, t, 16);
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .mx(6)
          .px(2)
          .rounded(6)
          .flex_none()
          .items_center()
          .gap(4)
          .when(a.focused, (el) => el.bg(t.selected))
          .when(!a.focused, (el) => el.hover((s) => s.bg(t.hover)))
          .on_click(() => { revealAgentMachine(a); run("pane.focus", { pane: a.pane }); })
          .tooltip([machine, a.space_name || label(a)].filter(Boolean).join(" · "))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(a.focused ? t.foreground : t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      const eye = div()
        .id(`peek-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip("Peek without switching spaces")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          this.peek(a.address);
        })
        .child(svg("mods/kent-agents/eye.svg").size(13));
      const attention = a.status === "blocked" || a.status === "done";
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, machine, pinned) the row names its space.
      const info = rowInfo.get(a.address);
      const full = info.full;
      const name = info.name;
      let shownMore = more;
      const peers = peersByName.get(info.key) ?? [a];
      const nameClash = peers.length > 1;
      if (nameClash) {
        const cands = info.candidates.filter(Boolean);
        shownMore = cands.find((c) => peers.every((p) => p.address === a.address || !candidateSets.get(p.address).has(c))) || cands[cands.length - 1] || more;
      }
      const tip = [machine, name, shownMore].filter(Boolean).join(" · ");
      const detailText = (full || nameClash) && shownMore ? `\u00b7 ${shownMore}` : "";
      const room = this.room?.get(a.address);
      const showDetail = Boolean(detailText) && (nameClash || room === undefined || room >= Math.min(DETAIL_MIN, textPx(detailText)));
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(28)
        .flex_none()
        .relative()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.selected).child(div().absolute().left(3).top(6).bottom(6).w(2).rounded(1).bg(t.accent)))
        .when(!a.focused, (el) => el.hover((s) => s.bg(t.hover)))
        .cursor_pointer()
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => { revealAgentMachine(a); run("pane.focus", { pane: a.pane }); })
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            this.saveFolded();
            cx.notify();
          })).child(pic)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          // A long name is cut in the middle: its end often tells agents apart ("…-manager"),
          // and the tooltip has the whole of it.
          .child(div().min_w(0).max_w(showDetail ? 120 : 200).truncate()
            .when(name.length > LONG_NAME, (el) => el.text_ellipsis_middle())
            .text_color(idle ? t.muted : t.foreground).tooltip(tip).child(name))
          // The detail's box stays whether or not the text is in it: it is how the row learns
          // what the name leaves.
          .when(Boolean(detailText), el => el.child(div().id(`ag-detail-${a.address}`).flex_1().min_w(0).truncate().text_color(t.dim)
            .on_size_change((size, cx) => this.detailRoom(a.address, size, cx))
            .when(showDetail, box => box.child(detailText)))))
        .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        // The action slot is fixed-width so hover controls never move the row; the inner
        // time box is still 28px wide, the yardstick detailRoom uses for reported sizes.
        .child(h_flex().id(`ag-when-${a.address}`).w(46).flex_none().items_center().justify_end()
          .when(this.hovered === a.address || attention, el => el.child(eye))
          .when(this.hovered === a.address, el => el.child(pin))
          .when(this.hovered !== a.address && Boolean(when), el => el.child(div().w(28).flex_none().text_right().text_size(11).text_color(t.dim)
            .on_size_change((size) => { if (size.width > 0) this.pxScale = size.width / 28; })
            .child(duration(now - when)))))
        .child(this.status(t, a, byPriority && !isPinned));
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : byMachine ? `m-${machineTitle(a)}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : byMachine ? machineTitle(a) : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g, index) => {
      const open = !this.folded.has(g.id);
      const topRank = g.members.reduce((m, a) => Math.max(m, rankOf(a) ?? 0), 0);
      const top = { 4: "blocked", 3: "done", 2: "working", 1: "idle" }[topRank] ?? null;
      return h_flex()
        .id(g.id)
        .px(8)
        .mt(index === 0 ? 2 : 5)
        .mb(1)
        .h(24)
        .flex_none()
        .gap(6)
        .items_center()
        .rounded(6)
        .text_size(11)
        .font_semibold()
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          this.saveFolded();
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(10).flex_none().text_color(t.dim))
        .child(div().flex_1().min_w(0).truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || !open, (el) => el.child(div().flex_none().text_size(10.5).text_color(t.dim).child(String(g.members.length))))
        .when(!open && !byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)));
    };
    const rows = collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g, index) => [header(g, index), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))]);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(36)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Agents"))
            .child(
              div()
                .id("ag-sort")
                .size(24)
                .flex_none()
                .flex()
                .items_center()
                .justify_center()
                .rounded(6)
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.bg(t.hover).text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "kent-agents", kind: "popup", width: 200, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(16).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("hover").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
