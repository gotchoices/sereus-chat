/**
 * Chat's notice (story 44): what a machine of the person's sends their notification service
 * when something arrives while they are away. Content-free by design: the app's name, a fixed
 * line and a link; never who wrote, what, or which strand. The link opens the app (App Links /
 * universal links on `sereus.org/chat/open`), or, without it, the page `site/chat/open/`.
 */
export const OPEN_URL = 'https://sereus.org/chat/open';

export const CHAT_NOTICE = {
  title: 'Sereus Chat',
  text: 'New messages in Sereus Chat',
  link: OPEN_URL,
} as const;

/** Whether `url` is the notice's link (any query or fragment), which opens the app to its inbox. */
export function isOpenLink(url: string): boolean {
  return /^https:\/\/(www\.)?sereus\.org\/chat\/open\/?([?#].*)?$/.test(url.trim());
}
