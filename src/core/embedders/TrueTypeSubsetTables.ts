/**
 * pdf-fontkit's TrueType subsetter writes only the tables a PDF viewer needs to
 * draw glyphs: head, hhea, loca, maxp, cvt , prep, glyf, hmtx and fpgm. It leaves
 * out cmap, OS/2, name and post, the tables its own source calls "required for
 * standalone fonts". Viewing and copying text still work, because the PDF's
 * /ToUnicode CMap covers them, but Acrobat's Edit PDF needs the program's own
 * cmap to turn keystrokes into glyphs. Without it Acrobat refuses the font ("can't
 * be used in editing"), types in Minion Pro instead and re-justifies the edited
 * paragraph with Minion's metrics.
 *
 * `addStandaloneTables` puts those four tables back into the subset program:
 * - cmap: the source font's cmap restricted to the glyphs in the subset.
 * - OS/2, name: copied byte for byte from the source font, so `fsType` (the
 *   font's own embedding and editing licence) is exactly what the foundry set.
 * - post: version 3.0 (no glyph names), with the source's header metrics.
 */

/** A code point and the subset glyph id the cmap maps it to. */
export type CmapEntry = [number, number];

const TRUETYPE_SFNT_VERSIONS = [0x00010000, 0x74727565 /* 'true' */];
const COPIED_TABLES = ['OS/2', 'name'];
const POST_HEADER_LENGTH = 32;
const POST_VERSION_3 = 0x00030000;
const CHECKSUM_MAGIC = 0xb1b0afba;
const HEAD_CHECKSUM_ADJUSTMENT_OFFSET = 8;
const MAX_UINT16 = 0xffff;

interface Sfnt {
  version: number;
  tables: { [tag: string]: Uint8Array };
}

const isTrueTypeSfnt = (font: Uint8Array): boolean =>
  font.length >= 12 &&
  TRUETYPE_SFNT_VERSIONS.indexOf(dataView(font).getUint32(0)) !== -1;

const dataView = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

const readSfnt = (font: Uint8Array): Sfnt => {
  const view = dataView(font);
  const tables: Sfnt['tables'] = {};
  const numTables = view.getUint16(4);
  for (let idx = 0; idx < numTables; idx++) {
    const record = 12 + idx * 16;
    const tag = String.fromCharCode(
      font[record],
      font[record + 1],
      font[record + 2],
      font[record + 3],
    );
    const offset = view.getUint32(record + 8);
    const length = view.getUint32(record + 12);
    tables[tag] = font.subarray(offset, offset + length);
  }
  return { version: view.getUint32(0), tables };
};

const padded = (length: number) => (length + 3) & ~3;

const checksum = (bytes: Uint8Array, offset: number, length: number) => {
  const view = dataView(bytes);
  let sum = 0;
  for (let pos = offset; pos < offset + padded(length); pos += 4) {
    sum = (sum + view.getUint32(pos)) >>> 0;
  }
  return sum;
};

/** Search fields shared by the sfnt directory and cmap format 4. */
const binarySearchFields = (count: number, unitSize: number) => {
  let entrySelector = 0;
  while (2 << entrySelector <= count) entrySelector++;
  const searchRange = (count > 0 ? 1 << entrySelector : 0) * unitSize;
  return {
    searchRange,
    entrySelector,
    rangeShift: count * unitSize - searchRange,
  };
};

const writeSfnt = ({ version, tables }: Sfnt): Uint8Array => {
  const tags = Object.keys(tables).sort();
  const directoryLength = 12 + tags.length * 16;
  let fileLength = directoryLength;
  for (const tag of tags) fileLength += padded(tables[tag].length);

  const font = new Uint8Array(fileLength);
  const view = dataView(font);
  const search = binarySearchFields(tags.length, 16);
  view.setUint32(0, version);
  view.setUint16(4, tags.length);
  view.setUint16(6, search.searchRange);
  view.setUint16(8, search.entrySelector);
  view.setUint16(10, search.rangeShift);

  let offset = directoryLength;
  let headOffset = -1;
  tags.forEach((tag, idx) => {
    const table = tables[tag];
    font.set(table, offset);
    if (tag === 'head') {
      headOffset = offset;
      view.setUint32(offset + HEAD_CHECKSUM_ADJUSTMENT_OFFSET, 0);
    }
    const record = 12 + idx * 16;
    for (let char = 0; char < 4; char++) {
      font[record + char] = tag.charCodeAt(char);
    }
    view.setUint32(record + 4, checksum(font, offset, table.length));
    view.setUint32(record + 8, offset);
    view.setUint32(record + 12, table.length);
    offset += padded(table.length);
  });

  if (headOffset !== -1) {
    const adjustment = (CHECKSUM_MAGIC - checksum(font, 0, fileLength)) >>> 0;
    view.setUint32(headOffset + HEAD_CHECKSUM_ADJUSTMENT_OFFSET, adjustment);
  }
  return font;
};

interface Run {
  startCode: number;
  endCode: number;
  startGlyphId: number;
}

/** Consecutive code points that map to consecutive glyph ids. */
const toRuns = (entries: CmapEntry[]): Run[] => {
  const runs: Run[] = [];
  for (const [codePoint, glyphId] of entries) {
    const last = runs[runs.length - 1];
    const extendsLast =
      last &&
      codePoint === last.endCode + 1 &&
      glyphId === last.startGlyphId + (codePoint - last.startCode);
    if (extendsLast) last.endCode = codePoint;
    else {
      runs.push({
        startCode: codePoint,
        endCode: codePoint,
        startGlyphId: glyphId,
      });
    }
  }
  return runs;
};

