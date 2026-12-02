/**
 * CDP Response Implementation
 */

import type { Response, ResponseTiming, SecurityDetails, Request } from "./types.js";
import { CDPPage } from "./page.js";
import { CDPRequest } from "./request.js";

export class CDPResponse implements Response {
  private responseData: any;
  private _request: CDPRequest;
  private bodyBuffer: Buffer | null = null;
  private bodyText: string | null = null;
  private bodyJson: unknown = null;

  constructor(
    private readonly page: CDPPage,
    private readonly requestId: string,
    responseData: any,
    request: CDPRequest,
  ) {
    this.responseData = responseData;
    this._request = request;
  }

  url(): string {
    return this.responseData.url;
  }

  status(): number {
    return this.responseData.status;
  }

  statusText(): string {
    return this.responseData.statusText;
  }

  headers(): Record<string, string> {
    return this.responseData.headers || {};
  }

  request(): Request {
    return this._request;
  }

  async body(): Promise<Buffer> {
    if (this.bodyBuffer) {
      return this.bodyBuffer;
    }

    try {
      const result = await this.page.getSession().send("Network.getResponseBody", {
        requestId: this.requestId,
      });

      if (result.result?.body) {
        const base64 = result.result.base64Encoded;
        const body = base64
          ? Buffer.from(result.result.body as string, "base64")
          : Buffer.from(result.result.body as string, "utf-8");
        this.bodyBuffer = body;
        return body;
      }
    } catch (err) {
      console.error("[CDP] Failed to get response body:", err);
    }

    return Buffer.from("");
  }

  async text(): Promise<string> {
    if (this.bodyText) {
      return this.bodyText;
    }

    const buffer = await this.body();
    this.bodyText = buffer.toString("utf-8");
    return this.bodyText;
  }

  async json(): Promise<unknown> {
    if (this.bodyJson !== null) {
      return this.bodyJson;
    }

    const text = await this.text();
    try {
      this.bodyJson = JSON.parse(text);
    } catch {
      this.bodyJson = null;
    }
    return this.bodyJson;
  }

  ok(): boolean {
    return this.responseData.status >= 200 && this.responseData.status < 300;
  }

  fromCache(): boolean {
    return this.responseData.fromDiskCache || false;
  }

  fromServiceWorker(): boolean {
    return this.responseData.fromServiceWorker || false;
  }

  serverAddr(): { ipAddress: string; port: number } | null {
    return null;
  }

  securityDetails(): SecurityDetails | null {
    return null;
  }

  timing(): ResponseTiming | null {
    const timing = this.responseData.timing;
    if (!timing) return null;

    return {
      requestTime: timing.requestTime,
      proxyStart: timing.proxyStart,
      proxyEnd: timing.proxyEnd,
      dnsStart: timing.dnsStart,
      dnsEnd: timing.dnsEnd,
      connectStart: timing.connectStart,
      connectEnd: timing.connectEnd,
      sslStart: timing.sslStart,
      sslEnd: timing.sslEnd,
      sendStart: timing.sendStart,
      sendEnd: timing.sendEnd,
      receiveHeadersEnd: timing.receiveHeadersEnd,
    };
  }
}