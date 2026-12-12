import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';


// ========================================================================= //
//                                 ZIP FILES                                 //
// ========================================================================= //

/**
 * A plain zip writer: files are stored, not compressed (the system image
 * is compressed already), with ZIP64 records wherever a size or offset
 * needs more than 32 bits, so the 4 GB system image fits. No program on
 * the PC is needed, and the result opens with unzip, 7-Zip, Windows and
 * macOS.
 */

const MAX16 = 0xffff;
const MAX32 = 0xffffffff;
const UNIX_ZIP45 = (3 << 8) | 45;
const UTF8_NAMES = 0x0800;

interface Entry {
  name: Buffer;
  offset: number;
  size: number;
  crc: number;
  mode: number;
  dir: boolean;
  time: number;
  date: number;
  zip64: boolean;
}

export interface ZipOptions {
  /** Use ZIP64 records even when nothing needs them (for tests). */
  forceZip64?: boolean;
}

/**
 * Write a new zip file `out` holding everything in `dir`, inside one
 * folder named `top`. Fails if `out` exists.
 */
export async function writeZip(out: string, dir: string, top: string,
  opts: ZipOptions = {}): Promise<void> {
  const fh = await fs.promises.open(out, 'wx');
  try {
    let pos = 0;
    const put = async (buf: Buffer) => {
      await fh.write(buf, 0, buf.length, pos);
      pos += buf.length;
    };
    const entries: Entry[] = [];

    for (const item of walk(dir, top)) {
      const zip64 = !!opts.forceZip64 || item.size >= MAX32 || pos >= MAX32;
      const e: Entry = {
        name: Buffer.from(item.name, 'utf8'), offset: pos, size: item.size,
        crc: 0, mode: item.mode, dir: item.dir, zip64,
        ...dosTime(item.mtime),
      };
      // ** Local header; its CRC-32 is filled in after the data ** //
      const extra = zip64 ? zip64Extra([e.size, e.size]) : Buffer.alloc(0);
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0);
      h.writeUInt16LE(zip64 ? 45 : 20, 4);
      h.writeUInt16LE(UTF8_NAMES, 6);
      h.writeUInt16LE(0, 8);
      h.writeUInt16LE(e.time, 10);
      h.writeUInt16LE(e.date, 12);
      h.writeUInt32LE(0, 14);
      h.writeUInt32LE(zip64 ? MAX32 : e.size, 18);
      h.writeUInt32LE(zip64 ? MAX32 : e.size, 22);
      h.writeUInt16LE(e.name.length, 26);
      h.writeUInt16LE(extra.length, 28);
      await put(Buffer.concat([h, e.name, extra]));

      // ** Data ** //
      if (!item.dir) {
        let crc = 0, n = 0;
        for await (const chunk of fs.createReadStream(item.abs,
          { highWaterMark: 1 << 20 })) {
          const b = chunk as Buffer;
          crc = zlib.crc32(b, crc);
          n += b.length;
          await put(b);
        }
        if (n !== e.size) {
          throw new Error(`${item.abs} changed size while being zipped`);
        }
        e.crc = crc;
        const c = Buffer.alloc(4);
        c.writeUInt32LE(crc >>> 0, 0);
        await fh.write(c, 0, 4, e.offset + 14);
      }
      entries.push(e);
    }

    // ** Central directory ** //
    const cdStart = pos;
    for (const e of entries) {
      const big = e.zip64 || e.offset >= MAX32;
      const fields = e.zip64 ? [e.size, e.size] : [];
      if (big) {
        fields.push(e.offset);
      }
      const extra = fields.length > 0 ? zip64Extra(fields) : Buffer.alloc(0);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0);
      c.writeUInt16LE(UNIX_ZIP45, 4);
      c.writeUInt16LE(e.zip64 ? 45 : 20, 6);
      c.writeUInt16LE(UTF8_NAMES, 8);
      c.writeUInt16LE(0, 10);
      c.writeUInt16LE(e.time, 12);
      c.writeUInt16LE(e.date, 14);
      c.writeUInt32LE(e.crc >>> 0, 16);
      c.writeUInt32LE(e.zip64 ? MAX32 : e.size, 20);
      c.writeUInt32LE(e.zip64 ? MAX32 : e.size, 24);
      c.writeUInt16LE(e.name.length, 28);
      c.writeUInt16LE(extra.length, 30);
      c.writeUInt16LE(0, 32);
      c.writeUInt16LE(0, 34);
      c.writeUInt16LE(0, 36);
      // Unix mode in the high half; 0x10 marks a folder for DOS readers.
      c.writeUInt32LE(e.mode * 0x10000 + (e.dir ? 0x10 : 0), 38);
      c.writeUInt32LE(big ? MAX32 : e.offset, 42);
      await put(Buffer.concat([c, e.name, extra]));
    }
    const cdSize = pos - cdStart;

    // ** End records ** //
    const zip64End = !!opts.forceZip64 || entries.length >= MAX16 ||
      cdStart >= MAX32 || cdSize >= MAX32;
    if (zip64End) {
      const at = pos;
      const z = Buffer.alloc(56);
      z.writeUInt32LE(0x06064b50, 0);
      z.writeBigUInt64LE(44n, 4);
      z.writeUInt16LE(UNIX_ZIP45, 12);
      z.writeUInt16LE(45, 14);
      z.writeUInt32LE(0, 16);
      z.writeUInt32LE(0, 20);
      z.writeBigUInt64LE(BigInt(entries.length), 24);
      z.writeBigUInt64LE(BigInt(entries.length), 32);
      z.writeBigUInt64LE(BigInt(cdSize), 40);
      z.writeBigUInt64LE(BigInt(cdStart), 48);
      const l = Buffer.alloc(20);
      l.writeUInt32LE(0x07064b50, 0);
      l.writeUInt32LE(0, 4);
      l.writeBigUInt64LE(BigInt(at), 8);
      l.writeUInt32LE(1, 16);
      await put(Buffer.concat([z, l]));
    }
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(zip64End ? MAX16 : entries.length, 8);
    end.writeUInt16LE(zip64End ? MAX16 : entries.length, 10);
    end.writeUInt32LE(zip64End ? MAX32 : cdSize, 12);
    end.writeUInt32LE(zip64End ? MAX32 : cdStart, 16);
    end.writeUInt16LE(0, 20);
    await put(end);
  } finally {
    await fh.close();
  }
}

