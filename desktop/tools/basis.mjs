// The web build ships the Basis JS loader as a classic script (the package is ESM).
import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const path = fileURLToPath(new URL('../../public/assets/level/basis/basis_transcoder', import.meta.url));
const factory = new Function('require', '__dirname', '__filename',
  readFileSync(path + '.js', 'utf8') + '\nreturn BASIS;')(createRequire(import.meta.url), dirname(path), path + '.js');
export const basis = await factory({ wasmBinary: readFileSync(path + '.wasm') });
basis.initializeBasis();

export function decode(bytes, mip = 0) {
  const file = new basis.KTX2File(new Uint8Array(bytes));
  try {
    if (!file.isValid() || !file.startTranscoding()) throw Error('Invalid Basis texture');
    const width = Math.max(1, file.getWidth() >> mip);
    const height = Math.max(1, file.getHeight() >> mip);
    const data = Buffer.alloc(file.getImageTranscodedSizeInBytes(mip, 0, 0, 13)); // RGBA32
    if (!file.transcodeImage(data, mip, 0, 0, 13, 0, -1, -1)) throw Error('Basis transcode failed');
    return { width, height, data };
  } finally {
    file.close();
    file.delete();
  }
}

function chunk(type, bytes) {
  const out = Buffer.alloc(bytes.length + 12);
  out.writeUInt32BE(bytes.length);
  out.write(type, 4);
  out.set(bytes, 8);
  out.writeUInt32BE(crc32(out.subarray(4, -4)), out.length - 4);
  return out;
}

export function png(width, height, data) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  const stride = width * 4, pixels = Buffer.alloc(height * (stride + 1));
  for (let i = 0; i < height; i++) {
    pixels.set(data.subarray(i * stride, (i + 1) * stride), i * (stride + 1) + 1);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, { level: 3 })), chunk('IEND', Buffer.alloc(0))]);
}

export function ktxToPng(bytes, mip = 0) {
  const { width, height, data } = decode(bytes, mip);
  return png(width, height, data);
}
