/**
 * CDP Touchscreen Implementation
 */

import type { Touchscreen } from "./types.js";
import { CDPPage } from "./page.js";

export class CDPTouchscreen implements Touchscreen {
  constructor(private readonly page: CDPPage) {}

  async tap(x: number, y: number): Promise<void> {
    await this.page.getSession().send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y, radiusX: 1, radiusY: 1, rotationAngle: 0, force: 1 }],
    });

    await this.page.getSession().send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  }
}