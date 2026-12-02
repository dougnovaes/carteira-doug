/* Carteira do Doug — criptografia dos arquivos publicados.
   Os dados da carteira e as cotações ficam no repositório público só em forma cifrada:
   AES-256-GCM com chave derivada da senha por PBKDF2-SHA-256 (310 mil iterações) e sal aleatório.
   O conteúdo é compactado (gzip) antes de cifrar. Sem a senha, o arquivo não revela nada além do tamanho.
   Funciona no navegador e no Node 20 (a mesma Web Crypto API nos dois). */
(function (root) {
  'use strict';
  const C = {};
  const subtle = () => (globalThis.crypto && globalThis.crypto.subtle) || null;
  const ITER = 310000;

  const toB64 = (u8) => {
    if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
    let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const fromB64 = (b64) => {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    const s = atob(b64); const u8 = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return u8;
  };
  C.toB64 = toB64; C.fromB64 = fromB64;

  async function pipe(u8, stream) {
    const out = new Blob([u8]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(out).arrayBuffer());
  }
  C.gzip = (u8) => pipe(u8, new CompressionStream('gzip'));
  C.gunzip = (u8) => pipe(u8, new DecompressionStream('gzip'));

  // chave AES a partir da senha e do sal
  C.chave = async function (senha, sal, iter = ITER) {
    const base = await subtle().importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: iter }, base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  };

  // objeto → texto JSON cifrado { v, kdf, iter, sal, iv, dados }
  C.cifrar = async function (obj, senha) {
    const sal = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const k = await C.chave(senha, sal);
    const z = await C.gzip(new TextEncoder().encode(JSON.stringify(obj)));
    const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, k, z));
    return JSON.stringify({ v: 1, alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA-256', iter: ITER, sal: toB64(sal), iv: toB64(iv), dados: toB64(ct) });
  };

  // texto cifrado → objeto; aceita a senha ou uma chave já derivada ({ chave, sal } guardados no aparelho)
  C.decifrar = async function (texto, senhaOuChave) {
    const e = typeof texto === 'string' ? JSON.parse(texto) : texto;
    const sal = fromB64(e.sal), iv = fromB64(e.iv);
    const k = typeof senhaOuChave === 'string' ? await C.chave(senhaOuChave, sal, e.iter) : senhaOuChave;
    let z;
    try { z = new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv }, k, fromB64(e.dados))); }
    catch (err) { throw new Error('senha incorreta'); }
    return JSON.parse(new TextDecoder().decode(await C.gunzip(z)));
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = C;
  else root.Cripto = C;
})(typeof window !== 'undefined' ? window : globalThis);
