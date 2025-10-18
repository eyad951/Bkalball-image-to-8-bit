(function(){
  "use strict";

  // Utilities
  function clamp(value, min, max) {
    return value < min ? min : (value > max ? max : value);
  }

  function hexToRgb(hex) {
    const clean = hex.replace('#','');
    const bigint = parseInt(clean, 16);
    return [ (bigint >> 16) & 255, (bigint >> 8) & 255, bigint & 255 ];
  }

  function flattenPaletteHex(hexList) {
    const out = new Uint8Array(hexList.length * 3);
    for (let i = 0; i < hexList.length; i++) {
      const [r,g,b] = hexToRgb(hexList[i]);
      out[i*3] = r; out[i*3+1] = g; out[i*3+2] = b;
    }
    return out;
  }

  // Gamma helpers (simple sRGB gamma)
  function toLinear(c) { // 0..255 -> 0..1 linear
    const cs = c / 255;
    return cs <= 0.04045 ? cs / 12.92 : Math.pow((cs + 0.055) / 1.055, 2.4);
  }
  function toSrgb(l) { // 0..1 linear -> 0..255 sRGB
    const srgb = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow(l, 1/2.4) - 0.055;
    return clamp(Math.round(srgb * 255), 0, 255);
  }

  function nearestColorIndex(r, g, b, palette, useGamma) {
    // palette is Uint8Array [r,g,b, r,g,b, ...]
    let bestIndex = 0;
    let bestDist = Infinity;
    if (useGamma) {
      const rl = toLinear(r), gl = toLinear(g), bl = toLinear(b);
      for (let i = 0; i < palette.length; i += 3) {
        const prl = toLinear(palette[i]);
        const pgl = toLinear(palette[i+1]);
        const pbl = toLinear(palette[i+2]);
        const dr = rl - prl, dg = gl - pgl, db = bl - pbl;
        const d = dr*dr + dg*dg + db*db;
        if (d < bestDist) { bestDist = d; bestIndex = i / 3; }
      }
    } else {
      for (let i = 0; i < palette.length; i += 3) {
        const dr = r - palette[i];
        const dg = g - palette[i+1];
        const db = b - palette[i+2];
        const d = dr*dr + dg*dg + db*db;
        if (d < bestDist) { bestDist = d; bestIndex = i / 3; }
      }
    }
    return bestIndex;
  }

  function indexToColor(idx, palette) {
    const i = idx * 3;
    return [ palette[i], palette[i+1], palette[i+2] ];
  }

  function quantizeBitDepthChannel(value, bits) {
    if (bits >= 8) return value;
    const levels = (1 << bits) - 1;
    const q = Math.round((value / 255) * levels);
    return Math.round((q / levels) * 255);
  }

  function quantizeBitDepthPixel(r, g, b, bitDepth) {
    const rb = quantizeBitDepthChannel(r, bitDepth.r);
    const gb = quantizeBitDepthChannel(g, bitDepth.g);
    const bb = quantizeBitDepthChannel(b, bitDepth.b);
    return [rb, gb, bb];
  }

  // Ordered 4x4 Bayer matrix (0..15)
  const BAYER_4x4 = [
    [ 0,  8,  2, 10],
    [12,  4, 14,  6],
    [ 3, 11,  1,  9],
    [15,  7, 13,  5],
  ];

  function applyOrderedBias(value, x, y, levels) {
    // Bias for ordered dithering. Range roughly [-0.5, 0.5] scaled by step size
    const t = (BAYER_4x4[y & 3][x & 3] + 0.5) / 16 - 0.5; // -0.5..0.5
    const step = 255 / Math.max(1, levels);
    const biased = value + t * step;
    return clamp(Math.round(biased), 0, 255);
  }

  function processNone(src, width, height, options) {
    const { mode, palette, bitDepth, colorSteps, gammaAware } = options;
    const out = new Uint8ClampedArray(src.length);

    for (let i = 0; i < src.length; i += 4) {
      let r = src[i], g = src[i+1], b = src[i+2];

      if (colorSteps && colorSteps > 0) {
        const levels = Math.max(1, colorSteps - 1);
        r = Math.round(Math.round((r / 255) * levels) * (255 / levels));
        g = Math.round(Math.round((g / 255) * levels) * (255 / levels));
        b = Math.round(Math.round((b / 255) * levels) * (255 / levels));
      }

      let nr, ng, nb;
      if (mode === 'palette') {
        const idx = nearestColorIndex(r, g, b, palette, gammaAware);
        [nr, ng, nb] = indexToColor(idx, palette);
      } else {
        [nr, ng, nb] = quantizeBitDepthPixel(r, g, b, bitDepth);
      }
      out[i] = nr; out[i+1] = ng; out[i+2] = nb; out[i+3] = src[i+3];
    }
    return out;
  }

  function processOrdered4(src, width, height, options) {
    const { mode, palette, bitDepth, colorSteps, gammaAware } = options;
    const out = new Uint8ClampedArray(src.length);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        let r = src[i], g = src[i+1], b = src[i+2];

        if (colorSteps && colorSteps > 0) {
          const levels = Math.max(1, colorSteps - 1);
          r = Math.round(Math.round((r / 255) * levels) * (255 / levels));
          g = Math.round(Math.round((g / 255) * levels) * (255 / levels));
          b = Math.round(Math.round((b / 255) * levels) * (255 / levels));
        }

        let nr, ng, nb;
        if (mode === 'palette') {
          // Bias RGB slightly before nearest search
          const br = applyOrderedBias(r, x, y, 8);
          const bg = applyOrderedBias(g, x, y, 8);
          const bb = applyOrderedBias(b, x, y, 8);
          const idx = nearestColorIndex(br, bg, bb, palette, gammaAware);
          [nr, ng, nb] = indexToColor(idx, palette);
        } else {
          const levelsR = (1 << bitDepth.r) - 1;
          const levelsG = (1 << bitDepth.g) - 1;
          const levelsB = (1 << bitDepth.b) - 1;
          const br = applyOrderedBias(r, x, y, levelsR);
          const bg = applyOrderedBias(g, x, y, levelsG);
          const bb = applyOrderedBias(b, x, y, levelsB);
          [nr, ng, nb] = quantizeBitDepthPixel(br, bg, bb, bitDepth);
        }
        out[i] = nr; out[i+1] = ng; out[i+2] = nb; out[i+3] = src[i+3];
      }
    }
    return out;
  }

  function processFloydSteinberg(src, width, height, options) {
    const { mode, palette, bitDepth, colorSteps, gammaAware } = options;
    const out = new Uint8ClampedArray(src.length);
    const work = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) work[i] = src[i];

    function quantizeTriple(r, g, b, x, y) {
      let rr = r, gg = g, bb = b;
      if (colorSteps && colorSteps > 0) {
        const levels = Math.max(1, colorSteps - 1);
        rr = Math.round(Math.round((rr / 255) * levels) * (255 / levels));
        gg = Math.round(Math.round((gg / 255) * levels) * (255 / levels));
        bb = Math.round(Math.round((bb / 255) * levels) * (255 / levels));
      }
      if (mode === 'palette') {
        const idx = nearestColorIndex(rr, gg, bb, palette, gammaAware);
        return indexToColor(idx, palette);
      }
      return quantizeBitDepthPixel(rr, gg, bb, bitDepth);
    }

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const oldR = work[i];
        const oldG = work[i+1];
        const oldB = work[i+2];
        const [newR, newG, newB] = quantizeTriple(oldR, oldG, oldB, x, y);

        out[i] = newR; out[i+1] = newG; out[i+2] = newB; out[i+3] = src[i+3];

        const errR = oldR - newR;
        const errG = oldG - newG;
        const errB = oldB - newB;

        // Distribute error
        // x+1, y     (7/16)
        if (x + 1 < width) {
          let j = i + 4;
          work[j]   += errR * (7/16);
          work[j+1] += errG * (7/16);
          work[j+2] += errB * (7/16);
        }
        // x-1, y+1   (3/16)
        if (x - 1 >= 0 && y + 1 < height) {
          let j = i + (width - 1) * 4;
          work[j]   += errR * (3/16);
          work[j+1] += errG * (3/16);
          work[j+2] += errB * (3/16);
        }
        // x, y+1     (5/16)
        if (y + 1 < height) {
          let j = i + width * 4;
          work[j]   += errR * (5/16);
          work[j+1] += errG * (5/16);
          work[j+2] += errB * (5/16);
        }
        // x+1, y+1   (1/16)
        if (x + 1 < width && y + 1 < height) {
          let j = i + (width + 1) * 4;
          work[j]   += errR * (1/16);
          work[j+1] += errG * (1/16);
          work[j+2] += errB * (1/16);
        }
      }
    }

    return out;
  }

  function processImageData(imageData, options) {
    const { width, height, data } = imageData;

    const mode = options.mode; // 'palette' | 'bitdepth'
    const dither = options.dither; // 'none' | 'floyd' | 'ordered4'

    const internalOptions = {
      mode,
      palette: options.palette || null,
      bitDepth: options.bitDepth || null,
      colorSteps: options.colorSteps || 0,
      gammaAware: options.gammaAware === true,
    };

    let out;
    if (dither === 'floyd') {
      out = processFloydSteinberg(data, width, height, internalOptions);
    } else if (dither === 'ordered4') {
      out = processOrdered4(data, width, height, internalOptions);
    } else {
      out = processNone(data, width, height, internalOptions);
    }
    return new ImageData(out, width, height);
  }

  function drawImageToFit(img, canvas, maxWidth, maxHeight) {
    const { naturalWidth: w, naturalHeight: h } = img;
    const scale = Math.min(maxWidth / w, maxHeight / h, 1);
    const targetW = Math.max(1, Math.floor(w * scale));
    const targetH = Math.max(1, Math.floor(h * scale));
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, targetW, targetH);
  }

  // Preset palettes
  const PALETTES_HEX = {
    NES: [
      '#7C7C7C','#0000FC','#0000BC','#4428BC','#940084','#A80020','#A81000','#881400','#503000','#007800','#006800','#005800','#004058','#000000','#000000','#000000',
      '#BCBCBC','#0078F8','#0058F8','#6844FC','#D800CC','#E40058','#F83800','#E45C10','#AC7C00','#00B800','#00A800','#00A844','#008888','#000000','#000000','#000000',
      '#F8F8F8','#3CBCFC','#6888FC','#9878F8','#F878F8','#F85898','#F87858','#FCA044','#F8B800','#B8F818','#58D854','#58F898','#00E8D8','#787878','#000000','#000000',
      '#FCFCFC','#A4E4FC','#B8B8F8','#D8B8F8','#F8B8F8','#F8A4C0','#F0D0B0','#FCE0A8','#F8D878','#D8F878','#B8F8B8','#B8F8D8','#00FCFC','#F8D8F8','#000000','#000000'
    ],
    GameBoy: ['#0F380F','#306230','#8BAC0F','#9BBC0F'],
    CGA16: [
      '#000000','#0000AA','#00AA00','#00AAAA','#AA0000','#AA00AA','#AA5500','#AAAAAA',
      '#555555','#5555FF','#55FF55','#55FFFF','#FF5555','#FF55FF','#FFFF55','#FFFFFF'
    ],
    C64: [
      '#000000','#FFFFFF','#68372B','#70A4B2','#6F3D86','#588D43','#352879','#B8C76F',
      '#6F4F25','#433900','#9A6759','#444444','#6C6C6C','#9AD284','#6C5EB5','#959595'
    ],
    PICO8: [
      '#000000','#1D2B53','#7E2553','#008751','#AB5236','#5F574F','#C2C3C7','#FFF1E8',
      '#FF004D','#FFA300','#FFEC27','#00E436','#29ADFF','#83769C','#FF77A8','#FFCCAA'
    ]
  };

  const PRESETS = [
    { id: 'NES', name: 'NES (64‑color FCEUX)', type: 'palette', palette: flattenPaletteHex(PALETTES_HEX.NES) },
    { id: 'SNES_555', name: 'SNES (RGB 5‑5‑5)', type: 'bitdepth', bitDepth: { r: 5, g: 5, b: 5 } },
    { id: 'GEN_333', name: 'Genesis (RGB 3‑3‑3)', type: 'bitdepth', bitDepth: { r: 3, g: 3, b: 3 } },
    { id: 'GameBoy', name: 'Game Boy (4 shades)', type: 'palette', palette: flattenPaletteHex(PALETTES_HEX.GameBoy) },
    { id: 'CGA16', name: 'CGA (16 colors)', type: 'palette', palette: flattenPaletteHex(PALETTES_HEX.CGA16) },
    { id: 'C64', name: 'C64 (16 colors)', type: 'palette', palette: flattenPaletteHex(PALETTES_HEX.C64) },
    { id: 'PICO8', name: 'PICO‑8 (16 colors)', type: 'palette', palette: flattenPaletteHex(PALETTES_HEX.PICO8) },
  ];

  function getPresets() {
    return PRESETS.map(p => ({ id: p.id, name: p.name, type: p.type }));
  }

  function getPresetById(id) {
    return PRESETS.find(p => p.id === id) || PRESETS[0];
  }

  function getPaletteForPreset(id) {
    const p = getPresetById(id);
    if (!p) return null;
    if (p.type === 'palette') return p.palette;
    return null;
  }

  function getBitDepthForPreset(id) {
    const p = getPresetById(id);
    if (!p) return null;
    if (p.type === 'bitdepth') return p.bitDepth;
    return null;
  }

  // Public API
  const api = {
    processImageData,
    drawImageToFit,
    getPresets,
    getPresetById,
    getPaletteForPreset,
    getBitDepthForPreset,
    // expose helpers for consumers
    flattenPaletteHex,
  };

  // Attach to window
  if (typeof window !== 'undefined') {
    window.EightBit = api;
  }
})();
