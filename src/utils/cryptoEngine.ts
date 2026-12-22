// LocalSeal Kit — 100% offline cryptography & encoding toolkit
// Uses Web Crypto API for SHA/HMAC/AES/RSA/ECDSA and compact TypeScript implementations for MD5, SM3, SM4.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function utf8ToBytes(str: string): Uint8Array {
  return encoder.encode(str);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

export function bytesToHex(bytes: Uint8Array, upper = false): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return upper ? out.toUpperCase() : out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex
    .trim()
    .replace(/[\s:-]+/g, '')
    .replace(/^0x/i, '');
  if (!clean) return new Uint8Array(0);
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error('Hex 字符串格式无效（长度须为偶数且仅含 0-9 / a-f）');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const normalized = b64.trim().replace(/\s+/g, '');
  if (!normalized) return new Uint8Array(0);
  const bin = atob(normalized);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(b64url: string): Uint8Array {
  let s = b64url.trim().replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4 !== 0) s += '=';
  return base64ToBytes(s);
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

export function randomBytes(length: number): Uint8Array {
  const arr = new Uint8Array(length);
  crypto.getRandomValues(arr);
  return arr;
}

function rotl32(x: number, n: number): number {
  const s = n & 31;
  return ((x << s) | (x >>> (32 - s))) >>> 0;
}

// ============================================================
// MD5 (digest computed with trig-derived round constants)
// ============================================================
const MD5_SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14,
  20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6,
  10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K = new Uint32Array(64);
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0;
}

export function md5Bytes(input: Uint8Array): Uint8Array {
  const bitLen = input.length * 8;
  const padLen = (56 - ((input.length + 1) % 64) + 64) % 64;
  const msg = new Uint8Array(input.length + 1 + padLen + 8);
  msg.set(input);
  msg[input.length] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(msg.length - 8, bitLen >>> 0, true);
  dv.setUint32(msg.length - 4, Math.floor(bitLen / 4294967296) >>> 0, true);

  let h0 = 0x67452301;
  let h1 = 0xefcdab89;
  let h2 = 0x98badcfe;
  let h3 = 0x10325476;
  const words = new Uint32Array(16);

  for (let offset = 0; offset < msg.length; offset += 64) {
    for (let j = 0; j < 16; j++) {
      words[j] = dv.getUint32(offset + j * 4, true);
    }
    let a = h0,
      b = h1,
      c = h2,
      d = h3;
    for (let i = 0; i < 64; i++) {
      let f = 0;
      let g = 0;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + f + MD5_K[i] + words[g]) >>> 0;
      const nextB = (b + rotl32(sum, MD5_SHIFTS[i])) >>> 0;
      a = d;
      d = c;
      c = b;
      b = nextB;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
  }

  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, h0, true);
  odv.setUint32(4, h1, true);
  odv.setUint32(8, h2, true);
  odv.setUint32(12, h3, true);
  return out;
}

// ============================================================
// SM3 Chinese national cryptographic hash (256-bit)
// ============================================================
const SM3_IV = new Uint32Array([
  0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600, 0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e,
]);

function sm3P0(x: number): number {
  return (x ^ rotl32(x, 9) ^ rotl32(x, 17)) >>> 0;
}

function sm3P1(x: number): number {
  return (x ^ rotl32(x, 15) ^ rotl32(x, 23)) >>> 0;
}

