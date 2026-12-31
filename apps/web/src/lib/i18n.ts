/**
 * The app's words: the browser's own (`strings.ts`) over the shared catalog. The language is the
 * person's setting (`Prefs.language`), read at start; changing it reloads the page, since only the
 * app's own words change (mobile story 41).
 */
import { createTranslator, errorText, locales, type ErrorLike, type Translator } from '@chat/resources';
import { en } from './strings';

let current: Translator = createTranslator(navigator.language.split('-')[0] ?? 'en', { en });

export const t: Translator = Object.assign(
  (key: string, fallback?: string, vars?: Record<string, string | number>) => current(key, fallback, vars),
  { find: (key: string) => current.find(key) },
);
export const errorWords = (error: ErrorLike): string => errorText(t, error);

/** Use `language` from now on (at start, before anything is shown). */
export function setLanguage(language: string): void {
  current = createTranslator(language, { en });
}

/** The languages the shared catalog has, by code. */
export const languages = locales;
