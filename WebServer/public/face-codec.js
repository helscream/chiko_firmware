(function (root) {
  "use strict";
  const BYTES = 1024;
  const MAX_ENCODED = 1032;

  function encode(bitmap) {
    if (!(bitmap instanceof Uint8Array) || bitmap.length !== BYTES)
      throw new Error("A face frame must contain 1024 bitmap bytes.");
    const output = [];
    let position = 0;
    while (position < bitmap.length) {
      let run = 1;
      while (run < 128 && position + run < bitmap.length &&
             bitmap[position + run] === bitmap[position]) run++;
      if (run >= 3) {
        output.push(0x80 | (run - 1), bitmap[position]);
        position += run;
        continue;
      }
      const start = position;
      position += run;
      while (position < bitmap.length && position - start < 128) {
        run = 1;
        while (run < 128 && position + run < bitmap.length &&
               bitmap[position + run] === bitmap[position]) run++;
        if (run >= 3) break;
        position += Math.min(run, 128 - (position - start));
      }
      output.push(position - start - 1, ...bitmap.subarray(start, position));
    }
    return Uint8Array.from(output);
  }

  function decode(encoded) {
    if (!(encoded instanceof Uint8Array) || !encoded.length ||
        encoded.length > MAX_ENCODED) throw new Error("Invalid face frame.");
    const output = new Uint8Array(BYTES);
    let source = 0, destination = 0;
    while (source < encoded.length) {
      const control = encoded[source++], count = (control & 127) + 1;
      if (destination + count > BYTES) throw new Error("Face frame is too long.");
      if (control & 128) {
        if (source >= encoded.length) throw new Error("Truncated face frame.");
        output.fill(encoded[source++], destination, destination + count);
      } else {
        if (source + count > encoded.length) throw new Error("Truncated face frame.");
        output.set(encoded.subarray(source, source + count), destination);
        source += count;
      }
      destination += count;
    }
    if (destination !== BYTES) throw new Error("Face frame is incomplete.");
    return output;
  }

  function toBase64(bytes) {
    return btoa(String.fromCharCode(...bytes));
  }

  function fromBase64(text) {
    if (typeof text !== "string" || text.length > 1376)
      throw new Error("Invalid face frame encoding.");
    const binary = atob(text);
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }

  const codec = { BYTES, MAX_ENCODED, encode, decode, toBase64, fromBase64 };
  if (typeof module !== "undefined" && module.exports) module.exports = codec;
  else root.ChikoFaceCodec = codec;
})(globalThis);