export function sm3Bytes(input: Uint8Array): Uint8Array {
  const bitLen = BigInt(input.length) * 8n;
  const padLen = (56 - ((input.length + 1) % 64) + 64) % 64;
  const msg = new Uint8Array(input.length + 1 + padLen + 8);
  msg.set(input);
  msg[input.length] = 0x80;
  const dv = new DataView(msg.buffer);
  dv.setUint32(msg.length - 8, Number((bitLen >> 32n) & 0xffffffffn), false);
  dv.setUint32(msg.length - 4, Number(bitLen & 0xffffffffn), false);

  const v = new Uint32Array(SM3_IV);
  const w = new Uint32Array(68);
  const wp = new Uint32Array(64);

  for (let off = 0; off < msg.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(off + i * 4, false);
    for (let i = 16; i < 68; i++) {
      w[i] =
        (sm3P1(w[i - 16] ^ w[i - 9] ^ rotl32(w[i - 3], 15)) ^ rotl32(w[i - 13], 7) ^ w[i - 6]) >>>
        0;
    }
    for (let i = 0; i < 64; i++) wp[i] = (w[i] ^ w[i + 4]) >>> 0;

    let a = v[0],
      b = v[1],
      c = v[2],
      d = v[3];
    let e = v[4],
      f = v[5],
      g = v[6],
      h = v[7];

    for (let j = 0; j < 64; j++) {
      const t = j < 16 ? 0x79cc4519 : 0x7a879d8a;
      const ss1 = rotl32((rotl32(a, 12) + e + rotl32(t, j)) >>> 0, 7);
      const ss2 = (ss1 ^ rotl32(a, 12)) >>> 0;
      const ff = j < 16 ? a ^ b ^ c : (a & b) | (a & c) | (b & c);
      const gg = j < 16 ? e ^ f ^ g : (e & f) | (~e & g);
      const tt1 = (ff + d + ss2 + wp[j]) >>> 0;
      const tt2 = (gg + h + ss1 + w[j]) >>> 0;
      d = c;
      c = rotl32(b, 9);
      b = a;
      a = tt1;
      h = g;
      g = rotl32(f, 19);
      f = e;
      e = sm3P0(tt2);
    }

    v[0] ^= a;
    v[1] ^= b;
    v[2] ^= c;
    v[3] ^= d;
    v[4] ^= e;
    v[5] ^= f;
    v[6] ^= g;
    v[7] ^= h;
  }

  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, v[i], false);
  return out;
}

export function hmacSm3Bytes(key: Uint8Array, data: Uint8Array): Uint8Array {
  const blockSize = 64;
  const k = key.length > blockSize ? sm3Bytes(key) : key;
  const kPad = new Uint8Array(blockSize);
  kPad.set(k);
  const ipad = new Uint8Array(blockSize + data.length);
  const opad = new Uint8Array(blockSize + 32);
  for (let i = 0; i < blockSize; i++) {
    ipad[i] = kPad[i] ^ 0x36;
    opad[i] = kPad[i] ^ 0x5c;
  }
  ipad.set(data, blockSize);
  const inner = sm3Bytes(ipad);
  opad.set(inner, blockSize);
  return sm3Bytes(opad);
}

// ============================================================
// SM4 128-bit block cipher (ECB & CBC, PKCS#7 padding)
// S-box derived cleanly via GF(2^8) multiplicative inverse
// with the SM4 affine matrices so no large literal table is needed.
// ============================================================
function gf256Mul(a: number, b: number): number {
  let p = 0;
  let aa = a;
  let bb = b;
  for (let i = 0; i < 8; i++) {
    if (bb & 1) p ^= aa;
    const hi = aa & 0x80;
    aa = (aa << 1) & 0xff;
    if (hi) aa ^= 0xf5; // SM4 irreducible polynomial x^8 + x^7 + x^6 + x^5 + x^4 + x^2 + 1
    bb >>>= 1;
  }
  return p;
}

function gf256Inv(a: number): number {
  if (a === 0) return 0;
  let res = 1;
  let base = a;
  let exp = 254;
  while (exp > 0) {
    if (exp & 1) res = gf256Mul(res, base);
    base = gf256Mul(base, base);
    exp >>>= 1;
  }
  return res;
}

function sm4Affine(x: number): number {
  // SM4 circulant affine transform over GF(2): row_i = ROR8(0xd3, i), constant = 0xd3
  let y = 0;
  for (let i = 0; i < 8; i++) {
    const mask = ((0xd3 >>> i) | (0xd3 << (8 - i))) & 0xff;
    let p = mask & x;
    let parity = 0;
    while (p) {
      parity ^= p & 1;
      p >>>= 1;
    }
    y = (y << 1) | parity;
  }
  return (y ^ 0xd3) & 0xff;
}

