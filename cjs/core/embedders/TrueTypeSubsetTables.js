"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.addStandaloneTables = void 0;
var TRUETYPE_SFNT_VERSIONS = [0x00010000, 0x74727565 /* 'true' */];
var COPIED_TABLES = ['OS/2', 'name'];
var POST_HEADER_LENGTH = 32;
var POST_VERSION_3 = 0x00030000;
var CHECKSUM_MAGIC = 0xb1b0afba;
var HEAD_CHECKSUM_ADJUSTMENT_OFFSET = 8;
var MAX_UINT16 = 0xffff;
var isTrueTypeSfnt = function (font) {
    return font.length >= 12 &&
        TRUETYPE_SFNT_VERSIONS.indexOf(dataView(font).getUint32(0)) !== -1;
};
var dataView = function (bytes) {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
};
var readSfnt = function (font) {
    var view = dataView(font);
    var tables = {};
    var numTables = view.getUint16(4);
    for (var idx = 0; idx < numTables; idx++) {
        var record = 12 + idx * 16;
        var tag = String.fromCharCode(font[record], font[record + 1], font[record + 2], font[record + 3]);
        var offset = view.getUint32(record + 8);
        var length_1 = view.getUint32(record + 12);
        tables[tag] = font.subarray(offset, offset + length_1);
    }
    return { version: view.getUint32(0), tables: tables };
};
var padded = function (length) { return (length + 3) & ~3; };
var checksum = function (bytes, offset, length) {
    var view = dataView(bytes);
    var sum = 0;
    for (var pos = offset; pos < offset + padded(length); pos += 4) {
        sum = (sum + view.getUint32(pos)) >>> 0;
    }
    return sum;
};
/** Search fields shared by the sfnt directory and cmap format 4. */
var binarySearchFields = function (count, unitSize) {
    var entrySelector = 0;
    while (2 << entrySelector <= count)
        entrySelector++;
    var searchRange = (count > 0 ? 1 << entrySelector : 0) * unitSize;
    return {
        searchRange: searchRange,
        entrySelector: entrySelector,
        rangeShift: count * unitSize - searchRange,
    };
};
var writeSfnt = function (_a) {
    var version = _a.version, tables = _a.tables;
    var tags = Object.keys(tables).sort();
    var directoryLength = 12 + tags.length * 16;
    var fileLength = directoryLength;
    for (var _i = 0, tags_1 = tags; _i < tags_1.length; _i++) {
        var tag = tags_1[_i];
        fileLength += padded(tables[tag].length);
    }
    var font = new Uint8Array(fileLength);
    var view = dataView(font);
    var search = binarySearchFields(tags.length, 16);
    view.setUint32(0, version);
    view.setUint16(4, tags.length);
    view.setUint16(6, search.searchRange);
    view.setUint16(8, search.entrySelector);
    view.setUint16(10, search.rangeShift);
    var offset = directoryLength;
    var headOffset = -1;
    tags.forEach(function (tag, idx) {
        var table = tables[tag];
        font.set(table, offset);
        if (tag === 'head') {
            headOffset = offset;
            view.setUint32(offset + HEAD_CHECKSUM_ADJUSTMENT_OFFSET, 0);
        }
        var record = 12 + idx * 16;
        for (var char = 0; char < 4; char++) {
            font[record + char] = tag.charCodeAt(char);
        }
        view.setUint32(record + 4, checksum(font, offset, table.length));
        view.setUint32(record + 8, offset);
        view.setUint32(record + 12, table.length);
        offset += padded(table.length);
    });
    if (headOffset !== -1) {
        var adjustment = (CHECKSUM_MAGIC - checksum(font, 0, fileLength)) >>> 0;
        view.setUint32(headOffset + HEAD_CHECKSUM_ADJUSTMENT_OFFSET, adjustment);
    }
    return font;
};
/** Consecutive code points that map to consecutive glyph ids. */
var toRuns = function (entries) {
    var runs = [];
    for (var _i = 0, entries_1 = entries; _i < entries_1.length; _i++) {
        var _a = entries_1[_i], codePoint = _a[0], glyphId = _a[1];
        var last = runs[runs.length - 1];
        var extendsLast = last &&
            codePoint === last.endCode + 1 &&
            glyphId === last.startGlyphId + (codePoint - last.startCode);
        if (extendsLast)
            last.endCode = codePoint;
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
var encodeFormat4 = function (entries) {
    // U+FFFF is reserved for the terminal segment every format 4 table ends with.
    var runs = toRuns(entries.filter(function (_a) {
        var codePoint = _a[0];
        return codePoint < MAX_UINT16;
    }));
    runs.push({ startCode: MAX_UINT16, endCode: MAX_UINT16, startGlyphId: 0 });
    var segCount = runs.length;
    var length = 16 + segCount * 8;
    if (length > MAX_UINT16)
        return undefined;
    var table = new Uint8Array(length);
    var view = dataView(table);
    var search = binarySearchFields(segCount, 2);
    view.setUint16(0, 4);
    view.setUint16(2, length);
    view.setUint16(6, segCount * 2);
    view.setUint16(8, search.searchRange);
    view.setUint16(10, search.entrySelector);
    view.setUint16(12, search.rangeShift);
    var endCodes = 14;
    var startCodes = endCodes + segCount * 2 + 2;
    var idDeltas = startCodes + segCount * 2;
    runs.forEach(function (_a, idx) {
        var startCode = _a.startCode, endCode = _a.endCode, startGlyphId = _a.startGlyphId;
        view.setUint16(endCodes + idx * 2, endCode);
        view.setUint16(startCodes + idx * 2, startCode);
        // The terminal segment's delta of 1 maps U+FFFF to glyph 0, as the spec asks.
        var delta = startCode === MAX_UINT16 ? 1 : startGlyphId - startCode;
        view.setUint16(idDeltas + idx * 2, delta & MAX_UINT16);
        // idRangeOffset stays 0: every segment maps through idDelta.
    });
    return table;
};
/** cmap format 12, which covers code points beyond the BMP. */
var encodeFormat12 = function (entries) {
    var runs = toRuns(entries);
    var length = 16 + runs.length * 12;
    var table = new Uint8Array(length);
    var view = dataView(table);
    view.setUint16(0, 12);
    view.setUint32(4, length);
    view.setUint32(12, runs.length);
    runs.forEach(function (_a, idx) {
        var startCode = _a.startCode, endCode = _a.endCode, startGlyphId = _a.startGlyphId;
        var group = 16 + idx * 12;
        view.setUint32(group, startCode);
        view.setUint32(group + 4, endCode);
        view.setUint32(group + 8, startGlyphId);
    });
    return table;
};
var encodeCmap = function (entries) {
    var sorted = entries.slice().sort(function (a, b) { return a[0] - b[0]; });
    var format4 = encodeFormat4(sorted);
    var needsFormat12 = !format4 || sorted.some(function (_a) {
        var codePoint = _a[0];
        return codePoint > MAX_UINT16;
    });
    var format12 = needsFormat12 ? encodeFormat12(sorted) : undefined;
    // [platformId, encodingId, subtable], in the (platform, encoding) order the
    // spec requires. Unicode and Windows records share one subtable per format.
    var records = [];
    if (format4)
        records.push([0, 3, format4]);
    if (format12)
        records.push([0, 4, format12]);
    if (format4)
        records.push([3, 1, format4]);
    if (format12)
        records.push([3, 10, format12]);
    var headerLength = 4 + records.length * 8;
    var format4Offset = headerLength;
    var format12Offset = headerLength + (format4 ? format4.length : 0);
    var table = new Uint8Array(format12Offset + (format12 ? format12.length : 0));
    var view = dataView(table);
    view.setUint16(2, records.length);
    records.forEach(function (_a, idx) {
        var platformId = _a[0], encodingId = _a[1], subtable = _a[2];
        view.setUint16(4 + idx * 8, platformId);
        view.setUint16(4 + idx * 8 + 2, encodingId);
        view.setUint32(4 + idx * 8 + 4, subtable === format4 ? format4Offset : format12Offset);
    });
    if (format4)
        table.set(format4, format4Offset);
    if (format12)
        table.set(format12, format12Offset);
    return table;
};
var encodePost3 = function (sourcePost) {
    var post = sourcePost.slice(0, POST_HEADER_LENGTH);
    dataView(post).setUint32(0, POST_VERSION_3);
    return post;
};
/**
 * Returns `subsetFont` with cmap, OS/2, name and post added. `sourceFont` is the
 * program the subset was cut from and `cmap` maps each code point to its subset
 * glyph id. A source that is not a bare TrueType sfnt (WOFF, a collection, CFF)
 * comes back unchanged, as does any table the subset already carries.
 */
exports.addStandaloneTables = function (subsetFont, sourceFont, cmap) {
    if (!isTrueTypeSfnt(subsetFont) || !isTrueTypeSfnt(sourceFont)) {
        return subsetFont;
    }
    var subset = readSfnt(subsetFont);
    var source = readSfnt(sourceFont).tables;
    var added = {};
    for (var _i = 0, COPIED_TABLES_1 = COPIED_TABLES; _i < COPIED_TABLES_1.length; _i++) {
        var tag = COPIED_TABLES_1[_i];
        if (source[tag])
            added[tag] = source[tag];
    }
    if (source.post && source.post.length >= POST_HEADER_LENGTH) {
        added.post = encodePost3(source.post);
    }
    added.cmap = encodeCmap(cmap);
    for (var _a = 0, _b = Object.keys(added); _a < _b.length; _a++) {
        var tag = _b[_a];
        if (!subset.tables[tag])
            subset.tables[tag] = added[tag];
    }
    return writeSfnt(subset);
};
//# sourceMappingURL=TrueTypeSubsetTables.js.map