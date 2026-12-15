import { Fontkit, Glyph, TypeFeatures } from '../../types/fontkit';
import CustomFontEmbedder from '../../core/embedders/CustomFontEmbedder';
import PDFHexString from '../../core/objects/PDFHexString';
/**
 * A note of thanks to the developers of https://github.com/foliojs/pdfkit, as
 * this class borrows from:
 *   https://github.com/devongovett/pdfkit/blob/e71edab0dd4657b5a767804ba86c94c58d01fbca/lib/image/jpeg.coffee
 */
declare class CustomFontSubsetEmbedder extends CustomFontEmbedder {
    static for(fontkit: Fontkit, fontData: Uint8Array, customFontName?: string, fontFeatures?: TypeFeatures): Promise<CustomFontSubsetEmbedder>;
    private readonly subset;
    private readonly glyphs;
    private readonly glyphIdMap;
    private constructor();
    encodeText(text: string): PDFHexString;
    protected isCFF(): boolean;
    protected glyphId(glyph?: Glyph): number;
    protected serializeFont(): Promise<Uint8Array>;
    /**
     * The source font's cmap, restricted to the glyphs in the subset. Read after
     * the subset is encoded, which is when compound glyphs pull in their
     * components. Glyphs reached only through layout (ligatures, contextual
     * alternates) stay unmapped, as they are in the source cmap.
     */
    private subsetCmap;
}
export default CustomFontSubsetEmbedder;
//# sourceMappingURL=CustomFontSubsetEmbedder.d.ts.map
