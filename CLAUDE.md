# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

`iobroker.owfs` is an ioBroker adapter for **1-wire** sensors and switches (DS18B20, DS2413, DS2438, iButtons, ...) via **OWFS**. It reads them either from an **owserver** over TCP (default `127.0.0.1:4304`, library `owjs`) or from a local **OWFS mount** (`native.local`, default path `/mnt/1wire`). Every row of the table `native.wires` becomes one state `owfs.0.wires.<name>`, which is polled cyclically; PIO states can be written.

TypeScript (CommonJS output). Sources live in `src/`, the published/runnable code is the compiled `build/` (`package.json` `main` is `build/main.js`). `build/` is gitignored — always run the build before starting the adapter or the tests.

## Commands

```bash
npm run build                             # tsc -p tsconfig.build.json  -> build/
npm run watch                             # same in watch mode
npm run check                             # type check only (tsconfig.json, noEmit)
npm run lint                              # eslint (@iobroker/eslint-config, flat config)
npx eslint -c eslint.config.mjs --fix src # autofix + prettier formatting

npm run test:unit                         # mocha test/unit - needs `npm run build` first (tests require build/)
npm run test:package                      # validates package.json / io-package.json / jsonConfig (downloads the schema)
npm run test:integration                  # starts a real js-controller + adapter instance
npm run translate                         # translates admin/i18n/en.json into the other languages
npm run release-patch                     # @alcalzone/release-script, moves README changelog into io-package news
```

There is deliberately **no `prepare` script** — `npm ci`/`npm install` does not build. Because `build/` is neither committed nor built on install, `common.nogit` is `true` in `io-package.json`: the adapter can only be installed from npm, not from GitHub. The integration test requires that **no** js-controller is running on the machine, otherwise it aborts with "JS-Controller is already running!".

`test/integrationAdapter.js` creates a fake OWFS mount in a temp directory (files like `10.C8F148010800/temperature`) and runs the adapter in local mode against it: reading, writing a PIO into the file, the alarm directory and both formats of the `readdir` command. There is no owserver in the tests; the TCP path is only tested against real hardware by users.

## Architecture

### Layout

| Path | Content |
| --- | --- |
| `src/main.ts` | the adapter: one `OwfsAdapter extends utils.Adapter` class |
| `src/lib/owserver.ts` | `OwServer` - wrapper around `owjs` (`list` with the OW_DIRALL workaround, `read`, `write`) |
| `src/lib/utils.ts` | constants (`POSSIBLE_PROPERTIES`, `IGNORE_DEVICES`, `POSSIBLE_SUB_TREES`), `owfsParseFloat`, `isBooleanWire`, `addFoundSensors` (merge of the found sensors into the table) |
| `src/lib/types.ts` | `WireConfig` (row of `native.wires`), `Wire` (prepared at start), `ReadDirMessage`/`ReadDirAnswer` |
| `src/lib/adapter-config.d.ts` | augments `ioBroker.AdapterConfig` |
| `src/types/owjs.d.ts` | typings for `owjs` (it ships none; it returns `q` promises, which `await` handles) |
| `admin/jsonConfig.json` | the configuration dialog (tabs: server settings, wires) |

`src/lib/adapter-config.d.ts` is hand-maintained and must be kept in sync with `native` in `io-package.json` **and** with `admin/jsonConfig.json` — nothing generates it.

### Start (`onReady`)

1. owserver client (`config.ip`/`config.port`) or `path1wire` (local mode).
2. `prepareWires()`: valid rows (with name or id) → `this.wires` with `_name` (name or id, `[.\s/]+` and `FORBIDDEN_CHARS` → `_`) and `intervalMs`.
3. `syncConfig()`: creates missing states (`addState()`), deletes states of removed rows, updates `common.name` and `native.id/property` of existing ones. It does **not** update `type`/`role` when the property of a row changes.
4. `startPolling()`: one first read of all wires, then one `setInterval` per distinct interval, the alarm poll (`alarmInterval` > 0, local mode only) and `subscribeStates('*')`.

The state objects used to be created with the deprecated `createChannel`/`createState` of js-controller (removed in js-controller 8); `addState()` writes the same objects with `setObjectNotExistsAsync`. The IDs must not change: `_name` reproduces the replacement that `createState()` did.

### Values

- `property` empty → `temperature`; iButton without property → `r_address` (the state only says present/not present).
- `*.ALL` → string (`"0,1"`), `PIO*` except `*.BYTE` → boolean, everything else → `owfsParseFloat()`.
- Read error: iButton → `false`; others → `0`/`false` with `q: 0x84` (unless `noStateChangeOnError`). Unparsable value → `q: 0x42`. `noStateChangeOn85C` ignores 85 °C (power-on value of the DS18B20).
- Writes (`onStateChange`, `ack: false`): `true/'true'` → 1, `false/'false'` → 0; `sensed.BYTE` is written to `PIO.BYTE`. Read-only objects (`common.write: false`) are not written. In local mode the value is written as a string into the file.
- owserver reads run in parallel, file reads one after the other (like the `readFileSync` of the JS version, but without blocking the event loop).

### Messages

`onMessage` handles only `readdir`. Two formats:

- old (and scripts): `{ config: { path } }` or `{ config: { ip, port } }` → `{ sensors }` or `{ error }`. With `config.ip` a **separate** `OwServer` is used, the polling client stays untouched.
- JsonConfig: `{ local, path, ip, port, wires }` (flat) → additionally `result: 'found'`, `args: [count]` and, if rows were added, `native: { wires }` (`useNative` of the `sendTo` control). The merge logic (`addFoundSensors`) is the one of the old HTML dialog.

### Known quirks kept on purpose

- Every non-iButton property that contains `PIO` gets a **boolean** state, also `PIO.ALL` (value is a string like `"0,1"`) and `PIO.BYTE` (number). js-controller warns about the type for those. Not changed, because it would change the type of existing objects.
- The alarm state is `owfs.0.alarm`; writing `false` (not acknowledged) re-arms the alarm poll. The alarm directory exists only on the OWFS mount, with owserver the alarm poll does nothing.
- `getUniqueIndex('Sensor')` treats `Sensor1` as taken by `Sensor10_x` (prefix match), like the old dialog.

### Misc conventions

- Always use `this.setInterval` / `this.setTimeout` of the adapter, never the globals.
- Fire-and-forget promises must have a `.catch()`: an unhandled rejection stops the adapter.
- Translations: flat `admin/i18n/<lang>.json`, keys are the English texts of `jsonConfig.json`.

## Release flow

Changelog lives in `README.md` under the `### **WORK IN PROGRESS**` heading; `release-script` (config in `.releaseconfig.json`) moves it into `io-package.json` `common.news`. CI (`.github/workflows/test-and-release.yml`) type-checks, lints, runs `test:package`, then builds and runs `test:unit` + `test:integration` on Node 22/24/26 × Linux/Windows/macOS, and publishes to npm (trusted publishing) on version tags.
