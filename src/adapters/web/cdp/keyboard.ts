/**
 * CDP Keyboard Implementation
 */

import type { Keyboard, KeyboardOptions } from "./types.js";
import { CDPPage } from "./page.js";

const KEY_CODES: Record<string, string> = {
  "Backspace": "Backspace",
  "Tab": "Tab",
  "Enter": "Enter",
  "Shift": "Shift",
  "Control": "Control",
  "Alt": "Alt",
  "Pause": "Pause",
  "CapsLock": "CapsLock",
  "Escape": "Escape",
  " ": "Space",
  "PageUp": "PageUp",
  "PageDown": "PageDown",
  "End": "End",
  "Home": "Home",
  "ArrowLeft": "ArrowLeft",
  "ArrowUp": "ArrowUp",
  "ArrowRight": "ArrowRight",
  "ArrowDown": "ArrowDown",
  "PrintScreen": "PrintScreen",
  "Insert": "Insert",
  "Delete": "Delete",
  "0": "Digit0",
  "1": "Digit1",
  "2": "Digit2",
  "3": "Digit3",
  "4": "Digit4",
  "5": "Digit5",
  "6": "Digit6",
  "7": "Digit7",
  "8": "Digit8",
  "9": "Digit9",
  "a": "KeyA",
  "b": "KeyB",
  "c": "KeyC",
  "d": "KeyD",
  "e": "KeyE",
  "f": "KeyF",
  "g": "KeyG",
  "h": "KeyH",
  "i": "KeyI",
  "j": "KeyJ",
  "k": "KeyK",
  "l": "KeyL",
  "m": "KeyM",
  "n": "KeyN",
  "o": "KeyO",
  "p": "KeyP",
  "q": "KeyQ",
  "r": "KeyR",
  "s": "KeyS",
  "t": "KeyT",
  "u": "KeyU",
  "v": "KeyV",
  "w": "KeyW",
  "x": "KeyX",
  "y": "KeyY",
  "z": "KeyZ",
  "Meta": "Meta",
  "ContextMenu": "ContextMenu",
  "F1": "F1",
  "F2": "F2",
  "F3": "F3",
  "F4": "F4",
  "F5": "F5",
  "F6": "F6",
  "F7": "F7",
  "F8": "F8",
  "F9": "F9",
  "F10": "F10",
  "F11": "F11",
  "F12": "F12",
  "NumLock": "NumLock",
  "ScrollLock": "ScrollLock",
  "AudioVolumeMute": "AudioVolumeMute",
  "AudioVolumeDown": "AudioVolumeDown",
  "AudioVolumeUp": "AudioVolumeUp",
  "MediaTrackNext": "MediaTrackNext",
  "MediaTrackPrevious": "MediaTrackPrevious",
  "MediaStop": "MediaStop",
  "MediaPlayPause": "MediaPlayPause",
  ";": "Semicolon",
  "=": "Equal",
  ",": "Comma",
  "-": "Minus",
  ".": "Period",
  "/": "Slash",
  "`": "Backquote",
  "[": "BracketLeft",
  "\\": "Backslash",
  "]": "BracketRight",
  "'": "Quote",
};

export class CDPKeyboard implements Keyboard {
  private pressedKeys = new Set<string>();

  constructor(private readonly page: CDPPage) {}

  private getKeyCode(key: string): string {
    return KEY_CODES[key] || key;
  }

  private getKeyText(key: string): string {
    // Return the actual character for printable keys
    if (key.length === 1 && key >= ' ' && key <= '~') {
      return key;
    }
    return "";
  }

  async down(key: string, options?: KeyboardOptions): Promise<void> {
    const code = this.getKeyCode(key);
    const text = this.getKeyText(key);

    await this.page.getSession().send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key,
      code,
      text,
      modifiers: 0,
      autoRepeat: false,
    });

    this.pressedKeys.add(key);

    if (options?.delay) {
      await new Promise(resolve => setTimeout(resolve, options.delay));
    }
  }

  async up(key: string): Promise<void> {
    const code = this.getKeyCode(key);
    const text = this.getKeyText(key);

    await this.page.getSession().send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key,
      code,
      text,
      modifiers: 0,
      autoRepeat: false,
    });

    this.pressedKeys.delete(key);
  }

  async press(key: string, options?: KeyboardOptions): Promise<void> {
    await this.down(key, options);
    await this.up(key);
  }

  async type(text: string, options?: KeyboardOptions): Promise<void> {
    for (const char of text) {
      await this.press(char, options);
    }
  }

  async insertText(text: string): Promise<void> {
    await this.page.getSession().send("Input.insertText", { text });
  }
}