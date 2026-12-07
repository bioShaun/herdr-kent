#!/usr/bin/env node
// Unit harness for Kent's per-machine group synchronization logic. It loads
// main.js in a vm with the Herdr API stubbed, so no Herdr app or core is touched.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const os = require('os');
const childProcess = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const MAIN = path.join(ROOT, 'mods', 'kent', 'main.js');
const STRINGS = path.join(ROOT, 'mods', 'kent', 'strings.js');
const STORE = 'kent.groups.v1';
const MIGRATED_KEY = 'kent.groups.sync.migrated';
const PENDING_KEY = 'kent.groups.pending.v1';
const VERSIONS_KEY = 'kent.groups.sync.versions';
const PROJECTS_KEY = 'kent.projects.v1';

function loadKent({ sharedData = {}, storage = {}, spacesList = [], machineList = [], agentsList = [], execImpl = null, runImpl = null, platform = null } = {}) {
  const hostCalls = { badge: [], title: [] };
  const strip = (text) => text
    .replace(/^import .*;\n/gm, '')
    .replace(/export function /g, 'function ')
    .replace(/export default class /, 'class ');
  // strings.js first: main.js calls tr() at module level through its table.
  let source = `${strip(fs.readFileSync(STRINGS, 'utf8'))}\n${strip(fs.readFileSync(MAIN, 'utf8'))}`;
  source += `\nglobalThis.__kent = {
    bareSpaceId, clientSpaceId, emptyMachineData, normalizeMachineData,
    readLegacyShared, legacyMachineData, mergeLegacyData, machineStore,
    syncMachineNames, readStore, writeLegacySnapshot, applyGroupIntent,
    enqueueGroupOp, restorePendingGroupOps, coreRpc, docGet, docSet,
    rebuildOptimistic, adoptRemote, processGroupOp, pruneMachineData,
    pendingGroupOps, clearPendingGroupOp, startGroupSync, stopGroupSync, groupSync, Spaces,
    readProjects, projectEntries, rememberProject, forgetProject, forgetProjectWithUndo, projectKeyOf, normPath,
    offerUndo, takeUndo, dismissUndo, liveUndo, onboardingHint,
    agentMachine, agentsOnMachine, firstAgentOnMachine, parkedMachineNames,
    rememberTemporaryMachines, isTemporaryMachine, parseGroupDocEvent, eventsLookUnsupported,
    waitGroupDocEvent, refreshGroupDocs, defaultGroupFor, startGroupDocEvents,
    fuzzyScore, fuzzyBest, portableGroupExport, validateGroupImport, importedSpaceMatch, validProjectTemplates,
    lang, setLang, tr,
  };`;

  const localStorage = {
    getItem(k) { return Object.prototype.hasOwnProperty.call(storage, k) ? storage[k] : null; },
    setItem(k, v) { storage[k] = String(v); },
    removeItem(k) { delete storage[k]; },
  };
  const context = {
    console,
    Date, Math, JSON, Set, Map, Promise, Array, Object, String, Number, Boolean, Error,
    localStorage,
    shared: (k) => sharedData[k],
    setShared: (k, v) => { sharedData[k] = v; },
    spaces: () => spacesList,
    machines: () => machineList, // the other machines' layout documents: this computer has no entry
    agents: () => agentsList,
    panes: () => [],
    run: runImpl || (() => {}),
    openOverlay: () => {}, closeOverlay: () => {}, props: () => null,
    exec: execImpl || (async () => ({ code: 1, stdout: '', stderr: 'exec not stubbed' })),
    hc: async () => ({ code: 0, stdout: '{}', stderr: '' }),
    theme: () => ({}),
    watchFolder: () => ({ cancel: () => {} }),
    window: () => ({ platform: platform ?? (process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'macos' : 'linux'), active: false, visible: true }),
    layout: () => null,
    nextCommand: async () => new Promise(() => {}),
    checking: () => false,
    setBadge: (text) => { hostCalls.badge.push(text); },
    setWindowTitle: (title) => { hostCalls.title.push(title); },
    appHome: () => '/tmp',
    readTextFile: async () => null,
    writeTextFile: async () => {},
    pickFiles: async () => [],
    notify: () => {},
    View: class {},
    div: () => { throw new Error('ui not available in test'); },
    svg: () => { throw new Error('ui not available in test'); },
    v_flex: () => { throw new Error('ui not available in test'); },
    h_flex: () => { throw new Error('ui not available in test'); },
    ScrollHandle: { new: () => ({}) },
    InputState: { new: () => ({}) },
    Input: { new: () => ({}) },
  };
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'main.js' });
  return { kent: context.__kent, sharedData, storage, context, hostCalls };
}

function fakeCore({ fail = null, conflictOnce = false } = {}) {
  const docs = new Map();
  let setCount = 0;
  const keyFor = (machine, name = 'kent.groups.v1') => `${name}\u0000${machine ?? ''}`;
  const getDoc = (machine, name = 'kent.groups.v1') => {
    const key = keyFor(machine, name);
    if (!docs.has(key)) docs.set(key, { value: null, version: 0 });
    return docs.get(key);
  };
  const exec = async (cmd, args) => {
    let input;
    if (cmd === 'sh') input = args[2];
    else if (cmd === 'powershell') input = args[2].match(/\$payload = @'\n([\s\S]*)'@\n/)?.[1];
    else throw new Error(`unexpected exec ${cmd}`);
    if (typeof input !== 'string') throw new Error('could not extract hc-connect input');
    const responses = [];
    for (const line of input.trim().split('\n')) {
      const request = JSON.parse(line);
      const respond = (result) => responses.push({ jsonrpc: '2.0', id: request.id, result });
      const error = (kind, message = kind, code = -32000) => responses.push({ jsonrpc: '2.0', id: request.id, error: { code, message, data: { kind } } });
      if (fail) {
        const failure = fail(request);
        if (failure) { error(failure.kind, failure.message, failure.code); continue; }
      }
      if (request.method === 'doc.get') {
        const doc = getDoc(request.params.on ?? null, request.params.name ?? 'kent.groups.v1');
        respond({ value: doc.value, version: doc.version });
      } else if (request.method === 'doc.set') {
        const doc = getDoc(request.params.on ?? null, request.params.name ?? 'kent.groups.v1');
        setCount += 1;
        if (conflictOnce && setCount === 1) {
          doc.value = { groups: [{ id: 'remote', name: 'Remote', folded: false }], in: { remote: [] }, defaultFolded: false, at: 1 };
          doc.version += 1;
          error('conflict');
        } else if (request.params.version !== doc.version) {
          error('conflict');
        } else {
          doc.value = request.params.value;
          doc.version += 1;
          respond({ version: doc.version });
        }
      } else {
        error('unknown_method', 'unknown method', -32601);
      }
    }
    return { code: 0, stdout: responses.map((r) => JSON.stringify(r)).join('\n') + '\n', stderr: '' };
  };
  return { exec, docs, getDoc };
}

async function testCanonical() {
  const { kent } = loadKent();
  assert.equal(kent.bareSpaceId('4090/spabc', '4090'), 'spabc');
  assert.equal(kent.bareSpaceId('gpu/spabc', '4090'), 'gpu/spabc');
  assert.equal(kent.clientSpaceId('spabc', '4090'), '4090/spabc');
  assert.equal(kent.clientSpaceId('spabc', null), 'spabc');
  const normalized = kent.normalizeMachineData({
    groups: [{ id: 'g1', name: 'One', folded: false }],
    in: { g1: ['4090/sp1', 'gpu/sp2', 'sp3', 'sp1', ''] },
    defaultFolded: true,
  }, '4090');
  assert.deepEqual(normalized.in.g1, ['sp1', 'sp3']);
}

async function testUnicodeRpc() {
  const core = fakeCore();
  const { kent } = loadKent({ execImpl: core.exec });
  await kent.docSet(null, { groups: [{ id: 'g', name: '代码 🖥️', folded: false }], in: { g: [] }, defaultFolded: false }, 0);
  const got = await kent.docGet(null);
  assert.equal(got.value.groups[0].name, '代码 🖥️');
}


async function testWindowsRpcPayloadShape() {
  const core = fakeCore();
  const { kent } = loadKent({ execImpl: core.exec, platform: 'windows' });
  await kent.docSet(null, { groups: [{ id: 'g', name: '代码', folded: false }], in: { g: [] }, defaultFolded: false }, 0);
  const got = await kent.docGet(null);
  assert.equal(got.value.groups[0].name, '代码');
}

async function testMigration() {
  const core = fakeCore();
  const sharedData = {
    [STORE]: {
      version: 1,
      groups: [{ id: 'legacyg', name: 'Work', machine: '4090', folded: true }],
      in: { legacyg: ['4090/sp1', 'sp2'] },
      defaultFolded: { '4090': true },
    },
  };
  const machineList = [{ name: '4090', layout: 'ready' }];
  const spacesList = [
    { id: '4090/sp1', machine: '4090' },
    { id: '4090/sp2', machine: '4090' },
  ];
  const { kent } = loadKent({ sharedData, machineList, spacesList, execImpl: core.exec });
  const st = kent.machineStore('4090');
  assert.equal(st.queue.length, 1, 'migration queued');
  await kent.processGroupOp(st, st.queue.shift());
  const doc = core.getDoc('4090');
  assert.equal(doc.version, 1);
  assert.deepEqual(doc.value.in.legacyg, ['sp1', 'sp2']);
  assert.equal(doc.value.defaultFolded, true);
  assert.equal(Boolean(sharedData[MIGRATED_KEY]?.['4090']), true);
  const view = kent.readStore();
  assert.deepEqual(view.in.legacyg, ['4090/sp1', '4090/sp2']);
}

