import { useState } from "preact/hooks";
import { api } from "../api";
import { errorMessage } from "../errors";
import { patchCachedSavedQuestions } from "../offline/bootstrap";

export interface SavedQuestions {
  questions: string[];
  /** Why the last change couldn't be made, if it couldn't. */
  error: string | null;
  save: (text: string) => void;
  forget: (text: string) => void;
}

/** Questions saved to ask a coach again. They're kept on the server, so every device has them. */
export function useSavedQuestions(initial: string[]): SavedQuestions {
  const [questions, setQuestions] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const change = (call: Promise<string[]>) => {
    setError(null);
    call.then(
      (next) => {
        setQuestions(next);
        patchCachedSavedQuestions(next);
      },
      (err: unknown) => setError(errorMessage(err)),
    );
  };
  return {
    questions,
    error,
    save: (text) => change(api.saveQuestion(text)),
    forget: (text) => change(api.forgetQuestion(text)),
  };
}
