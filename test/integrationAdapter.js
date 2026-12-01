'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { tests } = require('@iobroker/testing');

/**
 * Creates a fake OWFS mount: two temperature sensors, a DS2413 with two PIOs,
 * the entries of the root that are no sensors, and the alarm directory with one entry.
 */
function createOwfs() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owfs-'));
    const files = {
        '10.C8F148010800/temperature': '     22.5625',
        '10.C8F148010800/type': 'DS18S20',
        '28.040349010801/temperature': '        85',
        '3A.76C803000000/PIO.A': '1',
        '3A.76C803000000/PIO.B': '0',
        '3A.76C803000000/sensed.A': '1',
        'bus.0/interface': '',
        'uncached/10.C8F148010800': '',
        'settings/units': '',
        'system/process': '',
        'statistics/read': '',
        'structure/10': '',
        'simultaneous/temperature': '',
        'alarm/10.C8F148010800': '',
    };
    for (const [file, content] of Object.entries(files)) {
        fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
        fs.writeFileSync(path.join(dir, file), content);
    }
    return dir;
}

function sendTo(harness, command, message) {
    return new Promise(resolve => harness.sendTo('owfs.0', command, message, resolve));
}

async function waitFor(check, timeout = 10000) {
    const start = Date.now();
    for (;;) {
        const result = await check();
        if (result) {
            return result;
        }
        if (Date.now() - start > timeout) {
            throw new Error('Timeout');
        }
        await new Promise(resolve => setTimeout(resolve, 200));
    }
}

tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('Local OWFS mount', getHarness => {
            let harness;
            let owfs;

            before(async function () {
                this.timeout(60000);
                owfs = createOwfs();
                harness = getHarness();
                await harness.changeAdapterConfig('owfs', {
                    native: {
                        local: true,
                        // the trailing slash is removed by the adapter
                        path: `${owfs}/`,
                        interval: 1,
                        alarmInterval: 500,
                        wires: [
                            { name: 'Temp1', id: '10.C8F148010800', property: 'temperature', iButton: false },
                            // "*" is not allowed in object IDs
                            { name: 'Temp*2', id: '28.040349010801', property: '', iButton: false, interval: '' },
                            { name: 'Switch A', id: '3A.76C803000000', property: 'PIO.A', iButton: false },
                            { name: 'Switch.B', id: '3A.76C803000000', property: 'PIO.B', iButton: false },
                        ],
                    },
                });
                await harness.startAdapterAndWait();
            });

            after(() => {
                fs.rmSync(owfs, { recursive: true, force: true });
            });

            it('creates the states and reads the values', async function () {
                this.timeout(20000);
                const temp1 = await waitFor(() => harness.states.getStateAsync('owfs.0.wires.Temp1'));
                assert.strictEqual(temp1.val, 22.5625);
                assert.strictEqual(temp1.ack, true);

                const obj = await harness.objects.getObjectAsync('owfs.0.wires.Temp1');
                assert.strictEqual(obj.common.role, 'level.temperature');
                assert.strictEqual(obj.common.type, 'number');
                assert.deepStrictEqual(obj.native, { id: '10.C8F148010800', property: 'temperature' });

                // empty property means temperature, the name gets the same ID as by createState() before
                const temp2 = await waitFor(() => harness.states.getStateAsync('owfs.0.wires.Temp_2'));
                assert.strictEqual(temp2.val, 85);

                const switchA = await waitFor(() => harness.states.getStateAsync('owfs.0.wires.Switch_A'));
                assert.strictEqual(switchA.val, true);
                const objA = await harness.objects.getObjectAsync('owfs.0.wires.Switch_A');
                assert.strictEqual(objA.common.type, 'boolean');
                assert.strictEqual(objA.common.role, 'switch');

                const switchB = await waitFor(() => harness.states.getStateAsync('owfs.0.wires.Switch_B'));
                assert.strictEqual(switchB.val, false);
            });

            it('writes a PIO into the file', async function () {
                this.timeout(20000);
                await harness.states.setStateAsync('owfs.0.wires.Switch_B', { val: true, ack: false });
                await waitFor(
                    () => fs.readFileSync(path.join(owfs, '3A.76C803000000/PIO.B'), 'utf8') === '1',
                );
                const state = await waitFor(async () => {
                    const s = await harness.states.getStateAsync('owfs.0.wires.Switch_B');
                    return s?.ack && s.val === true ? s : null;
                });
                assert.strictEqual(state.val, true);
            });

            it('creates the alarm state and sets it', async function () {
                this.timeout(20000);
                // first the default value false, then true from the alarm poll
                const alarm = await waitFor(async () => {
                    const s = await harness.states.getStateAsync('owfs.0.alarm');
                    return s?.val === true ? s : null;
                });
                assert.strictEqual(alarm.val, true);
                const obj = await harness.objects.getObjectAsync('owfs.0.alarm');
                assert.strictEqual(obj.common.type, 'boolean');
            });

            it('answers "readdir" in the format of the old dialog', async function () {
                this.timeout(20000);
                const answer = await sendTo(harness, 'readdir', { config: { path: owfs } });
                assert.strictEqual(answer.error, undefined);
                assert.deepStrictEqual(Object.keys(answer.sensors).sort(), [
                    '10.C8F148010800',
                    '28.040349010801',
                    '3A.76C803000000',
                ]);
                assert.ok(answer.sensors['10.C8F148010800'].includes('temperature'));
                assert.strictEqual(answer.native, undefined);
            });

            it('answers "readdir" of JsonConfig with the new sensors', async function () {
                this.timeout(20000);
                const answer = await sendTo(harness, 'readdir', {
                    local: true,
                    path: owfs,
                    ip: '',
                    port: 4304,
                    wires: [{ name: 'Sensor1_temperature', id: '10.C8F148010800', property: 'temperature' }],
                });
                assert.strictEqual(answer.result, 'found');
                assert.deepStrictEqual(answer.args, ['3']);
                const wires = answer.native.wires;
                assert.strictEqual(wires.length, 4);
                assert.deepStrictEqual(wires[0], {
                    name: 'Sensor1_temperature',
                    id: '10.C8F148010800',
                    property: 'temperature',
                });
                assert.deepStrictEqual(
                    wires
                        .slice(1)
                        .map(w => `${w.id}/${w.property}`)
                        .sort(),
                    ['28.040349010801/temperature', '3A.76C803000000/PIO.A', '3A.76C803000000/PIO.B'],
                );
                // every new row gets its own number
                assert.deepStrictEqual(
                    wires.map(w => w.name.split('_')[0]).sort(),
                    ['Sensor1', 'Sensor2', 'Sensor3', 'Sensor4'],
                );
            });

            it('answers "readdir" with an error for a wrong path', async function () {
                this.timeout(20000);
                const answer = await sendTo(harness, 'readdir', { config: { path: path.join(owfs, 'nothing') } });
                assert.ok(answer.error.includes('ENOENT'));
            });
        });
    },
});
