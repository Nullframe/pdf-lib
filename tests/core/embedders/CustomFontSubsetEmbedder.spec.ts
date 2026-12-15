import fontkit from '@pdf-lib/fontkit';
import fs from 'fs';

import {
  CustomFontSubsetEmbedder,
  decodePDFRawStream,
  PDFArray,
  PDFContext,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
} from 'src/index';

const ubuntuFont = fs.readFileSync('./assets/fonts/ubuntu/Ubuntu-R.ttf');
const appleStormFont = fs.readFileSync(
  './assets/fonts/apple_storm/AppleStormCBo.otf',
);

/** Embeds `text` as a subset and returns the font program written to the PDF. */
const embeddedProgram = async (font: Buffer, text: string) => {
  const context = PDFContext.create();
  const embedder = await CustomFontSubsetEmbedder.for(fontkit, font);
  const hex = String(embedder.encodeText(text)).slice(1, -1);
  const subsetIds = hex.match(/.{4}/g)!.map((code) => parseInt(code, 16));

  const ref = await embedder.embedIntoContext(context);
  const type0 = context.lookup(ref, PDFDict);
  const descendants = type0.lookup(PDFName.of('DescendantFonts'), PDFArray);
  const cidFont = descendants.lookup(0, PDFDict);
  const descriptor = cidFont.lookup(PDFName.of('FontDescriptor'), PDFDict);
  const fileKey = ['FontFile2', 'FontFile3']
    .map((key) => PDFName.of(key))
    .find((key) => descriptor.get(key) instanceof PDFRef)!;
  const stream = descriptor.lookup(fileKey) as PDFRawStream;
  return { program: decodePDFRawStream(stream).decode(), subsetIds };
};

const sfntTables = (program: Uint8Array) => {
  const view = new DataView(program.buffer, program.byteOffset);
  const tables: { [tag: string]: Uint8Array } = {};
  for (let idx = 0; idx < view.getUint16(4); idx++) {
    const record = 12 + idx * 16;
    const tag = String.fromCharCode.apply(
      null,
      Array.from(program.subarray(record, record + 4)),
    );
    const offset = view.getUint32(record + 8);
    tables[tag] = program.subarray(
      offset,
      offset + view.getUint32(record + 12),
    );
  }
  return tables;
};

const wholeFileChecksum = (program: Uint8Array) => {
  const padded = new Uint8Array((program.length + 3) & ~3);
  padded.set(program);
  const view = new DataView(padded.buffer);
  let sum = 0;
  for (let pos = 0; pos < padded.length; pos += 4) {
    sum = (sum + view.getUint32(pos)) >>> 0;
  }
  return sum;
};

describe(`CustomFontSubsetEmbedder`, () => {
  it(`can be constructed with CustomFontSubsetEmbedder.for(...)`, async () => {
    const embedder = await CustomFontSubsetEmbedder.for(fontkit, ubuntuFont);
    expect(embedder).toBeInstanceOf(CustomFontSubsetEmbedder);
  });

  it(`can embed standard font dictionaries into PDFContexts`, async () => {
    const context = PDFContext.create();
    const embedder = await CustomFontSubsetEmbedder.for(
      fontkit,
      new Uint8Array(ubuntuFont),
    );

    expect(context.enumerateIndirectObjects().length).toBe(0);
    const ref = await embedder.embedIntoContext(context);
    expect(context.enumerateIndirectObjects().length).toBe(5);
    expect(context.lookup(ref)).toBeInstanceOf(PDFDict);
  });

  it(`can encode text strings into PDFHexString objects`, async () => {
    const text = 'Stuff and thingz!';
    const hexCodes =
      '00010002000300040005000600070008000500020009000A0007000B000C000D';
    const embedder = await CustomFontSubsetEmbedder.for(fontkit, ubuntuFont);

    expect(embedder.encodeText(text)).toBeInstanceOf(PDFHexString);
    expect(String(embedder.encodeText(text))).toBe(
      String(PDFHexString.of(hexCodes)),
    );
  });

  it(`can measure the width of text strings at the given font size`, async () => {
    const text = 'Stuff and thingz!';
    const embedder = await CustomFontSubsetEmbedder.for(fontkit, ubuntuFont);
    expect(embedder.widthOfTextAtSize(text, 12)).toBe(90.672);
    expect(embedder.widthOfTextAtSize(text, 24)).toBe(181.344);
  });

  it(`can measure the height of the font at the given size`, async () => {
    const embedder = await CustomFontSubsetEmbedder.for(fontkit, ubuntuFont);
    expect(embedder.heightOfFontAtSize(12)).toBeCloseTo(13.452);
    expect(embedder.heightOfFontAtSize(24)).toBeCloseTo(26.904);
  });

  it(`can measure the size of the font at a given height`, async () => {
    const embedder = await CustomFontSubsetEmbedder.for(fontkit, ubuntuFont);
    expect(embedder.sizeOfFontAtHeight(12)).toBeCloseTo(10.705);
    expect(embedder.sizeOfFontAtHeight(24)).toBeCloseTo(21.409);
  });

  it(`keeps the cmap, OS/2, name and post tables in a TrueType subset`, async () => {
    const text = 'Sphinx of black quartz, judge my vow';
    const { program, subsetIds } = await embeddedProgram(ubuntuFont, text);
    const tables = sfntTables(program);
    const source = sfntTables(new Uint8Array(ubuntuFont));

    expect(Object.keys(tables)).toEqual(
      expect.arrayContaining(['cmap', 'OS/2', 'name', 'post']),
    );
    // Copied byte for byte, so fsType (the editing licence) is the foundry's.
    expect(tables['OS/2']).toEqual(source['OS/2']);
    expect(tables.name).toEqual(source.name);
    const post = new DataView(tables.post.buffer, tables.post.byteOffset);
    expect(post.getUint32(0)).toBe(0x00030000);
    expect(wholeFileChecksum(program)).toBe(0xb1b0afba);

    // Typing a character maps through the subset's own cmap to the glyph the
    // content stream drew for it.
    const subset = fontkit.create(Buffer.from(program));
    const typed = Array.from(text).map(
      (char) => subset.glyphForCodePoint(char.codePointAt(0)!).id,
    );
    expect(typed).toEqual(subsetIds);
    const codePoints = Array.from(text).map((char) => char.codePointAt(0)!);
    // fontkit lists format 4's terminal U+FFFF segment, which maps to .notdef.
    const mapped = subset.characterSet.filter(
      (codePoint) => codePoint !== 0xffff,
    );
    expect(mapped.sort()).toEqual(Array.from(new Set(codePoints)).sort());
  });

  it(`maps the components of a ligature, but not the ligature itself`, async () => {
    // Ubuntu draws "ff" as one compound glyph built from two "f" glyphs.
    const { program, subsetIds } = await embeddedProgram(ubuntuFont, 'off');
    expect(subsetIds.length).toBe(2);

    const subset = fontkit.create(Buffer.from(program));
    const f = subset.glyphForCodePoint('f'.codePointAt(0)!).id;
    expect(f).not.toBe(0);
    expect(subsetIds).not.toContain(f);
  });

  it(`leaves a CFF subset as a bare CFF program`, async () => {
    const { program } = await embeddedProgram(appleStormFont, 'Stuff');
    // A CFF header, not an sfnt directory.
    expect(Array.from(program.subarray(0, 2))).toEqual([1, 0]);
  });
});
