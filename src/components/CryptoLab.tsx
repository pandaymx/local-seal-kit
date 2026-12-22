import { useState } from 'react';
import { Copy, KeyRound, Lock, ShieldCheck, Unlock } from 'lucide-react';
import {
  aesDecrypt,
  aesEncrypt,
  asymmetricSign,
  asymmetricVerify,
  base64ToBytes,
  bytesToBase64,
  bytesToBase64Url,
  bytesToHex,
  bytesToUtf8,
  computeHash,
  computeHmac,
  decodeJwt,
  deriveAesKeyFromPassphrase,
  escapeHtml,
  escapeUnicode,
  generateAsymmetricKeyPair,
  hexToBytes,
  randomBytes,
  rsaDecrypt,
  rsaEncrypt,
  signJwtHs,
  sm4Decrypt,
  sm4Encrypt,
  unescapeHtml,
  unescapeUnicode,
  utf8ToBytes,
  verifyJwtHs,
  type HashAlgo,
} from '../utils/cryptoEngine';

interface CryptoLabProps {
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type CryptoTab = 'hash' | 'symmetric' | 'asymmetric' | 'jwt' | 'codec';

export function CryptoLab({ notify }: CryptoLabProps) {
  const [tab, setTab] = useState<CryptoTab>('hash');

  // Hash & HMAC state
  const [hashInput, setHashInput] = useState('印匣 LocalSeal Kit 离线加密演练');
  const [hmacKey, setHmacKey] = useState('local-secret-key');
  const [hashResults, setHashResults] = useState<Array<{ algo: string; value: string }>>([]);

  // Symmetric state (AES / SM4)
  const [symAlgo, setSymAlgo] = useState<'AES-GCM' | 'AES-CBC' | 'SM4-CBC' | 'SM4-ECB'>('AES-GCM');
  const [symKeyHex, setSymKeyHex] = useState('0123456789abcdeffedcba9876543210');
  const [symIvHex, setSymIvHex] = useState('00112233445566778899aabb');
  const [symPassphrase, setSymPassphrase] = useState('');
  const [symPlain, setSymPlain] = useState('绝密合同编号：HT-2026-8899');
  const [symCipher, setSymCipher] = useState('');
  const [symEncoding, setSymEncoding] = useState<'base64' | 'hex'>('base64');

  // Asymmetric state
  const [asymKind, setAsymKind] = useState<'RSA-OAEP' | 'RSA-PSS' | 'ECDSA-P256'>('ECDSA-P256');
  const [pubPem, setPubPem] = useState('');
  const [privPem, setPrivPem] = useState('');
  const [asymMsg, setAsymMsg] = useState('authorization-document-sha256');
  const [asymOut, setAsymOut] = useState('');
  const [verifyState, setVerifyState] = useState<string>('');

  // JWT state
  const [jwtToken, setJwtToken] = useState('');
  const [jwtPayload, setJwtPayload] = useState(
    JSON.stringify(
      { sub: '10001', role: 'admin', exp: Math.floor(Date.now() / 1000) + 7200 },
      null,
      2,
    ),
  );
  const [jwtSecret, setJwtSecret] = useState('my-local-dev-secret');
  const [jwtAlg, setJwtAlg] = useState<'HS256' | 'HS384' | 'HS512'>('HS256');
  const [jwtDecodedText, setJwtDecodedText] = useState('');
  const [jwtStatus, setJwtStatus] = useState('');

  // Codec state
  const [codecIn, setCodecIn] = useState('印匣 LocalSeal Kit 2026');
  const [codecOut, setCodecOut] = useState('');
  const [tsInput, setTsInput] = useState(String(Math.floor(Date.now() / 1000)));
  const [tsOutput, setTsOutput] = useState('');

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    notify('已复制到剪贴板', 'success');
  };

