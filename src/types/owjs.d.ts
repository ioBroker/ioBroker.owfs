// Minimal typings for owjs 0.1.1 (https://github.com/vkfont/owjs), which ships none.
// owjs returns promises of the library `q`: they are thenables, `await` works with them.
declare module 'owjs' {
    /** Header of an answer of owserver, see http://owfs.org/index.php?page=owserver-message-types */
    export interface OwMessageHeader {
        version: number;
        /** Length of the payload */
        payload: number;
        /** Negative on error */
        ret: number;
        controlflags: number;
        size: number;
        offset: number;
    }

    export interface OwMessage {
        header: OwMessageHeader;
        payload: string;
    }

    export interface OwReadResult {
        path: string;
        value: string;
    }

    export interface OwClientOptions {
        /** Default: localhost */
        host?: string;
        /** Default: 4304 */
        port?: number;
    }

    export class Client {
        constructor(options?: OwClientOptions);
        /** Sends a raw message (type is OW_READ = 2, OW_WRITE = 3, OW_DIRALL = 7, ...) and returns all answers */
        send(path: string, value: string | number | null, type: number): PromiseLike<OwMessage[]>;
        /** Rejects with an Error whose message is the negative `ret` of owserver */
        read(path: string): PromiseLike<OwReadResult>;
        /** Resolves with `true`. Rejects with an Error whose message is the negative `ret` of owserver */
        write(path: string, value: string | number): PromiseLike<true>;
    }
}
