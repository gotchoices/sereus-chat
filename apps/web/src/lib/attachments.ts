/**
 * Attachments as the web app handles them (mobile stories 20, 21; web story 04): a picked, dropped or
 * pasted file becomes a staged attachment, sent as the phone sends one (docs/blobs.md).
 */
import type { Attachment } from '@chat/core';
import { pickedUri } from './host/files';

export type Staged = { id: string; file: File; uri: string; type: Attachment['type']; preview: string | null };

/** What kind of attachment a file is, as the phone decides it. */
const kindOf = (file: File): Attachment['type'] =>
  file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : 'file';

export function stage(file: File): Staged {
  const type = kindOf(file);
  return { id: crypto.randomUUID(), file, uri: pickedUri(file), type, preview: type === 'image' ? URL.createObjectURL(file) : null };
}

/** The attachments a message carries, from what was staged. */
export const toAttachments = (staged: Staged[]): Attachment[] => staged.map(s => ({
  id: s.id, type: s.type, uri: s.uri, name: s.file.name || undefined, mimeType: s.file.type || undefined,
  byteSize: s.file.size, locality: 'local',
}));

/** A rough size: KB under a megabyte, else MB (as the phone shows it). */
export const sizeText = (bytes: number) =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
