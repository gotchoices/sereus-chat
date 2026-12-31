/** A strand's state in words (the strand-detail spec's three states), as the phone's StrandStatus says it. */
import { strandStatusKind, type StrandState } from '@chat/core';
import { t } from './i18n';

export const statusLabel = (state: StrandState): string => t(`status.strand.${strandStatusKind(state)}.label`);

export function statusSentence(state: StrandState): string {
  const kind = strandStatusKind(state);
  if (kind !== 'canChange') return t(`status.strand.${kind}.sentence`);
  const n = state.managerCount;
  const who = n === 1 ? t('status.strand.canChange.one') : t('status.strand.canChange.many', undefined, { n });
  const you = state.canIManage ? t('status.strand.canChange.includingYou') : t('status.strand.canChange.youRemovable');
  return t('status.strand.canChange.sentence', undefined, { who, you });
}