async function testLegacyAliasMigration() {
  const { kent } = loadKent({
    sharedData: {
      [STORE]: {
        groups: [{ id: 'renamedg', name: 'Renamed machine', machine: '4090', folded: false }],
        in: { renamedg: ['oldalias/sp9'] },
      },
    },
  });
  assert.deepEqual(kent.legacyMachineData('4090').in.renamedg, ['sp9']);
}

async function testMigrationMergesByNameAndRemoteWins() {
  const core = fakeCore();
  const remote = core.getDoc('4090');
  remote.value = {
    groups: [{ id: 'remoteg', name: 'Work', folded: false }],
    in: { remoteg: ['sp1'] },
    defaultFolded: false,
    at: 1,
  };
  remote.version = 1;
  const sharedData = {
    [STORE]: {
      groups: [{ id: 'legacyg', name: 'Work', machine: '4090', folded: true }],
      in: { legacyg: ['4090/sp1', '4090/sp2'] },
      defaultFolded: { '4090': true },
    },
  };
  const machineList = [{ name: '4090', layout: 'ready' }];
  const spacesList = ['sp1', 'sp2'].map((id) => ({ id: `4090/${id}`, machine: '4090' }));
  const { kent } = loadKent({ sharedData, machineList, spacesList, execImpl: core.exec });
  const st = kent.machineStore('4090');
  kent.enqueueGroupOp('4090', { type: 'rename', id: 'legacyg', name: 'Work renamed' }, { label: 'rename' });
  await kent.processGroupOp(st, st.queue.shift());
  assert.equal(st.queue[0]?.intent.id, 'remoteg', 'migration rewrites queued intents to the merged group id');
  assert.equal(sharedData[PENDING_KEY]?.['4090']?.[0]?.intent?.id, 'remoteg', 'persisted pending intent is rewritten too');
  await kent.processGroupOp(st, st.queue.shift());
  const doc = core.getDoc('4090');
  assert.deepEqual(doc.value.groups.map((g) => g.id), ['remoteg'], 'same-named legacy group merges rather than duplicates');
  assert.equal(doc.value.groups[0].name, 'Work renamed', 'queued legacy rename survives the id merge');
  assert.equal(doc.value.groups[0].folded, false, 'remote group metadata wins');
  assert.deepEqual(doc.value.in.remoteg, ['sp1', 'sp2']);
  assert.equal(doc.value.defaultFolded, false, 'written remote default fold wins');
}

async function testCreateConflictAndIdentity() {
  const core = fakeCore({ conflictOnce: true });
  const machineList = [];
  const spacesList = [{ id: 'sp1', machine: null }];
  const { kent } = loadKent({ machineList, spacesList, execImpl: core.exec });
  const st = kent.machineStore(null);
  kent.enqueueGroupOp(null, { type: 'create', id: 'newg', name: 'Remote', space: 'sp1' }, { label: 'create' });
  assert.equal(st.queue.length, 1);
  await kent.processGroupOp(st, st.queue.shift());
  const doc = core.getDoc(null);
  const names = doc.value.groups.map((g) => [g.id, g.name]);
  assert.deepEqual(names, [['remote', 'Remote'], ['newg', 'Remote']]);
  assert.deepEqual(doc.value.in.newg, ['sp1']);
}

async function testMoveAndAssignAreCanonical() {
  const core = fakeCore();
  const machine = '4090';
  const machineList = [{ name: machine, layout: 'ready' }];
  const spacesList = ['sp1', 'sp2', 'sp3'].map((id) => ({ id: `${machine}/${id}`, machine }));
  const { kent } = loadKent({ machineList, spacesList, execImpl: core.exec });
  const st = kent.machineStore(machine);
  const ops = [
    { type: 'create', id: 'g1', name: 'One' },
    { type: 'create', id: 'g2', name: 'Two' },
    { type: 'create', id: 'g3', name: 'Three' },
    { type: 'assign', space: 'sp1', targetGroup: 'g1' },
    { type: 'assign', space: 'sp2', targetGroup: 'g1' },
    { type: 'assign', space: 'sp3', targetGroup: 'g1' },
    { type: 'move', id: 'g1', anchor: 'g2', afterAnchor: true },
    { type: 'assign', space: 'sp1', targetGroup: 'g1', targetId: 'sp3', after: true },
  ];
  for (const intent of ops) kent.enqueueGroupOp(machine, intent, { label: intent.type });
  while (st.queue.length) await kent.processGroupOp(st, st.queue.shift());
  const doc = core.getDoc(machine);
  assert.deepEqual(doc.value.groups.map((g) => g.id), ['g2', 'g1', 'g3']);
  assert.deepEqual(doc.value.in.g1, ['sp2', 'sp3', 'sp1']);
  const view = kent.readStore();
  assert.deepEqual(view.in.g1, ['4090/sp2', '4090/sp3', '4090/sp1']);
}

async function testPruneAndPendingRestore() {
  const core = fakeCore();
  const storage = {};
  const sharedData = {};
  const machineList = [];
  const spacesList = [{ id: 'sp-live', machine: null }];
  const first = loadKent({ sharedData, storage, machineList, spacesList, execImpl: core.exec });
  first.kent.enqueueGroupOp(null, { type: 'create', id: 'g1', name: 'One', space: 'sp-dead' }, { label: 'create' });
  assert.ok(JSON.stringify(sharedData[PENDING_KEY]).includes('g1'), 'operation persisted');
  const st = first.kent.machineStore(null);
  await first.kent.processGroupOp(st, st.queue.shift());
  assert.ok(!JSON.stringify(sharedData[PENDING_KEY] ?? {}).includes('g1'), 'successful operation cleared');
  const doc = core.getDoc(null);
  assert.deepEqual(doc.value.in.g1, [], 'dead space pruned when machine is ready');

  first.kent.enqueueGroupOp(null, { type: 'rename', id: 'g1', name: 'Renamed' }, { label: 'rename' });
  assert.ok(JSON.stringify(sharedData[PENDING_KEY]).includes('rename'), 'offline operation persisted');
  const second = loadKent({ sharedData, storage, machineList, spacesList, execImpl: core.exec });
  const restored = second.kent.machineStore(null);
  assert.equal(restored.queue.length, 1, 'pending operation restored');
  assert.equal(restored.data.groups.find((g) => g.id === 'g1')?.name, 'Renamed', 'restored operation is optimistic');
  await second.kent.processGroupOp(restored, restored.queue.shift());
  assert.equal(core.getDoc(null).value.groups.find((g) => g.id === 'g1')?.name, 'Renamed', 'restored operation replays');
}

async function testReplayedSuccessfulOperationIsIdempotent() {
  const core = fakeCore();
  const machineList = [];
  const spacesList = [{ id: 'sp1', machine: null }];
  const { kent } = loadKent({ machineList, spacesList, execImpl: core.exec });
  const st = kent.machineStore(null);
  const intent = { type: 'create', id: 'g1', name: 'One', space: 'sp1' };
  kent.enqueueGroupOp(null, intent, { label: 'create', id: 'fixed-op' });
  await kent.processGroupOp(st, st.queue.shift());
  const version = core.getDoc(null).version;
  kent.enqueueGroupOp(null, intent, { label: 'create', id: 'fixed-op' });
  await kent.processGroupOp(st, st.queue.shift());
  assert.equal(core.getDoc(null).version, version, 'exact replay does not rewrite or duplicate');
  assert.deepEqual(core.getDoc(null).value.in.g1, ['sp1']);
}


async function testRemoteAdoptionKeepsOptimisticQueue() {
  const core = fakeCore();
  const machineList = [];
  const spacesList = [{ id: 'sp1', machine: null }];
  const { kent } = loadKent({ machineList, spacesList, execImpl: core.exec });
  const st = kent.machineStore(null);
  kent.enqueueGroupOp(null, { type: 'create', id: 'localg', name: 'Local', space: 'sp1' }, { label: 'create' });
  const remoteValue = kent.normalizeMachineData({
    groups: [{ id: 'remoteg', name: 'Remote', folded: false }],
    in: { remoteg: [] },
    defaultFolded: false,
    at: 1,
  }, null);
  const remoteDoc = core.getDoc(null);
  remoteDoc.value = remoteValue;
  remoteDoc.version = 1;
  kent.adoptRemote(st, remoteValue, 1);
  assert.deepEqual(st.data.groups.map((g) => g.id), ['remoteg', 'localg'], 'remote adoption rebuilds queued optimistic operations');
  assert.deepEqual(st.data.in.localg, ['sp1']);
  await kent.processGroupOp(st, st.queue.shift());
  assert.deepEqual(core.getDoc(null).value.groups.map((g) => g.id), ['remoteg', 'localg']);
}


