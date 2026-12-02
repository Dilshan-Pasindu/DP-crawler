/**
 * CDP Mouse Implementation
 */

import type { Mouse, MouseOptions } from "./types.js";
import { CDPPage } from "./page.js";

export class CDPMouse implements Mouse {
  private x = 0;
  private y = 0;
  private pressed = false;
  private button: "left" | "right" | "middle" = "left";

  constructor(private readonly page: CDPPage) {}

  private getButton(button: "left" | "right" | "middle" = "left"): string {
    return button;
  }

  private getButtonNumber(button: "left" | "right" | "middle" = "left"): number {
    switch (button) {
      case "left": return 0;
      case "right": return 2;
      case "middle": return 1;
    }
  }

  async click(x: number, y: number, options?: MouseOptions): Promise<void> {
    await this.move(x, y);
    await this.down(options);
    await this.up(options);
  }

  async dblclick(x: number, y: number, options?: MouseOptions): Promise<void> {
    await this.move(x, y);
    await this.down({ ...options, clickCount: 2 });
    await this.up({ ...options, clickCount: 2 });
  }

  async down(options?: MouseOptions): Promise<void> {
    this.pressed = true;
    this.button = options?.button || "left";

    await this.page.getSession().send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: this.x,
      y: this.y,
      button: this.getButton(this.button),
      clickCount: options?.clickCount || 1,
      modifiers: this.getModifiers(options?.button),
    });

    if (options?.delay) {
      await new Promise(resolve => setTimeout(resolve, options.delay));
    }
  }

  async up(options?: MouseOptions): Promise<void> {
    if (!this.pressed) return;

    await this.page.getSession().send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: this.x,
      y: this.y,
      button: this.getButton(this.button),
      clickCount: options?.clickCount || 1,
      modifiers: this.getModifiers(options?.button),
    });

    this.pressed = false;

    if (options?.delay) {
      await new Promise(resolve => setTimeout(resolve, options.delay));
    }
  }

  async move(x: number, y: number, options?: { steps?: number }): Promise<void> {
    const steps = options?.steps || 1;
    const startX = this.x;
    const startY = this.y;
    const deltaX = x - startX;
    const deltaY = y - startY;

    for (let i = 1; i <= steps; i++) {
      const progress = i / steps;
      const currentX = startX + deltaX * progress;
      const currentY = startY + deltaY * progress;

      await this.page.getSession().send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: currentX,
        y: currentY,
        button: this.pressed ? this.getButton(this.button) : "none",
      });

      this.x = currentX;
      this.y = currentY;
    }

    this.x = x;
    this.y = y;
  }

  async wheel(deltaX: number, deltaY: number): Promise<void> {
    await this.page.getSession().send("Input.dispatchMouseEvent", {
      type: "mouseWheel",
      x: this.x,
      y: this.y,
      deltaX,
      deltaY,
      modifiers: 0,
    });
  }

  private getModifiers(button?: "left" | "right" | "middle"): number {
    // No keyboard modifiers for mouse
    return 0;
  }
}