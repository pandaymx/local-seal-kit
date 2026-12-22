import { describe, expect, test } from 'bun:test';
import {
  aesDecrypt,
  aesEncrypt,
  bytesToHex,
  computeHash,
  computeHmac,
  decodeJwt,
  deriveAesKeyFromPassphrase,
  generateAsymmetricKeyPair,
  hexToBytes,
  md5Bytes,
  signJwtHs,
  sm3Bytes,
  sm4Decrypt,
  sm4Encrypt,
  utf8ToBytes,
  bytesToUtf8,
  asymmetricSign,
  asymmetricVerify,
  verifyJwtHs,
  escapeUnicode,
  unescapeUnicode,
} from '../src/utils/cryptoEngine';

describe('cryptoEngine', () => {
  test('MD5 matches standard reference digests', () => {
    expect(bytesToHex(md5Bytes(utf8ToBytes('')))).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(bytesToHex(md5Bytes(utf8ToBytes('abc')))).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(bytesToHex(md5Bytes(utf8ToBytes('hello world')))).toBe(
      '5eb63bbbe01eeed093cb22bb8f5acdc3',
    );
  });

  test('SM3 matches standard reference digest for "abc"', () => {
    expect(bytesToHex(sm3Bytes(utf8ToBytes('abc')))).toBe(
      '66c7f0f462eeedd9d1f2d46bdc10e4e24167c4875cf2f7a2297da02b8f4ba8e0',
    );
  });

  test('SM4 ECB matches standard reference vector (first 16 bytes) and CBC round-trips', () => {
    const key = hexToBytes('0123456789abcdeffedcba9876543210');
    const plainBlock = hexToBytes('0123456789abcdeffedcba9876543210');
    const encEcb = sm4Encrypt(plainBlock, key, 'ecb');
    // Standard single-block ciphertext is first 16 bytes (next 16 bytes are PKCS#7 padding block)
    expect(bytesToHex(encEcb.slice(0, 16))).toBe('681edf34d206965e86b3e94f536e4246');
    const decEcb = sm4Decrypt(encEcb, key, 'ecb');
    expect(bytesToHex(decEcb)).toBe(bytesToHex(plainBlock));

    const msg = utf8ToBytes('印匣 LocalSeal 国密 SM4-CBC 离线加密测试!');
    const iv = hexToBytes('00112233445566778899aabbccddeeff');
    const encCbc = sm4Encrypt(msg, key, 'cbc', iv);
    const decCbc = sm4Decrypt(encCbc, key, 'cbc', iv);
    expect(bytesToUtf8(decCbc)).toBe('印匣 LocalSeal 国密 SM4-CBC 离线加密测试!');
  });

  test('SHA-256 and HMAC-SM3 work cleanly', async () => {
    const sha = await computeHash('SHA-256', utf8ToBytes('abc'));
    expect(bytesToHex(sha)).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );

    const mac = await computeHmac('SM3', utf8ToBytes('secret'), utf8ToBytes('payload'));
    expect(mac.length).toBe(32);
  });

  test('AES-GCM PBKDF2 round-trip works with AAD', async () => {
    const salt = hexToBytes('0102030405060708090a0b0c0d0e0f10');
    const iv = hexToBytes('a1a2a3a4a5a6a7a8a9aaabac');
    const key = await deriveAesKeyFromPassphrase('local-pass-2026', salt, 256, 10000);
    const aad = utf8ToBytes('contract-v1');
    const cipher = await aesEncrypt(utf8ToBytes('机密条款内容'), key, 'AES-GCM', iv, aad);
    const plain = await aesDecrypt(cipher, key, 'AES-GCM', iv, aad);
    expect(bytesToUtf8(plain)).toBe('机密条款内容');
  });

  test('ECDSA P-256 keygen, PEM export, sign and verify', async () => {
    const kp = await generateAsymmetricKeyPair('ECDSA-P256');
    expect(kp.publicPem).toContain('BEGIN PUBLIC KEY');
    expect(kp.privatePem).toContain('BEGIN PRIVATE KEY');
    const data = utf8ToBytes('authorization-statement');
    const sig = await asymmetricSign('ECDSA-P256', kp.privatePem, data);
    expect(await asymmetricVerify('ECDSA-P256', kp.publicPem, data, sig)).toBe(true);
    expect(await asymmetricVerify('ECDSA-P256', kp.publicPem, utf8ToBytes('tampered'), sig)).toBe(
      false,
    );
  });

  test('JWT HS256 sign, decode, verify, and unicode codec', async () => {
    const token = await signJwtHs(
      { alg: 'HS256' },
      { sub: '10001', name: '印匣用户', exp: Math.floor(Date.now() / 1000) + 3600 },
      'my-local-secret',
      'HS256',
    );
    const decoded = decodeJwt(token);
    expect(decoded.payload.sub).toBe('10001');
    expect(decoded.expStatus).toBe('valid');
    expect(await verifyJwtHs(token, 'my-local-secret')).toBe(true);
    expect(await verifyJwtHs(token, 'wrong-secret')).toBe(false);

    const u = escapeUnicode('印匣');
    expect(unescapeUnicode(u)).toBe('印匣');
  });
});
