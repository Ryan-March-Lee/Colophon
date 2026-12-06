import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createModal} from '../web/ui/modal.mjs';

function harness() {
  const root = {addEventListener() {}, querySelector:() => null, classList:{add() {}, remove() {}}, replaceChildren() {}};
  const workspace = [{}, {}, {}];
  const reader = {hidden:true, inert:false};
  const notice = {inert:false};
  const modal = createModal(root, {workspace, reader, notice});
  return {modal, workspace, reader, notice};
}

test('workspace handoff lock survives underlay synchronization and is released explicitly', () => {
  const {modal, workspace, reader, notice} = harness();
  modal.lockWorkspace(true);
  modal.syncUnderlay();
  assert.ok(workspace.every(element => element.inert));
  assert.equal(reader.inert, true);
  assert.equal(notice.inert, true);
  modal.lockWorkspace(false);
  assert.ok(workspace.every(element => !element.inert));
  assert.equal(reader.inert, false);
  assert.equal(notice.inert, false);
});

test('releasing the handoff lock restores modal underlay rules', () => {
  const {modal, workspace} = harness();
  const panel = {};
  modal.open(panel);
  modal.lockWorkspace(true);
  modal.lockWorkspace(false);
  assert.ok(workspace.every(element => element.inert));
  modal.close(panel);
  assert.ok(workspace.every(element => !element.inert));
});