  const runHashes = async () => {
    try {
      const data = utf8ToBytes(hashInput);
      const algos: HashAlgo[] = ['MD5', 'SHA-1', 'SHA-256', 'SHA-384', 'SHA-512', 'SM3'];
      const list: Array<{ algo: string; value: string }> = [];
      for (const a of algos) {
        const digest = await computeHash(a, data);
        list.push({ algo: a, value: bytesToHex(digest) });
      }
      if (hmacKey) {
        const keyBytes = utf8ToBytes(hmacKey);
        list.push({
          algo: 'HMAC-SHA256',
          value: bytesToHex(await computeHmac('SHA-256', keyBytes, data)),
        });
        list.push({
          algo: 'HMAC-SM3',
          value: bytesToHex(await computeHmac('SM3', keyBytes, data)),
        });
      }
      setHashResults(list);
      notify('已完成全套哈希与国密 SM3 计算', 'success');
    } catch (e) {
      notify(`计算失败：${(e as Error).message}`, 'error');
    }
  };

  const handleSymEncrypt = async () => {
    try {
      const pt = utf8ToBytes(symPlain);
      let out: Uint8Array;
      if (symAlgo === 'SM4-CBC' || symAlgo === 'SM4-ECB') {
        const key = hexToBytes(symKeyHex);
        const iv = symAlgo === 'SM4-CBC' ? hexToBytes(symIvHex) : undefined;
        out = sm4Encrypt(pt, key, symAlgo === 'SM4-CBC' ? 'cbc' : 'ecb', iv);
      } else {
        const iv = hexToBytes(symIvHex);
        let key: Uint8Array;
        if (symPassphrase.trim()) {
          key = await deriveAesKeyFromPassphrase(
            symPassphrase.trim(),
            utf8ToBytes('localseal-salt'),
            256,
            50000,
          );
        } else {
          key = hexToBytes(symKeyHex);
        }
        out = await aesEncrypt(pt, key, symAlgo, iv);
      }
      setSymCipher(symEncoding === 'base64' ? bytesToBase64(out) : bytesToHex(out));
      notify(`${symAlgo} 加密成功`, 'success');
    } catch (e) {
      notify(`加密失败：${(e as Error).message}`, 'error');
    }
  };

  const handleSymDecrypt = async () => {
    try {
      const ct = symEncoding === 'base64' ? base64ToBytes(symCipher) : hexToBytes(symCipher);
      let pt: Uint8Array;
      if (symAlgo === 'SM4-CBC' || symAlgo === 'SM4-ECB') {
        const key = hexToBytes(symKeyHex);
        const iv = symAlgo === 'SM4-CBC' ? hexToBytes(symIvHex) : undefined;
        pt = sm4Decrypt(ct, key, symAlgo === 'SM4-CBC' ? 'cbc' : 'ecb', iv);
      } else {
        const iv = hexToBytes(symIvHex);
        let key: Uint8Array;
        if (symPassphrase.trim()) {
          key = await deriveAesKeyFromPassphrase(
            symPassphrase.trim(),
            utf8ToBytes('localseal-salt'),
            256,
            50000,
          );
        } else {
          key = hexToBytes(symKeyHex);
        }
        pt = await aesDecrypt(ct, key, symAlgo, iv);
      }
      setSymPlain(bytesToUtf8(pt));
      notify(`${symAlgo} 解密成功`, 'success');
    } catch (e) {
      notify(`解密失败：${(e as Error).message}`, 'error');
    }
  };

