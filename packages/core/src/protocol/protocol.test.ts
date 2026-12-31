import { describe, expect, it } from 'vitest';
import {
  buildInviteUrl,
  buildMachineCodeUrl,
  CHAT_SAPP_ID,
  CHAT_SCHEMA_DDL,
  extractInnerDDL,
  getChatSAppConfig,
  isMachineCodeFragment,
  machineCodeFrom,
  parseInviteToken,
} from './index.js';

describe('invite links', () => {
  it('builds the fragment form and parses it back', () => {
    const url = buildInviteUrl('abc_DEF-123');
    expect(url).toBe('https://sereus.org/chat/invite/#abc_DEF-123');
    expect(parseInviteToken(url)).toBe('abc_DEF-123');
  });

  it('accepts every form that has been handed out', () => {
    for (const form of [
      'https://sereus.org/chat/invite/#tok',
      'https://sereus.org/chat/invite/tok',
      'https://sereus.org/chat/invite/?t=tok',
      'sereus://invite/tok',
      'chat://invite/tok',
      '  sereus://invite/tok?x=1  ',
    ]) {
      expect(parseInviteToken(form)).toBe('tok');
    }
  });

  it('refuses what is not a chat invitation', () => {
    expect(parseInviteToken('https://example.com/chat/invite/#tok')).toBeNull();
    expect(parseInviteToken('sereus://relay/tok')).toBeNull();
    expect(parseInviteToken('https://sereus.org/chat/invite/')).toBeNull();
  });
});

describe('the chat sApp', () => {
  it('carries the schema from the domain contract, unwrapped', () => {
    const config = getChatSAppConfig();
    expect(config.id).toBe(CHAT_SAPP_ID);
    expect(config.schema).toBe(CHAT_SCHEMA_DDL);
    for (const table of ['Member', 'Message', 'Reaction', 'Attachment']) {
      expect(CHAT_SCHEMA_DDL).toMatch(new RegExp(`table ${table} \\(`));
    }
    expect(CHAT_SCHEMA_DDL).not.toMatch(/^\s*--/m);
  });

  it('strips a declare-schema wrapper', () => {
    expect(extractInnerDDL('-- c\ndeclare schema App {\n  table T (Id text primary key);\n}\n'))
      .toBe('table T (Id text primary key);');
  });
});

describe('machine code links', () => {
  const code = 'sereus-owner-grant:1.AbC_d-9';
  it('carry the code after the # of the web app', () => {
    const url = buildMachineCodeUrl(code);
    expect(url.startsWith('https://sereus.org/chat/web/#add=')).toBe(true);
    expect(machineCodeFrom(url)).toBe(code);
  });
  it('are read from any web app address, a bare fragment, or the code itself', () => {
    expect(machineCodeFrom(`https://chat.example.com/app/#add=${encodeURIComponent(code)}`)).toBe(code);
    expect(machineCodeFrom(`add=${encodeURIComponent(code)}`)).toBe(code);
    expect(machineCodeFrom(`  ${code}\n`)).toBe(code);
    expect(machineCodeFrom('   ')).toBeNull();
    expect(isMachineCodeFragment(`add=${code}`)).toBe(true);
    expect(isMachineCodeFragment('abcdef')).toBe(false);
  });
});
