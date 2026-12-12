/**
 * CDP Request Implementation
 */

import type { Request, Response, Frame, Page } from "./types.js";
import { CDPPage } from "./page.js";
import { CDPResponse } from "./response.js";
import { CDPFrame } from "./frame.js";

export class CDPRequest implements Request {
  private requestData: any;
  private frameId: string;
  private response_: CDPResponse | null = null;
  private failureError: string | null = null;
  private canceled = false;
  private blockedReason: string | null = null;
  private extraHeaders: Record<string, string> = {};
  private fetchRequestId: string | null = null;
  private redirectedFromReq: CDPRequest | null = null;
  private redirectedToReq: CDPRequest | null = null;

  constructor(
    private readonly _page: CDPPage,
    private readonly requestId: string,
    requestData: any,
    frameId: string,
  ) {
    this.requestData = requestData;
    this.frameId = frameId;
    this.extraHeaders = { ...(requestData?.headers ?? {}) };
  }

  setFetchRequestId(fetchRequestId: string): void {
    this.fetchRequestId = fetchRequestId;
  }

  setRedirectedFrom(prev: CDPRequest): void {
    this.redirectedFromReq = prev;
    prev.redirectedToReq = this;
  }

  updateHeaders(headers: Record<string, string>): void {
    this.extraHeaders = { ...this.requestData.headers, ...headers };
  }

  setResponse(response: CDPResponse): void {
    this.response_ = response;
  }

  setFailure(errorText: string, canceled: boolean, blockedReason?: string): void {
    this.failureError = errorText;
    this.canceled = canceled;
    this.blockedReason = blockedReason || null;
  }

  async continueRequest(options?: { url?: string; method?: string; headers?: Record<string, string>; postData?: string }): Promise<void> {
    if (!this.fetchRequestId) {
      return;
    }
    const headersArray = options?.headers
      ? Object.entries(options.headers).map(([name, value]) => ({ name, value }))
      : undefined;
    await this._page.getSession().send("Fetch.continueRequest", {
      requestId: this.fetchRequestId,
      ...(options?.url !== undefined ? { url: options.url } : {}),
      ...(options?.method !== undefined ? { method: options.method } : {}),
      ...(headersArray !== undefined ? { headers: headersArray } : {}),
      ...(options?.postData !== undefined ? { postData: Buffer.from(options.postData, "utf8").toString("base64") } : {}),
    });
  }

  async fulfill(options?: { status?: number; headers?: Record<string, string>; body?: string | Buffer; contentType?: string; path?: string }): Promise<void> {
    if (!this.fetchRequestId) {
      return;
    }
    const rawBody = options?.body ?? "";
    const bodyBase64 = Buffer.isBuffer(rawBody)
      ? rawBody.toString("base64")
      : Buffer.from(String(rawBody), "utf8").toString("base64");
    const responseHeaders = options?.headers
      ? Object.entries(options.headers).map(([name, value]) => ({ name, value }))
      : [];
    if (options?.contentType && !options.headers?.["content-type"] && !options.headers?.["Content-Type"]) {
      responseHeaders.push({ name: "content-type", value: options.contentType });
    }

    await this._page.getSession().send("Fetch.fulfillRequest", {
      requestId: this.fetchRequestId,
      responseCode: options?.status ?? 200,
      responseHeaders,
      body: bodyBase64,
    });
  }

  async abort(errorCode?: string): Promise<void> {
    if (!this.fetchRequestId) {
      return;
    }
    const errorReason = errorCode === "blockedbyclient" ? "BlockedByClient" : (errorCode || "Failed");
    await this._page.getSession().send("Fetch.failRequest", {
      requestId: this.fetchRequestId,
      errorReason,
    });
  }

  url(): string {
    return this.requestData.url;
  }

  method(): string {
    return this.requestData.method;
  }

  resourceType(): string {
    return this.requestData.resourceType || "unknown";
  }

  headers(): Record<string, string> {
    return this.extraHeaders;
  }

  postData(): string | null {
    return this.requestData.postData || null;
  }

  postDataBuffer(): Buffer | null {
    const postData = this.requestData.postData;
    if (!postData) return null;
    return Buffer.from(postData, "utf-8");
  }

  response(): Promise<Response | null> {
    return Promise.resolve(this.response_);
  }

  failure(): { errorText: string } | null {
    if (this.failureError) {
      return { errorText: this.failureError };
    }
    return null;
  }

  isNavigationRequest(): boolean {
    return this.requestData.isNavigationRequest || false;
  }

  redirectedFrom(): Request | null {
    return this.redirectedFromReq;
  }

  redirectedTo(): Request | null {
    return this.redirectedToReq;
  }

  frame(): Frame {
    return this._page.frames().find(f => f.url().includes(this.frameId)) || this._page.mainFrame();
  }

  page(): Page | null {
    return this._page;
  }
}