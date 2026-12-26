import { clampCodeScale } from "./zoom";

/** A setting kept on this device only, such as one that suits a phone but not a desk. */
export class DevicePreference<T extends string | boolean | number> {
  constructor(
    private readonly key: string,
    readonly fallback: T,
    /** Reads a stored value, or null if it isn't one this setting can take. */
    private readonly parse: (stored: string) => T | null,
  ) {}

  get(): T {
    try {
      const stored = localStorage.getItem(this.key);
      return (stored === null ? null : this.parse(stored)) ?? this.fallback;
    } catch {
      return this.fallback;
    }
  }

  set(value: T): void {
    try {
      localStorage.setItem(this.key, String(value));
    } catch {
      // Storage can be full or disabled; the setting still applies until the page reloads.
    }
  }
}

function flag(key: string, fallback: boolean): DevicePreference<boolean> {
  return new DevicePreference(key, fallback, (stored) =>
    stored === "true" ? true : stored === "false" ? false : null,
  );
}

function choice<T extends string>(key: string, choices: readonly T[], fallback: T) {
  return new DevicePreference<T>(
    key,
    fallback,
    (stored) => choices.find((c) => c === stored) ?? null,
  );
}

export const keepScreenOn = flag("workshop:keep-screen-on", true);
export const lineWrapping = flag("workshop:line-wrapping", false);
/** Whether a wide screen shows the puzzle in a column beside the code, rather than as a tab. */
export const problemBeside = flag("workshop:problem-beside", true);

/** A share of the width, from 0 to 1. */
function share(key: string, fallback: number): DevicePreference<number> {
  return new DevicePreference<number>(key, fallback, (stored) => {
    const value = Number(stored);
    return stored.trim() !== "" && value > 0 && value < 1 ? value : null;
  });
}

/** How much of a wide screen the puzzle takes, beside the code. */
export const puzzleShare = share("workshop:puzzle-share", 0.4);
/** How much of a wide screen a coding problem takes, beside its steps. */
export const problemShare = share("workshop:problem-share", 0.36);

/** How much the code editor's text is scaled from its usual size, by pinching or in settings. */
export const codeScale = new DevicePreference<number>("workshop:code-scale", 1, (stored) => {
  const scale = Number(stored);
  return stored.trim() !== "" && Number.isFinite(scale) ? clampCodeScale(scale) : null;
});

/**
 * The code editor's keybindings on this device, as a phone and a computer with a keyboard want
 * different ones; `config` follows the config file.
 */
export const KEYBINDINGS_CHOICES = ["config", "default", "helix"] as const;
export type KeybindingsChoice = (typeof KEYBINDINGS_CHOICES)[number];
export const keybindings = choice<KeybindingsChoice>(
  "workshop:keybindings",
  KEYBINDINGS_CHOICES,
  "config",
);

/**
 * How what's said is heard: Whisper on the server or the browser's own speech recognition while
 * the button is held, or the keyboard's dictation into a box. `auto` picks the best available.
 */
export const DICTATION_CHOICES = ["auto", "server", "browser", "keyboard"] as const;
export type DictationChoice = (typeof DICTATION_CHOICES)[number];
export const dictation = choice<DictationChoice>("workshop:dictation", DICTATION_CHOICES, "auto");

/** The last day's puzzle offered on opening the app, as `year-day`, so it's offered only once. */
export const puzzleOffered = new DevicePreference<string>("workshop:puzzle-offered", "", (s) => s);

/** Whether Workshop's own keyboard keeps learning where its keys are touched, as they're typed. */
export const learnKeys = flag("workshop:learn-keys", true);

/** Whether the learner dismissed the "notifications have stopped" notice on this device. */
export const notificationsStoppedDismissed = flag(
  "workshop:notifications-stopped-dismissed",
  false,
);

/**
 * Where code checking and running happen on this device: always on the server, automatically
 * falling back to on-device when disconnected, or preferring on-device.
 */
export const ON_DEVICE_MODES = ["server", "automatic", "local"] as const;
export type OnDeviceMode = (typeof ON_DEVICE_MODES)[number];
export const onDeviceMode = choice<OnDeviceMode>(
  "workshop:on-device-mode",
  ON_DEVICE_MODES,
  "automatic",
);
