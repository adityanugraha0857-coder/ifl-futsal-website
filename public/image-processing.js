(() => {
  'use strict';

  async function removeBackground(file) {
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Logo tidak dapat diproses di browser ini.');
      context.drawImage(bitmap, 0, 0, width, height);

      const image = context.getImageData(0, 0, width, height);
      const pixels = image.data;
      const edgeColors = new Map();
      const edgeCount = width * 2 + height * 2 - 4;
      let transparentEdges = 0;
      let opaqueEdges = 0;
      const collectEdge = index => {
        const offset = index * 4;
        if (pixels[offset + 3] < 16) {
          transparentEdges++;
          return;
        }
        opaqueEdges++;
        const key = `${pixels[offset] >> 4},${pixels[offset + 1] >> 4},${pixels[offset + 2] >> 4}`;
        const bucket = edgeColors.get(key) || { count: 0, red: 0, green: 0, blue: 0 };
        bucket.count++;
        bucket.red += pixels[offset];
        bucket.green += pixels[offset + 1];
        bucket.blue += pixels[offset + 2];
        edgeColors.set(key, bucket);
      };
      if (width > 1 && height > 1) {
        for (let x = 0; x < width; x++) {
          collectEdge(x);
          collectEdge((height - 1) * width + x);
        }
        for (let y = 1; y < height - 1; y++) {
          collectEdge(y * width);
          collectEdge(y * width + width - 1);
        }
      }

      const backgroundAlreadyTransparent = transparentEdges > edgeCount / 2;
      let backgroundDetected = false;
      let removed = false;
      const dominant = [...edgeColors.values()].sort((first, second) => second.count - first.count)[0];
      if (!backgroundAlreadyTransparent && dominant && dominant.count / opaqueEdges >= 0.5) {
        backgroundDetected = true;
        const background = [
          dominant.red / dominant.count,
          dominant.green / dominant.count,
          dominant.blue / dominant.count
        ];
        const total = width * height;
        const queue = new Uint32Array(total);
        const visited = new Uint8Array(total);
        let head = 0;
        let tail = 0;
        const tolerance = 62;
        const enqueue = index => {
          if (visited[index]) return;
          visited[index] = 1;
          const offset = index * 4;
          if (pixels[offset + 3] < 16) {
            queue[tail++] = index;
            return;
          }
          const red = pixels[offset] - background[0];
          const green = pixels[offset + 1] - background[1];
          const blue = pixels[offset + 2] - background[2];
          if (red * red + green * green + blue * blue <= tolerance * tolerance) queue[tail++] = index;
        };
        for (let x = 0; x < width; x++) {
          enqueue(x);
          enqueue((height - 1) * width + x);
        }
        for (let y = 1; y < height - 1; y++) {
          enqueue(y * width);
          enqueue(y * width + width - 1);
        }
        while (head < tail) {
          const index = queue[head++];
          const x = index % width;
          const y = Math.floor(index / width);
          if (x > 0) enqueue(index - 1);
          if (x < width - 1) enqueue(index + 1);
          if (y > 0) enqueue(index - width);
          if (y < height - 1) enqueue(index + width);
        }
        for (let item = 0; item < tail; item++) {
          const offset = queue[item] * 4;
          const alpha = pixels[offset + 3];
          if (alpha < 16) continue;
          const red = pixels[offset] - background[0];
          const green = pixels[offset + 1] - background[1];
          const blue = pixels[offset + 2] - background[2];
          const distance = Math.sqrt(red * red + green * green + blue * blue);
          const opacity = Math.max(0, Math.min(1, (distance - 10) / 38));
          if (opacity < 1) {
            if (opacity <= 0.01) {
              pixels[offset + 3] = 0;
              removed = true;
              continue;
            }
            for (let channel = 0; channel < 3; channel++) {
              pixels[offset + channel] = Math.max(0, Math.min(255,
                Math.round((pixels[offset + channel] - background[channel] * (1 - opacity)) / opacity)));
            }
            pixels[offset + 3] = Math.round(alpha * opacity);
            removed = true;
          }
        }
        if (removed) context.putImageData(image, 0, 0);
      }

      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(result => result ? resolve(result) : reject(new Error('Logo gagal diproses.')), 'image/webp', 0.92);
      });
      return { blob, removed, backgroundAlreadyTransparent, backgroundDetected };
    } finally {
      bitmap.close();
    }
  }

  window.iflImageProcessing = Object.freeze({ removeBackground });
})();