/**
 * The ZIP64 extra field: the given sizes and offsets, 8 bytes each.
 */
function zip64Extra(values: number[]): Buffer {
  const b = Buffer.alloc(4 + 8 * values.length);
  b.writeUInt16LE(0x0001, 0);
  b.writeUInt16LE(8 * values.length, 2);
  values.forEach((v, i) => b.writeBigUInt64LE(BigInt(v), 4 + 8 * i));
  return b;
}

/**
 * MS-DOS time and date, as zip stores them (local time, 2-second steps,
 * from 1980).
 */
function dosTime(d: Date): { time: number, date: number } {
  const y = Math.max(1980, Math.min(2107, d.getFullYear()));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) |
      (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

interface Item {
  name: string;
  abs: string;
  size: number;
  mode: number;
  dir: boolean;
  mtime: Date;
}

/**
 * The folder and everything in it, folders before their contents, in
 * name order, named under `top`.
 */
function* walk(dir: string, top: string): Generator<Item> {
  const st = fs.statSync(dir);
  yield { name: top + '/', abs: dir, size: 0, mode: st.mode, dir: true,
    mtime: st.mtime };
  for (const n of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, n);
    const s = fs.statSync(abs);
    if (s.isDirectory()) {
      yield* walk(abs, `${top}/${n}`);
    } else if (s.isFile()) {
      yield { name: `${top}/${n}`, abs, size: s.size, mode: s.mode,
        dir: false, mtime: s.mtime };
    }
  }
}
