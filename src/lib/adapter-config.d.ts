// Augments the globally declared ioBroker types with everything this adapter adds.
// Keep in sync with `native` in io-package.json and with admin/jsonConfig.json.
import type { WireConfig } from './types';

declare global {
    namespace ioBroker {
        interface AdapterConfig {
            /** Read the 1-wire sensors from an OWFS mount (`path`) instead of an owserver (`ip`, `port`) */
            local: boolean;
            /** Path of the OWFS mount, default `/mnt/1wire` */
            path: string;
            /** IP address of the owserver */
            ip: string;
            /** Port of the owserver, default 4304. The old settings dialog stored a string */
            port: number | string;
            /** Do not change the state if the sensor cannot be read or delivers nonsense */
            noStateChangeOnError: boolean;
            /** Ignore 85 °C (initial value of the DS18B20 after a power failure) */
            noStateChangeOn85C: boolean;
            /** Interval of the alarm directory poll in ms (local mode only), 0 = off. The old dialog stored a string */
            alarmInterval: number | string;
            /** Default poll interval in seconds. The old dialog stored a string */
            interval: number | string;
            wires: WireConfig[];
        }
    }
}

export {};
