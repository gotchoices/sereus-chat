/**
 * A question the person answers before something happens (leaving, removing someone, giving up a
 * right): the web's counterpart of the phone's confirmation alerts. `AskDialog` in the layout shows it.
 */
export type Question = { title: string; body?: string; action: string; danger?: boolean; answer: (yes: boolean) => void };

export const asking = $state<{ question: Question | null }>({ question: null });

export function ask(title: string, body: string | undefined, action: string, danger = false): Promise<boolean> {
  return new Promise(resolve => {
    asking.question = { title, body, action, danger, answer: yes => { asking.question = null; resolve(yes); } };
  });
}
