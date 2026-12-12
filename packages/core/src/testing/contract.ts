/**
 * The `ChatModel` contract: one suite, run against every implementation — the mock now,
 * the Sereus model (two nodes, loopback and relay-only) from Phase 5. It checks what any
 * implementation must do, so fixtures that show something the Sereus model can never
 * produce fail it (docs/app-family.md, "Testing").
 *
 * `setup` returns a model with at least one strand on it, and tears down after.
 */
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { parseInviteToken } from '../protocol/index.js';
import type { ChatModel, Result } from '../model/index.js';
import { isSettled } from '../model/index.js';

export interface ContractTarget {
  model: ChatModel;
  teardown?: () => Promise<void>;
}

function value<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.kind}: ${result.error.message}`);
  return result.value;
}

export function describeChatModelContract(name: string, setup: () => Promise<ContractTarget>): void {
  describe(`ChatModel contract: ${name}`, () => {
    let target: ContractTarget;
    let model: ChatModel;
    let strandId: string;

    beforeAll(async () => {
      target = await setup();
      model = target.model;
      const strands = value(await model.strands.list());
      expect(strands.length).toBeGreaterThan(0);
      strandId = strands[0].id;
    });
    afterAll(async () => { await target?.teardown?.(); });

    it('lists strands with unique ids and plausible summaries', async () => {
      const strands = value(await model.strands.list());
      expect(new Set(strands.map(s => s.id)).size).toBe(strands.length);
      for (const s of strands) {
        expect(s.memberCount).toBeGreaterThanOrEqual(1);
        expect(s.unreadCount).toBeGreaterThanOrEqual(0);
        expect(['none', 'soft', 'hard']).toContain(s.muted);
      }
    });

    it('keeps device-local strand settings', async () => {
      const settings = value(await model.strands.settings(strandId));
      expect(['none', 'soft', 'hard']).toContain(settings.muted);
      expect(typeof settings.archived).toBe('boolean');
    });

    it("derives a strand's settled state from recorded state only", async () => {
      const state = value(await model.strands.state(strandId));
      expect(state.settled).toBe(isSettled(state));
    });

    it('lists exactly one member who is this device', async () => {
      const members = value(await model.members.list(strandId));
      expect(members.filter(m => m.isMe)).toHaveLength(1);
    });

    it('gives a member a private name of the user\'s own, offers it again, and removes it', async () => {
      const members = value(await model.members.list(strandId));
      const other = members.find(m => !m.isMe) ?? members[0];
      let signalled = 0;
      const unsubscribe = model.changes.strand(strandId, () => { signalled++; });
      value(await model.members.setNickname(strandId, other.id, '  the roofer '));
      const named = value(await model.members.list(strandId)).find(m => m.id === other.id)!;
      expect(named.name).toBe('the roofer');
      expect(named.nickname).toBe('the roofer');
      expect(named.ownName).toBe(other.ownName);
      expect(value(await model.members.nicknames())).toContain('the roofer');
      expect(signalled).toBeGreaterThan(0);
      value(await model.members.setNickname(strandId, other.id, 'Dad'));
      expect(value(await model.members.list(strandId)).find(m => m.id === other.id)!.name).toBe('Dad');
      value(await model.members.setNickname(strandId, other.id, null));
      const cleared = value(await model.members.list(strandId)).find(m => m.id === other.id)!;
      expect(cleared.name).toBe(other.ownName);
      expect(cleared.nickname ?? null).toBeNull();
      expect(value(await model.members.nicknames())).not.toContain('Dad');
      unsubscribe();
    });

    it('renames a private name everywhere it was given, or only for one member', async () => {
      const members = value(await model.members.list(strandId));
      const other = members.find(m => !m.isMe) ?? members[0];
      value(await model.members.setNickname(strandId, other.id, 'Roofer'));
      expect(value(await model.members.nicknameUses('Roofer'))).toBeGreaterThanOrEqual(1);
      value(await model.members.setNickname(strandId, other.id, 'Roofer Joe', { everywhere: true }));
      expect(value(await model.members.nicknameUses('Roofer'))).toBe(0);
      expect(value(await model.members.list(strandId)).find(m => m.id === other.id)!.name).toBe('Roofer Joe');
      value(await model.members.setNickname(strandId, other.id, null, { everywhere: true }));
      expect(value(await model.members.nicknameUses('Roofer Joe'))).toBe(0);
    });

    it('keeps a private note on a strand, shows it in the list, and removes it', async () => {
      value(await model.strands.setNote(strandId, '  for Bob, about the lease '));
      expect(value(await model.strands.note(strandId))).toBe('for Bob, about the lease');
      expect(value(await model.strands.list()).find(s => s.id === strandId)?.note).toBe('for Bob, about the lease');
      value(await model.strands.setNote(strandId, null));
      expect(value(await model.strands.note(strandId))).toBeNull();
    });

    it('returns a sent message, newest last, and signals the strand', async () => {
      let signalled = 0;
      const unsubscribe = model.changes.strand(strandId, () => { signalled++; });
      const content = `contract ${Date.now()}`;
      const sent = value(await model.messages.send(strandId, { content }));
      expect(sent.content).toBe(content);
      expect(sent.replyToId).toBeNull();
      const messages = value(await model.messages.list(strandId));
      expect(messages[messages.length - 1].id).toBe(sent.id);
      expect(signalled).toBeGreaterThan(0);
      unsubscribe();
    });

    it('keeps a draft and a read position per strand; a read position only moves forward', async () => {
      value(await model.messages.saveDraft(strandId, 'half a thought'));
      expect(value(await model.messages.draft(strandId))).toBe('half a thought');
      value(await model.messages.saveDraft(strandId, ''));
      expect(value(await model.messages.draft(strandId))).toBe('');
      value(await model.messages.markRead(strandId, '2026-01-02T03:04:05.006Z'));
      expect(value(await model.messages.readPosition(strandId))).toBe('2026-01-02T03:04:05.006Z');
      value(await model.messages.markRead(strandId, '2026-01-01T00:00:00.000Z'));
      expect(value(await model.messages.readPosition(strandId)), 'not back').toBe('2026-01-02T03:04:05.006Z');
    });

    it('makes an invitation whose link carries its token', async () => {
      const invitation = value(await model.invitations.create({ strandId, grantsInviteRight: false }));
      expect(parseInviteToken(invitation.url)).toBe(invitation.token);
      expect(invitation.spent).toBe(false);
    });

    it('merges prefs and keeps the profile', async () => {
      const before = value(await model.prefs.get());
      const after = value(await model.prefs.set({ notifyDefault: 'mentions' }));
      expect(after).toEqual({ ...before, notifyDefault: 'mentions' });
      const profile = { ...value(await model.profile.get()), name: 'Contract Name' };
      value(await model.profile.save(profile));
      expect(value(await model.profile.get()).name).toBe('Contract Name');
    });

    it("keeps the user's folders in a strand's drive, and only theirs to rename and remove", async () => {
      const made = value(await model.drive.addFolder(strandId, null, 'Contract folder', { addPolicy: 'creator' }));
      expect(made).toMatchObject({ name: 'Contract folder', mine: true, canAdd: true, addPolicy: 'creator' });
      const inner = value(await model.drive.addFolder(strandId, made.id, 'Inner'));
      const listing = value(await model.drive.list(strandId, inner.id));
      expect(listing.folder?.id).toBe(inner.id);
      expect(listing.path.map(f => f.id)).toEqual([made.id]);
      value(await model.drive.rename(strandId, 'folder', made.id, 'Renamed'));
      expect(value(await model.drive.list(strandId)).folders.some(f => f.id === made.id && f.name === 'Renamed')).toBe(true);
      const cycle = await model.drive.move(strandId, 'folder', made.id, inner.id);
      expect(cycle.ok ? 'ok' : cycle.error.kind).toBe('invalid-input');
      value(await model.drive.remove(strandId, 'folder', made.id));
      const gone = await model.drive.list(strandId, made.id);
      expect(gone.ok ? 'ok' : gone.error.kind).toBe('not-found');
    });

    it('searches in batches that end with every strand searched', async () => {
      let last: { strandsSearched: number; strandsTotal: number } | null = null;
      for await (const batch of model.search.run('a')) {
        const b = value(batch);
        if (last) expect(b.strandsSearched).toBeGreaterThan(last.strandsSearched);
        last = b;
      }
      if (last) expect(last.strandsSearched).toBe(last.strandsTotal);
    });
  });
}
