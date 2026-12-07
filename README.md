# Kent for Herdr

[中文说明](README.zh-CN.md)

Kent is a Herdr layout for people who keep many spaces open. It keeps Herdr's practical main window, but turns the Spaces sidebar into named, foldable groups inside each machine.

![Kent](preview.png)

## What it does

- Groups spaces under named labels such as `design`, `code`, or `experiments`; unassigned spaces stay in `default`, under a foldable heading of their own once named groups are in use.
- Groups are scoped to each machine; remote and local spaces are never mixed.
- Group headers fold and unfold, show member counts, and keep the shape of the work visible while folded: a working count with a spinner, a red `!n` blocked count, and a quiet `●n` done count. Unfolded groups stay quiet; their rows say the same thing.
- A small red `!n` beside `Spaces` is the whole window's needs-you count: agents blocked across every machine and group. Click it to jump to the first one. It uses Herdr's own status, so a `done` that becomes `idle` after you look at it behaves the same here.
- The search button under `Spaces` (or the palette's **Filter spaces**) narrows the list by space name, machine, git repo, branch, or folder. A group-name match shows the whole group; counts read `matched/total`; `↑`/`↓` move the highlight, `Enter` opens it, and `Esc` clears it. The filter changes what is drawn, never Herdr's real space order.
- The palette's **Go to space…** opens a fuzzy switcher across every machine, including rows inside folded groups. It matches name, repo, branch, machine, group, and folder, shows machine/group as secondary text, keeps the last 20 selections in MRU order, and skips ids that no longer exist.
- Space rows show program icons in theme-aware contrast-edge chips, plus the space name, git repository/branch details, and agent status. Shipped SVG icons are fitted from their visible vector bounds, so tall or wide artwork keeps its direction instead of being stretched into squares. A name that doesn't fit shows its full name in a tooltip, as does every row of the compact rail.
- The name keeps its width while it fits: the git tail is what narrows, and it is left out when only a stub of it would fit. A long name is cut in the middle, so its telling end stays visible.
- Agents use the same icon chips and name tooltips through the included `kent-agents` mod, cut a long name in the middle, and keep a distinguishing detail when two agents on the same machine would otherwise read the same. You can sort them by priority, by space, or by machine. Sub-agent and group folds persist across restarts. Clicking an agent also brings its machine into view in the Spaces list. Blocked and done rows keep a small eye action for peeking without switching spaces; **Next blocked agent** and **Previous blocked agent** cycle only blocked agents. On macOS the blocked count is mirrored to the Dock badge and window title, and both are cleared when nothing needs you.
- A machine that still has agents, or a Parked folder, is listed under its own header even when it has no open space. Temporary (`--temp`) sandboxes stay hidden, as in Herdr. If that machine has no open space, the list says how many agents are there: click to open one, or use the header `+` to make a new space.
- Once a machine's header has scrolled out of the list, its name stays beside `Spaces` until you scroll back; click it to bring the header back.
- Both lists show their scrollbar only while you are in them or scrolling.
- Spaces can be created directly inside a group, assigned from the right-click menu, or dragged onto a group header. A new space from the header or a group's `+` lands directly below the active space when it is in that same group, instead of at the end of the group. While a creation is in flight the button shows a spinner and repeated clicks on the same target are ignored; a failed creation shows a notice.
- Spaces can be reordered inside a group, dragged between groups, or moved back to `default`.
- **Export groups…** writes a local JSON backup of a machine's groups, open-space membership by folder/name, fold state, and Parked drawer. **Import groups…** validates that file, shows what will merge or replace before writing, and replays the changes through the same CAS-synced operations as manual edits. **Open project template…** opens entries from `kent.projects.json` in the app home, reusing an already-open folder instead of duplicating it.
- Close the active space and Kent selects the visible row just above it, rather than whatever Herdr picks next. Closed spaces leave a **Parked** drawer at the bottom of their machine: folder, name, and old group are remembered; click a row to reopen the folder as a new space, or `×` to forget it. A folder that is already open is not shown again.
- Machine folding/reconnection, git details and the narrow numbered rail come from Herdr's `spaces` mod. Worktree nesting is Herdr's in `default`; inside a named group Kent draws the tree, and a worktree nests only while it sits directly under its main checkout there. Worktree rows are joined by a quiet vertical/corner line instead of a text glyph, so the family reads at a glance without pushing the icon out of the row.
- The compact narrow-sidebar rail still works when the sidebar is very small. Its numbers are each row's place in the list as drawn, and the optional `ctrl-1` … `ctrl-9` keys select by them.
- Destructive changes can be taken back for a few seconds: deleting a group, forgetting a Parked folder, and replacing this machine's groups each leave an inline offer with **Undo** and **Dismiss**. `ctrl-z` takes it back too, the offer expires after 8 seconds, and the undo replays through the same synchronized operations as the change itself.
- The first time a machine has several spaces and no groups at all, the sidebar shows a short card explaining how to group them, with a button that opens the group prompt. It retires for good as soon as any group exists or you dismiss it, so deleting the last group later does not bring it back.
- The layout's options add **Show repo and branch**, **Show group counts** and **Show agents on empty machines** beside the existing density and Parked switches, so a busy sidebar can be trimmed without editing the layout.
- The list can be walked from the keyboard. **Walk the spaces list with the keyboard** (or `ctrl-shift-l`) puts a cursor on the active row; `↑`/`↓` move it, `Enter` opens or folds what it is on, `←`/`→` fold and unfold (and `←` on a row steps up to its group), `shift-↑`/`↓` move the row or group under the cursor, and `Esc` takes the cursor off. The cursor follows the thing rather than an index, so a fold or a reorder does not lose it.
- Every word the sidebar shows comes from one table in English and Chinese. **Switch Kent's language (English / 中文)** in the palette toggles it, the choice is shared across windows, and a key missing from a translation falls back to English rather than showing a raw key.

## Install

### From the Herdr Gallery

Open:

<https://herdr.dev/layouts/bioShaun/herdr-kent>

### Manual install

```sh
git clone https://github.com/bioShaun/herdr-kent.git
# SSH instead: git clone git@github.com:bioShaun/herdr-kent.git
cd herdr-kent
scripts/install.sh
```

`scripts/install.sh` copies the layout and its three mods into `~/.config/herdr-app` — or into `$HERDR_APP_HOME` when that is set, or into the directory given as its argument — keeps a copy of every file it replaces in `<herdr-home>/kent-backup-<time>/`, and runs `herdr-app check` on the installed mods. It also installs `manifest.json` as `kent-version.json`, the updater's version marker. It does not touch `keys.json`.

The same files by hand (a custom `HERDR_APP_HOME` replaces `~/.config/herdr-app`):

```sh
cp layouts/kent.json layouts/kent.svg ~/.config/herdr-app/layouts/
mkdir -p ~/.config/herdr-app/mods/kent ~/.config/herdr-app/mods/kent-agents ~/.config/herdr-app/mods/kent-updater
cp mods/kent/main.js mods/kent/mod.json mods/kent/icon-chip.js mods/kent/icon-metrics.js mods/kent/update-check.js mods/kent/strings.js ~/.config/herdr-app/mods/kent/
cp mods/kent-agents/main.js mods/kent-agents/mod.json mods/kent-agents/icon-chip.js mods/kent-agents/icon-metrics.js ~/.config/herdr-app/mods/kent-agents/
cp mods/kent-updater/main.js mods/kent-updater/mod.json mods/kent-updater/core.js mods/kent-updater/updater.js ~/.config/herdr-app/mods/kent-updater/
cp manifest.json ~/.config/herdr-app/kent-version.json

herdr-app check ~/.config/herdr-app/mods/kent
herdr-app check ~/.config/herdr-app/mods/kent-agents
herdr-app check ~/.config/herdr-app/mods/kent-updater
```

Then show the layout:

```sh
herdr-app do layout.switch '{"name":"kent"}'
```

Your existing `main` layout is not modified. Use `ctrl-shift-l` / `cmd-shift-l` to cycle layouts, or run:

```sh
herdr-app do layout.switch '{"name":"main"}'
```

## Update

Herdr installs a shared layout as a plain copy, so Kent carries a small updater of its own instead of waiting for the Gallery to push one.

- **Check.** `mods/kent-updater` reads `manifest.json` on this repository's `main` branch at start and every six hours. A new version shows as a violet `↑ 1.2.3` chip beside `Spaces`, a toast, and the palette entry **Check for Kent updates**.
- **Install.** **Update now** downloads every file the manifest names, checks its SHA-256 and size, stages the mod files in a throwaway Herdr home, runs `herdr-app check` on both staged mods, backs up the installed files to `<herdr-home>/kent-backup-<time>/`, and only then writes. A failed step rolls the written files back; `kent-version.json` is written last, so an interrupted update keeps asking to be retried instead of claiming it is current.
- **Stuck updates.** While an install runs, **Cancel** (or `Esc`) stops it at the next checkpoint and leaves the installed version unchanged. If a phase stops reporting (30s; 75s for a staged mod check), the window marks the update stalled and gives the buttons back instead of waiting forever. If the window itself is wedged, `herdr-app do mod.open --name kent-updater` toggles it closed; `herdr-app do kent-updater.install` and `herdr-app do kent-updater.cancel` drive the same install from the CLI.
- **Scope.** It overwrites `layouts/kent.json`, `layouts/kent.svg`, `mods/kent` and `mods/kent-agents`. `mods/kent-updater` is the bootstrap and is never in that list, so a broken Kent release cannot break the updater that has to repair it; `keys.json`, other layouts and other mods are untouched. Your edits to the managed files are overwritten: keep them in a clone (`herdr-app do layout.clone '{"name":"kent","as":"my-kent"}'`) or a fork.
- **The updater itself.** The updater's own files travel in the manifest's `bootstrap` section and are installed only by an updater that already knows how to replace itself. They are verified, staged (the staged `kent-updater` check runs too), backed up and written last, and the installed version marker records which bootstrap it carries. An updater that predates that section cannot install it: the sidebar then shows a `↻ updater` chip, and clicking it gives the one manual reinstall command to copy, with **Don't show again** for that version.
- **Network.** Only GitHub is contacted: one commit lookup and one small manifest at each check, then the changed files when you press Update. Nothing about you is sent. Every downloaded file is verified against the manifest, but the manifest itself is not signed; install only if you trust this repository.
- **Releasing.** Raise `version` and `notes`, then run `python3 scripts/build-manifest.py --version X.Y.Z --notes "what changed"` and commit `manifest.json`. CI runs `python3 scripts/build-manifest.py --check` and fails when the manifest is stale.

## Optional keys

`keys.json` contains optional bindings. Do not replace your whole Herdr `keys.json`; merge the `layout:kent` section into it manually:

```json
{
  "layout:kent": {
    "alt-down": "agent.next",
    "alt-up": "agent.prev",
    "alt-1": "agent.select:1",
    "alt-2": "agent.select:2",
    "alt-3": "agent.select:3",
    "alt-4": "agent.select:4",
    "alt-5": "agent.select:5",
    "alt-6": "agent.select:6",
    "alt-7": "agent.select:7",
    "alt-8": "agent.select:8",
    "alt-9": "agent.select:9",
    "ctrl-1": "kent.select1",
    "ctrl-2": "kent.select2",
    "ctrl-3": "kent.select3",
    "ctrl-4": "kent.select4",
    "ctrl-5": "kent.select5",
    "ctrl-6": "kent.select6",
    "ctrl-7": "kent.select7",
    "ctrl-8": "kent.select8",
    "ctrl-9": "kent.select9",
    "ctrl-shift-pagedown": "kent.next",
    "ctrl-shift-pageup": "kent.prev",
    "ctrl-shift-l": "kent.focus-list"
  }
}
```

`alt-up` / `alt-down` keep Herdr's agent previous/next, and `alt-1` … `alt-9` use Herdr 0.1.18's `agent.select` to jump to the Nth agent in the list as Kent draws it. Space movement stays on `ctrl-shift-pageup` / `ctrl-shift-pagedown` (`kent.prev` / `kent.next`), which follow the order Kent draws, skip rows hidden inside folded groups, and follow an active filter. `ctrl-1` … `ctrl-9` select the Nth space row as the sidebar shows it, the number the narrow rail prints; they are not used for agents. `ctrl-shift-l` puts the keyboard cursor into the list (see below). Herdr's own `ctrl-N` goes by its internal space order, which parts ways with the list once groups and worktree nesting reorder rows; the `layout:kent` section wins over `global` while Kent is shown. Already merged an older `layout:kent` section? Restore `alt-up` / `alt-down` to `agent.prev` / `agent.next`, add the `alt-N` lines, and keep the nine `ctrl-N` space bindings.

## Using groups

- Right-click a space to open its menu.
- Choose `Group this space…` to create a group containing that space.
- Choose `Move to …` to file the space under an existing group.
- Choose `Move to default` to move it back to the default group.
- Drag a space onto a group header to append it to that group.
- Drag a space over another row to reorder it.
- Hold a dragged space near the top or bottom edge of the list and the list scrolls that way, so a group that is out of sight can be dropped on.
- While dragging a grouped space, use `Move to default` at the bottom of the list to remove it from its named group.
- Click a group header to fold or unfold it; use its `+` button to create a new space inside that group. The `+` puts the new row under the active space when that space already belongs to the group.
- Right-click a named group header to create a space in it, rename, reorder, fold/unfold, or delete it. Deleting a group never closes its spaces.
- Use the search button, **Filter spaces** in the palette, or the `kent.filter` command to filter. `↑`/`↓` move the filter highlight; `Enter` opens the highlighted space; `Esc` clears the query and closes the filter. Number keys and `ctrl-shift-pageup` / `ctrl-shift-pagedown` follow the filtered space list too.
- Close a space and it moves to that machine's **Parked** section. Click a Parked row to reopen its folder in the group it came from (or `default` if that group is gone). The `×` on the row forgets it; Parked travels with the machine's document, so another client on the same machine sees the same drawer.
- Deleting a group, forgetting a Parked folder and replacing this machine's groups each leave an **Undo** offer under the header for 8 seconds; `ctrl-z` takes it back as well. Anything else you do in that window replaces the offer, and the undo goes through the same synchronized operations as the original change.
- Press `ctrl-shift-l` (or run **Walk the spaces list with the keyboard**) and the keyboard cursor lands on the active row. `↑`/`↓` walk the list as drawn — machine headers, group headers, rows, Parked and the agents-on-this-machine line all count — `Enter` opens a space, folds a header, reopens a Parked folder or focuses an agent, `←`/`→` fold and unfold (on a row, `←` moves up to its group header), `shift-↑`/`↓` move the row or group under the cursor past its neighbour, and `Esc` takes the cursor off. A row never changes group this way; that is what the menu and dragging are for.

On git checkouts, the space menu also includes Herdr's worktree actions: `New worktree`, `Open worktree`, and, for linked checkouts, `Remove worktree`.

## Theme behavior

Kent does not hardcode a light or dark theme. It follows `settings.json`, the system appearance, and Herdr's theme picker. Changing appearance or theme should redraw both Spaces and Agents; the icon edge colors invert with the active appearance.

## Notes and limits

- Grouping is manual. Kent does not infer groups from path, prefix, or tags.
- Groups cannot span machines. Same-named groups on two machines are independent.
- Group state and the machine's Parked drawer are stored per machine in that machine's herdr-core document `kent.groups.v1`. Clients connected to the same machine share group definitions, membership, ordering, fold state, and parked folders, even when they use different local aliases for that machine; membership is stored as machine-local space ids.
- Writes are optimistic in the window and then written asynchronously with the core document's compare-and-set version. A conflict is reread and the intent is reapplied rather than blindly overwriting the other client's edit. On herdr-core 0.1.22 and newer, Kent subscribes to `kent.groups.v1` with `hc events --doc` and refreshes when that document changes; it still polls every few seconds as a fallback, and on older cores that is the only path. Another client's change can take a few seconds to appear when falling back to the poll.
- If a machine is offline or its core is too old for document storage, Kent keeps the previous client-local behavior and queues edits locally. Queued intents survive app restarts and retry when the machine and core are available; until then those edits are not visible to other clients.
- Existing client-local groups and Parked folders are migrated once into each machine document. Same-named legacy groups are merged because the old local-only data did not have stable cross-client identities; membership already present in the machine document wins. If several clients had divergent arrangements, review important groups after the first synchronized migration.
- Parked projects live in the machine's `kent.groups.v1` document (capped at 50 per machine), with `kent.projects.v1` kept as a local copy and as the migration fallback for older cores. They remember the folder, display name, and old group only — not tabs, scrollback, or the exact process. Reopening a folder creates a new space rather than restoring the old session.
- The folded group counts and the needs-you badge rely on Herdr's `done`/`idle` and space status. Kent does not invent an unread table: once any Herdr client looks at a finished agent, `done` becomes `idle` everywhere and the count drops.
- Filtering is a view, not a reorder. It never passes a filtered subset to `ordered()`/`space.move`; clearing the query restores the full list in its original group order.
- Ordering inside named groups belongs to Kent. Spaces in `default` continue to use Herdr's own ordering.
- Kent was built and tested against Herdr 0.1.18. Cross-client group and Parked synchronization requires a herdr-core new enough for machine-scoped documents (validated with 0.1.22); older cores use the client-local fallback.
- Visible-bound metrics are generated for the SVG icons shipped with Herdr 0.1.18. Icons added by a future Herdr version can be measured again with `scripts/generate-icon-metrics.py`; unknown custom icons fall back to square fitting.

## Development

The Spaces mod is in `mods/kent/main.js`; the Agents variant is in `mods/kent-agents/main.js`; the layout tree is `layouts/kent.json`. Every word the sidebar shows lives in `mods/kent/strings.js`, in an English and a Chinese table; add a key to both.

Validate the mod from the repository root:

```sh
herdr-app check mods/kent
herdr-app check mods/kent-agents
```

Run the group synchronization unit harness, optionally with an isolated real-core document/CAS test (it uses a temporary `HC_SESSION` and does not touch the default core):

```sh
node scripts/test-group-sync.js
node scripts/test-group-sync.js --core
```

Run the updater's harness, which covers the manifest checks, staging, rollback and the bootstrap self-update (it also runs a real staged `herdr-app check` when the binary is on PATH):

```sh
node scripts/test-update.js
```

Measure the large-list row-construction baseline before considering virtualization:

```sh
node scripts/bench-spaces.js
```

On the development machine used for the current implementation, 200 spaces across 5 machines measured median 0.97 ms, p95 1.94 ms, max 3.46 ms over 100 iterations. That measures Kent's JavaScript row construction, not GPU paint time; because p95 is well under the 8 ms budget, Spaces stays non-virtualized. The group poll also skips `cx.notify()` when the document content is unchanged.

The drag checks need the real pointer, since a mod only sees real mouse events. With Accessibility permission for **Herdr Core**, `tests/hid-drag.py` posts HID-level events (the cursor really moves, the button really goes down) and reads the result back from `herdr-app shot`. `scan-edge` puts the list back at the top, then holds a dragged row at each y it is given and reports whether rows moved - the regression check for the drag-to-scroll band:

```sh
uv run --with pyobjc-framework-Quartz --with pillow python tests/hid-drag.py scan-edge
```

It moves your real cursor and presses the real button; coordinates and options are in the script's header. It uses `HERDR_APP_HOME` (or `--home`) for the home, and refuses to guess when more than one Herdr window is visible: pass `--window-id`, or close all but one. A chosen window must be brought to the front first.

`smoke` is the render-layer check, and it never changes your groups or spaces. It reads the sidebar as pixels and fails when the list is blank, when the header strip has no text, when the sidebar repaints while nothing happens (the stuck spinner class of bug), or when hovering a drawn row changes nothing. `--filter` adds opening and closing the filter box, which needs the filter button's place: pass `--filter-at` when the update chips push it sideways.

```sh
uv run --with pyobjc-framework-Quartz --with pillow python tests/hid-drag.py smoke
```

Both mods keep their own copy of `icon-chip.js` and `icon-metrics.js`. After editing either copy, verify the pairs still match (and both mods still load) with the following command. It also checks that `mods/kent/strings.js` has the same keys in both language tables and that the updater's shared version helpers have not drifted between `core.js` and `update-check.js`. Its `herdr-app check` runs use a temporary isolated app home/core session and check a copy of each mod, so they neither disturb the running default Herdr core nor generate editor files in the repository:

```sh
python3 scripts/check.py
```

After Herdr updates its shipped icon set, regenerate the icon metrics from the repository root:

```sh
uv run --with svgpathtools python scripts/generate-icon-metrics.py
```

After changing the layout or mods, regenerate the preview from the repository root:

```sh
uv run --with pillow python scripts/generate-preview.py
```

The script starts a temporary isolated Herdr home/core, seeds curated demo spaces and agents, captures a real rendered frame with `herdr-app shot`, writes `preview.png`, and removes the temporary instance. It does not read or capture your normal Herdr home. Use `--font` to override the preview font (default `JetBrainsMono Nerd Font Mono`), `--keep` to keep the isolated directory for debugging, or `--output` to write another file.

The settings-picker thumbnail is separate: `layouts/kent.svg`, referenced by the layout's `preview` field, is a hand-drawn 320×200 schematic in the sparse built-in thumbnail style, with the grouped sidebar as the hero — violet folder group headers, indented members, a folded group keeping working, blocked, and done counts, and a quiet work area. A full screenshot turns to mush at card size. Update it by hand when the layout structure changes.

`SPEC.md` is the historical design record for the review that produced this layout; current behavior is described here and in `RECIPE.md`.
`RECIPE.md` is the detailed implementation brief used for the Herdr Gallery format.

## License

Apache License 2.0. Kent includes derivatives of Herdr's shipped `spaces` and `agents` mods; see `NOTICE`.