async function testCoreResetRepair() {
  const core = fakeCore();
  const machineList = [];
  const spacesList = [{ id: 'sp1', machine: null }];
  const { kent, sharedData } = loadKent({ machineList, spacesList, execImpl: core.exec });
  const st = kent.machineStore(null);
  kent.enqueueGroupOp(null, { type: 'create', id: 'g1', name: 'One', space: 'sp1' }, { label: 'create' });
  await kent.processGroupOp(st, st.queue.shift());
  assert.equal(core.getDoc(null).version, 1);

  const doc = core.getDoc(null);
  doc.value = null;
  doc.version = 0;
  kent.adoptRemote(st, kent.normalizeMachineData(null, null), 0);
  assert.equal(st.queue.length, 0, 'one out-of-order regression is ignored');
  st.regressionSince = Date.now() - 20000;
  kent.adoptRemote(st, kent.normalizeMachineData(null, null), 0);
  assert.equal(st.queue[0]?.migration, true, 'sustained regression queues a repair migration');
  assert.equal(Boolean(sharedData[MIGRATED_KEY]?.['']), false, 'repair resets the migration marker');
  await kent.processGroupOp(st, st.queue.shift());
  assert.deepEqual(core.getDoc(null).value.in.g1, ['sp1'], 'repair restores grouped membership');
  assert.equal(core.getDoc(null).value.groups[0]?.name, 'One');
  assert.equal(Boolean(sharedData[MIGRATED_KEY]?.['']), true, 'successful repair marks migration done');
}


async function testCoreResetDetectedAfterRestart() {
  const core = fakeCore();
  const machineList = [];
  const spacesList = [{ id: 'sp1', machine: null }];
  const sharedData = {
    [STORE]: {
      groups: [{ id: 'g1', name: 'One', machine: null, folded: false }],
      in: { g1: ['sp1'] },
      defaultFolded: {},
    },
    [MIGRATED_KEY]: { '': 1 },
    [VERSIONS_KEY]: { '': 5 },
  };
  const { kent } = loadKent({ sharedData, machineList, spacesList, execImpl: core.exec });
  const st = kent.machineStore(null);
  assert.equal(st.queue.length, 0, 'remembered migration is not repeated normally');
  const resetValue = { groups: [], in: {}, defaultFolded: false, at: 1 };
  const doc = core.getDoc(null);
  doc.value = resetValue;
  doc.version = 1;
  kent.adoptRemote(st, kent.normalizeMachineData(resetValue, null), 1);
  assert.equal(st.queue.length, 0, 'first low version only starts reset detection');
  st.regressionSince = Date.now() - 20000;
  kent.adoptRemote(st, kent.normalizeMachineData(resetValue, null), 1);
  assert.equal(st.queue[0]?.migration, true, 'restart-persisted version detects the reset');
  await kent.processGroupOp(st, st.queue.shift());
  assert.deepEqual(core.getDoc(null).value.in.g1, ['sp1']);
  assert.equal(sharedData[VERSIONS_KEY]?.[''], 2, 'new incarnation version replaces the old baseline');
}


async function testMutationQueuesBehindCoreResetRepair() {
  const core = fakeCore();
  const machineList = [];
  const spacesList = [{ id: 'sp1', machine: null }];
  const { kent } = loadKent({ machineList, spacesList, execImpl: core.exec });
  const st = kent.machineStore(null);
  kent.enqueueGroupOp(null, { type: 'create', id: 'g1', name: 'One', space: 'sp1' }, { label: 'create' });
  await kent.processGroupOp(st, st.queue.shift());
  const doc = core.getDoc(null);
  doc.value = null;
  doc.version = 0;

  kent.enqueueGroupOp(null, { type: 'fold', id: 'g1', folded: true }, { label: 'fold' });
  const fold = st.queue.shift();
  await kent.processGroupOp(st, fold);
  assert.equal(core.getDoc(null).version, 0, 'mutation is not written onto the reset document before repair');
  assert.equal(st.queue[0]?.migration, true, 'repair is first');
  assert.equal(st.queue[1]?.intent?.type, 'fold', 'the interrupted mutation is requeued behind repair');
  while (st.queue.length) await kent.processGroupOp(st, st.queue.shift());
  assert.equal(core.getDoc(null).value.groups.find((g) => g.id === 'g1')?.folded, true);
  assert.deepEqual(core.getDoc(null).value.in.g1, ['sp1']);
}

async function testPruneWaitsForReadyMachine() {
  const core = fakeCore();
  const machineList = [{ name: null, layout: 'unavailable' }];
  const { kent } = loadKent({ machineList, spacesList: [], execImpl: core.exec });
  kent.enqueueGroupOp(null, { type: 'create', id: 'g1', name: 'One', space: 'sp-dead' }, { label: 'create' });
  const st = kent.machineStore(null);
  await kent.processGroupOp(st, st.queue.shift());
  assert.deepEqual(core.getDoc(null).value.in.g1, ['sp-dead'], 'unavailable machine keeps membership');
}

async function testPruneThisComputerWithoutMachinesEntry() {
  // In a real app `machines()` never lists this computer, so its spaces come
  // straight from the running app and no layout entry has to be waited for.
  const core = fakeCore();
  const spacesList = [{ id: 'sp-live', machine: null }];
  const { kent } = loadKent({ machineList: [], spacesList, execImpl: core.exec });
  const local = { groups: [{ id: 'g1', name: 'One', machine: null, folded: false }], in: { g1: ['sp-dead', 'sp-live'] }, defaultFolded: false };
  assert.equal(kent.pruneMachineData(local, null), true, 'this computer prunes without a machines() entry');
  assert.deepEqual(local.in.g1, ['sp-live']);

  const remote = { groups: [{ id: 'g2', name: 'Two', machine: '4090', folded: false }], in: { g2: ['sp-x', 'sp-dead'] }, defaultFolded: false };
  const remoteSpaces = [{ id: '4090/sp-x', machine: '4090' }];
  assert.equal(kent.pruneMachineData(remote, '4090', remoteSpaces, [{ name: '4090', layout: 'unavailable' }]), false, 'a machine still loading keeps its members');
  assert.deepEqual(remote.in.g2, ['sp-x', 'sp-dead']);
}


async function testUnsupportedCoreIsDetected() {
  const core = fakeCore({ fail: () => ({ kind: 'needs_update', message: 'core does not support documents' }) });
  const { kent } = loadKent({ execImpl: core.exec });
  await assert.rejects(() => kent.docGet(null), (e) => {
    assert.equal(e.unsupported, true);
    return true;
  });
}

async function testMachineIsolation() {
  const core = fakeCore();
  const machineList = [{ name: '4090', layout: 'ready' }];
  const spacesList = [{ id: 'sp1', machine: null }, { id: '4090/sp1', machine: '4090' }];
  const { kent, sharedData } = loadKent({ machineList, spacesList, execImpl: core.exec });
  for (const machine of [null, '4090']) {
    kent.enqueueGroupOp(machine, { type: 'create', id: `g-${machine ?? 'local'}`, name: 'One', space: 'sp1' }, { label: 'create' });
    const st = kent.machineStore(machine);
    await kent.processGroupOp(st, st.queue.shift());
  }
  assert.deepEqual(core.getDoc(null).value.in['g-local'], ['sp1']);
  assert.deepEqual(core.getDoc('4090').value.in['g-4090'], ['sp1']);
  const view = kent.readStore();
  assert.deepEqual(view.in['g-local'], ['sp1']);
  assert.deepEqual(view.in['g-4090'], ['4090/sp1']);
  assert.equal(sharedData[STORE].groups.find((g) => g.id === 'g-4090')?.machine, '4090', 'compatibility snapshot keeps machine scope');
  assert.deepEqual(sharedData[STORE].in['g-4090'], ['4090/sp1'], 'compatibility snapshot uses client-facing ids');
}

async function testFoldRenameDeleteIntents() {
  const core = fakeCore();
  const machineList = [];
  const { kent } = loadKent({ machineList, spacesList: [], execImpl: core.exec });
  const st = kent.machineStore(null);
  const ops = [
    { type: 'create', id: 'g1', name: 'One' },
    { type: 'rename', id: 'g1', name: 'Renamed' },
    { type: 'fold', id: 'g1', folded: true },
    { type: 'fold', defaultGroup: true, folded: true },
    { type: 'delete', id: 'g1' },
  ];
  for (const intent of ops) kent.enqueueGroupOp(null, intent, { label: intent.type });
  while (st.queue.length) await kent.processGroupOp(st, st.queue.shift());
  const doc = core.getDoc(null).value;
  assert.deepEqual(doc.groups, []);
  assert.equal(doc.defaultFolded, true);
  assert.deepEqual(doc.in, {});
}

// The creation paths (top "New space", machine header +, Parked reopen) build
// the virtual default group from per-machine data, where defaultFolded is a
// boolean; machineRows builds it from readStore(), where it is a map keyed by
// machine. A folded default must read as folded in both shapes, or a new space
// lands hidden and nothing unfolds the group.
async function testDefaultGroupFoldedShapes() {
  const core = fakeCore();
  const { kent } = loadKent({ machineList: [], spacesList: [], execImpl: core.exec });
  const st = kent.machineStore(null);
  kent.enqueueGroupOp(null, { type: 'fold', defaultGroup: true, folded: true }, { label: 'fold default' });
  while (st.queue.length) await kent.processGroupOp(st, st.queue.shift());
  assert.equal(kent.defaultGroupFor(null, kent.machineStore(null).data).folded, true, 'per-machine boolean shape');
  assert.equal(kent.defaultGroupFor(null, kent.readStore()).folded, true, 'aggregate map shape');
  assert.equal(kent.defaultGroupFor('vps', kent.machineStore('vps').data).folded, false, 'unfolded machine, boolean shape');
  assert.equal(kent.defaultGroupFor('vps', kent.readStore()).folded, false, 'unfolded machine, map shape');
}

