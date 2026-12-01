import type { WireConfig } from './types';

/** Sub-directories of a sensor that are read too, e.g. `29.xxx/relay` */
export const POSSIBLE_SUB_TREES = ['LED', 'relay', 'set_alarm'];

/** Entries of the root directory of owfs that are no sensors (besides `bus.*`) */
export const IGNORE_DEVICES = ['alarm', 'structure', 'system', 'settings', 'uncached', 'simultaneous', 'statistics'];

/** Properties that are added to the table when the addresses are read */
export const POSSIBLE_PROPERTIES = [
    'humidity',
    'pressure',
    'inHg',
    'vib_level',
    'vib_peak',
    'vib_min',
    'vib_max',
    'current.0',
    'current.1',
    'current.2',
    'current.ALL',
    'counter.ALL',
    'counter.A',
    'counter.B',
    'min_current.0',
    'min_current.1',
    'min_current.2',
    'min_current.ALL',
    'max_current.0',
    'max_current.1',
    'max_current.2',
    'max_current.ALL',
    'volts.0',
    'volts.1',
    'volts.2',
    'volts.ALL',
    'min_volts.0',
    'min_volts.1',
    'min_volts.2',
    'min_volts.ALL',
    'max_volts.0',
    'max_volts.1',
    'max_volts.2',
    'max_volts.ALL',
    'gain',
    'offset',
    'current',
    'illuminance',
    'relay/state',
    'relay/control',
    'LED/state',
    'LED/control',
    'resistance',
    'dew_point',
    'heat_index',
    'humidex',
    'light',
    'temperature',
    'fasttemp',
    'set_alarm',
    'date',
    'PIO',
    'PIO.A',
    'PIO.B',
    'PIO.0',
    'PIO.1',
    'PIO.2',
    'PIO.3',
    'PIO.4',
    'PIO.5',
    'PIO.6',
    'PIO.7',
    'PIO.ALL',
    'PIO.BYTE',
    'latch.0',
    'latch.1',
    'latch.2',
    'latch.3',
    'latch.4',
    'latch.5',
    'latch.6',
    'latch.7',
    'latch.ALL',
    'latch.BYTE',
    'sensed.BYTE',
];

/** parseFloat that also ignores the zero chars and other whitespace owfs puts around a number */
export function owfsParseFloat(s: string): number {
    const val = parseFloat(s);
    if (!isNaN(val)) {
        return val;
    }
    // eslint-disable-next-line no-control-regex
    return parseFloat(s.replace(/^[\s\uFEFF\xA0\x00\x0C]+|[\s\uFEFF\xA0\x00\x0C]+$/g, ''));
}

/** Must match the type logic of the state object: every non-iButton property with "PIO" is boolean */
export function isBooleanWire(wire: WireConfig): boolean {
    return !wire.iButton && !!wire.property && wire.property.includes('PIO');
}

/** The message of an Error (JSON.stringify gives `{}` for it), else the value as text */
export function errorToString(err: unknown): string {
    if (err && (err as Error).message) {
        return (err as Error).message;
    }
    if (typeof err === 'string') {
        return err;
    }
    if (err === undefined) {
        return 'undefined';
    }
    // objects, numbers, booleans and null
    return JSON.stringify(err);
}

/** `/mnt/1wire/` => `/mnt/1wire` */
export function removeTrailingSlash(path: string): string {
    return path.endsWith('/') ? path.substring(0, path.length - 1) : path;
}

/**
 * The first `<prefix><i>` that is not the beginning of a name in the table.
 * (`Sensor1` is also taken by `Sensor10_temperature` - kept like in the old settings dialog)
 */
export function getUniqueIndex(wires: WireConfig[], prefix: string): string {
    let i = 1;
    let found: boolean;
    do {
        found = false;
        for (const wire of wires) {
            if ((wire.name || '').substring(0, `${prefix}${i}`.length) === `${prefix}${i}`) {
                found = true;
                i++;
                break;
            }
        }
    } while (found);

    return `${prefix}${i}`;
}

/**
 * Adds a row for every known property of every sensor that is not yet in the table.
 * Sensors that are already in the table (with any property) are not touched.
 * This is the logic of the button "Read addresses" of the old HTML settings dialog.
 *
 * @param wires current table, it is not changed
 * @param sensors answer of `readdir`: for every sensor the list of its properties
 * @returns the new table, whether rows were added, and the number of sensors (incl. sub-trees like `29.xxx/relay`)
 */
export function addFoundSensors(
    wires: WireConfig[],
    sensors: Record<string, string[] | undefined>,
): { wires: WireConfig[]; added: number; count: number } {
    const result = [...wires];
    let added = 0;
    let count = 0;
    for (const [sensor, properties] of Object.entries(sensors)) {
        if (!properties) {
            // the directory of the sensor could not be read. The old dialog never got it: JSON drops `undefined`
            continue;
        }
        const attrs = properties.filter(attr => POSSIBLE_PROPERTIES.includes(attr));

        if (!result.find(wire => wire?.id === sensor)) {
            // If sensor is not yet included
            for (const attr of attrs) {
                result.push({
                    name: `${getUniqueIndex(result, 'Sensor')}_${attr}`,
                    id: sensor,
                    property: attr,
                    iButton: false,
                });
                added++;
            }
        }
        count++;
    }
    return { wires: result, added, count };
}
