import { Readable, Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { crc32, createDeflateRaw } from 'node:zlib';

/** Sizes are not known before a file has been written, so they follow it. Names are UTF-8. */
const FLAGS = 0x0808;
const DEFLATE = 8;
const VERSION = 20;

type Entry = { name: Buffer; crc: number; packed: number; size: number; offset: number };

const numbers = (...fields: [value: number, bytes: 2 | 4][]) => {
  const buffer = Buffer.alloc(fields.reduce((sum, [, bytes]) => sum + bytes, 0));
  let at = 0;
  for (const [value, bytes] of fields) at = bytes === 2 ? buffer.writeUInt16LE(value, at) : buffer.writeUInt32LE(value, at);
  return buffer;
};

/**
 * Writes a ZIP archive to a stream while its files are still being made, so an
 * archive of any size needs little memory. Up to 4 GB: no ZIP64.
 */
export async function writeZip(out: Writable, files: Iterable<{ name: string; content: AsyncIterable<string> }>, at = new Date()) {
  let offset = 0;
  const write = async (chunk: Buffer) => {
    offset += chunk.length;
    if (!out.write(chunk)) await new Promise<void>((resolve, reject) => {
      const done = (error?: Error) => {
        out.off('drain', done).off('close', closed).off('error', done);
        if (error) reject(error);
        else resolve();
      };
      const closed = () => done(new Error('The reader went away'));
      out.on('drain', done).on('close', closed).on('error', done);
    });
  };

  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1);
  const date = ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate();
  const entries: Entry[] = [];

  for (const file of files) {
    const entry: Entry = { name: Buffer.from(file.name), crc: 0, packed: 0, size: 0, offset };
    await write(Buffer.concat([numbers([0x04034b50, 4], [VERSION, 2], [FLAGS, 2], [DEFLATE, 2], [time, 2], [date, 2], [0, 4], [0, 4], [0, 4], [entry.name.length, 2], [0, 2]), entry.name]));
    const measure = new Transform({
      writableObjectMode: true,
      transform(text: string, _encoding, next) {
        const bytes = Buffer.from(text);
        entry.crc = crc32(bytes, entry.crc);
        entry.size += bytes.length;
        next(null, bytes);
      },
    });
    await pipeline(Readable.from(file.content), measure, createDeflateRaw(), async (packed: AsyncIterable<Buffer>) => {
      for await (const chunk of packed) {
        entry.packed += chunk.length;
        await write(chunk);
      }
    });
    await write(numbers([0x08074b50, 4], [entry.crc, 4], [entry.packed, 4], [entry.size, 4]));
    entries.push(entry);
  }

  const start = offset;
  for (const { name, crc, packed, size, offset: from } of entries) {
    await write(Buffer.concat([numbers([0x02014b50, 4], [VERSION, 2], [VERSION, 2], [FLAGS, 2], [DEFLATE, 2], [time, 2], [date, 2], [crc, 4], [packed, 4], [size, 4], [name.length, 2], [0, 2], [0, 2], [0, 2], [0, 2], [0, 4], [from, 4]), name]));
  }
  await write(numbers([0x06054b50, 4], [0, 2], [0, 2], [entries.length, 2], [entries.length, 2], [offset - start, 4], [start, 4], [0, 2]));
}
