'use strict';
/* ==================================================================
 * office/zipw.js —— v3.0.0 批 5（REQ-2102）：zip **写**容器（自写，零依赖）
 *
 * 与读侧 office/index.js 的 readZip 对称：
 *   local file header → 数据 → 中央目录 → EOCD；CRC32 自算（表驱动）；
 *   method 0（store）/ 8（deflate，zlib.deflateRawSync）二选一。
 *
 * ★ 为什么自写而不是引 jszip / archiver：
 *   `_check_v212.js:270` 钉死 dependencies 闭集（禁新增运行时依赖）；
 *   且写侧只有「打包若干 Buffer」这一件事，200 行能覆盖，不需要通用库的流/异步能力。
 *
 * 纪律：
 *   - 只 require('zlib')（node 内置），零第三方
 *   - 不碰 fs：输入 entries、输出 Buffer（纯函数，门禁/单测直接喂）
 *   - 条目顺序即写入顺序：`[Content_Types].xml` 必须第一（OOXML 约定，Word 靠它判断包类型）
 * ================================================================== */

const zlib = require('zlib');

// ---------- CRC32（IEEE 802.3 多项式，与 zip 规范一致） ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

/** 2020-01-01 00:00:00 的 DOS 时间戳（固定值 → 同输入同字节，便于门禁做快照比对） */
const DOS_TIME = 0;
const DOS_DATE = 0x2821;

/**
 * 打 zip。
 * @param {Array<{name:string, data:Buffer|string}>} entries 条目（顺序即写入顺序）
 * @param {{deflate?:boolean}} [opts] deflate=true 时 method 8（体积优先），缺省 store（最短路径）
 * @returns {Buffer}
 */
function zipWrite(entries, opts) {
  const useDeflate = !!(opts && opts.deflate);
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const e of (entries || [])) {
    if (!e || !e.name) throw new Error('zip 条目缺少 name');
    const nameBuf = Buffer.from(String(e.name), 'utf8');
    const raw = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data == null ? '' : e.data), 'utf8');
    const crc = crc32(raw);
    let method = 0;
    let payload = raw;
    if (useDeflate) {
      // 空数据不压缩（deflateRawSync('') 产出 3 字节，反而变大；且 store 更利于肉眼比对）
      const z = raw.length ? zlib.deflateRawSync(raw, { level: 9 }) : null;
      if (z && z.length < raw.length) { method = 8; payload = z; }
    }

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);      // local file header signature
    lh.writeUInt16LE(20, 4);              // version needed to extract
    lh.writeUInt16LE(0x0800, 6);          // flags：UTF-8 文件名（中文路径不乱码）
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(DOS_TIME, 10);
    lh.writeUInt16LE(DOS_DATE, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(payload.length, 18); // compressed size
    lh.writeUInt32LE(raw.length, 22);     // uncompressed size
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);              // extra len
    locals.push(lh, nameBuf, payload);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);      // central directory signature
    ch.writeUInt16LE(20, 4);              // version made by
    ch.writeUInt16LE(20, 6);              // version needed
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(DOS_TIME, 12);
    ch.writeUInt16LE(DOS_DATE, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(payload.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);              // extra
    ch.writeUInt16LE(0, 32);              // comment
    ch.writeUInt16LE(0, 34);              // disk number start
    ch.writeUInt16LE(0, 36);              // internal attrs
    ch.writeUInt32LE(0, 38);              // external attrs
    ch.writeUInt32LE(offset, 42);         // local header offset
    centrals.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + payload.length;
  }

  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);                     // this disk
  eocd.writeUInt16LE(0, 6);                     // disk with CD
  eocd.writeUInt16LE(entries.length, 8);        // entries on this disk
  eocd.writeUInt16LE(entries.length, 10);       // entries total
  eocd.writeUInt32LE(cd.length, 12);            // CD size
  eocd.writeUInt32LE(offset, 16);               // CD offset
  eocd.writeUInt16LE(0, 20);                    // comment len
  return Buffer.concat([Buffer.concat(locals), cd, eocd]);
}

module.exports = { zipWrite, crc32 };