const SM4_SBOX = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  SM4_SBOX[i] = sm4Affine(gf256Inv(sm4Affine(i)));
}

const SM4_FK = [0xa3b1bac6, 0x56aa3350, 0x677d9197, 0xb27022dc];
const SM4_CK = new Uint32Array(32);
for (let i = 0; i < 32; i++) {
  let ck = 0;
  for (let j = 0; j < 4; j++) {
    ck = (ck << 8) | (((4 * i + j) * 7) & 0xff);
  }
  SM4_CK[i] = ck >>> 0;
}

function sm4Tau(a: number): number {
  return (
    ((SM4_SBOX[(a >>> 24) & 0xff] << 24) |
      (SM4_SBOX[(a >>> 16) & 0xff] << 16) |
      (SM4_SBOX[(a >>> 8) & 0xff] << 8) |
      SM4_SBOX[a & 0xff]) >>>
    0
  );
}

function sm4L(b: number): number {
  return (b ^ rotl32(b, 2) ^ rotl32(b, 10) ^ rotl32(b, 18) ^ rotl32(b, 24)) >>> 0;
}

function sm4LPrime(b: number): number {
  return (b ^ rotl32(b, 13) ^ rotl32(b, 23)) >>> 0;
}

function sm4ExpandKey(key: Uint8Array): Uint32Array {
  if (key.length !== 16) {
    throw new Error('SM4 密钥必须为 16 字节（128 bit / 32 位 Hex）');
  }
  const dv = new DataView(key.buffer, key.byteOffset, 16);
  const k = new Uint32Array(36);
  for (let i = 0; i < 4; i++) {
    k[i] = (dv.getUint32(i * 4, false) ^ SM4_FK[i]) >>> 0;
  }
  const rk = new Uint32Array(32);
  for (let i = 0; i < 32; i++) {
    const t = sm4LPrime(sm4Tau((k[i + 1] ^ k[i + 2] ^ k[i + 3] ^ SM4_CK[i]) >>> 0));
    k[i + 4] = (k[i] ^ t) >>> 0;
    rk[i] = k[i + 4];
  }
  return rk;
}

function sm4CryptBlock(block: Uint8Array, rk: Uint32Array, decrypt: boolean): Uint8Array {
  const dv = new DataView(block.buffer, block.byteOffset, 16);
  const x = new Uint32Array(36);
  for (let i = 0; i < 4; i++) x[i] = dv.getUint32(i * 4, false);
  for (let i = 0; i < 32; i++) {
    const roundKey = decrypt ? rk[31 - i] : rk[i];
    const t = sm4L(sm4Tau((x[i + 1] ^ x[i + 2] ^ x[i + 3] ^ roundKey) >>> 0));
    x[i + 4] = (x[i] ^ t) >>> 0;
  }
  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, x[35], false);
  odv.setUint32(4, x[34], false);
  odv.setUint32(8, x[33], false);
  odv.setUint32(12, x[32], false);
  return out;
}

function pkcs7Pad(data: Uint8Array, blockSize = 16): Uint8Array {
  const pad = blockSize - (data.length % blockSize);
  const out = new Uint8Array(data.length + pad);
  out.set(data);
  out.fill(pad, data.length);
  return out;
}

function pkcs7Unpad(data: Uint8Array, blockSize = 16): Uint8Array {
  if (data.length === 0 || data.length % blockSize !== 0) {
    throw new Error('密文长度不是 16 字节的整数倍');
  }
  const pad = data[data.length - 1];
  if (pad < 1 || pad > blockSize || pad > data.length) {
    throw new Error('PKCS#7 填充校验失败（密钥或密文不匹配）');
  }
  for (let i = data.length - pad; i < data.length; i++) {
    if (data[i] !== pad) throw new Error('PKCS#7 填充校验失败（密钥或密文不匹配）');
  }
  return data.slice(0, data.length - pad);
}