  return (
    <div className="stack">
      <div className="seg-tabs">
        {(
          [
            ['hash', '哈希 / HMAC / 国密 SM3'],
            ['symmetric', '对称加密 (AES / 国密 SM4)'],
            ['asymmetric', '非对称 (RSA / ECDSA)'],
            ['jwt', 'JWT 解析 / 签发 / 验签'],
            ['codec', '编码 / 转义 / 时间戳'],
          ] as Array<[CryptoTab, string]>
        ).map(([k, label]) => (
          <button
            key={k}
            className={`seg-tab ${tab === k ? 'active' : ''}`}
            onClick={() => setTab(k)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'hash' && (
        <div className="card stack">
          <div className="field">
            <label className="field-label">待计算原文（UTF-8）</label>
            <textarea
              className="textarea mono"
              value={hashInput}
              onChange={(e) => setHashInput(e.target.value)}
            />
          </div>
          <div className="row">
            <div className="field" style={{ flex: 1, minWidth: 220 }}>
              <label className="field-label">HMAC 密钥（可选，用于 HMAC-SHA256 / HMAC-SM3）</label>
              <input
                className="input mono"
                value={hmacKey}
                onChange={(e) => setHmacKey(e.target.value)}
              />
            </div>
            <button
              className="btn btn-primary"
              style={{ alignSelf: 'flex-end' }}
              onClick={runHashes}
            >
              计算全部摘要
            </button>
          </div>
          {hashResults.length > 0 && (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th style={{ width: 130 }}>算法</th>
                    <th>Hex 摘要值</th>
                    <th style={{ width: 70 }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {hashResults.map((r) => (
                    <tr key={r.algo}>
                      <td>
                        <span
                          className={`badge ${r.algo.includes('SM3') ? 'badge-red' : 'badge-neutral'}`}
                        >
                          {r.algo}
                        </span>
                      </td>
                      <td className="mono" style={{ whiteSpace: 'normal', wordBreak: 'break-all' }}>
                        {r.value}
                      </td>
                      <td>
                        <button className="btn btn-sm btn-icon" onClick={() => copy(r.value)}>
                          <Copy size={13} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === 'symmetric' && (
        <div className="card stack">
          <div className="row" style={{ gap: 10 }}>
            <select
              className="select"
              style={{ width: 180 }}
              value={symAlgo}
              onChange={(e) => {
                const a = e.target.value as typeof symAlgo;
                setSymAlgo(a);
                if (a === 'AES-GCM') setSymIvHex(bytesToHex(randomBytes(12)));
                else if (a === 'AES-CBC' || a === 'SM4-CBC')
                  setSymIvHex(bytesToHex(randomBytes(16)));
              }}
            >
              <option value="AES-GCM">AES-GCM (推荐)</option>
              <option value="AES-CBC">AES-CBC</option>
              <option value="SM4-CBC">国密 SM4-CBC</option>
              <option value="SM4-ECB">国密 SM4-ECB</option>
            </select>
            <select
              className="select"
              style={{ width: 130 }}
              value={symEncoding}
              onChange={(e) => setSymEncoding(e.target.value as 'base64' | 'hex')}
            >
              <option value="base64">密文 Base64</option>
              <option value="hex">密文 Hex</option>
            </select>
            <button
              className="btn btn-sm"
              onClick={() => {
                setSymKeyHex(bytesToHex(randomBytes(16)));
                setSymIvHex(bytesToHex(randomBytes(symAlgo === 'AES-GCM' ? 12 : 16)));
              }}
            >
              <KeyRound size={14} />
              随机生成 Key / IV
            </button>
          </div>

          <div className="studio-grid-even">
            <div className="field">
              <label className="field-label">
                密钥 Hex（16/32 字节；SM4 固定 16 字节 / 32 位 Hex）
              </label>
              <input
                className="input mono"
                value={symKeyHex}
                onChange={(e) => setSymKeyHex(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label">IV Hex（GCM 推荐 12 字节 / CBC 16 字节）</label>
              <input
                className="input mono"
                disabled={symAlgo === 'SM4-ECB'}
                value={symIvHex}
                onChange={(e) => setSymIvHex(e.target.value)}
              />
            </div>
          </div>

          {(symAlgo === 'AES-GCM' || symAlgo === 'AES-CBC') && (
            <div className="field">
              <label className="field-label">
                或者输入口令（自动通过 PBKDF2-SHA256 派生 256-bit 密钥，优先于 Hex Key）
              </label>
              <input
                className="input"
                value={symPassphrase}
                onChange={(e) => setSymPassphrase(e.target.value)}
                placeholder="留空则直接使用上方 Hex Key"
              />
            </div>
          )}

          <div className="studio-grid-even">
            <div className="field">
              <label className="field-label">明文（UTF-8）</label>
              <textarea
                className="textarea mono"
                style={{ minHeight: 150 }}
                value={symPlain}
                onChange={(e) => setSymPlain(e.target.value)}
              />
              <button className="btn btn-primary" onClick={handleSymEncrypt}>
                <Lock size={14} />
                加密 →
              </button>
            </div>
            <div className="field">
              <label className="field-label">密文（{symEncoding.toUpperCase()}）</label>
              <textarea
                className="textarea mono"
                style={{ minHeight: 150 }}
                value={symCipher}
                onChange={(e) => setSymCipher(e.target.value)}
              />
              <button className="btn btn-safe" onClick={handleSymDecrypt}>
                <Unlock size={14} />← 解密
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'asymmetric' && (
        <div className="card stack">
          <div className="row">
            <select
              className="select"
              style={{ width: 220 }}
              value={asymKind}
              onChange={(e) => setAsymKind(e.target.value as typeof asymKind)}
            >
              <option value="ECDSA-P256">ECDSA P-256（签名 / 验签）</option>
              <option value="RSA-PSS">RSA-PSS 2048（签名 / 验签）</option>
              <option value="RSA-OAEP">RSA-OAEP 2048（加密 / 解密）</option>
            </select>
            <button
              className="btn btn-primary"
              onClick={async () => {
                const kp = await generateAsymmetricKeyPair(asymKind);
                setPubPem(kp.publicPem);
                setPrivPem(kp.privatePem);
                notify(`已本地生成 ${asymKind} 密钥对`, 'success');
              }}
            >
              <KeyRound size={14} />
              生成本地密钥对
            </button>
          </div>

          <div className="studio-grid-even">
            <div className="field">
              <label className="field-label">公钥 (SPKI PEM)</label>
              <textarea
                className="textarea mono"
                style={{ minHeight: 140 }}
                value={pubPem}
                onChange={(e) => setPubPem(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label">私钥 (PKCS#8 PEM，绝不离机)</label>
              <textarea
                className="textarea mono"
                style={{ minHeight: 140 }}
                value={privPem}
                onChange={(e) => setPrivPem(e.target.value)}
              />
            </div>
          </div>

          <div className="studio-grid-even">
            <div className="field">
              <label className="field-label">原文消息</label>
              <textarea
                className="textarea mono"
                value={asymMsg}
                onChange={(e) => setAsymMsg(e.target.value)}
              />
              <div className="row">
                {asymKind === 'RSA-OAEP' ? (
                  <>
                    <button
                      className="btn btn-primary"
                      onClick={async () => {
                        try {
                          const ct = await rsaEncrypt(pubPem, utf8ToBytes(asymMsg));
                          setAsymOut(bytesToBase64(ct));
                          notify('RSA 公钥加密完成', 'success');
                        } catch (e) {
                          notify((e as Error).message, 'error');
                        }
                      }}
                    >
                      公钥加密
                    </button>
                    <button
                      className="btn btn-safe"
                      onClick={async () => {
                        try {
                          const pt = await rsaDecrypt(privPem, base64ToBytes(asymOut));
                          setAsymMsg(bytesToUtf8(pt));
                          notify('RSA 私钥解密完成', 'success');
                        } catch (e) {
                          notify((e as Error).message, 'error');
                        }
                      }}
                    >
                      私钥解密
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      className="btn btn-primary"
                      onClick={async () => {
                        try {
                          const sig = await asymmetricSign(asymKind, privPem, utf8ToBytes(asymMsg));
                          setAsymOut(bytesToBase64(sig));
                          setVerifyState('');
                          notify('签名生成完成', 'success');
                        } catch (e) {
                          notify((e as Error).message, 'error');
                        }
                      }}
                    >
                      私钥签名
                    </button>
                    <button
                      className="btn btn-safe"
                      onClick={async () => {
                        try {
                          const ok = await asymmetricVerify(
                            asymKind,
                            pubPem,
                            utf8ToBytes(asymMsg),
                            base64ToBytes(asymOut),
                          );
                          setVerifyState(ok ? '验签通过 ✓' : '验签失败 ✗（消息或签名被篡改）');
                        } catch (e) {
                          notify((e as Error).message, 'error');
                        }
                      }}
                    >
                      <ShieldCheck size={14} />
                      公钥验签
                    </button>
                  </>
                )}
              </div>
            </div>
            <div className="field">
              <label className="field-label">
                <span>{asymKind === 'RSA-OAEP' ? '密文 (Base64)' : '签名值 (Base64)'}</span>
                {verifyState && (
                  <span
                    className={`badge ${verifyState.includes('通过') ? 'badge-safe' : 'badge-red'}`}
                  >
                    {verifyState}
                  </span>
                )}
              </label>
              <textarea
                className="textarea mono"
                value={asymOut}
                onChange={(e) => setAsymOut(e.target.value)}
              />
            </div>
          </div>
        </div>
      )}

      {tab === 'jwt' && (
        <div className="card stack">
          <div className="studio-grid-even">
            <div className="stack">
              <div className="field">
                <label className="field-label">JWT Payload (JSON)</label>
                <textarea
                  className="textarea mono"
                  style={{ minHeight: 130 }}
                  value={jwtPayload}
                  onChange={(e) => setJwtPayload(e.target.value)}
                />
              </div>
              <div className="row">
                <select
                  className="select"
                  style={{ width: 110 }}
                  value={jwtAlg}
                  onChange={(e) => setJwtAlg(e.target.value as typeof jwtAlg)}
                >
                  <option value="HS256">HS256</option>
                  <option value="HS384">HS384</option>
                  <option value="HS512">HS512</option>
                </select>
                <input
                  className="input mono"
                  style={{ flex: 1 }}
                  value={jwtSecret}
                  onChange={(e) => setJwtSecret(e.target.value)}
                  placeholder="HMAC Secret"
                />
                <button
                  className="btn btn-primary"
                  onClick={async () => {
                    try {
                      const tok = await signJwtHs(
                        { alg: jwtAlg },
                        JSON.parse(jwtPayload),
                        jwtSecret,
                        jwtAlg,
                      );
                      setJwtToken(tok);
                      const d = decodeJwt(tok);
                      setJwtDecodedText(
                        JSON.stringify({ header: d.header, payload: d.payload }, null, 2),
                      );
                      setJwtStatus(`已本地签发 (${d.expText})`);
                    } catch (e) {
                      notify((e as Error).message, 'error');
                    }
                  }}
                >
                  签发 JWT
                </button>
              </div>
            </div>

            <div className="stack">
              <div className="field">
                <label className="field-label">JWT Token</label>
                <textarea
                  className="textarea mono"
                  style={{ minHeight: 130 }}
                  value={jwtToken}
                  onChange={(e) => setJwtToken(e.target.value)}
                  placeholder="粘贴 JWT 或点击左侧「签发 JWT」"
                />
              </div>
              <div className="row">
                <button
                  className="btn"
                  onClick={() => {
                    try {
                      const d = decodeJwt(jwtToken);
                      setJwtDecodedText(
                        JSON.stringify({ header: d.header, payload: d.payload }, null, 2),
                      );
                      setJwtStatus(d.expText);
                    } catch (e) {
                      notify((e as Error).message, 'error');
                    }
                  }}
                >
                  仅解码查看
                </button>
                <button
                  className="btn btn-safe"
                  onClick={async () => {
                    try {
                      const ok = await verifyJwtHs(jwtToken, jwtSecret);
                      setJwtStatus(ok ? 'HMAC 签名验证通过 ✓' : 'HMAC 签名不匹配 ✗');
                    } catch (e) {
                      notify((e as Error).message, 'error');
                    }
                  }}
                >
                  本地验签
                </button>
                {jwtStatus && (
                  <span
                    className={`badge ${
                      jwtStatus.includes('不匹配') || jwtStatus.includes('过期')
                        ? 'badge-red'
                        : 'badge-safe'
                    }`}
                  >
                    {jwtStatus}
                  </span>
                )}
              </div>
            </div>
          </div>

          {jwtDecodedText && (
            <textarea
              className="textarea mono"
              style={{ minHeight: 150 }}
              readOnly
              value={jwtDecodedText}
            />
          )}
        </div>
      )}

      {tab === 'codec' && (
        <div className="stack">
          <div className="card stack">
            <div className="card-title">常用离线编解码与转义</div>
            <div className="studio-grid-even">
              <div className="field">
                <label className="field-label">输入</label>
                <textarea
                  className="textarea mono"
                  style={{ minHeight: 130 }}
                  value={codecIn}
                  onChange={(e) => setCodecIn(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label">
                  <span>输出</span>
                  {codecOut && (
                    <button className="btn btn-sm" onClick={() => copy(codecOut)}>
                      <Copy size={12} /> 复制
                    </button>
                  )}
                </label>
                <textarea
                  className="textarea mono"
                  style={{ minHeight: 130 }}
                  readOnly
                  value={codecOut}
                />
              </div>
            </div>
            <div className="row">
              <button
                className="btn btn-sm"
                onClick={() => setCodecOut(bytesToBase64(utf8ToBytes(codecIn)))}
              >
                Base64 编码
              </button>
              <button
                className="btn btn-sm"
                onClick={() => {
                  try {
                    setCodecOut(bytesToUtf8(base64ToBytes(codecIn)));
                  } catch (e) {
                    notify((e as Error).message, 'error');
                  }
                }}
              >
                Base64 解码
              </button>
              <button
                className="btn btn-sm"
                onClick={() => setCodecOut(bytesToBase64Url(utf8ToBytes(codecIn)))}
              >
                Base64URL
              </button>
              <button
                className="btn btn-sm"
                onClick={() => setCodecOut(encodeURIComponent(codecIn))}
              >
                URL 编码
              </button>
              <button
                className="btn btn-sm"
                onClick={() => {
                  try {
                    setCodecOut(decodeURIComponent(codecIn));
                  } catch (e) {
                    notify((e as Error).message, 'error');
                  }
                }}
              >
                URL 解码
              </button>
              <button
                className="btn btn-sm"
                onClick={() => setCodecOut(bytesToHex(utf8ToBytes(codecIn)))}
              >
                UTF-8 → Hex
              </button>
              <button
                className="btn btn-sm"
                onClick={() => {
                  try {
                    setCodecOut(bytesToUtf8(hexToBytes(codecIn)));
                  } catch (e) {
                    notify((e as Error).message, 'error');
                  }
                }}
              >
                Hex → UTF-8
              </button>
              <button className="btn btn-sm" onClick={() => setCodecOut(escapeUnicode(codecIn))}>
                Unicode 转义
              </button>
              <button className="btn btn-sm" onClick={() => setCodecOut(unescapeUnicode(codecIn))}>
                Unicode 反转义
              </button>
              <button className="btn btn-sm" onClick={() => setCodecOut(escapeHtml(codecIn))}>
                HTML 转义
              </button>
              <button className="btn btn-sm" onClick={() => setCodecOut(unescapeHtml(codecIn))}>
                HTML 反转义
              </button>
            </div>
          </div>

          <div className="card stack">
            <div className="card-title">Unix 时间戳互转</div>
            <div className="row">
              <input
                className="input mono"
                style={{ width: 220 }}
                value={tsInput}
                onChange={(e) => setTsInput(e.target.value)}
              />
              <button
                className="btn btn-primary"
                onClick={() => {
                  const n = Number(tsInput.trim());
                  if (!Number.isFinite(n)) {
                    notify('请输入有效时间戳数字', 'error');
                    return;
                  }
                  const ms = String(Math.abs(Math.trunc(n))).length >= 13 ? n : n * 1000;
                  const d = new Date(ms);
                  setTsOutput(
                    `本地时间: ${d.toLocaleString('zh-CN', { hour12: false })}\nISO 8601: ${d.toISOString()}\n毫秒戳: ${d.getTime()}`,
                  );
                }}
              >
                转换为可读时间
              </button>
              <button
                className="btn"
                onClick={() => setTsInput(String(Math.floor(Date.now() / 1000)))}
              >
                填入当前秒戳
              </button>
            </div>
            {tsOutput && (
              <textarea
                className="textarea mono"
                style={{ minHeight: 82 }}
                readOnly
                value={tsOutput}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
