import { __awaiter, __extends, __generator } from "tslib";
import CustomFontEmbedder from '../../core/embedders/CustomFontEmbedder';
import { addStandaloneTables, } from '../../core/embedders/TrueTypeSubsetTables';
import PDFHexString from '../../core/objects/PDFHexString';
import { Cache, mergeUint8Arrays, toHexStringOfMinLength } from '../../utils';
/**
 * A note of thanks to the developers of https://github.com/foliojs/pdfkit, as
 * this class borrows from:
 *   https://github.com/devongovett/pdfkit/blob/e71edab0dd4657b5a767804ba86c94c58d01fbca/lib/image/jpeg.coffee
 */
var CustomFontSubsetEmbedder = /** @class */ (function (_super) {
    __extends(CustomFontSubsetEmbedder, _super);
    function CustomFontSubsetEmbedder(font, fontData, customFontName, fontFeatures) {
        var _this = _super.call(this, font, fontData, customFontName, fontFeatures) || this;
        _this.subset = _this.font.createSubset();
        _this.glyphs = [];
        _this.glyphCache = Cache.populatedBy(function () { return _this.glyphs; });
        _this.glyphIdMap = new Map();
        return _this;
    }
    CustomFontSubsetEmbedder.for = function (fontkit, fontData, customFontName, fontFeatures) {
        return __awaiter(this, void 0, void 0, function () {
            var font;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0: return [4 /*yield*/, fontkit.create(fontData)];
                    case 1:
                        font = _a.sent();
                        return [2 /*return*/, new CustomFontSubsetEmbedder(font, fontData, customFontName, fontFeatures)];
                }
            });
        });
    };
    CustomFontSubsetEmbedder.prototype.encodeText = function (text) {
        var glyphs = this.font.layout(text, this.fontFeatures).glyphs;
        var hexCodes = new Array(glyphs.length);
        for (var idx = 0, len = glyphs.length; idx < len; idx++) {
            var glyph = glyphs[idx];
            var subsetGlyphId = this.subset.includeGlyph(glyph);
            this.glyphs[subsetGlyphId - 1] = glyph;
            this.glyphIdMap.set(glyph.id, subsetGlyphId);
            hexCodes[idx] = toHexStringOfMinLength(subsetGlyphId, 4);
        }
        this.glyphCache.invalidate();
        return PDFHexString.of(hexCodes.join(''));
    };
    CustomFontSubsetEmbedder.prototype.isCFF = function () {
        return this.subset.cff;
    };
    CustomFontSubsetEmbedder.prototype.glyphId = function (glyph) {
        return glyph ? this.glyphIdMap.get(glyph.id) : -1;
    };
    CustomFontSubsetEmbedder.prototype.serializeFont = function () {
        return __awaiter(this, void 0, void 0, function () {
            var subsetFont;
            var _this = this;
            return __generator(this, function (_a) {
                switch (_a.label) {
                    case 0: return [4 /*yield*/, new Promise(function (resolve, reject) {
                            var parts = [];
                            _this.subset
                                .encodeStream()
                                .on('data', function (bytes) { return parts.push(bytes); })
                                .on('end', function () { return resolve(mergeUint8Arrays(parts)); })
                                .on('error', function (err) { return reject(err); });
                        })];
                    case 1:
                        subsetFont = _a.sent();
                        // A CFF subset is a bare CFF program with no sfnt wrapper to add tables to.
                        if (this.isCFF())
                            return [2 /*return*/, subsetFont];
                        return [2 /*return*/, addStandaloneTables(subsetFont, this.fontData, this.subsetCmap())];
                }
            });
        });
    };
    /**
     * The source font's cmap, restricted to the glyphs in the subset. Read after
     * the subset is encoded, which is when compound glyphs pull in their
     * components. Glyphs reached only through layout (ligatures, contextual
     * alternates) stay unmapped, as they are in the source cmap.
     */
    CustomFontSubsetEmbedder.prototype.subsetCmap = function () {
        var subsetIds = {};
        this.subset.glyphs.forEach(function (glyphId, subsetId) {
            subsetIds[glyphId] = subsetId;
        });
        var cmap = [];
        for (var _i = 0, _a = this.font.characterSet; _i < _a.length; _i++) {
            var codePoint = _a[_i];
            var subsetId = subsetIds[this.font.glyphForCodePoint(codePoint).id];
            // Subset id 0 is .notdef, which a cmap never maps to.
            if (subsetId)
                cmap.push([codePoint, subsetId]);
        }
        return cmap;
    };
    return CustomFontSubsetEmbedder;
}(CustomFontEmbedder));
export default CustomFontSubsetEmbedder;
//# sourceMappingURL=CustomFontSubsetEmbedder.js.map