export function sm4Encrypt(
  plaintext: Uint8Array,
  key: Uint8Array,
  mode: 'ecb' | 'cbc',
  iv?: Uint8Array,
): Uint8Array {
  const rk = sm4ExpandKey(key);
  const padded = pkcs7Pad(plaintext, 16);
  const out = new Uint8Array(padded.length);
  let prev: Uint8Array | null = null;
  if (mode === 'cbc') {
    if (!iv || iv.length !== 16) throw new Error('SM4-CBC 需要 16 字节 IV');
    prev = new Uint8Array(iv);
  }
  for (let off = 0; off < padded.length; off += 16) {
    const blk = padded.slice(off, off + 16);
    if (prev) {
      for (let i = 0; i < 16; i++) blk[i] ^= prev[i];
    }
    const enc = sm4CryptBlock(blk, rk, false);
    out.set(enc, off);
    if (mode === 'cbc') prev = enc;
  }
  return out;
}

export function sm4Decrypt(
  ciphertext: Uint8Array,
  key: Uint8Array,
  mode: 'ecb' | 'cbc',
  iv?: Uint8Array,
): Uint8Array {
  if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) {
    throw new Error('SM4 密文长度必须是 16 字节的整数倍');
  }
  const rk = sm4ExpandKey(key);
  const out = new Uint8Array(ciphertext.length);
  let prev: Uint8Array | null = null;
  if (mode === 'cbc') {
    if (!iv || iv.length !== 16) throw new Error('SM4-CBC 需要 16 字节 IV');
    prev = new Uint8Array(iv);
  }
  for (let off = 0; off < ciphertext.length; off += 16) {
    const blk = ciphertext.slice(off, off + 16);
    const dec = sm4CryptBlock(blk, rk, true);
    if (prev) {
      for (let i = 0; i < 16; i++) dec[i] ^= prev[i];
      prev = blk;
    }
    out.set(dec, off);
  }
  return pkcs7Unpad(out, 16);
}

// ============================================================
// Hash & HMAC unified helper
// ============================================================
export type HashAlgo = 'MD5' | 'SHA-1' | 'SHA-256' | 'SHA-384' | 'SHA-512' | 'SM3';

export async function computeHash(algo: HashAlgo, data: Uint8Array): Promise<Uint8Array> {
  if (algo === 'MD5') return md5Bytes(data);
  if (algo === 'SM3') return sm3Bytes(data);
  const buf = await crypto.subtle.digest(algo, toArrayBuffer(data));
  return new Uint8Array(buf);
}

export async function computeHmac(
  algo: 'SHA-256' | 'SHA-384' | 'SHA-512' | 'SM3',
  key: Uint8Array,
  data: Uint8Array,
): Promise<Uint8Array> {
  if (algo === 'SM3') return hmacSm3Bytes(key, data);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(key),
    { name: 'HMAC', hash: algo },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, toArrayBuffer(data));
  return new Uint8Array(sig);
}

// ============================================================
// AES-GCM / AES-CBC (Web Crypto API)
// ============================================================
export async function deriveAesKeyFromPassphrase(
  passphrase: string,
  salt: Uint8Array,
  bits: 128 | 256,
  iterations = 100000,
): Promise<Uint8Array> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(utf8ToBytes(passphrase)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const raw = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: toArrayBuffer(salt), iterations, hash: 'SHA-256' },
    baseKey,
    bits,
  );
  return new Uint8Array(raw);
}

export async function aesEncrypt(
  plaintext: Uint8Array,
  keyBytes: Uint8Array,
  mode: 'AES-GCM' | 'AES-CBC',
  iv: Uint8Array,
  aad?: Uint8Array,
): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: mode },
    false,
    ['encrypt'],
  );
  const params: AesGcmParams | AesCbcParams =
    mode === 'AES-GCM'
      ? {
          name: 'AES-GCM',
          iv: toArrayBuffer(iv),
          ...(aad && aad.length ? { additionalData: toArrayBuffer(aad) } : {}),
        }
      : { name: 'AES-CBC', iv: toArrayBuffer(iv) };
  const enc = await crypto.subtle.encrypt(params, cryptoKey, toArrayBuffer(plaintext));
  return new Uint8Array(enc);
}

