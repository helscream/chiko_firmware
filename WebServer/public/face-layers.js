(function (root) {
  "use strict";

  const MAX_LAYERS = 6, MAX_NAME = 24, MAX_META = 1200, MAX_FRAME = 9000;

  function encodeMeta(layers) {
    return JSON.stringify(layers.map((layer) => ({
      n: layer.name, a: Math.round(layer.alpha * 100) / 100, v: layer.visible ? 1 : 0,
    })));
  }

  function decodeMeta(text) {
    let list;
    try { list = JSON.parse(text); } catch (error) { throw new Error("Invalid layer data."); }
    if (typeof text !== "string" || text.length > MAX_META || !Array.isArray(list) ||
        !list.length || list.length > MAX_LAYERS)
      throw new Error("Invalid layer data.");
    return list.map((layer) => {
      if (!layer || typeof layer.n !== "string" || !layer.n.trim() || layer.n.length > MAX_NAME ||
          typeof layer.a !== "number" || !(layer.a >= 0 && layer.a <= 1) || (layer.v !== 0 && layer.v !== 1))
        throw new Error("Invalid layer data.");
      return {name: layer.n, alpha: layer.a, visible: layer.v === 1};
    });
  }

  function encodeFrame(codec, bitmaps) {
    return JSON.stringify(bitmaps.map((bitmap) => codec.toBase64(codec.encode(bitmap))));
  }

  function decodeFrame(codec, text, count) {
    let list;
    try { list = JSON.parse(text); } catch (error) { throw new Error("Invalid layer frame."); }
    if (typeof text !== "string" || text.length > MAX_FRAME || !Array.isArray(list) || list.length !== count ||
        list.some((item) => typeof item !== "string" || item.length > 1376 || !/^[A-Za-z0-9+/]*={0,2}$/.test(item)))
      throw new Error("Invalid layer frame.");
    return list.map((item) => codec.decode(codec.fromBase64(item)));
  }

  function flatten(layers, bitmaps) {
    const result = new Uint8Array(1024);
    bitmaps.forEach((bitmap, index) => {
      if (layers[index].visible) for (let i = 0; i < 1024; i++) result[i] |= bitmap[i];
    });
    return result;
  }

  // Checks that the stored layers still produce the flattened frames the robot plays.
  function validate(codec, metaText, frameTexts, frames) {
    const layers = decodeMeta(metaText);
    if (frameTexts.length !== frames.length) throw new Error("Layer frames do not match the face.");
    frameTexts.forEach((text, index) => {
      const bitmaps = decodeFrame(codec, text, layers.length);
      const expected = flatten(layers, bitmaps), actual = codec.decode(codec.fromBase64(frames[index]));
      if (expected.some((value, i) => value !== actual[i]))
        throw new Error("Layers do not match the flattened frame.");
    });
  }

  const api = {MAX_LAYERS, MAX_NAME, encodeMeta, decodeMeta, encodeFrame, decodeFrame, flatten, validate};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ChikoFaceLayers = api;
})(globalThis);
