import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadVocab } from '../src/engine/parakeet-onnx.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-vocab-'));
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('loadVocab', () => {
  it('picks <blk> as the blank even when <pad> comes first (Parakeet v3)', () => {
    fs.writeFileSync(path.join(dir, 'vocab.txt'), '<unk> 0\n<pad> 1\n▁the 2\n<blk> 3\n');
    expect(loadVocab(dir, ['vocab.txt']).blankId).toBe(3);
  });
});
