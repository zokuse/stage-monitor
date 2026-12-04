declare module 'multicast-dns' {
  import type { EventEmitter } from 'events';

  interface MdnsOptions {
    interface?: string;
    reuseAddr?: boolean;
    loopback?: boolean;
    port?: number;
    ip?: string;
  }

  interface MdnsQuestion {
    name: string;
    type: string;
  }

  interface MdnsRecord {
    name: string;
    type: string;
    data: unknown;
  }

  interface MdnsResponse {
    answers?: MdnsRecord[];
    additionals?: MdnsRecord[];
  }

  interface MdnsInstance extends EventEmitter {
    query(opts: { questions: MdnsQuestion[] }): void;
    destroy(cb?: () => void): void;
    on(event: 'response', listener: (res: MdnsResponse, rinfo: { address: string; port: number }) => void): this;
    on(event: 'error', listener: (err: Error) => void): this;
  }

  function multicastDns(opts?: MdnsOptions): MdnsInstance;
  export = multicastDns;
}

declare module 'net-snmp' {
  import type { EventEmitter } from 'events';

  export const Version2c: number;

  export interface Varbind {
    oid: string;
    type: number;
    value: unknown;
  }

  export interface SnmpSession extends EventEmitter {
    get(oids: string[], cb: (err: Error | null, varbinds?: Varbind[]) => void): void;
    subtree(
      oid: string,
      maxRepetitions: number,
      feedCb: (varbinds: Varbind[]) => boolean | void,
      doneCb: (err: Error | null) => void,
    ): void;
    close(): void;
  }

  export function createSession(
    target: string,
    community: string,
    options?: { version?: number; timeout?: number; retries?: number },
  ): SnmpSession;

  export function isVarbindError(vb: Varbind): boolean;
}

declare module 'oui-data' {
  const ouiData: Record<string, string>;
  export = ouiData;
}
