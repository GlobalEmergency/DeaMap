/**
 * What was typed in the public form, kept only while the visitor goes to sign in.
 * With it, if an attempt to send it got no answer, what lets it be recognised.
 *
 * Browser storage may be denied, full or hold anything: none of that may stop the
 * form from opening or being sent.
 */
const KEY = "dea-new-simple-draft";
const LIFETIME_MS = 15 * 60 * 1000;

export interface FormDraft {
  formData: Record<string, string>;
  step: 1 | 2;
  /** An attempt without answer: its key and who sent it (null without a session) */
  unconfirmed?: { by: string | null; key?: string };
}

export function saveDraft(draft: FormDraft): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch {
    // Without storage the visitor just has to type it again
  }
}

export function clearDraft(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing could have been stored either
  }
}

/** Reads the draft and deletes it, whatever it holds */
export function takeDraft(): FormDraft | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    clearDraft();
    if (!raw) return null;

    const { formData, step, unconfirmed, savedAt } = JSON.parse(raw);
    const age = Date.now() - savedAt;
    if (!(age >= 0 && age <= LIFETIME_MS) || (step !== 1 && step !== 2)) return null;

    const texts = Object.entries(formData).filter(([, value]) => typeof value === "string");
    return {
      formData: Object.fromEntries(texts) as Record<string, string>,
      step,
      ...(unconfirmed && { unconfirmed }),
    };
  } catch {
    return null;
  }
}
