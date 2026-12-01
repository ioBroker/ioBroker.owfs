import { Client, type OwMessage, type OwReadResult } from 'owjs';

/** List the 1-wire bus in one packet string. Used instead of the list() of owjs as a workaround for owserver */
const OW_DIRALL = 7;

/** Connection to an owserver over TCP (owjs) */
export class OwServer {
    private readonly client: Client;

    public constructor(
        options: { host: string; port: number },
        private readonly log: ioBroker.Logger,
    ) {
        this.client = new Client(options);
    }

    /**
     * Lists a directory of owserver, e.g. `/` gives `['/10.C8F148010800', '/bus.0', '/uncached', ...]`.
     *
     * owjs takes the first answer only; owserver may send several, so the first one with a payload is used.
     */
    public async list(path: string): Promise<string[]> {
        const messages: OwMessage[] = await this.client.send(path, null, OW_DIRALL);
        let ret: number | undefined;
        let str: string | undefined;
        for (const message of messages) {
            ret = message.header ? message.header.ret : -100;
            if (message.header && message.header.payload > 0 && message.header.ret >= 0) {
                str = message.payload;
                break;
            }
        }
        if (ret !== undefined && ret < 0) {
            this.log.warn(`Invalid response for list: ${ret}`);
            throw new Error('Invalid response');
        }
        if (!str) {
            this.log.warn(`Invalid response for list [empty answer]: ${JSON.stringify(messages)}`);
            throw new Error('Invalid response for list [empty answer]');
        }
        // remove zero-char from end
        str = str.substring(0, str.length - 1);
        return str.split(',');
    }

    public async read(path: string): Promise<OwReadResult> {
        return await this.client.read(path);
    }

    public async write(path: string, value: string | number): Promise<true> {
        return await this.client.write(path, value);
    }
}
