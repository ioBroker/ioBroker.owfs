/**
 *
 *      ioBroker OWFS Adapter
 *
 *      Copyright (c) 2015-2026 bluefox<dogafox@gmail.com>
 *
 *      MIT License
 *
 */
import { readdir, readFile, writeFile } from 'node:fs/promises';

import * as utils from '@iobroker/adapter-core';

import { OwServer } from './lib/owserver';
import type { ReadDirAnswer, ReadDirMessage, Wire } from './lib/types';
import {
    addFoundSensors,
    errorToString,
    IGNORE_DEVICES,
    isBooleanWire,
    owfsParseFloat,
    POSSIBLE_SUB_TREES,
    removeTrailingSlash,
} from './lib/utils';

/** Sensors are read from an owserver (OwServer) or from an OWFS mount (path) */
type ClientOrPath = OwServer | string;

class OwfsAdapter extends utils.Adapter {
    /** owserver for polling. null in local mode (OWFS mount) */
    private client: OwServer | null = null;
    /** Path of the OWFS mount without a trailing slash. Only in local mode */
    private path1wire = '';
    /** The wires of the configuration that have a name or an ID */
    private wires: Wire[] = [];
    /** One timer per poll interval (in ms) with the wires that it polls */
    private readonly timers: Record<number, { timer: ioBroker.Interval | undefined; wires: Wire[] }> = {};
    private alarmPollingTimer: ioBroker.Interval | undefined;
    /** Set when the alarm directory had an entry; writing false to the state `alarm` resets it */
    private activeAlarm = false;
    /** Objects of the written states, for the check of `common.write` */
    private readonly objects: Record<string, ioBroker.Object | null | undefined> = {};

    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({ ...options, name: 'owfs' });

