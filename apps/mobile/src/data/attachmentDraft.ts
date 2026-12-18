export type ProvisionalAttachment = {
  id: string;
  type: 'image' | 'video' | 'file' | 'voice' | 'location';
  uri?: string;
  mimeType?: string;
  name?: string;
  size?: number;
  /** A video's or a recording's length, shown in its bubble before it is opened (story 21). */
  durationMs?: number;
  thumbnailUri?: string;
  location?: { lat: number; lon: number; label?: string };
};

let pending: ProvisionalAttachment | null = null;

export function setPendingAttachment(att: ProvisionalAttachment | null) {
  pending = att;
}

export function consumePendingAttachment(): ProvisionalAttachment | null {
  const p = pending;
  pending = null;
  return p;
}


