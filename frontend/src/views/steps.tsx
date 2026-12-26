import type { ComponentChildren } from "preact";
import "./steps.css";

/**
 * The steps of something done a step at a time, such as a coding problem or a design session:
 * the one the learner is at, and those they can go to. `action` sits beside the title, such as a
 * button to finish.
 */
export function StepNav<S extends string>({
  title,
  steps,
  current,
  label,
  reachable,
  onGo,
  action = null,
}: {
  title: string;
  steps: readonly S[];
  current: S;
  label: (step: S) => string;
  reachable: (step: S) => boolean;
  onGo: (step: S) => void;
  action?: ComponentChildren;
}) {
  return (
    <nav class="steps" aria-label="Steps">
      <div class="steps-head">
        <h1 class="steps-title">{title}</h1>
        {action}
      </div>
      <ol>
        {steps.map((step) => (
          <li key={step}>
            <button
              type="button"
              class={`step ${step === current ? "current" : ""}`}
              aria-current={step === current ? "step" : undefined}
              disabled={!reachable(step)}
              onClick={() => onGo(step)}
            >
              {label(step)}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
