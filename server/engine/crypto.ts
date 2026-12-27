import crypto from 'node:crypto';

export const ROCKYOU_MINI: string[] = [
  '123456',
  'password',
  'admin',
  'letmein',
  'qwerty',
  'welcome',
  'monkey',
  'dragon',
  'master',
  'shadow',
  'northstar',
  'cyber2026',
  'winter2026',
  'sunshine',
  'princess',
  'football',
  'superman',
  'starwars',
  'trustno1',
  'baseball',
  'secret',
  'hunter2',
  'changeme',
  'p@ssw0rd',
  'security',
  'forge123',
  'rootme',
  'sysadmin',
  'operator',
  'network',
  'beacon',
  'coffee',
  'orange',
  'purple',
  'silver',
  'matrix',
  'cipher',
  'enigma',
  'phoenix',
  'falcon',
  'cobalt',
  'vertex',
  'horizon',
  'aurora',
  'summit',
  'bridge',
  'harbor',
  'delta',
  'sigma',
  'omega',
  'wifi2026',
  'northstar2026',
  'northstar!',
  'labaccess',
  'devops99',
  'backup01',
  'portal',
  'summer25',
  'autumn26',
  'spring26',
];

export const ROCKYOU_EXTENDED: string[] = [
  ...ROCKYOU_MINI,
  'bluebird',
  'redteam',
  'blueteam',
  'packet',
  'firewall',
  'sandbox',
  'gateway',
  'router',
  'switch',
  'kernel',
  'daemon',
  'socket',
  'subnet',
  'breach',
  'signal',
  'vector',
  'zero2root',
  'northstar-wifi',
  'guestaccess',
  'corpnet2026',
];

export function computeMd5(input: string): string {
  return crypto.createHash('md5').update(input, 'utf8').digest('hex');
}

export function computeSha256(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function encodeBase64(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64');
}

export function decodeBase64(input: string): string {
  return Buffer.from(input.trim(), 'base64').toString('utf8');
}

export function encodeHex(input: string): string {
  return Buffer.from(input, 'utf8').toString('hex');
}

export function decodeHex(input: string): string {
  const clean = input.replace(/\s+/g, '');
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('Invalid hex string (must contain even number of 0-9, a-f characters).');
  }
  return Buffer.from(clean, 'hex').toString('utf8');
}

export function caesarTransform(input: string, shift: number): string {
  const s = ((shift % 26) + 26) % 26;
  return input.replace(/[a-zA-Z]/g, (ch) => {
    const base = ch >= 'a' && ch <= 'z' ? 97 : 65;
    return String.fromCharCode(((ch.charCodeAt(0) - base + s) % 26) + base);
  });
}

export function xorHex(text: string, key: string): string {
  if (!key) throw new Error('XOR key is required.');
  const bytes = Buffer.from(text, 'utf8');
  const kBytes = Buffer.from(key, 'utf8');
  const out = Buffer.alloc(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[i] = bytes[i] ^ kBytes[i % kBytes.length];
  }
  return out.toString('hex');
}

export function xorDecodeHex(hexInput: string, key: string): string {
  if (!key) throw new Error('XOR key is required.');
  const clean = hexInput.replace(/\s+/g, '');
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('Invalid hex ciphertext.');
  }
  const bytes = Buffer.from(clean, 'hex');
  const kBytes = Buffer.from(key, 'utf8');
  const out = Buffer.alloc(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    out[i] = bytes[i] ^ kBytes[i % kBytes.length];
  }
  return out.toString('utf8');
}

export function buildEcbVsCbcDemo(plaintext: string): {
  blocks: string[];
  ecbCipherBlocks: string[];
  cbcCipherBlocks: string[];
  repeatedInEcb: boolean;
} {
  const clean = plaintext || 'ADMIN_ACCESS_OK!ADMIN_ACCESS_OK!ROLE=STANDARD___';
  const padded = clean.padEnd(Math.ceil(clean.length / 16) * 16, '_');
  const blocks: string[] = [];
  for (let i = 0; i < padded.length; i += 16) {
    blocks.push(padded.slice(i, i + 16));
  }
  const key = crypto.createHash('sha256').update('cyberforge-demo-key').digest();
  const iv = Buffer.from('0123456789abcdef', 'utf8');

  const ecbCipherBlocks = blocks.map((b) => {
    const cipher = crypto.createCipheriv('aes-256-ecb', key, null);
    cipher.setAutoPadding(false);
    return Buffer.concat([cipher.update(Buffer.from(b, 'utf8')), cipher.final()]).toString('hex').slice(0, 16);
  });

  const cbcCipherBlocks: string[] = [];
  let prev = iv;
  for (const b of blocks) {
    const xored = Buffer.alloc(16);
    const bBuf = Buffer.from(b, 'utf8');
    for (let i = 0; i < 16; i++) xored[i] = bBuf[i] ^ prev[i];
    const cipher = crypto.createCipheriv('aes-256-ecb', key, null);
    cipher.setAutoPadding(false);
    const enc = Buffer.concat([cipher.update(xored), cipher.final()]);
    cbcCipherBlocks.push(enc.toString('hex').slice(0, 16));
    prev = enc.subarray(0, 16);
  }

  const repeatedInEcb = new Set(ecbCipherBlocks).size < ecbCipherBlocks.length;
  return { blocks, ecbCipherBlocks, cbcCipherBlocks, repeatedInEcb };
}

export function applyRuleMutations(word: string): string[] {
  const cap = word.charAt(0).toUpperCase() + word.slice(1);
  return [
    word,
    cap,
    `${word}!`,
    `${cap}!`,
    `${word}123`,
    `${word}2026`,
    `${cap}2026`,
    `${word}@1`,
    word.replace(/a/g, '@').replace(/e/g, '3').replace(/o/g, '0'),
    `${cap}1!`,
  ];
}

export interface CrackResult {
  found: boolean;
  plaintext?: string;
  algorithm: 'md5' | 'sha256';
  candidatesTested: number;
  elapsedMs: number;
  wordlistSize: number;
  usedRule: boolean;
}

export function crackHash(
  targetHash: string,
  algorithm: 'md5' | 'sha256',
  options: { useRules: boolean; cpuLevel: number; ramLevel: number }
): CrackResult {
  const normalized = targetHash.trim().toLowerCase();
  const wordlist = options.ramLevel >= 2 ? ROCKYOU_EXTENDED : ROCKYOU_MINI;
  const hasher = algorithm === 'md5' ? computeMd5 : computeSha256;
  let tested = 0;
  let foundWord: string | undefined;

  for (const word of wordlist) {
    const candidates = options.useRules ? applyRuleMutations(word) : [word];
    for (const candidate of candidates) {
      tested++;
      if (hasher(candidate) === normalized) {
        foundWord = candidate;
        break;
      }
    }
    if (foundWord) break;
  }

  // Simulated wall time scales down smoothly with CPU level (1-5)
  const baseMs = Math.max(40, Math.round((tested * 18) / Math.max(1, options.cpuLevel)));
  return {
    found: Boolean(foundWord),
    plaintext: foundWord,
    algorithm,
    candidatesTested: tested,
    elapsedMs: baseMs,
    wordlistSize: wordlist.length,
    usedRule: options.useRules,
  };
}
