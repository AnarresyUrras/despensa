import { test } from 'vitest';
import assert from 'node:assert/strict';
import { prepareRecipeAttachmentCommand } from '../../src/features/household/recipeAttachmentCommand.js';
import { buildVersionedInventoryCommand } from '../../src/features/household/versionedInventoryCommands.js';
import { createInventoryOutboxDraft, createOutboxScope, outboxScopeKey } from '../../src/services/outbox/operationContract.js';
import { attachFilesToDraft, validateBinaryDraft } from '../../src/services/outbox/durableAttachments.js';
import { submitOutboxOperation } from '../../src/services/outbox/operationExecutor.js';
const scope = createOutboxScope('https://fictional.example','00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002');
const id = '00000000-0000-4000-8000-000000000003';
const recipe = { id: 'r', name: 'Soup', photoPath: 'old-photo', pdfPath: 'old-pdf', ingredients: [] };
const snapshot = { domainVersion: 2, rows: [{ id: 'r', kind: 'recipe', data: recipe }] };
const command = { type: 'master', payload: { kind: 'recipe', id: 'r', changes: {} } };
const photo = () => new Blob(['fictional'], {type: 'image/png'});
const prepare = (fileEdits, isCurrent = () => true) => prepareRecipeAttachmentCommand({ command: {...command, fileEdits}, householdId: scope.householdId, isCurrent });
const build = value => buildVersionedInventoryCommand(scope.householdId, snapshot, value, id);
const draft = operation => createInventoryOutboxDraft(scope, operation, 1);
const receipt = { action: 'save_domain_master_data', domainVersion: 2, replayed: false, records: [{ id: 'r', kind: 'recipe' }] };
test('prepares replacement without changing the existing PDF or source record', async () => {
  const result = await prepare({ photo: photo() });
  assert.match(result.command.payload.changes.photoPath, new RegExp('^'+scope.householdId+'/recipes/.*\\.png$'));
  assert.equal(Object.hasOwn(result.command.payload.changes,'pdfPath'), false);
  assert.equal(result.attachments.length,1);
  assert.equal(recipe.photoPath,'old-photo');
  const record = attachFilesToDraft(draft(build(result.command)), result.attachments);
  assert.equal(record.payload.attachments[0].path,result.command.payload.changes.photoPath);
  assert.equal((await validateBinaryDraft(record, core => core)).attachmentBlobs.length,1);
});
test('removing a PDF only changes its reference and never uploads or deletes bytes', async () => {
  const result = await prepare({ removePdf: true });
  assert.deepEqual(result.command.payload.changes,{pdfPath:''});
  assert.deepEqual(result.attachments,[]);
  assert.equal(build(result.command).request.p_payload.expected.pdfPath,'old-pdf');
});
test('rejects invalid file types, contradictory requests and inactive sessions', async () => {
  await assert.rejects(prepare({photo:new Blob(['x'],{type:'text/plain'})}));
  await assert.rejects(prepare({photo:photo(),removePhoto:true}));
  await assert.rejects(prepare({photo:photo()},()=>false));
});
test('rejects paths from other households and unexpected extensions', () => {
  for(const photoPath of ['foreign/recipes/x.png',scope.householdId+'/recipes/x.pdf']) {
    assert.throws(()=>build({...command,payload:{...command.payload,changes:{photoPath}}}));
  }
});
test('uploads before RPC and refuses to send new references without durable bytes', async () => {
  const result = await prepare({photo:photo()});
  const core = draft(build(result.command));
  const calls=[];
  const client={storage:{from:()=>({upload:async()=>{calls.push('upload');return {error:null};}})},rpc:async()=>{calls.push('rpc');return {data:receipt};}};
  const context={scope,client,isCurrent:()=>true,domainV2Ready:true};
  const processing = value => ({...value,scopeKey:outboxScopeKey(scope),status:'processing'});
  await assert.rejects(submitOutboxOperation(context,processing(core)));
  assert.deepEqual(calls,[]);
  await submitOutboxOperation(context,processing(attachFilesToDraft(core,result.attachments)));
  assert.deepEqual(calls,['upload','rpc']);
});
test('failed upload leaves recipe unchanged and does not send RPC', async () => {
  const result = await prepare({photo:photo()});
  const core=attachFilesToDraft(draft(build(result.command)),result.attachments);
  let sent=false;
  const client={storage:{from:()=>({upload:async()=>({error:new Error('failed')}),download:async()=>({error:new Error('missing')})})},rpc:async()=>{sent=true;}};
  await assert.rejects(submitOutboxOperation({scope,client,isCurrent:()=>true,domainV2Ready:true},{...core,scopeKey:outboxScopeKey(scope),status:'processing'}));
  assert.equal(sent,false);
});
