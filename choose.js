import {} from './8bit.js';

(function(){
  'use strict';

  const $ = (sel) => /** @type {HTMLElement} */(document.querySelector(sel));
  const fileInput = /** @type {HTMLInputElement} */($('#fileInput'));
  const paletteSelect = /** @type {HTMLSelectElement} */($('#paletteSelect'));
  const ditherSelect = /** @type {HTMLSelectElement} */($('#ditherSelect'));
  const stepsInput = /** @type {HTMLInputElement} */($('#steps'));
  const gammaInput = /** @type {HTMLInputElement} */($('#gamma'));
  const maxWidthInput = /** @type {HTMLInputElement} */($('#maxWidth'));
  const maxHeightInput = /** @type {HTMLInputElement} */($('#maxHeight'));
  const palettePreview = $('#palettePreview');
  const downloadBtn = /** @type {HTMLButtonElement} */($('#downloadBtn'));

  const srcCanvas = /** @type {HTMLCanvasElement} */($('#srcCanvas'));
  const dstCanvas = /** @type {HTMLCanvasElement} */($('#dstCanvas'));

  const ctxSrc = srcCanvas.getContext('2d');
  const ctxDst = dstCanvas.getContext('2d');

  let currentImage = null;

  function populatePalettes() {
    const presets = window.EightBit.getPresets();
    paletteSelect.innerHTML = '';
    for (const p of presets) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      paletteSelect.appendChild(opt);
    }
    paletteSelect.value = 'NES';
    updatePalettePreview();
  }

  function updatePalettePreview() {
    palettePreview.innerHTML = '';
    const palette = window.EightBit.getPaletteForPreset(paletteSelect.value);
    if (!palette) {
      // For bitdepth presets, preview a small gradient instead
      const gradient = [];
      for (let i = 0; i < 16; i++) {
        gradient.push(`rgb(${i*16}, ${i*16}, ${i*16})`);
      }
      for (const color of gradient) {
        const chip = document.createElement('div');
        chip.className = 'chip';
        chip.style.background = color;
        palettePreview.appendChild(chip);
      }
      return;
    }
    for (let i = 0; i < palette.length; i += 3) {
      const r = palette[i], g = palette[i+1], b = palette[i+2];
      const chip = document.createElement('div');
      chip.className = 'chip';
      chip.style.background = `rgb(${r}, ${g}, ${b})`;
      palettePreview.appendChild(chip);
    }
  }

  function readImageFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = (e) => reject(e);
      img.src = url;
    });
  }

  async function handleFile() {
    if (!fileInput.files || fileInput.files.length === 0) return;
    const file = fileInput.files[0];
    try {
      const img = await readImageFile(file);
      currentImage = img;
      const mw = parseInt(maxWidthInput.value || '640', 10);
      const mh = parseInt(maxHeightInput.value || '480', 10);
      window.EightBit.drawImageToFit(img, srcCanvas, mw, mh);
      await process();
      downloadBtn.disabled = false;
    } catch (err) {
      console.error(err);
      alert('Failed to load image');
    }
  }

  function getOptions() {
    const dither = ditherSelect.value; // 'none' | 'floyd' | 'ordered4'
    const presetId = paletteSelect.value;
    const palette = window.EightBit.getPaletteForPreset(presetId);
    const bitDepth = window.EightBit.getBitDepthForPreset(presetId);

    const steps = parseInt(stepsInput.value || '0', 10);
    const gamma = parseFloat(gammaInput.value || '2.2');

    return {
      mode: palette ? 'palette' : 'bitdepth',
      dither,
      palette,
      bitDepth,
      colorSteps: isNaN(steps) ? 0 : steps,
      gammaAware: !isNaN(gamma) ? gamma > 1.0 : true,
    };
  }

  async function process() {
    if (!srcCanvas.width || !srcCanvas.height) return;
    const srcData = ctxSrc.getImageData(0, 0, srcCanvas.width, srcCanvas.height);
    const options = getOptions();
    const outData = window.EightBit.processImageData(srcData, options);
    dstCanvas.width = srcCanvas.width;
    dstCanvas.height = srcCanvas.height;
    ctxDst.putImageData(outData, 0, 0);
  }

  function download() {
    const url = dstCanvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = '8bit-dither.png';
    a.click();
  }

  // Event wiring
  fileInput.addEventListener('change', handleFile);
  paletteSelect.addEventListener('change', () => { updatePalettePreview(); process(); });
  ditherSelect.addEventListener('change', process);
  stepsInput.addEventListener('change', process);
  gammaInput.addEventListener('change', process);
  maxWidthInput.addEventListener('change', () => { if (currentImage) handleFile(); });
  maxHeightInput.addEventListener('change', () => { if (currentImage) handleFile(); });
  downloadBtn.addEventListener('click', download);

  // Init
  populatePalettes();
})();
