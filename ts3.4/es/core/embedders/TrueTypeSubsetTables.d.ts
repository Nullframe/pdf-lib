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
export declare type CmapEntry = [number, number];
/**
 * Returns `subsetFont` with cmap, OS/2, name and post added. `sourceFont` is the
 * program the subset was cut from and `cmap` maps each code point to its subset
 * glyph id. A source that is not a bare TrueType sfnt (WOFF, a collection, CFF)
 * comes back unchanged, as does any table the subset already carries.
 */
export declare const addStandaloneTables: (subsetFont: Uint8Array, sourceFont: Uint8Array, cmap: CmapEntry[]) => Uint8Array;
//# sourceMappingURL=TrueTypeSubsetTables.d.ts.map
