/** The app's words: the browser's own (`strings.ts`) over the shared catalog. */
import { createTranslator, errorText, type ErrorLike } from '@chat/resources';
import { en } from './strings';

export const t = createTranslator(navigator.language.split('-')[0] ?? 'en', { en });
export const errorWords = (error: ErrorLike): string => errorText(t, error);