export async function aesDecrypt(
  ciphertext: Uint8Array,
  keyBytes: Uint8Array,
  mode: 'AES-GCM' | 'AES-CBC',
  iv: Uint8Array,
  aad?: Uint8Array,
): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: mode },
    false,
    ['decrypt'],
  );
  const params: AesGcmParams | AesCbcParams =
    mode === 'AES-GCM'
      ? {
          name: 'AES-GCM',
          iv: toArrayBuffer(iv),
          ...(aad && aad.length ? { additionalData: toArrayBuffer(aad) } : {}),
        }
      : { name: 'AES-CBC', iv: toArrayBuffer(iv) };
  const dec = await crypto.subtle.decrypt(params, cryptoKey, toArrayBuffer(ciphertext));
  return new Uint8Array(dec);
}

// ============================================================
// Asymmetric RSA-OAEP / RSA-PSS / ECDSA with PEM Export
// ============================================================
export function arrayBufferToPem(buf: ArrayBuffer, label: 'PUBLIC KEY' | 'PRIVATE KEY'): string {
  const b64 = bytesToBase64(new Uint8Array(buf));
  const lines = b64.match(/.{1,64}/g) ?? [b64];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----`;
}

export function pemToBytes(pem: string): Uint8Array {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  return base64ToBytes(body);
}

export async function generateAsymmetricKeyPair(
  kind: 'RSA-OAEP' | 'RSA-PSS' | 'ECDSA-P256',
): Promise<{ publicPem: string; privatePem: string }> {
  let kp: CryptoKeyPair;
  if (kind === 'RSA-OAEP') {
    kp = await crypto.subtle.generateKey(
      {
        name: 'RSA-OAEP',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['encrypt', 'decrypt'],
    );
  } else if (kind === 'RSA-PSS') {
    kp = await crypto.subtle.generateKey(
      {
        name: 'RSA-PSS',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify'],
    );
  } else {
    kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ]);
  }
  const spki = await crypto.subtle.exportKey('spki', kp.publicKey);
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', kp.privateKey);
  return {
    publicPem: arrayBufferToPem(spki, 'PUBLIC KEY'),
    privatePem: arrayBufferToPem(pkcs8, 'PRIVATE KEY'),
  };
}

export async function asymmetricSign(
  kind: 'RSA-PSS' | 'ECDSA-P256',
  privatePem: string,
  data: Uint8Array,
): Promise<Uint8Array> {
  const raw = toArrayBuffer(pemToBytes(privatePem));
  if (kind === 'RSA-PSS') {
    const key = await crypto.subtle.importKey(
      'pkcs8',
      raw,
      { name: 'RSA-PSS', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    return new Uint8Array(
      await crypto.subtle.sign({ name: 'RSA-PSS', saltLength: 32 }, key, toArrayBuffer(data)),
    );
  }
  const key = await crypto.subtle.importKey(
    'pkcs8',
    raw,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, toArrayBuffer(data)),
  );
}

export async function asymmetricVerify(
  kind: 'RSA-PSS' | 'ECDSA-P256',
  publicPem: string,
  data: Uint8Array,
  signature: Uint8Array,
): Promise<boolean> {
  const raw = toArrayBuffer(pemToBytes(publicPem));
  if (kind === 'RSA-PSS') {
    const key = await crypto.subtle.importKey(
      'spki',
      raw,
      { name: 'RSA-PSS', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    return await crypto.subtle.verify(
      { name: 'RSA-PSS', saltLength: 32 },
      key,
      toArrayBuffer(signature),
      toArrayBuffer(data),
    );
  }
  const key = await crypto.subtle.importKey(
    'spki',
    raw,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  return await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    toArrayBuffer(signature),
    toArrayBuffer(data),
  );
}

export async function rsaEncrypt(publicPem: string, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'spki',
    toArrayBuffer(pemToBytes(publicPem)),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['encrypt'],
  );
  return new Uint8Array(
    await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, toArrayBuffer(data)),
  );
}

export async function rsaDecrypt(privatePem: string, cipher: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'pkcs8',
    toArrayBuffer(pemToBytes(privatePem)),
    { name: 'RSA-OAEP', hash: 'SHA-256' },
    false,
    ['decrypt'],
  );
  return new Uint8Array(
    await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, key, toArrayBuffer(cipher)),
  );
}

// ============================================================
// JWT Decode / Sign / Verify (HS256 / HS384 / HS512)
// ============================================================
export interface JwtDecoded {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signatureB64Url: string;
  signingInput: string;
  expStatus: 'none' | 'valid' | 'expired';
  expText: string;
}

export function decodeJwt(token: string): JwtDecoded {
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    throw new Error('JWT 必须包含 Header.Payload.Signature 三段');
  }
  const header = JSON.parse(bytesToUtf8(base64UrlToBytes(parts[0]))) as Record<string, unknown>;
  const payload = JSON.parse(bytesToUtf8(base64UrlToBytes(parts[1]))) as Record<string, unknown>;

  let expStatus: JwtDecoded['expStatus'] = 'none';
  let expText = '未包含 exp 过期时间字段';
  if (typeof payload.exp === 'number') {
    const expMs = payload.exp * 1000;
    const now = Date.now();
    const dt = new Date(expMs).toLocaleString('zh-CN', { hour12: false });
    if (expMs < now) {
      expStatus = 'expired';
      expText = `已于 ${dt} 过期`;
    } else {
      expStatus = 'valid';
      expText = `有效至 ${dt}`;
    }
  }

  return {
    header,
    payload,
    signatureB64Url: parts[2],
    signingInput: `${parts[0]}.${parts[1]}`,
    expStatus,
    expText,
  };
}

export async function signJwtHs(
  headerObj: Record<string, unknown>,
  payloadObj: Record<string, unknown>,
  secret: string,
  alg: 'HS256' | 'HS384' | 'HS512' = 'HS256',
): Promise<string> {
  const hashMap = { HS256: 'SHA-256', HS384: 'SHA-384', HS512: 'SHA-512' } as const;
  const h = bytesToBase64Url(utf8ToBytes(JSON.stringify({ ...headerObj, alg, typ: 'JWT' })));
  const p = bytesToBase64Url(utf8ToBytes(JSON.stringify(payloadObj)));
  const input = `${h}.${p}`;
  const sig = await computeHmac(hashMap[alg], utf8ToBytes(secret), utf8ToBytes(input));
  return `${input}.${bytesToBase64Url(sig)}`;
}

export async function verifyJwtHs(token: string, secret: string): Promise<boolean> {
  const decoded = decodeJwt(token);
  const alg = String(decoded.header.alg || 'HS256');
  const hashMap: Record<string, 'SHA-256' | 'SHA-384' | 'SHA-512'> = {
    HS256: 'SHA-256',
    HS384: 'SHA-384',
    HS512: 'SHA-512',
  };
  const hashAlgo = hashMap[alg];
  if (!hashAlgo) throw new Error(`当前本地验签暂仅支持 HS256/HS384/HS512，收到 ${alg}`);
  const expected = await computeHmac(
    hashAlgo,
    utf8ToBytes(secret),
    utf8ToBytes(decoded.signingInput),
  );
  return bytesToBase64Url(expected) === decoded.signatureB64Url;
}

// ============================================================
// Quick Codec & Escaping Helpers
// ============================================================
export function escapeUnicode(str: string): string {
  return Array.from(str)
    .map((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      if (cp <= 0x7f) return ch;
      if (cp <= 0xffff) return `\\u${cp.toString(16).padStart(4, '0')}`;
      const hi = Math.floor((cp - 0x10000) / 0x400) + 0xd800;
      const lo = ((cp - 0x10000) % 0x400) + 0xdc00;
      return `\\u${hi.toString(16)}\\u${lo.toString(16)}`;
    })
    .join('');
}

export function unescapeUnicode(str: string): string {
  return str.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function unescapeHtml(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

export function downloadBytes(
  bytes: Uint8Array,
  filename: string,
  mimeType = 'application/octet-stream',
): void {
  const blob = new Blob([toArrayBuffer(bytes)], { type: mimeType });
  downloadBlob(blob, filename);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
