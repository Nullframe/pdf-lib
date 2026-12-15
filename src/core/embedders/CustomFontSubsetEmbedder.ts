import { Font, Fontkit, Glyph, Subset, TypeFeatures } from 'src/types/fontkit';

import CustomFontEmbedder from 'src/core/embedders/CustomFontEmbedder';
import {
  addStandaloneTables,
  CmapEntry,
} from 'src/core/embedders/TrueTypeSubsetTables';
import PDFHexString from 'src/core/objects/PDFHexString';
import { Cache, mergeUint8Arrays, toHexStringOfMinLength } from 'src/utils';

/**
 * fontkit's Subset keeps the original id of each glyph it holds, indexed by
 * subset glyph id (0 is .notdef). The public typing leaves it out.
 */
type EncodedSubset = Subset & { glyphs: number[] };

/**
 * A note of thanks to the developers of https://github.com/foliojs/pdfkit, as
 * this class borrows from:
 *   https://github.com/devongovett/pdfkit/blob/e71edab0dd4657b5a767804ba86c94c58d01fbca/lib/image/jpeg.coffee
 */
class CustomFontSubsetEmbedder extends CustomFontEmbedder {
  static async for(
    fontkit: Fontkit,
    fontData: Uint8Array,
    customFontName?: string,
    fontFeatures?: TypeFeatures,
  ) {
    const font = await fontkit.create(fontData);
    return new CustomFontSubsetEmbedder(
      font,
      fontData,
      customFontName,
      fontFeatures,
    );
  }

  private readonly subset: EncodedSubset;
  private readonly glyphs: Glyph[];
  private readonly glyphIdMap: Map<number, number>;

  private constructor(
    font: Font,
    fontData: Uint8Array,
    customFontName?: string,
    fontFeatures?: TypeFeatures,
  ) {
    super(font, fontData, customFontName, fontFeatures);

    this.subset = this.font.createSubset() as EncodedSubset;
    this.glyphs = [];
    this.glyphCache = Cache.populatedBy(() => this.glyphs);
    this.glyphIdMap = new Map();
  }

  encodeText(text: string): PDFHexString {
    const { glyphs } = this.font.layout(text, this.fontFeatures);
    const hexCodes = new Array(glyphs.length);

    for (let idx = 0, len = glyphs.length; idx < len; idx++) {
      const glyph = glyphs[idx];
      const subsetGlyphId = this.subset.includeGlyph(glyph);

      this.glyphs[subsetGlyphId - 1] = glyph;
      this.glyphIdMap.set(glyph.id, subsetGlyphId);

      hexCodes[idx] = toHexStringOfMinLength(subsetGlyphId, 4);
    }

    this.glyphCache.invalidate();
    return PDFHexString.of(hexCodes.join(''));
  }

  protected isCFF(): boolean {
    return (this.subset as any).cff;
  }

  protected glyphId(glyph?: Glyph): number {
    return glyph ? this.glyphIdMap.get(glyph.id)! : -1;
  }

  protected async serializeFont(): Promise<Uint8Array> {
    const subsetFont = await new Promise<Uint8Array>((resolve, reject) => {
      const parts: Uint8Array[] = [];
      this.subset
        .encodeStream()
        .on('data', (bytes) => parts.push(bytes))
        .on('end', () => resolve(mergeUint8Arrays(parts)))
        .on('error' as any, (err) => reject(err));
    });
    // A CFF subset is a bare CFF program with no sfnt wrapper to add tables to.
    if (this.isCFF()) return subsetFont;
    return addStandaloneTables(subsetFont, this.fontData, this.subsetCmap());
  }

  /**
   * The source font's cmap, restricted to the glyphs in the subset. Read after
   * the subset is encoded, which is when compound glyphs pull in their
   * components. Glyphs reached only through layout (ligatures, contextual
   * alternates) stay unmapped, as they are in the source cmap.
   */
  private subsetCmap(): CmapEntry[] {
    const subsetIds: { [glyphId: number]: number } = {};
    this.subset.glyphs.forEach((glyphId, subsetId) => {
      subsetIds[glyphId] = subsetId;
    });

    const cmap: CmapEntry[] = [];
    for (const codePoint of this.font.characterSet) {
      const subsetId = subsetIds[this.font.glyphForCodePoint(codePoint).id];
      // Subset id 0 is .notdef, which a cmap never maps to.
      if (subsetId) cmap.push([codePoint, subsetId]);
    }
    return cmap;
  }
}

export default CustomFontSubsetEmbedder;