// The three destructive changes Kent offers to take back: a deleted group comes
// back in its place with its members in order, a forgotten Parked folder returns
// with its own timestamp, and a replacing import restores the whole document.
// The offer itself expires and can only be taken once.
async function testUndoDestructiveChanges() {
  const core = fakeCore();
  const spacesList = [
    { id: 's1', machine: null, folder: '/work/one', name: 'One', active: true },
    { id: 's2', machine: null, folder: '/work/two', name: 'Two', active: false },
  ];
  const { kent } = loadKent({ machineList: [], spacesList, execImpl: core.exec });
  const methods = kent.Spaces.prototype;
  const ctx = { machineOfGroup: methods.machineOfGroup, deleteGroup: methods.deleteGroup, applyImport: methods.applyImport };
  const drain = async () => {
    const st = kent.machineStore(null);
    while (st.queue.length) await kent.processGroupOp(st, st.queue.shift());
  };
  const shape = () => {
    const data = kent.machineStore(null).data;
    return { groups: data.groups.map((g) => g.id), in: data.in, projects: data.projects.map((p) => p.folder) };
  };

  kent.enqueueGroupOp(null, { type: 'create', id: 'g1', name: 'One' }, { label: 'create' });
  kent.enqueueGroupOp(null, { type: 'create', id: 'g2', name: 'Two' }, { label: 'create' });
  kent.enqueueGroupOp(null, { type: 'assign', space: 's1', targetGroup: 'g1' }, { label: 'assign' });
  kent.enqueueGroupOp(null, { type: 'assign', space: 's2', targetGroup: 'g1' }, { label: 'assign' });
  await drain();

  // A deleted group.
  ctx.deleteGroup('g1');
  await drain();
  assert.deepEqual(shape().groups, ['g2'], 'the group is gone');
  assert.ok(kent.liveUndo(), 'a delete offers a way back');
  kent.takeUndo();
  await drain();
  assert.deepEqual(shape().groups, ['g1', 'g2'], 'the group comes back where it was');
  assert.deepEqual(shape().in.g1, ['s1', 's2'], 'its members come back in order');
  assert.equal(kent.liveUndo(), null, 'taking the offer consumes it');

  // A forgotten Parked folder keeps its own place in the drawer. The clock is
  // pinned so the two entries have a defined order to return to.
  const realNow = Date.now;
  let clock = 1000;
  Date.now = () => clock;
  try {
    kent.rememberProject({ machine: null, folder: '/work/one', name: 'One', named: true, group: 'g1' });
    clock = 2000;
    kent.rememberProject({ machine: null, folder: '/work/two', name: 'Two', named: true, group: 'g2' });
  } finally {
    Date.now = realNow;
  }
  await drain();
  assert.deepEqual(shape().projects, ['/work/two', '/work/one'], 'newest first');
  const entry = kent.projectEntries(null).find((p) => p.folder === '/work/one');
  assert.equal(kent.forgetProjectWithUndo(null, entry), true);
  await drain();
  assert.deepEqual(shape().projects, ['/work/two']);
  kent.takeUndo();
  await drain();
  assert.deepEqual(shape().projects, ['/work/two', '/work/one'], 'the forgotten folder returns to its own place');
  assert.equal(kent.projectEntries(null).find((p) => p.folder === '/work/one')?.group, 'g1', 'and to its own group');

  // A replacing import.
  const before = shape();
  ctx.applyImport({ groups: [{ id: 'h1', name: 'Imported', folded: false }], in: { h1: [] }, defaultFolded: true, projects: [] }, null, true);
  await drain();
  assert.deepEqual(shape().groups, ['h1'], 'the import replaced everything');
  kent.takeUndo();
  await drain();
  assert.deepEqual(shape(), before, 'the whole document is back');

  // An offer that is not taken goes away on its own.
  ctx.deleteGroup('g2');
  await drain();
  assert.ok(kent.liveUndo());
  const laterNow = Date.now;
  try {
    Date.now = () => laterNow() + 60000;
    assert.equal(kent.liveUndo(), null, 'an old offer is not offered');
  } finally {
    Date.now = laterNow;
  }
  kent.dismissUndo();
  assert.equal(kent.liveUndo(), null);
}

async function testStrings() {
  const { kent } = loadKent({});
  assert.equal(kent.lang(), 'en', 'English is the default');
  assert.equal(kent.tr('spaces'), 'Spaces');
  assert.equal(kent.tr('agentsWaiting', { n: 3 }), '3 agents waiting on you');
  assert.equal(kent.tr('menuMoveTo', { name: 'work' }), 'Move to work');
  assert.equal(kent.tr('noSuchKey'), 'noSuchKey', 'an unknown key shows itself rather than nothing');
  assert.equal(kent.tr('menuMoveTo'), 'Move to {name}', 'a missing parameter leaves its placeholder');

  assert.equal(kent.setLang('zh'), 'zh', 'the language switches');
  assert.equal(kent.tr('spaces'), '空间');
  assert.equal(kent.tr('agentsWaiting', { n: 3 }), '3 个 agent 在等你');
  assert.equal(kent.tr('menuMoveTo', { name: 'work' }), '移到 work');
  assert.equal(kent.tr('noSuchKey'), 'noSuchKey');

  kent.setLang('fr');
  assert.equal(kent.lang(), 'en', 'an unsupported language falls back to English');
}

async function testOnboardingHint() {
  const spacesList = [
    { id: 's1', machine: null, folder: '/work/one', name: 'One', active: true },
    { id: 's2', machine: null, folder: '/work/two', name: 'Two', active: false },
    { id: 's3', machine: null, folder: '/work/three', name: 'Three', active: false },
  ];
  const first = loadKent({ spacesList });
  assert.equal(first.kent.onboardingHint({ groups: [] }, spacesList), true, 'an ungrouped list of several spaces is told how');
  assert.equal(first.kent.onboardingHint({ groups: [] }, spacesList.slice(0, 2)), false, 'a list too short to group says nothing');
  assert.equal(first.kent.onboardingHint({ groups: [{ id: 'g1' }] }, spacesList), false, 'a grouped list needs no hint');
  assert.equal(first.sharedData['kent.onboarding-dismissed'], 1, 'and never asks again once a group exists');
  assert.equal(first.kent.onboardingHint({ groups: [] }, spacesList), false, 'even after the last group is deleted');

  const dismissed = loadKent({ spacesList, sharedData: { 'kent.onboarding-dismissed': 1 } });
  assert.equal(dismissed.kent.onboardingHint({ groups: [] }, spacesList), false, 'a dismissed hint stays dismissed');
}

async function testKeyboardNavigation() {
  const core = fakeCore();
  const spacesList = [
    { id: 's1', machine: null, folder: '/work/one', name: 'One', active: true },
    { id: 's2', machine: null, folder: '/work/two', name: 'Two', active: false },
  ];
  const runCalls = [];
  const { kent } = loadKent({ spacesList, execImpl: core.exec, runImpl: (cmd, args) => runCalls.push([cmd, args]) });
  const methods = kent.Spaces.prototype;
  const cx = { notify() {}, stop_propagation() {} };
  const ctx = Object.assign(Object.create(methods), {
    navKey: null,
    activeAt: 2,
    listItems: [
      { machineHead: true, machine: null, h: 26 },
      { groupHead: true, group: 'g1', machine: null, h: 30 },
      { id: 's1', group: 'g1', machine: null, h: 28 },
      { id: 's2', group: 'g1', machine: null, h: 28 },
      { parkedHead: true, machine: null, h: 30 },
      { machine: null, h: 28 }, // a row nothing can be done with
    ],
    scroll: { scroll_to_item() {} },
    folded: new Set(),
    parkedFolded: new Set(),
  });
  const drain = async () => {
    const st = kent.machineStore(null);
    while (st.queue.length) await kent.processGroupOp(st, st.queue.shift());
  };
  kent.enqueueGroupOp(null, { type: 'create', id: 'g1', name: 'One' }, { label: 'create' });
  kent.enqueueGroupOp(null, { type: 'create', id: 'g2', name: 'Two' }, { label: 'create' });
  await drain();

  // The cursor appears on the active row, then walks the drawn list and stops at its ends.
  assert.equal(ctx.navMove(1, cx), true);
  assert.equal(ctx.navKey, 'row:s1', 'the first press lands on the active row');
  ctx.navMove(1, cx);
  assert.equal(ctx.navKey, 'row:s2');
  ctx.navMove(1, cx);
  assert.equal(ctx.navKey, 'parked-head:', 'a row nothing can be done with is stepped over');
  assert.equal(ctx.navMove(1, cx), false, 'and the list ends there');
  ctx.navMove(-1, cx);
  ctx.navMove(-1, cx);
  ctx.navMove(-1, cx);
  assert.equal(ctx.navKey, 'group::g1');

  // Enter opens a row; on a header it folds.
  ctx.navMove(1, cx);
  ctx.navActivate(cx);
  assert.deepEqual(runCalls.at(-1), ['space.select', { id: 's1' }]);
  ctx.navFold(-1, cx);
  assert.equal(ctx.navKey, 'group::g1', 'a row goes up to its own group');
  ctx.navFold(-1, cx);
  await drain();
  assert.equal(kent.machineStore(null).data.groups.find((g) => g.id === 'g1').folded, true, 'left folds');
  ctx.navFold(1, cx);
  await drain();
  assert.equal(kent.machineStore(null).data.groups.find((g) => g.id === 'g1').folded, false, 'right unfolds');

  // Shift-arrows move a group past its neighbour and stop at the ends.
  ctx.navShift(1, cx);
  await drain();
  assert.deepEqual(kent.machineStore(null).data.groups.map((g) => g.id), ['g2', 'g1']);
  ctx.navShift(1, cx);
  await drain();
  assert.deepEqual(kent.machineStore(null).data.groups.map((g) => g.id), ['g2', 'g1'], 'the last group stays last');

  // Escape takes the cursor off, and a thing that is gone takes it with it.
  assert.equal(ctx.handleListKey({ key: 'escape', modifiers: {} }, cx), true);
  assert.equal(ctx.navKey, null);
  ctx.navMove(1, cx);
  ctx.listItems = ctx.listItems.filter((m) => m.id !== 's1');
  assert.equal(ctx.navItem(), null);
  assert.equal(ctx.handleListKey({ key: 'down', modifiers: {} }, cx), true);
  assert.equal(ctx.navKey, 'row:s2', 'the cursor falls back to the next thing it can name');

  // A filtering list keeps its own arrow keys.
  ctx.filtering = true;
  ctx.filterText = 'one';
  assert.equal(ctx.handleListKey({ key: 'down', modifiers: {} }, cx), true);
  assert.equal(ctx.navKey, 'row:s2', 'the filter keeps the arrows');
}

