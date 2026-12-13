import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { feeRowHash } from './reprints.ts';

test('CLI persists thin reconciliation receipts without fabricating document reports', () => {
  const dir = mkdtempSync(join(tmpdir(), 'knox-cli-')), path = join(dir, 'fees.json');
  const preload = join(dir, 'no-network.mjs'), texts = join(dir, 'texts.json');
  const source = { institutionId: 1, text: 'Services subject to approval\nWire Transfer $25.00', pageStarts: null };
  writeFileSync(texts, JSON.stringify({ 7: source, 90: source }));
  // Replace the entire fetch transport before importing the real CLI: this test cannot send.
  writeFileSync(preload, `let firstReads = 0; globalThis.fetch = async (_, init) => {
    const request = JSON.parse(init.body), completion = request.messages[0].content.includes('<known>');
    const text = JSON.stringify(completion ? {action:'add',fees:[],reviews:[]} : {action:'submit',fees:[{
      family:'wire',feeName:'Wire Transfer',quote:'Wire Transfer $25.00',priceKind:'flat',amountUsd:25,unit:'per_item',audience:'consumer',conditions: ++firstReads === 1 ? 'Services subject to approval' : null
    }]});
    return new Response(JSON.stringify({content:[{type:'text',text}],usage:{input_tokens:1,output_tokens:1}}), {status:200});
  };`);
  execFileSync(process.execPath, ['--import', preload, fileURLToPath(new URL('./cli.ts', import.meta.url)),
    '--texts', texts, '--out', path, '--ledger', join(dir, 'ledger.jsonl'), '--model', 'm',
    '--input-price', '1', '--output-price', '1', '--budget-usd', '1'],
  { env: { ANTHROPIC_API_KEY: 'test-only' }, stdio: 'pipe' });
  const report = JSON.parse(readFileSync(`${path}.report.json`, 'utf8'));
  assert.deepEqual(report.documents.map((d: any) => d.textId).sort((a: number, b: number) => a - b), [7, 90]);
  const records = JSON.parse(readFileSync(`${path}.records.json`, 'utf8')); assert.equal(records.length, 1);
  assert.equal(report.reconciliation[0].duplicates.length, 1);
  assert.ok(report.reconciliation.every((r: any) => !('records' in r)));
  assert.deepEqual(Object.keys(report.reconciliation[0].duplicates[0].dropped).sort(), ['rowSha256', 'sourceDocumentId']);
  assert.equal(report.reconciliation[0].duplicates[0].kept.rowSha256, feeRowHash({ record: records[0].record, family: records[0].family }));
});
