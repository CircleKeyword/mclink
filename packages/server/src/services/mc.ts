import net from 'node:net';
import type { MinecraftServerStatus } from '@mclink/shared';

const PROTOCOL_VERSION = 760;
const CACHE_TTL_MS = 30_000;
const MAX_STATUS_BYTES = 1024 * 1024;

interface CacheEntry {
  value: MinecraftServerStatus;
  expires: number;
}

const cache = new Map<string, CacheEntry>();

function writeVarInt(value: number): Buffer {
  const bytes: number[] = [];
  let current = value >>> 0;
  do {
    let byte = current & 0x7f;
    current >>>= 7;
    if (current !== 0) byte |= 0x80;
    bytes.push(byte);
  } while (current !== 0);
  return Buffer.from(bytes);
}

function writeString(value: string): Buffer {
  const payload = Buffer.from(value, 'utf8');
  return Buffer.concat([writeVarInt(payload.length), payload]);
}

function readVarInt(buffer: Buffer, offset: number): { value: number; size: number } | null {
  let value = 0;
  let size = 0;
  while (true) {
    if (offset + size >= buffer.length) return null;
    const byte = buffer[offset + size];
    if (byte === undefined) return null;
    value |= (byte & 0x7f) << (7 * size);
    size += 1;
    if (size > 5) return null;
    if ((byte & 0x80) === 0) return { value, size };
  }
}

function flattenMotd(description: unknown): string {
  if (typeof description === 'string') return description;
  if (!description || typeof description !== 'object') return '';
  const node = description as { text?: string; extra?: unknown[] };
  let text = node.text ?? '';
  if (Array.isArray(node.extra)) {
    for (const child of node.extra) text += flattenMotd(child);
  }
  return text;
}

function stripColors(input: string): string {
  return input.replace(/§[0-9a-fk-or]/gi, '');
}

function offlineStatus(host: string, port: number, latencyMs: number | null): MinecraftServerStatus {
  return {
    online: false,
    host,
    port,
    version: null,
    players: { online: 0, max: 0 },
    motd: null,
    latencyMs,
    checkedAt: new Date().toISOString(),
  };
}

/** 直接使用 Minecraft 服务器列表协议（1.7+）做状态查询，不依赖任何第三方 API */
export async function pingMinecraft(host: string, port: number, timeoutMs = 4000): Promise<MinecraftServerStatus> {
  const key = `${host}:${port}`;
  const cached = cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;

  const started = Date.now();
  const status = await new Promise<MinecraftServerStatus>((resolve) => {
    let settled = false;
    const chunks: Buffer[] = [];
    let receivedBytes = 0;
    const socket = new net.Socket();

    const finish = (value: MinecraftServerStatus) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };

    socket.setTimeout(timeoutMs);
    socket.once('timeout', () => finish(offlineStatus(host, port, null)));
    socket.once('error', () => finish(offlineStatus(host, port, null)));
    socket.once('close', () => finish(offlineStatus(host, port, Date.now() - started)));

    socket.connect(port, host, () => {
      const handshake = Buffer.concat([
        writeVarInt(0x00),
        writeVarInt(PROTOCOL_VERSION),
        writeString(host),
        Buffer.from([(port >> 8) & 0xff, port & 0xff]),
        writeVarInt(1),
      ]);
      const payload = Buffer.concat([writeVarInt(handshake.length), handshake]);
      // 随后紧跟一个 status request：长度 1，packet id 0x00
      socket.write(Buffer.concat([payload, Buffer.from([0x01, 0x00])]));
    });

    socket.on('data', (chunk) => {
      receivedBytes += chunk.length;
      if (receivedBytes > MAX_STATUS_BYTES) {
        return finish(offlineStatus(host, port, Date.now() - started));
      }
      chunks.push(chunk);
      const buffer = Buffer.concat(chunks);
      const length = readVarInt(buffer, 0);
      if (!length) return;
      if (buffer.length < length.size + length.value) return;
      try {
        let offset = length.size;
        const packetId = readVarInt(buffer, offset);
        if (!packetId) return finish(offlineStatus(host, port, Date.now() - started));
        offset += packetId.size;
        const jsonLength = readVarInt(buffer, offset);
        if (!jsonLength) return finish(offlineStatus(host, port, Date.now() - started));
        offset += jsonLength.size;
        const json = buffer.subarray(offset, offset + jsonLength.value).toString('utf8');
        const parsed = JSON.parse(json) as {
          version?: { name?: string };
          players?: { online?: number; max?: number };
          description?: unknown;
        };
        finish({
          online: true,
          host,
          port,
          version: parsed.version?.name ?? null,
          players: {
            online: parsed.players?.online ?? 0,
            max: parsed.players?.max ?? 0,
          },
          motd: stripColors(flattenMotd(parsed.description)).slice(0, 300),
          latencyMs: Date.now() - started,
          checkedAt: new Date().toISOString(),
        });
      } catch {
        finish(offlineStatus(host, port, Date.now() - started));
      }
    });
  });

  cache.set(key, { value: status, expires: Date.now() + CACHE_TTL_MS });
  return status;
}

export function parseAddress(address: string): { host: string; port: number } {
  const trimmed = address.trim().replace(/^minecraft:\/\//, '');
  const match = /^([^:]+)(?::(\d+))?$/.exec(trimmed);
  if (!match) return { host: trimmed, port: 25565 };
  return { host: match[1] ?? trimmed, port: Number(match[2] ?? 25565) || 25565 };
}
