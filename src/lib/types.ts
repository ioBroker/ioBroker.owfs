/** One row of the table "Wires addresses" (`native.wires`) */
export interface WireConfig {
    /** Name of the state. The ID of the state is derived from it (or from `id`, if the name is empty) */
    name?: string;
    /** 1-wire address like `10.C8F148010800`; with owserver also `uncached/10.C8F148010800` */
    id?: string;
    /** owfs property like `temperature`, `humidity`, `PIO.A` or `counter.ALL`. Empty means `temperature` */
    property?: string;
    /** The state only says if the iButton is present (property `r_address` if empty) */
    iButton?: boolean;
    /** Poll interval in seconds. Empty (or 0) means the default interval of the instance. Old configs have a string */
    interval?: number | string;
}

/** A wire of the configuration, prepared at the start of the adapter */
export interface Wire extends WireConfig {
    /** Last part of the state ID: `wires.<_name>` */
    _name: string;
    /** Poll interval in ms */
    intervalMs: number;
}

/** The message of the command `readdir` */
export interface ReadDirMessage {
    /** Old format (HTML settings dialog): `{ path }` for local mode, `{ ip, port }` for owserver */
    config?: {
        path?: string;
        ip?: string;
        port?: number | string;
    };
    /** Format of the JsonConfig dialog: the values of the dialog are sent flat */
    local?: boolean;
    path?: string;
    ip?: string;
    port?: number | string;
    /** Current table of the JsonConfig dialog. If set, the answer contains the table with the new sensors added */
    wires?: WireConfig[];
}

/** The answer of the command `readdir` */
export interface ReadDirAnswer {
    error?: string;
    /** For every sensor (and every sub-tree like `29.xxx/relay`) the list of its properties */
    sensors?: Record<string, string[] | undefined>;
    /** For JsonConfig (`useNative`): the table with the new sensors added, only if something was added */
    native?: { wires: WireConfig[] };
    /** For JsonConfig: key of `result` in the `sendTo` control */
    result?: string;
    args?: string[];
}