        // an unhandled rejection would stop the adapter: the callbacks of before did not throw either
        this.on('ready', () => this.onReady().catch(err => this.log.error(`Cannot start: ${errorToString(err)}`)));
        this.on('stateChange', (id, state) =>
            this.onStateChange(id, state).catch(err =>
                this.log.error(`Cannot process the change of "${id}": ${errorToString(err)}`),
            ),
        );
        this.on('message', obj => {
            if (obj) {
                this.onMessage(obj).catch(err =>
                    this.log.error(`Cannot process the message "${obj.command}": ${errorToString(err)}`),
                );
            }
        });
        this.on('unload', callback => this.onUnload(callback));
    }

    private async onReady(): Promise<void> {
        // The old settings dialog stored the numbers as strings. Less than 1 second (or empty) means 1 second
        const interval = Number(this.config.interval);
        const defaultIntervalMs = (interval >= 1 ? interval : 1) * 1000;

        if (!this.config.local) {
            this.client = new OwServer({ host: this.config.ip, port: Number(this.config.port) || 4304 }, this.log);
        } else {
            this.path1wire = removeTrailingSlash(this.config.path || '/mnt/1wire');
        }

        this.prepareWires(defaultIntervalMs);

        // the states must exist before the first poll writes them
        await this.syncConfig();

        await this.startPolling();
    }

    /** Fills `this.wires` with the valid wires of the configuration, with their state ID and poll interval */
    private prepareWires(defaultIntervalMs: number): void {
        const wires = this.config.wires || [];
        for (let k = 0; k < wires.length; k++) {
            const wire = wires[k];
            if (!wire || (!wire.name && !wire.id)) {
                this.log.error(`Invalid config for wire with index ${k}`);
                continue;
            }
            this.wires.push({
                ...wire,
                // js-controller's createState(), which created the states before, replaced the forbidden characters
                // in the ID as well; the IDs of existing states stay the same
                _name: (wire.name || wire.id || '').replace(/[.\s/]+/g, '_').replace(this.FORBIDDEN_CHARS, '_'),
                // seconds (number or string). Empty, 0 or invalid means the default interval
                intervalMs: Number(wire.interval) * 1000 || defaultIntervalMs,
            });
        }
    }

    /** Creates the states of new wires, deletes the states of removed ones and updates name, id and property */
    private async syncConfig(): Promise<void> {
        let states: ioBroker.StateObject[] = [];
        try {
            const view = await this.getObjectViewAsync('system', 'state', {
                startkey: `${this.namespace}.wires.`,
                endkey: `${this.namespace}.wires.\u9999`,
            });
            states = view.rows.map(row => row.value);
        } catch (err) {
            this.log.warn(`Cannot read the states: ${errorToString(err)}`);
        }

        const configToDelete: string[] = [];
        const configToAdd = this.wires.map(wire => `${this.namespace}.wires.${wire._name}`);

        for (const state of states) {
            const pos = configToAdd.indexOf(state._id);
            // Entry still exists
            if (pos !== -1) {
                configToAdd.splice(pos, 1);

                // Check name, id and property
                for (const wire of this.wires) {
                    if (`${this.namespace}.wires.${wire._name}` === state._id) {
                        if (
                            state.common.name !== (wire.name || wire.id) ||
                            state.native.id !== wire.id ||
                            state.native.property !== wire.property
                        ) {
                            await this.extendObject(state._id, {
                                common: {
                                    name: wire.name || wire.id,
                                },
                                native: {
                                    id: wire.id,
                                    property: wire.property,
                                },
                            });
                        }
                    }
                }
            } else {
                configToDelete.push(state._id);
            }
        }

        for (const wire of this.wires) {
            if (configToAdd.includes(`${this.namespace}.wires.${wire._name}`)) {
                await this.addState(wire);
            }
        }

        for (const id of configToDelete) {
            await this.delObjectAsync(id);
        }
    }

    private async addState(wire: Wire): Promise<void> {
        // if root does not exist, a channel will not be created
        await this.setObjectNotExistsAsync('wires', {
            type: 'channel',
            common: { name: 'wires' },
            native: {},
        });

        const property = wire.property || 'temperature';
        const common: ioBroker.StateCommon = {
            name: wire.name || wire.id || wire._name,
            type: 'number',
            read: true,
            write: true,
            role: `value.${property}`,
            desc: '1wire sensor',
        };
        if (wire.iButton) {
            common.type = 'boolean';
            common.write = false;
            common.role = 'indicator';
            common.desc = '1wire iButton';
        } else {
            if (common.role === 'value.temperature') {
                common.role = 'level.temperature';
                common.unit = '°C';
                common.write = false;
            }

            if (common.role === 'value.humidity') {
                common.role = 'level.humidity';
                common.unit = '%';
                common.min = 0;
                common.max = 100;
                common.write = false;
            }

            if ((wire.property || '').includes('PIO')) {
                common.type = 'boolean';
                common.role = 'switch';
            }
        }

        await this.setObjectNotExistsAsync(`wires.${wire._name}`, {
            type: 'state',
            common,
            native: {
                id: wire.id,
                property: wire.property,
            },
        });
    }

    private async startPolling(): Promise<void> {
        if (!this.config.wires) {
            return;
        }

        this.pollAll();

        for (const wire of this.wires) {
            // If an interval yet exists, just add to the list
            if (this.timers[wire.intervalMs]) {
                this.timers[wire.intervalMs].wires.push(wire);
                continue;
            }
            // start a new interval
            this.timers[wire.intervalMs] = {
                timer: this.setInterval(() => this.pollAll(wire.intervalMs), wire.intervalMs),
                wires: [wire],
            };
        }

        // The old settings dialog stored a string. Empty or invalid means off
        const alarmInterval = parseInt(String(this.config.alarmInterval), 10);
        if (alarmInterval > 0) {
            this.activeAlarm = false;
            // Writable, because writing false resets the alarm (see onStateChange)
            await this.setObjectNotExistsAsync('alarm', {
                type: 'state',
                common: {
                    name: 'alarm',
                    read: true,
                    write: true,
                    desc: '1wire alarm indication',
                    type: 'boolean',
                    def: false,
                    role: 'state',
                },
                native: {},
            });
            this.alarmPollingTimer = this.setInterval(
                () => this.pollAlarm().catch(err => this.log.warn(`Cannot poll the alarms: ${errorToString(err)}`)),
                alarmInterval,
            );
        }

        await this.subscribeStatesAsync('*');
    }

    /** Reads all wires (without interval) or the wires of the timer with this interval */
    private pollAll(intervalMs?: number): void {
        if (!this.config.wires) {
            return;
        }

        if (!intervalMs) {
            this.readWires(this.wires);
        } else if (this.timers[intervalMs]) {
            this.readWires(this.timers[intervalMs].wires);
        } else {
            this.log.error('Strange: interval started, but no one ports found for that');
        }
    }

    private readWires(wires: Wire[]): void {
        if (this.client) {
            // owserver: all requests at once, like before
            for (const wire of wires) {
                this.readWireSafe(wire);
            }
        } else {
            // OWFS mount: one file after the other, like before with readFileSync, but without blocking the process
            void (async (): Promise<void> => {
                for (const wire of wires) {
                    await this.readWire(wire).catch(err => this.logReadError(wire, err));
                }
            })();
        }
    }

    /** Reads a wire without waiting for it */
    private readWireSafe(wire: Wire): void {
        this.readWire(wire).catch(err => this.logReadError(wire, err));
    }

    /** readWire() handles the read errors; this is for errors of setState(), e.g. while the adapter stops */
    private logReadError(wire: Wire, err: unknown): void {
        this.log.warn(`Cannot process the value of /${wire.id}: ${errorToString(err)}`);
    }

    private async pollAlarm(): Promise<void> {
        // ignore polling if pending alarm
        if (this.activeAlarm) {
            return;
        }
        // The alarm directory exists on the OWFS mount only (before, the path was "undefined/alarm" with owserver)
        if (!this.path1wire) {
            return;
        }

        let dirs: string[];
        try {
            dirs = await readdir(`${this.path1wire}/alarm`);
        } catch {
            return;
        }
        if (!dirs.length) {
            return;
        }

        this.activeAlarm = true;
        // not acknowledged, like before: the own stateChange sets activeAlarm again
        await this.setStateAsync('alarm', true);
        for (const dir of dirs) {
            this.log.info(`Alarm on ${dir}`);
            for (const wire of this.wires) {
                if (wire.id === dir) {
                    this.readWireSafe(wire);
                }
            }
        }
    }

    private async readWire(wire: Wire): Promise<void> {
        if (wire.iButton && !wire.property) {
            wire.property = 'r_address';
        }
        // an empty property means temperature (like for the path)
        const property = wire.property || 'temperature';

        if (this.client) {
            const source = `/${wire.id}/${property}`;
            this.log.debug(`Reading ${source}`);
            let value: string;
            try {
                const result = await this.client.read(source);
                value = (result.value || '0').trim();
                this.log.debug(`Read result ${result.path}:${value}`);
            } catch (err) {
                await this.setWireError(wire, source, err);
                return;
            }
            await this.setWireValue(wire, property, value, source);
        } else {
            const pathFile = `${this.path1wire}/${wire.id}/${property}`;
            // Read from a file
            this.log.debug(`Reading ${pathFile}`);
            let value: string;
            try {
                value = await readFile(pathFile, 'utf8');
                this.log.debug(`Read result ${pathFile}: ${value}`);
            } catch (err) {
                await this.setWireError(wire, pathFile, err);
                return;
            }
            await this.setWireValue(wire, property, value, pathFile);
        }
    }

    /** Sets the state of a wire from a value read from owfs. `source` is the path for the log */
    private async setWireValue(wire: Wire, property: string, value: string, source: string): Promise<void> {
        const id = `wires.${wire._name}`;
        if (wire.iButton) {
            // sensor reports OK
            await this.setStateAsync(id, { val: true, ack: true, q: 0 });
        } else if (property.includes('.ALL')) {
            // ALL is like "0,1"
            await this.setStateAsync(id, { val: value || '', ack: true, q: 0 });
        } else if (property.includes('PIO') && !property.includes('.BYTE')) {
            // PIO.0, PIO.1, PIO.A are boolean
            await this.setStateAsync(id, { val: value === '1', ack: true, q: 0 });
        } else {
            // else some float value, e.g. temperature
            const val = owfsParseFloat(value);
            if (!isNaN(val)) {
                if (this.config.noStateChangeOn85C && val >= 84.999 && val <= 85.001) {
                    this.log.info(`Ignoring 85.0°C value of ${source}: ${value}`);
                } else {
                    await this.setStateAsync(id, { val, ack: true, q: 0 });
                }
            } else {
                this.log.info(`Cannot parse value of ${source}: ${value}`);
                if (!this.config.noStateChangeOnError) {
                    // sensor reports nonsense
                    await this.setStateAsync(id, { val: isBooleanWire(wire) ? false : 0, ack: true, q: 0x42 });
                }
            }
        }
    }

    /** Sets the state of a wire that could not be read */
    private async setWireError(wire: Wire, source: string, err: unknown): Promise<void> {
        const id = `wires.${wire._name}`;
        if (wire.iButton) {
            // iButton not present
            await this.setStateAsync(id, { val: false, ack: true, q: 0 });
        } else {
            if (!this.config.noStateChangeOnError) {
                // sensor reports error
                await this.setStateAsync(id, { val: isBooleanWire(wire) ? false : 0, ack: true, q: 0x84 });
            }
            this.log.info(`Cannot read value of ${source}: ${String(err)}`);
        }
    }

    private async writeWire(wire: Wire, value: ioBroker.StateValue): Promise<void> {
        let property = wire.property || 'temperature';
        if (property === 'sensed.BYTE') {
            property = 'PIO.BYTE';
        }
        let val: string | number;

        const isFalse = value === '0' || value === 0 || value === 'false' || value === false;
        if (property.includes('.ALL')) {
            val = typeof value === 'number' ? value : String(value);
        } else if (property.includes('PIO') && !property.includes('.BYTE')) {
            val = isFalse ? 0 : 1;
        } else {
            val = parseFloat(String(value)) || 0;
        }

        this.log.debug(`Write /${wire.id}/${wire.property || 'temperature'} with "${val}"`);

        const target = this.client ? `/${wire.id}/${property}` : `${this.path1wire}/${wire.id}/${property}`;
        try {
            if (this.client) {
                const message = await this.client.write(target, val);
                this.log.debug(`Response for write /${wire.name}/${property}: ${String(message)}`);
            } else {
                this.log.debug(`${target} with "${val}"`);
                // Write to file
                await writeFile(target, String(val));
            }
        } catch (err) {
            this.log.warn(`Cannot write value of ${target}: ${errorToString(err)}`);
            await this.setStateAsync(`wires.${wire._name}`, {
                val: isBooleanWire(wire) ? false : 0,
                ack: true,
                q: 0x84,
            });
            return;
        }

        if (property.includes('.ALL')) {
            // ALL is like "0,1"
            await this.setStateAsync(`wires.${wire._name}`, value || '', true);
        } else if (property.includes('PIO') && !property.includes('.BYTE')) {
            // PIO.0, PIO.1, PIO.A are boolean
            await this.setStateAsync(`wires.${wire._name}`, !isFalse, true);
        } else {
            // else some float value, e.g. temperature
            await this.setStateAsync(`wires.${wire._name}`, parseFloat(String(value)) || 0, true);
        }
    }

    private async onStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        if (!id || !state || state.ack) {
            return;
        }
        if (!this.config.wires) {
            return;
        }

        if (id === `${this.namespace}.alarm`) {
            this.activeAlarm = !(state.val === false || state.val === 0 || state.val === '0' || state.val === 'false');
            return;
        }

        let val = state.val;
        const wire = this.wires.find(w => id === `${this.namespace}.wires.${w._name}`);
        if (!wire) {
            this.log.warn(`Wire "${id}" not found`);
            return;
        }
        if (val === true || val === 'true') {
            val = 1;
        } else if (val === false || val === 'false') {
            val = 0;
        }
        if (val === null) {
            return;
        }

        let obj = this.objects[id];
        if (!obj) {
            obj = await this.getForeignObjectAsync(id);
            this.objects[id] = obj;
        }
        if (obj?.common && !(obj.common as ioBroker.StateCommon).write) {
            this.log.debug(`Cannot write read only "${id}"`);
        } else {
            await this.writeWire(wire, val);
        }
    }

    private async onMessage(msg: ioBroker.Message): Promise<void> {
        if (!msg?.command) {
            return;
        }

        switch (msg.command) {
            case 'readdir':
                if (msg.callback) {
                    const answer = await this.onReadDirCommand(msg.message as ReadDirMessage | undefined);
                    this.sendTo(msg.from, msg.command, answer, msg.callback);
                }
                break;

            default:
                this.log.error('Messages are not supported');
                break;
        }
    }

    /**
     * Command `readdir`: reads all sensors with their properties from an owserver or an OWFS mount.
     *
     * The old HTML dialog sends `{ config: { path } }` or `{ config: { ip, port } }` and gets `{ sensors }`.
     * The JsonConfig dialog sends its values flat and the current table (`wires`), and gets the table with the new
     * sensors in `native` additionally.
     */
    private async onReadDirCommand(message: ReadDirMessage | undefined): Promise<ReadDirAnswer> {
        let config = message?.config;
        if (!config && typeof message?.local === 'boolean') {
            // the flat format of JsonConfig => format of the old dialog
            config = message.local ? { path: message.path } : { ip: message.ip, port: message.port };
        }

        let client: OwServer | null = null;
        if (config?.ip) {
            this.log.debug(`Connect to ${config.ip}:${config.port}`);
            // a client of its own: the polling client must stay as it is
            client = new OwServer({ host: config.ip, port: Number(config.port) || 4304 }, this.log);
        } else if (config && !config.path) {
            client = this.client;
        }

        let answer: ReadDirAnswer;
        if (client) {
            let dirs: string[];
            try {
                dirs = await client.list('/');
            } catch (err) {
                this.log.error(`Cannot read dir: ${errorToString(err)}`);
                return { error: errorToString(err) };
            }
            this.log.debug(`Result for list: ${JSON.stringify(dirs)}`);
            dirs = dirs
                .filter(dir => dir && dir[0] === '/')
                .map(dir => dir.substring(1))
                // remove some constant entries
                .filter(dir => !IGNORE_DEVICES.includes(dir) && !dir.match(/^bus\./));
            this.log.debug(`Result for list_: ${JSON.stringify(dirs)}`);

            // read all sensors
            const sensors = await this.readSensors(client, dirs);
            this.log.debug(`Result for dir: ${JSON.stringify(sensors)}`);
            answer = { sensors };
        } else {
            const path1wire = removeTrailingSlash(config ? config.path || '/mnt/1wire' : '/mnt/1wire');
            let dirs: string[];
            try {
                dirs = await readdir(path1wire);
            } catch (err) {
                this.log.error(`Cannot read dir: ${String(err)}`);
                return { error: String(err) };
            }
            // remove some constant entries
            dirs = dirs.filter(dir => dir && !IGNORE_DEVICES.includes(dir) && !dir.match(/^bus\./));

            // read all sensors
            answer = { sensors: await this.readSensors(path1wire, dirs) };
        }

        if (Array.isArray(message?.wires) && answer.sensors) {
            const { wires, added, count } = addFoundSensors(message.wires, answer.sensors);
            answer.result = 'found';
            answer.args = [count.toString()];
            if (added) {
                answer.native = { wires };
            }
        }

        return answer;
    }

    /** Reads the properties of the sensors one after the other, and of their sub-trees like `29.xxx/relay` */
    private async readSensors(
        clientOrPath: ClientOrPath,
        sensors: string[],
    ): Promise<Record<string, string[] | undefined>> {
        const result: Record<string, string[] | undefined> = {};
        const queue = [...sensors];
        let sensor: string | undefined;
        while ((sensor = queue.shift()) !== undefined) {
            let dirs: string[] | undefined;
            if (typeof clientOrPath === 'object') {
                try {
                    dirs = await clientOrPath.list(`/${sensor}`);
                } catch {
                    dirs = undefined;
                }
                if (dirs) {
                    for (let d = 0; d < dirs.length; d++) {
                        if (dirs[d].substring(0, sensor.length + 2) === `/${sensor}/`) {
                            dirs[d] = dirs[d].substring(sensor.length + 2);
                        }
                        if (POSSIBLE_SUB_TREES.includes(dirs[d])) {
                            queue.push(`${sensor}/${dirs[d]}`);
                        }
                    }
                }
            } else {
                try {
                    dirs = await readdir(`${clientOrPath}/${sensor}`);
                } catch {
                    dirs = undefined;
                }
                if (dirs) {
                    for (const dir of dirs) {
                        if (POSSIBLE_SUB_TREES.includes(dir)) {
                            queue.push(`${sensor}/${dir}`);
                        }
                    }
                }
            }
            result[sensor] = dirs;
        }
        return result;
    }

    private onUnload(callback: () => void): void {
        try {
            // adapter-core stops the timers of this.setInterval itself, but do it like before
            for (const t of Object.values(this.timers)) {
                this.clearInterval(t.timer);
                t.timer = undefined;
            }
            if (this.alarmPollingTimer) {
                this.clearInterval(this.alarmPollingTimer);
                this.alarmPollingTimer = undefined;
            }
        } catch {
            // ignore
        }
        callback();
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new OwfsAdapter(options);
} else {
    // otherwise start the instance directly
    (() => new OwfsAdapter())();
}