/** cmap format 4 (BMP), or undefined when the subtable outgrows its uint16 length. */
const encodeFormat4 = (entries: CmapEntry[]): Uint8Array | undefined => {
  // U+FFFF is reserved for the terminal segment every format 4 table ends with.
  const runs = toRuns(entries.filter(([codePoint]) => codePoint < MAX_UINT16));
  runs.push({ startCode: MAX_UINT16, endCode: MAX_UINT16, startGlyphId: 0 });

  const segCount = runs.length;
  const length = 16 + segCount * 8;
  if (length > MAX_UINT16) return undefined;

  const table = new Uint8Array(length);
  const view = dataView(table);
  const search = binarySearchFields(segCount, 2);
  view.setUint16(0, 4);
  view.setUint16(2, length);
  view.setUint16(6, segCount * 2);
  view.setUint16(8, search.searchRange);
  view.setUint16(10, search.entrySelector);
  view.setUint16(12, search.rangeShift);

  const endCodes = 14;
  const startCodes = endCodes + segCount * 2 + 2;
  const idDeltas = startCodes + segCount * 2;
  runs.forEach(({ startCode, endCode, startGlyphId }, idx) => {
    view.setUint16(endCodes + idx * 2, endCode);
    view.setUint16(startCodes + idx * 2, startCode);
    // The terminal segment's delta of 1 maps U+FFFF to glyph 0, as the spec asks.
    const delta = startCode === MAX_UINT16 ? 1 : startGlyphId - startCode;
    view.setUint16(idDeltas + idx * 2, delta & MAX_UINT16);
    // idRangeOffset stays 0: every segment maps through idDelta.
  });
  return table;
};

/** cmap format 12, which covers code points beyond the BMP. */
const encodeFormat12 = (entries: CmapEntry[]): Uint8Array => {
  const runs = toRuns(entries);
  const length = 16 + runs.length * 12;
  const table = new Uint8Array(length);
  const view = dataView(table);
  view.setUint16(0, 12);
  view.setUint32(4, length);
  view.setUint32(12, runs.length);
  runs.forEach(({ startCode, endCode, startGlyphId }, idx) => {
    const group = 16 + idx * 12;
    view.setUint32(group, startCode);
    view.setUint32(group + 4, endCode);
    view.setUint32(group + 8, startGlyphId);
  });
  return table;
};

const encodeCmap = (entries: CmapEntry[]): Uint8Array => {
  const sorted = entries.slice().sort((a, b) => a[0] - b[0]);
  const format4 = encodeFormat4(sorted);
  const needsFormat12 =
    !format4 || sorted.some(([codePoint]) => codePoint > MAX_UINT16);
  const format12 = needsFormat12 ? encodeFormat12(sorted) : undefined;

  // [platformId, encodingId, subtable], in the (platform, encoding) order the
  // spec requires. Unicode and Windows records share one subtable per format.
  const records: [number, number, Uint8Array][] = [];
  if (format4) records.push([0, 3, format4]);
  if (format12) records.push([0, 4, format12]);
  if (format4) records.push([3, 1, format4]);
  if (format12) records.push([3, 10, format12]);

  const headerLength = 4 + records.length * 8;
  const format4Offset = headerLength;
  const format12Offset = headerLength + (format4 ? format4.length : 0);
  const table = new Uint8Array(
    format12Offset + (format12 ? format12.length : 0),
  );
  const view = dataView(table);
  view.setUint16(2, records.length);
  records.forEach(([platformId, encodingId, subtable], idx) => {
    view.setUint16(4 + idx * 8, platformId);
    view.setUint16(4 + idx * 8 + 2, encodingId);
    view.setUint32(
      4 + idx * 8 + 4,
      subtable === format4 ? format4Offset : format12Offset,
    );
  });
  if (format4) table.set(format4, format4Offset);
  if (format12) table.set(format12, format12Offset);
  return table;
};

const encodePost3 = (sourcePost: Uint8Array): Uint8Array => {
  const post = sourcePost.slice(0, POST_HEADER_LENGTH);
  dataView(post).setUint32(0, POST_VERSION_3);
  return post;
};

/**
 * Returns `subsetFont` with cmap, OS/2, name and post added. `sourceFont` is the
 * program the subset was cut from and `cmap` maps each code point to its subset
 * glyph id. A source that is not a bare TrueType sfnt (WOFF, a collection, CFF)
 * comes back unchanged, as does any table the subset already carries.
 */
export const addStandaloneTables = (
  subsetFont: Uint8Array,
  sourceFont: Uint8Array,
  cmap: CmapEntry[],
): Uint8Array => {
  if (!isTrueTypeSfnt(subsetFont) || !isTrueTypeSfnt(sourceFont)) {
    return subsetFont;
  }
  const subset = readSfnt(subsetFont);
  const source = readSfnt(sourceFont).tables;
  const added: Sfnt['tables'] = {};

  for (const tag of COPIED_TABLES) {
    if (source[tag]) added[tag] = source[tag];
  }
  if (source.post && source.post.length >= POST_HEADER_LENGTH) {
    added.post = encodePost3(source.post);
  }
  added.cmap = encodeCmap(cmap);

  for (const tag of Object.keys(added)) {
    if (!subset.tables[tag]) subset.tables[tag] = added[tag];
  }
  return writeSfnt(subset);
};