// The creation worker: folded targets unfold, plain double-clicks are dropped,
// the new space is identified by folder/name when given, placement after an
// anchor works in both directions, failures surface a notice, and a Parked
// reopen returns to its old group and leaves the drawer.
async function testSpaceCreationPaths() {
  const core = fakeCore();
  const spacesList = [];
  const runCalls = [];
  let nextId = 0;
  let insert = 'push';
  let createOnRun = true;
  const runImpl = (cmd, args) => {
    runCalls.push([cmd, args]);
    if (cmd === 'space.new' && createOnRun) {
      const space = { id: `n${++nextId}`, name: args.name ?? 'fresh', named: Boolean(args.name), folder: args.folder ?? '', machine: args.machine || null, active: true };
      if (insert === 'unshift') spacesList.unshift(space);
      else spacesList.push(space);
    }
  };
  const { kent } = loadKent({ machineList: [], spacesList, execImpl: core.exec, runImpl });
  const methods = kent.Spaces.prototype;
  const spawned = [];
  const cx = {
    sleep: async () => {},
    notify() {},
    timer: { after: () => {} },
    spawn(fn) { const p = fn(cx); spawned.push(p); return p; },
  };
  const settle = async () => { while (spawned.length) await spawned.shift(); };
  const ctx = {
    newSpaceRequests: [],
    creating: null,
    newSpaceWorker: false,
    notice: null,
    creatingFor: methods.creatingFor,
    newSpaceInGroup: methods.newSpaceInGroup,
    createSpaceInGroup: methods.createSpaceInGroup,
    createdSpace: methods.createdSpace,
    showNotice: methods.showNotice,
    assignToGroup: methods.assignToGroup,
    setGroupFolded: methods.setGroupFolded,
    machineForSpace: methods.machineForSpace,
    machineOfGroup: methods.machineOfGroup,
    groupOf: methods.groupOf,
    newSpaceHere: methods.newSpaceHere,
    openParked: methods.openParked,
  };
  const drain = async () => {
    const st = kent.machineStore(null);
    while (st.queue.length) await kent.processGroupOp(st, st.queue.shift());
  };
  const defaultG = () => kent.defaultGroupFor(null, kent.machineStore(null).data);

  // A folded default group unfolds once the space exists (machine header + path).
  kent.machineStore(null).data.defaultFolded = true;
  ctx.newSpaceInGroup(defaultG(), null, cx);
  await settle();
  assert.equal(runCalls[0][0], 'space.new');
  assert.equal(spacesList.length, 1);
  assert.equal(kent.machineStore(null).data.defaultFolded, false, 'folded default unfolds after creation');
  await drain();
  assert.ok(!core.getDoc(null).value?.defaultFolded, 'document does not keep default folded');

  // A plain click while the same target is creating is dropped; a folder request queues.
  ctx.creating = { group: null, machine: null };
  ctx.newSpaceWorker = true;
  ctx.newSpaceInGroup(defaultG(), null, cx);
  assert.equal(ctx.newSpaceRequests.length, 0, 'plain click while busy is dropped');
  ctx.newSpaceInGroup(defaultG(), null, cx, { folder: '/work/x' });
  assert.equal(ctx.newSpaceRequests.length, 1, 'a folder request is deliberate and queues');
  ctx.newSpaceRequests.length = 0;
  ctx.newSpaceWorker = false;
  ctx.creating = null;

  // Folder/name identify our space even when another client's is active.
  spacesList.length = 0;
  spacesList.push(
    { id: 'other', machine: null, folder: '/work/other', name: 'Other', active: true },
    { id: 'mine', machine: null, folder: '/work/mine/', name: 'Mine', active: false },
  );
  assert.equal(ctx.createdSpace(new Set(), { machine: null, folder: '/work/mine' }).id, 'mine', 'folder wins over active');
  assert.equal(ctx.createdSpace(new Set(), { machine: null, name: 'Mine' }).id, 'mine', 'name matches');
  assert.equal(ctx.createdSpace(new Set(), { machine: null }).id, 'other', 'without a hint the active new space wins');

  // Placement after an anchor, in both directions and the no-op case.
  const anchorCases = [
    { insert: 'unshift', start: ['a', 'b'], index: 2 },
    { insert: 'push', start: ['a', 'b'], index: 2 },
    { insert: 'push', start: ['a'], index: null },
  ];
  for (const c of anchorCases) {
    spacesList.length = 0;
    for (const id of c.start) spacesList.push({ id, machine: null, active: id === 'a', folder: '', name: id });
    insert = c.insert;
    runCalls.length = 0;
    await ctx.createSpaceInGroup({ group: null, machine: null, afterId: 'a', unfold: false }, cx);
    const move = runCalls.find(([cmd]) => cmd === 'space.move');
    if (c.index == null) assert.ok(!move, 'already adjacent: no move');
    else assert.ok(move && move[1].index === c.index, `move to ${c.index}, got ${move && move[1].index}`);
  }
  insert = 'push';

  // Failure shows a notice: the generic one, or the request's own.
  createOnRun = false;
  ctx.notice = null;
  await ctx.createSpaceInGroup({ group: null, machine: null, unfold: false }, cx);
  assert.equal(ctx.notice?.text, "Couldn't create the new space.");
  await ctx.createSpaceInGroup({ group: null, machine: null, unfold: false, notice: 'custom' }, cx);
  assert.equal(ctx.notice?.text, 'custom');
  createOnRun = true;

  // A folded named group: the space is assigned and the group unfolds.
  kent.enqueueGroupOp(null, { type: 'create', id: 'g1', name: 'One' }, { label: 'create' });
  kent.enqueueGroupOp(null, { type: 'fold', id: 'g1', folded: true }, { label: 'fold' });
  await drain();
  spacesList.length = 0;
  runCalls.length = 0;
  const g = kent.readStore().groups.find((x) => x.id === 'g1');
  assert.equal(g.folded, true);
  ctx.newSpaceInGroup(g, null, cx);
  await settle();
  await drain();
  const doc = core.getDoc(null).value;
  assert.deepEqual(doc.in.g1, [spacesList[0].id], 'new space assigned to the named group');
  assert.equal(doc.groups.find((x) => x.id === 'g1').folded, false, 'folded named group unfolds');

  // Parked reopen: back to the old group, folder/name passed, drawer entry gone.
  kent.rememberProject({ machine: null, folder: '/work/p', name: 'P', named: true, group: 'g1' });
  await drain();
  spacesList.length = 0;
  runCalls.length = 0;
  ctx.openParked(kent.projectEntries(null)[0], null, cx);
  await settle();
  await drain();
  assert.equal(runCalls[0][0], 'space.new');
  assert.equal(runCalls[0][1].folder, '/work/p');
  assert.equal(runCalls[0][1].name, 'P');
  assert.deepEqual(kent.projectEntries(null), [], 'reopened folder leaves the drawer');
  assert.deepEqual(core.getDoc(null).value.in.g1, [spacesList[0].id], 'back in its old group');

  // Top button: active space in default, folded default unfolds, new row below it.
  spacesList.length = 0;
  spacesList.push(
    { id: 'a', machine: null, active: true, folder: '', name: 'A' },
    { id: 'b', machine: null, active: false, folder: '', name: 'B' },
  );
  kent.machineStore(null).data.defaultFolded = true;
  runCalls.length = 0;
  ctx.newSpaceHere(cx);
  await settle();
  assert.equal(kent.machineStore(null).data.defaultFolded, false, 'top button unfolds folded default');
  const mv = runCalls.find(([cmd]) => cmd === 'space.move');
  assert.ok(mv && mv[1].index === 2, 'new space lands below the active one');
  ctx.creating = { group: 'g1', machine: null };
  ctx.newSpaceHere(cx);
  assert.equal(ctx.newSpaceRequests.length, 0, 'top button ignores clicks while the machine is creating');
  ctx.creating = null;
}

function testSyncWorkerAdoption() {
  const { kent } = loadKent();
  const makeCx = () => ({
    spawn: () => ({}),
    timer: { every: () => ({}) },
    notify: () => {},
  });
  const first = makeCx();
  const second = makeCx();
  kent.startGroupSync(first);
  const generation = kent.groupSync.generation;
  assert.equal(kent.groupSync.started, true);
  kent.startGroupSync(second);
  assert.equal(kent.groupSync.generation, generation, 'a live owner keeps the shared worker');
  kent.groupSync.heartbeat = 0;
  kent.startGroupSync(second);
  assert.ok(kent.groupSync.generation > generation, 'a surviving copy adopts a stale worker');
  kent.stopGroupSync();
  assert.equal(kent.groupSync.started, false);
}

