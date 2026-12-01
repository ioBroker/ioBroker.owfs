'use strict';

// Needs `npm run build` first
const assert = require('node:assert');
const {
    addFoundSensors,
    errorToString,
    getUniqueIndex,
    isBooleanWire,
    owfsParseFloat,
    removeTrailingSlash,
} = require('../../build/lib/utils');

describe('owfsParseFloat', () => {
    it('parses the padded values of owfs', () => {
        assert.strictEqual(owfsParseFloat('     22.5625'), 22.5625);
        assert.strictEqual(owfsParseFloat('\u0000\u000c-1.5\u0000'), -1.5);
        assert.ok(isNaN(owfsParseFloat('abc')));
    });
});

describe('isBooleanWire', () => {
    it('is true for PIO properties only', () => {
        assert.strictEqual(isBooleanWire({ property: 'PIO.A' }), true);
        assert.strictEqual(isBooleanWire({ property: 'temperature' }), false);
        assert.strictEqual(isBooleanWire({ property: '' }), false);
        assert.strictEqual(isBooleanWire({}), false);
        assert.strictEqual(isBooleanWire({ property: 'PIO.A', iButton: true }), false);
    });
});

describe('errorToString', () => {
    it('gives the message of an Error and the text of anything else', () => {
        assert.strictEqual(errorToString(new Error('-1')), '-1');
        assert.strictEqual(errorToString('Invalid response'), 'Invalid response');
        assert.strictEqual(errorToString({ code: 5 }), '{"code":5}');
        assert.strictEqual(errorToString(5), '5');
        assert.strictEqual(errorToString(undefined), 'undefined');
    });
});

describe('removeTrailingSlash', () => {
    it('removes one slash at the end', () => {
        assert.strictEqual(removeTrailingSlash('/mnt/1wire/'), '/mnt/1wire');
        assert.strictEqual(removeTrailingSlash('/mnt/1wire'), '/mnt/1wire');
    });
});

describe('getUniqueIndex', () => {
    it('takes the first free number', () => {
        assert.strictEqual(getUniqueIndex([], 'Sensor'), 'Sensor1');
        assert.strictEqual(getUniqueIndex([{ name: 'Sensor1_temperature' }, { name: 'Sensor2_humidity' }], 'Sensor'), 'Sensor3');
        assert.strictEqual(getUniqueIndex([{ name: 'Sensor2_humidity' }, {}], 'Sensor'), 'Sensor1');
    });
});

describe('addFoundSensors', () => {
    it('adds a row for every known property of a new sensor', () => {
        const wires = [{ name: 'Living', id: '10.C8F148010800', property: 'temperature', iButton: false }];
        const result = addFoundSensors(wires, {
            '10.C8F148010800': ['temperature', 'type'],
            '26.0A0B0C0D0E0F': ['temperature', 'humidity', 'type', 'unknown'],
            '29.ABCDEF012345': ['PIO.0', 'relay'],
            '29.ABCDEF012345/relay': ['state'],
            // could not be read: the old dialog never got it
            '3A.76C803000000': undefined,
        });
        assert.strictEqual(result.count, 4);
        assert.strictEqual(result.added, 3);
        assert.deepStrictEqual(result.wires, [
            wires[0],
            { name: 'Sensor1_temperature', id: '26.0A0B0C0D0E0F', property: 'temperature', iButton: false },
            { name: 'Sensor2_humidity', id: '26.0A0B0C0D0E0F', property: 'humidity', iButton: false },
            { name: 'Sensor3_PIO.0', id: '29.ABCDEF012345', property: 'PIO.0', iButton: false },
        ]);
        // the table of the caller is not changed
        assert.strictEqual(wires.length, 1);
    });

    it('does not touch a sensor that is in the table already', () => {
        const wires = [{ name: 'Hum', id: '26.0A0B0C0D0E0F', property: 'humidity' }];
        const result = addFoundSensors(wires, { '26.0A0B0C0D0E0F': ['temperature', 'humidity'] });
        assert.strictEqual(result.added, 0);
        assert.strictEqual(result.count, 1);
        assert.deepStrictEqual(result.wires, wires);
    });
});
