#!/usr/bin/env node
// Approximate Kent Spaces row-construction cost with a large fixture. This is
// not a GPU frame profiler; it is the pre-check required before considering
// list virtualization.
const fs = require('fs');
const vm = require('vm');

function element() {
  const target = { childNodes: [] };
  const proxy = new Proxy(target, {
    get(obj, prop) {
      if (prop === 'child') return (child) => { obj.childNodes.push(child); return proxy; };
      if (prop === 'children') return (children) => { obj.childNodes.push(...children); return proxy; };
      if (prop === 'when') return (cond, fn) => (cond ? fn(proxy) : proxy);
      if (prop === 'hover' || prop === 'active' || prop === 'focus') return (fn) => { if (typeof fn === 'function') fn(proxy); return proxy; };
      if (prop in obj) return obj[prop];
      return () => proxy;
    },
    set(obj, prop, value) { obj[prop] = value; return true; },
  });
  return proxy;
}

function loadKent(fixture) {
  const path = 'mods/kent/main.js';
  let source = fs.readFileSync(path, 'utf8');
  source = source.replace(/^import[^\n]*\n/gm, '');
  source = source.replace('export default class Spaces', 'class Spaces');
  source = source.replace(/export function /g, 'function ');
  source = `(function() {\n${source}\nreturn { Spaces, readStore, machineStore };\n})()`;
  const storage = {};
  const sharedStorage = {};
  const colors = new Proxy({}, { get: () => '#000000' });
  const context = {
    console, require, process, Date, Math, JSON, Promise, Set, Map, Number, String, Boolean, Array, Object, RegExp, Error, Intl,
    URL, URLSearchParams, TextEncoder, TextDecoder, setTimeout, clearTimeout,
    View: class {},
    div: element, svg: element, v_flex: element, h_flex: element,
    Input: { new: () => element() },
    InputState: { new: () => ({ on() {}, focus() {}, release() {}, value: () => '', set_selected_range() {} }) },
    ScrollHandle: function () { return { scrollToItem() {}, scrollToBottom() {}, offset: () => ({ x: 0, y: 0 }) }; },
    iconChip: () => element(),
    checkKentUpdate() {},
    spaces: () => fixture.spaces,
    machines: () => fixture.machines,
    panes: () => fixture.panes,
    agents: () => fixture.agents,
    terminals: () => fixture.terminals ?? [],
    run() {},
    openOverlay() {}, closeOverlay() {}, props: () => ({}),
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: { connect: async () => { throw new Error('bench has no core'); } },
    theme: () => colors,
    shared: (key) => sharedStorage[key],
    setShared(key, value) { if (value === undefined) delete sharedStorage[key]; else sharedStorage[key] = value; },
    watchFolder() {}, window: () => ({ visible: true }), layout: () => 'bench',
    nextCommand: async () => 'done', checking: () => false,
    settings: () => ({}), setBadge() {}, setWindowTitle() {},
    appHome: () => '/tmp', readTextFile: async () => null, writeTextFile: async () => {}, pickFiles: async () => [],
    notify() {}, localStorage: {
      getItem: (k) => storage[k] ?? null,
      setItem: (k, v) => { storage[k] = String(v); },
      removeItem: (k) => { delete storage[k]; },
    },
  };
  context.globalThis = context;
  return vm.runInNewContext(source, context, { filename: path });
}

function fixture(count = 200, groupCount = 20, machineCount = 5) {
  const machineNames = [null, ...Array.from({ length: machineCount - 1 }, (_, i) => `m${i + 1}`)];
  const machines = machineNames.slice(1).map((name) => ({ name, layout: 'ready', version: '0.1.23', temporary: false }));
  const spaces = [];
  const panes = [];
  for (let i = 0; i < count; i += 1) {
    const machine = machineNames[i % machineCount];
    const id = machine ? `${machine}/sp${i}` : `sp${i}`;
    spaces.push({ id, machine, folder: `/work/repo${i % 25}`, name: `space-${i}`, branch: `branch-${i % 9}`, tabs: [`tab${i}`], active: i === 0 });
    panes.push({ id: `p${i}`, space: id, machine, terminal: `t${i}`, cwd: `/work/repo${i % 25}`, program: 'zsh' });
  }
  return { machines, spaces, panes, agents: [], terminals: [] };
}

function seedGroups(kent, fixture, groupCount = 20) {
  const machineNames = [null, ...fixture.machines.map((m) => m.name)];
  for (const machine of machineNames) {
    const st = kent.machineStore(machine);
    const ids = fixture.spaces.filter((s) => (s.machine ?? null) === machine).map((s) => s.id.split('/').pop());
    const groups = [];
    const membership = {};
    for (let i = 0; i < groupCount; i += 1) {
      const id = `${machine ?? 'local'}-g${i}`;
      groups.push({ id, name: `Group ${i}`, folded: false });
      membership[id] = [];
    }
    ids.forEach((id, i) => membership[groups[i % groupCount].id].push(id));
    st.loaded = true;
    st.version = 1;
    st.data = { groups, in: membership, defaultFolded: false, projects: [] };
  }
}

function prepareView(kent, fixture) {
  const view = new kent.Spaces();
  Object.assign(view, {
    git: {}, checked: {}, unsure: new Set(), pending: new Set(), busy: {}, ready: {}, at: {},
    watching: new Map(), shown: new Set(fixture.spaces.map((s) => s.id)), born: {},
    pressed: null, over: null, overGroup: null, overGroupMachine: null, ringKey: null, ringMachine: null,
    ringToken: null, overUngroup: false, positionOf: {}, seen: [], listItems: [], caption: null,
    reconnecting: {}, machines: fixture.machines, folded: new Set(), parkedFolded: new Set(),
    filtering: false, filterText: '', sidePx: 268, dense: false, showParked: true,
    newSpaceRequests: [], creating: null, list: null,
  });
  return view;
}

function runBench(count = 200) {
  const data = fixture(count);
  const kent = loadKent(data);
  seedGroups(kent, data);
  const view = prepareView(kent, data);
  const store = kent.readStore();
  const theme = {};
  let constructed = 0;
  const originalRow = view.row.bind(view);
  view.row = (...args) => { constructed += 1; return originalRow(...args); };
  const rows = () => view.grouped(theme, false, data.spaces, data.panes, data.machines, store, new Map());
  rows();
  const rowsConstructed = constructed;
  if (rowsConstructed !== count) throw new Error(`bench constructed ${rowsConstructed} rows for ${count} spaces`);
  constructed = 0;
  for (let i = 0; i < 20; i += 1) rows();
  const times = [];
  for (let i = 0; i < 100; i += 1) {
    const start = performance.now();
    rows();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  const pick = (p) => times[Math.min(times.length - 1, Math.floor(times.length * p))];
  const result = { spaces: count, rowsConstructed, iterations: times.length, medianMs: +pick(0.5).toFixed(3), p95Ms: +pick(0.95).toFixed(3), maxMs: +times[times.length - 1].toFixed(3) };
  console.log(JSON.stringify(result, null, 2));
  if (result.p95Ms < 8) console.log('p95 is below the 8 ms threshold: keep the simple non-virtualized Spaces list.');
  else console.log('p95 is at/above 8 ms: virtualization candidates should be investigated, Agents first.');
}

runBench(Number(process.argv[2] || 200));