async function testUnavailableStaysQueued() {
  const core = fakeCore({ fail: () => ({ kind: 'machine_unknown' }) });
  const { kent, sharedData } = loadKent({ execImpl: core.exec });
  const st = kent.machineStore('missing');
  kent.enqueueGroupOp('missing', { type: 'create', id: 'g1', name: 'One' }, { label: 'create' });
  assert.equal(st.queue.length, 1);
  await assert.rejects(() => kent.processGroupOp(st, st.queue[0]), /machine_unknown/);
  assert.ok(sharedData[PENDING_KEY], 'operation remains persisted for retry');
}

function isolatedCoreEnv() {
  const tmp = fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'kt-'));
  for (const dir of ['home', 'state', 'config', 'runtime']) fs.mkdirSync(path.join(tmp, dir), { recursive: true });
  fs.chmodSync(path.join(tmp, 'runtime'), 0o700);
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('HC_') || key.startsWith('HERDR_')) delete env[key];
  Object.assign(env, {
    HOME: path.join(tmp, 'home'),
    XDG_STATE_HOME: path.join(tmp, 'state'),
    XDG_CONFIG_HOME: path.join(tmp, 'config'),
    XDG_RUNTIME_DIR: path.join(tmp, 'runtime'),
    HC_SESSION: `kt${process.pid.toString(36)}`,
  });
  return { tmp, env };
}

function processExec(env) {
  return (cmd, args, options = {}) => new Promise((resolve, reject) => {
    childProcess.execFile(cmd, args, {
      env,
      timeout: options.timeout ?? 15000,
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error && error.killed) reject(error);
      else resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr });
    });
  });
}

