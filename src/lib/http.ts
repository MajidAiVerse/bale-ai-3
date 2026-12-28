import { NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { logger, newRequestId } from "@/lib/logger";

export function json(data: unknown, init?: ResponseInit): NextResponse {
  return NextResponse.json(data, init);
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

/** Maps internal errors to safe Persian messages — never leaks technical detail. */
const PUBLIC_MESSAGES: Record<number, string> = {
  400: "درخواست نامعتبر است. لطفاً ورودی‌ها را بررسی کنید.",
  401: "برای ادامه باید وارد شوید.",
  403: "شما دسترسی لازم را ندارید.",
  404: "مورد درخواستی پیدا نشد.",
  409: "این عملیات با وضعیت فعلی سازگار نیست.",
  413: "متن ورودی بیش از حد مجاز است.",
  429: "تعداد درخواست‌ها زیاد است؛ لطفاً کمی بعد دوباره تلاش کنید.",
  500: "خطای داخلی رخ داد. لطفاً دوباره تلاش کنید.",
  503: "سرویس موقتاً در دسترس نیست؛ لطفاً بعداً تلاش کنید.",
};

export function errorResponse(err: unknown, requestId?: string): NextResponse {
  if (err instanceof HttpError) {
    return NextResponse.json(
      { error: err.message, code: err.code, requestId },
      { status: err.status },
    );
  }
  if (err instanceof ZodError) {
    const first = err.issues[0];
    const message = first
      ? `مقدار «${first.path.join(".")}» نادرست است: ${first.message}`
      : "ورودی نامعتبر است.";
    return NextResponse.json({ error: message, code: "VALIDATION", requestId }, { status: 400 });
  }
  logger.error("unhandled_api_error", { requestId, error: err });
  return NextResponse.json(
    { error: PUBLIC_MESSAGES[500], code: "INTERNAL", requestId },
    { status: 500 },
  );
}

export function withRoute<Args extends unknown[]>(
  handler: (req: NextRequest, ...args: Args) => Promise<Response>,
): (req: NextRequest, ...args: Args) => Promise<Response> {
  return async (req: NextRequest, ...args: Args) => {
    const requestId = req.headers.get("x-request-id") || newRequestId();
    try {
      const res = await handler(req, ...args);
      const headers = new Headers(res.headers);
      headers.set("x-request-id", requestId);
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
    } catch (err) {
      return errorResponse(err, requestId);
    }
  };
}