async function testRealCoreRpc() {
  const { tmp, env } = isolatedCoreEnv();
  try {
    const { kent } = loadKent({ execImpl: processExec(env) });
    const value = {
      groups: [{ id: 'g1', name: '代码 🖥️', folded: false }],
      in: { g1: ['sp1', 'sp2'] },
      defaultFolded: true,
      at: 1,
    };
    const initial = await kent.docGet(null);
    assert.equal(initial.version, 0);
    assert.equal(initial.value, null);
    const written = await kent.docSet(null, value, 0);
    assert.equal(written.version, 1);
    const got = await kent.docGet(null);
    assert.deepEqual(got.value, value);
    await assert.rejects(() => kent.docSet(null, { bad: true }, 0), /version 1|conflict/i);
    console.log('isolated real-core document RPC/CAS integration passed');
  } finally {
    try { childProcess.execFileSync('hc', ['server', 'stop'], { env, encoding: 'utf8', timeout: 10000 }); } catch {}
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function testFilterAndParkedStore() {
  const { kent } = loadKent();
  const methods = kent.Spaces.prototype;
  const ctx = {
    filtering: true,
    filterText: ' code ',
    filterActive: methods.filterActive,
    rowMatches: methods.rowMatches,
    groupMatches: methods.groupMatches,
    projectMatches: methods.projectMatches,
  };
  assert.equal(ctx.filterActive(), true);
  assert.equal(ctx.rowMatches({ w: { name: 'Code editor', machine: null }, g: { repo: 'kent', branch: 'main' } }), true);
  assert.equal(ctx.rowMatches({ w: { name: 'Scratch', machine: null }, g: { repo: 'notes', branch: 'dev' } }), false);
  assert.equal(ctx.rowMatches({ w: { name: 'Remote', machine: '4090' }, g: null }), false);
  assert.equal(ctx.groupMatches({ name: 'Code tools' }), true);
  assert.equal(ctx.groupMatches({ name: 'Design' }), false);

  kent.rememberProject({ machine: 'm', folder: '/tmp/one/', name: 'One', named: true, group: 'g' });
  kent.rememberProject({ machine: 'm', folder: '/tmp/one', name: 'One again', named: true, group: 'g2' });
  const entries = kent.projectEntries('m');
  assert.equal(entries.length, 1, 'trailing slash is the same folder');
  assert.equal(entries[0].name, 'One again');
  assert.equal(entries[0].group, 'g2');
  assert.equal(kent.forgetProject('m', '/tmp/one/'), true);
  assert.equal(kent.projectEntries('m').length, 0);

  for (let i = 0; i < 55; i += 1) kent.rememberProject({ machine: null, folder: `/tmp/p${i}`, name: `p${i}` });
  assert.equal(kent.projectEntries(null).length, 50, 'the drawer is capped');

  assert.equal(kent.projectKeyOf('m', '/tmp/one/'), kent.projectKeyOf('m', '/tmp/one'));
  assert.equal(kent.normPath('/tmp/one//'), '/tmp/one');
}

async function testParkedFollowsMachineDocument() {
  const core = fakeCore();
  const clientA = loadKent({ machineList: [{ name: '4090', layout: 'ready' }], execImpl: core.exec });
  const a = clientA.kent;
  a.machineStore('4090');
  assert.equal(a.rememberProject({ machine: '4090', folder: '/work/site/', name: 'Site', group: 'g1' }), true);
  let st = a.machineStore('4090');
  while (st.queue.length) await a.processGroupOp(st, st.queue.shift());
  const doc = core.getDoc('4090');
  assert.equal(doc.value.projects.length, 1);
  assert.equal(doc.value.projects[0].folder, '/work/site/');
  assert.equal(doc.value.projects[0].name, 'Site');

  // A second client with an empty local drawer still sees the parked folder.
  const clientB = loadKent({ machineList: [{ name: '4090', layout: 'ready' }], execImpl: core.exec });
  const b = clientB.kent;
  b.machineStore('4090');
  const tasks = [];
  const cx = { spawn(fn) { const p = fn(cx); tasks.push(p); return p; }, notify() {} };
  b.refreshGroupDocs(cx, { hiddenOk: true });
  while (tasks.length) await tasks.shift();
  assert.deepEqual(b.projectEntries('4090').map((p) => p.folder), ['/work/site/']);
  assert.ok(clientB.storage[PROJECTS_KEY], 'the local fallback mirrors the document');

  // Forgetting it on B removes it from the document and from A after a refresh.
  assert.equal(b.forgetProject('4090', '/work/site/'), true);
  st = b.machineStore('4090');
  while (st.queue.length) await b.processGroupOp(st, st.queue.shift());
  assert.deepEqual(core.getDoc('4090').value.projects, []);
  st = a.machineStore('4090');
  a.refreshGroupDocs(cx, { hiddenOk: true });
  while (tasks.length) await tasks.shift();
  assert.deepEqual(a.projectEntries('4090'), []);
}

async function testParkedMigratesFromLocalDrawer() {
  const core = fakeCore();
  // A client that already migrated its groups: its local drawer goes in once.
  const storage = {
    [PROJECTS_KEY]: JSON.stringify({ '4090': [{ folder: '/old/p', name: 'Old', at: 7 }] }),
  };
  const sharedData = { [MIGRATED_KEY]: { '4090': 1 } };
  const { kent } = loadKent({
    sharedData,
    storage,
    machineList: [{ name: '4090', layout: 'ready' }],
    execImpl: core.exec,
  });
  const st = kent.machineStore('4090');
  assert.equal(st.queue[0]?.intent.type, 'parkMigrate', 'a separate parked migration is queued');
  await kent.processGroupOp(st, st.queue.shift());
  assert.equal(core.getDoc('4090').value.projects[0].folder, '/old/p');
  assert.ok(sharedData['kent.parked.sync.migrated']?.['4090'], 'the parked marker is written');

  // A new client with a local drawer but no migrated groups: one migration
    // carries both groups and Parked.
  const fresh = fakeCore();
  const { kent: freshKent } = loadKent({
    storage: {
      [PROJECTS_KEY]: JSON.stringify({ '4090': [{ folder: '/new/p', name: 'New', at: 9 }] }),
    },
    machineList: [{ name: '4090', layout: 'ready' }],
    execImpl: fresh.exec,
  });
  const freshStore = freshKent.machineStore('4090');
  assert.equal(freshStore.queue.length, 1);
  assert.equal(freshStore.queue[0].intent.type, 'migration');
  await freshKent.processGroupOp(freshStore, freshStore.queue.shift());
  assert.equal(fresh.getDoc('4090').value.projects[0].folder, '/new/p');
}

async function testParkedMigrationKeepsNewest() {
  const core = fakeCore();
  const doc = core.getDoc('4090');
  doc.value = {
    groups: [],
    in: {},
    defaultFolded: false,
    projects: [
      { folder: '/same', name: 'Remote', at: 10 },
      { folder: '/remote-only', name: 'Remote only', at: 5 },
    ],
    at: 1,
  };
  const storage = {
    [PROJECTS_KEY]: JSON.stringify({
      '4090': [
        { folder: '/same/', name: 'Local', at: 7 },
        { folder: '/local-only', name: 'Local only', at: 8 },
      ],
    }),
  };
  const sharedData = { [MIGRATED_KEY]: { '4090': 1 } };
  const { kent } = loadKent({
    sharedData,
    storage,
    machineList: [{ name: '4090', layout: 'ready' }],
    execImpl: core.exec,
  });
  const st = kent.machineStore('4090');
  assert.equal(st.queue[0]?.intent.type, 'parkMigrate');
  await kent.processGroupOp(st, st.queue.shift());
  const projects = core.getDoc('4090').value.projects;
  assert.deepEqual(projects.map((p) => p.folder).sort(), ['/local-only', '/remote-only', '/same']);
  assert.equal(projects.find((p) => p.folder === '/same')?.name, 'Remote', 'the newer remote entry wins');
}

async function testParkedCacheDoesNotRemigrate() {
  const core = fakeCore();
  const sharedData = {
    [MIGRATED_KEY]: { '4090': 1 },
    'kent.parked.sync.migrated': { '4090': 1 },
  };
  const stale = { [PROJECTS_KEY]: JSON.stringify({ '4090': [{ folder: '/stale', name: 'Stale', at: 1 }] }) };
  const { kent } = loadKent({
    sharedData,
    storage: stale,
    machineList: [{ name: '4090', layout: 'ready' }],
    execImpl: core.exec,
  });
  const st = kent.machineStore('4090');
  assert.equal(st.queue.length, 0, 'the local mirror is not queued as a second migration');
  assert.deepEqual(st.data.projects.map((p) => p.folder), ['/stale'], 'the stale cache still renders until a refresh');
  // Once the document is read, its empty drawer replaces the stale cache.
  const tasks = [];
  const cx = { spawn(fn) { const p = fn(cx); tasks.push(p); return p; }, notify() {} };
  kent.refreshGroupDocs(cx, { hiddenOk: true });
  while (tasks.length) await tasks.shift();
  assert.deepEqual(kent.projectEntries('4090'), []);
  assert.deepEqual(JSON.parse(stale[PROJECTS_KEY] ?? '{}'), {});
}

function testGroupExportImportShapes() {
  const { kent } = loadKent({
    spacesList: [
      { id: 'sp1', machine: null, folder: '/work/api', name: 'api', named: true },
      { id: 'sp2', machine: null, folder: '/work/web', name: 'web', named: false },
    ],
  });
  const data = {
    groups: [{ id: 'g1', name: 'Work', folded: true }],
    in: { g1: ['sp1', 'sp2', 'gone'] },
    defaultFolded: true,
    projects: [{ folder: '/work/api', name: 'api', named: true, group: 'g1', at: 1 }],
  };
  const exported = kent.portableGroupExport(null, data, kentSpacesFixture());
  function kentSpacesFixture() {
    return [
      { id: 'sp1', machine: null, folder: '/work/api', name: 'api', named: true },
      { id: 'sp2', machine: null, folder: '/work/web', name: 'web', named: false },
    ];
  }
  assert.equal(exported.schema, 1);
  assert.equal(exported.in.g1.length, 2, 'closed/missing space ids are not exported');
  assert.equal(exported.in.g1[0].folder, '/work/api');
  const valid = kent.validateGroupImport(JSON.parse(JSON.stringify(exported)));
  assert.deepEqual(valid.groups, exported.groups);
  assert.equal(valid.in.g1.length, 2);
  assert.equal(kent.importedSpaceMatch(valid.in.g1[0], null, kentSpacesFixture()).id, 'sp1');
  assert.equal(kent.importedSpaceMatch({ folder: '/none', name: 'none' }, null, kentSpacesFixture()), null);
  assert.throws(() => kent.validateGroupImport({ schema: 1, groups: [], in: null }), /membership/);
  assert.deepEqual(kent.validProjectTemplates([{ name: 'API', folder: '/work/api', group: 'Work', argv: ['pi'] }]), [
    { name: 'API', folder: '/work/api', group: 'Work', argv: ['pi'] },
  ]);
}


async function testImportReplaysThroughQueue() {
  const core = fakeCore();
  const spacesList = [
    { id: 'sp1', machine: null, folder: '/work/api', name: 'api' },
    { id: 'sp2', machine: null, folder: '/work/web', name: 'web' },
  ];
  const { kent } = loadKent({ spacesList, execImpl: core.exec });
  const data = kent.validateGroupImport({
    schema: 1,
    machine: 'elsewhere',
    groups: [
      { id: 'g1', name: 'One', folded: true },
      { id: 'g2', name: 'Two', folded: false },
    ],
    in: {
      g1: [{ folder: '/work/api', name: 'api' }],
      g2: [{ folder: '/work/web', name: 'web' }, { folder: '/missing', name: 'missing' }],
    },
    defaultFolded: true,
    projects: [{ folder: '/work/api', name: 'api', named: true, group: 'g1', at: 1 }],
  });
  const view = new kent.Spaces();
  const skipped = view.applyImport(data, null, false);
  const st = kent.machineStore(null);
  assert.equal(skipped, 1);
  assert.equal(core.getDoc(null).version, 0, 'import does not overwrite the document directly');
  assert.ok(st.queue.length >= 7, 'import is replayed as individual intents');
  assert.deepEqual(st.queue.slice(0, 2).map((op) => op.intent.type), ['create', 'fold']);
  while (st.queue.length) await kent.processGroupOp(st, st.queue.shift());
  const doc = core.getDoc(null).value;
  assert.deepEqual(doc.groups.map((g) => [g.id, g.name, g.folded]), [['g1', 'One', true], ['g2', 'Two', false]]);
  assert.deepEqual(doc.in.g1, ['sp1']);
  assert.deepEqual(doc.in.g2, ['sp2']);
  assert.equal(doc.defaultFolded, true);
  assert.equal(doc.projects[0].folder, '/work/api');
  assert.equal(doc.projects[0].group, 'g1');
}

function testSwitcherScoring() {
  const { kent } = loadKent();
  assert.ok(kent.fuzzyScore('api', 'company-api') > 0);
  assert.equal(kent.fuzzyScore('xyz', 'api'), null);
  assert.ok(kent.fuzzyBest('api', ['api', '/tmp/other']) > kent.fuzzyBest('api', ['other', '/tmp/api']));
}

function testBlockedAgentCommands() {
  const agentsList = [
    { address: 't1', pane: 'p1', space: 'sp1', status: 'blocked', seq: 10, focused: false },
    { address: 't2', pane: 'p2', space: 'sp2', status: 'blocked', seq: 30, focused: false },
    { address: 't3', pane: 'p3', space: 'sp3', status: 'blocked', seq: 20, focused: false },
    { address: 't4', pane: 'p4', space: 'sp1', status: 'working', seq: 40, focused: false },
  ];
  const runs = [];
  const { kent } = loadKent({
    agentsList,
    spacesList: [{ id: 'sp1', machine: null, active: true }],
    runImpl: (name, args) => runs.push([name, args]),
  });
  const view = new kent.Spaces();
  assert.deepEqual(view.blockedAgents().map((a) => a.address), ['t2', 't3', 't1']);
  view.jumpBlocked(1);
  assert.deepEqual(runs.at(-1), ['pane.focus', { pane: 'p2' }]);
  agentsList[1].focused = true;
  view.jumpBlocked(1);
  assert.deepEqual(runs.at(-1), ['pane.focus', { pane: 'p3' }]);
  agentsList[1].focused = false;
  agentsList[2].focused = true;
  view.jumpBlocked(1);
  assert.deepEqual(runs.at(-1), ['pane.focus', { pane: 'p1' }]);
  agentsList[2].focused = false;
  agentsList[0].focused = true;
  view.jumpBlocked(-1);
  assert.deepEqual(runs.at(-1), ['pane.focus', { pane: 'p3' }]);

  agentsList[0].focused = false;
  agentsList[2].focused = false;
  view.peekActiveAgent();
  assert.deepEqual(runs.at(-1), ['terminal.peek', { terminal: 't1' }], 'active-space blocked agent is peeked');
  agentsList[3].focused = true;
  view.peekActiveAgent();
  assert.deepEqual(runs.at(-1), ['terminal.peek', { terminal: 't4' }], 'focused agent wins');
}

function testNeedsYouBadgeSync() {
  const { kent, hostCalls, sharedData } = loadKent();
  const view = new kent.Spaces();
  view.syncNeedsYouBadge(0);
  assert.deepEqual(hostCalls.badge, []);
  assert.deepEqual(hostCalls.title, []);
  view.syncNeedsYouBadge(1);
  view.syncNeedsYouBadge(1);
  assert.deepEqual(hostCalls.badge, ['1']);
  assert.deepEqual(hostCalls.title, ['Kent · 1 need you']);
  view.syncNeedsYouBadge(0);
  assert.deepEqual(hostCalls.badge, ['1', null]);
  assert.deepEqual(hostCalls.title, ['Kent · 1 need you', null]);
  sharedData['kent.badge'] = false;
  view.syncNeedsYouBadge(3);
  assert.equal(hostCalls.badge.length, 2, 'disabled badge stays clear without extra calls');
  delete sharedData['kent.badge'];
  view.syncNeedsYouBadge(3);
  assert.deepEqual(hostCalls.badge.at(-1), '3');
  assert.deepEqual(hostCalls.title.at(-1), 'Kent · 3 need you');
  view.close();
  assert.deepEqual(hostCalls.badge.at(-1), null);
  assert.deepEqual(hostCalls.title.at(-1), null);
}

function testAgentAndParkedMachines() {
  const agentsList = [
    { address: 'om36/t1', status: 'idle', space_name: 'deliver' },
    { address: 'om36/t2', status: 'blocked', space_name: 'deliver-ai-2' },
    { address: 't3', status: 'idle', space_name: 'local' },
  ];
  const { kent } = loadKent({
    machineList: [{ name: '4090', layout: 'ready' }],
    spacesList: [{ id: 'sp1', machine: null }, { id: '4090/sp1', machine: '4090' }],
    agentsList,
  });
  assert.equal(kent.agentMachine('om36/t1'), 'om36');
  assert.equal(kent.agentMachine('t3'), null);
  assert.equal(kent.agentsOnMachine('om36', agentsList).length, 2);
  assert.equal(kent.firstAgentOnMachine('om36', agentsList).address, 'om36/t2');
  const names = kent.syncMachineNames();
  assert.deepEqual(names.filter(Boolean).sort(), ['4090', 'om36']);
  assert.ok(names.includes(null));

  kent.rememberProject({ machine: 'parked-box', folder: '/tmp/p', name: 'P' });
  assert.ok(kent.syncMachineNames().includes('parked-box'));

  kent.rememberTemporaryMachines([{ name: 'om36', temporary: true }, { name: '4090', temporary: false }]);
  assert.equal(kent.isTemporaryMachine('om36'), true);
  const after = kent.syncMachineNames();
  assert.ok(!after.includes('om36'), 'temporary agent machines stay hidden');
  assert.ok(after.includes('4090'));
  assert.ok(after.includes('parked-box'));
  kent.rememberTemporaryMachines([]);
}

function testParseGroupDocEvents() {
  const { kent } = loadKent();
  const doc = kent.parseGroupDocEvent(JSON.stringify({
    jsonrpc: '2.0',
    method: 'event',
    params: { type: 'doc', data: { name: 'kent.groups.v1', version: 2 }, machine: 'om36', seq: 43 },
  }));
  assert.deepEqual(doc, { type: 'doc', name: 'kent.groups.v1', version: 2, machine: 'om36', seq: 43 });

  const local = kent.parseGroupDocEvent(JSON.stringify({
    jsonrpc: '2.0',
    method: 'event',
    params: { type: 'doc', data: { name: 'kent.groups.v1', version: 1 }, seq: 8 },
  }));
  assert.equal(local.type, 'doc');
  assert.equal(local.machine, null);

  const missed = kent.parseGroupDocEvent(JSON.stringify({
    jsonrpc: '2.0',
    method: 'missed',
    params: { seq: 57, terminals: [] },
  }));
  assert.equal(missed.type, 'missed');
  assert.equal(kent.parseGroupDocEvent(JSON.stringify({ jsonrpc: '2.0', method: 'heartbeat', params: { seq: 9 } })), null);
  assert.equal(kent.parseGroupDocEvent('{"seq":1,"terminals":[]}'), null);
  assert.equal(kent.eventsLookUnsupported(1, "error: unexpected argument '--doc' found", ''), true);
  assert.equal(kent.eventsLookUnsupported(0, '', ''), false);
  assert.equal(kent.eventsLookUnsupported(1, 'machine unknown', ''), false);
}

async function testRefreshQueuedWhenEventArrivesDuringPoll() {
  const core = fakeCore();
  const doc = core.getDoc('4090');
  doc.value = { groups: [], in: {}, defaultFolded: false, at: 1 };
  doc.version = 1;
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let hold = true;
  const exec = async (cmd, args) => {
    const result = await core.exec(cmd, args);
    if (hold) {
      hold = false;
      await gate;
    }
    return result;
  };
  const { kent } = loadKent({
    machineList: [{ name: '4090', layout: 'ready' }],
    execImpl: exec,
  });
  const tasks = [];
  const cx = {
    spawn(fn) { const p = fn(cx); tasks.push(p); return p; },
    notify() {},
  };
  kent.machineStore('4090');
  kent.refreshGroupDocs(cx, { hiddenOk: true });
  assert.equal(kent.groupSync.polling, true, 'poll is in flight');
  // The document changes while the first doc.get waits; the event asks for a refresh.
  doc.value = { groups: [{ id: 'g', name: 'Remote', folded: false }], in: { g: [] }, defaultFolded: false, at: 2 };
  doc.version = 2;
  kent.refreshGroupDocs(cx, { hiddenOk: true });
  assert.equal(kent.groupSync.refreshPending, true, 'the event refresh is queued');
  release();
  while (tasks.length) await tasks.shift();
  const st = kent.machineStore('4090');
  assert.equal(st.version, 2, 'the queued refresh reads the newer document');
  assert.equal(st.data.groups.length, 1);
  assert.equal(kent.groupSync.refreshPending, false);
}


async function testUnchangedPollDoesNotNotify() {
  const core = fakeCore();
  const doc = core.getDoc(null);
  doc.value = { groups: [], in: {}, defaultFolded: false, projects: [], at: 1 };
  doc.version = 1;
  const { kent } = loadKent({ execImpl: core.exec });
  const tasks = [];
  let notices = 0;
  const cx = {
    spawn(fn) { const task = fn(cx); tasks.push(task); return task; },
    notify() { notices += 1; },
  };
  kent.machineStore(null);
  kent.refreshGroupDocs(cx, { hiddenOk: true });
  while (tasks.length) await tasks.shift();
  assert.equal(notices, 1, 'first successful poll notifies once');
  kent.refreshGroupDocs(cx, { hiddenOk: true });
  while (tasks.length) await tasks.shift();
  assert.equal(notices, 1, 'an unchanged poll does not repaint');
  doc.value = { groups: [{ id: 'g', name: 'Changed', folded: false }], in: { g: [] }, defaultFolded: false, projects: [], at: 2 };
  doc.version = 2;
  kent.refreshGroupDocs(cx, { hiddenOk: true });
  while (tasks.length) await tasks.shift();
  assert.equal(notices, 2, 'a changed poll repaints');
}

async function testIdleGroupDocEventBackoff() {
  let calls = 0;
  const exec = async () => {
    calls += 1;
    return { code: 0, stdout: '', stderr: '' };
  };
  const { kent } = loadKent({ execImpl: exec });
  kent.groupSync.generation = 7;
  kent.groupSync.eventsUnsupported = false;
  const sleeps = [];
  let task;
  const cx = {
    spawn(fn) { task = fn(cx); return task; },
    notify() {},
    async sleep(ms) {
      sleeps.push(ms);
      if (sleeps.length >= 3) kent.groupSync.generation += 1;
    },
  };
  kent.startGroupDocEvents(cx, 7);
  await task;
  assert.equal(calls, 3);
  assert.deepEqual(sleeps, [1000, 1000, 1000]);
}

async function testWaitGroupDocEventStopsProducer() {
  if (process.platform === 'win32') return;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kent-hc-'));
  try {
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    const mock = path.join(bin, 'hc');
    fs.writeFileSync(mock, [
      '#!/bin/sh',
      'if [ "$1" = "events" ]; then',
      `  printf '%s\\n' '{"jsonrpc":"2.0","method":"snapshot","params":{"seq":0}}'`,
      `  printf '%s\\n' '{"jsonrpc":"2.0","method":"event","params":{"type":"doc","data":{"name":"kent.groups.v1","version":7},"seq":1}}'`,
      '  sleep 8',
      `  printf '%s\\n' '{"jsonrpc":"2.0","method":"heartbeat","params":{"seq":2}}'`,
      'fi',
      '',
    ].join('\n'));
    fs.chmodSync(mock, 0o755);
    const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
    const { kent } = loadKent({ execImpl: processExec(env) });
    const started = Date.now();
    const ev = await kent.waitGroupDocEvent();
    const elapsed = Date.now() - started;
    assert.equal(ev.type, 'doc');
    assert.equal(ev.version, 7);
    assert.ok(elapsed < 4000, `waiter returned after ${elapsed}ms; it must stop the producer once the line arrives`);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

(async () => {
  await testCanonical();
  await testUnicodeRpc();
  await testWindowsRpcPayloadShape();
  await testMigration();
  await testLegacyAliasMigration();
  await testMigrationMergesByNameAndRemoteWins();
  await testCreateConflictAndIdentity();
  await testMoveAndAssignAreCanonical();
  await testPruneAndPendingRestore();
  await testReplayedSuccessfulOperationIsIdempotent();
  await testRemoteAdoptionKeepsOptimisticQueue();
  await testCoreResetRepair();
  await testCoreResetDetectedAfterRestart();
  await testMutationQueuesBehindCoreResetRepair();
  await testPruneWaitsForReadyMachine();
  await testPruneThisComputerWithoutMachinesEntry();
  await testUnsupportedCoreIsDetected();
  await testMachineIsolation();
  testSyncWorkerAdoption();
  testFilterAndParkedStore();
  testGroupExportImportShapes();
  await testImportReplaysThroughQueue();
  testSwitcherScoring();
  testBlockedAgentCommands();
  testNeedsYouBadgeSync();
  testAgentAndParkedMachines();
  await testParkedFollowsMachineDocument();
  await testParkedMigratesFromLocalDrawer();
  await testParkedMigrationKeepsNewest();
  await testParkedCacheDoesNotRemigrate();
  testParseGroupDocEvents();
  await testUnchangedPollDoesNotNotify();
  await testIdleGroupDocEventBackoff();
  await testWaitGroupDocEventStopsProducer();
  await testRefreshQueuedWhenEventArrivesDuringPoll();
  await testFoldRenameDeleteIntents();
  await testDefaultGroupFoldedShapes();
  await testUndoDestructiveChanges();
  await testOnboardingHint();
  testStrings();
  await testKeyboardNavigation();
  await testSpaceCreationPaths();
  await testUnavailableStaysQueued();
  console.log('group sync harness checks passed');
  if (process.argv.includes('--core')) await testRealCoreRpc();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
