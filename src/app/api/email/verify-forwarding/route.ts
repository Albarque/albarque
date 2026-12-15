import { NextRequest, NextResponse } from "next/server";
import { confirmForwardingVerification } from "@/lib/server/email-forwarding";
export const runtime = "nodejs";
// GET /api/email/verify-forwarding?token=...
// The user clicks the magic link in the verification email. We mark the
// route's forwarding_verified_at and clear the token, then return a
// tiny HTML "Verified" page with a link back to the app.
// Auth: public magic link; the single-use token is the check.
// nosemgrep: albarque-api-route-without-route-auth
export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token")?.trim() ?? "";
  if (!token) {
    return new NextResponse(htmlError("Missing token."), {
      status: 400,
      headers: { "content-type": "text/html; charset=utf-8" }
    });
  }

  try {
    const result = await confirmForwardingVerification(token);
    if (!result.matched) {
      return new NextResponse(htmlError("This verification link is no longer valid."), {
        status: 410,
        headers: { "content-type": "text/html; charset=utf-8" }
      });
    }
    return new NextResponse(htmlSuccess(), {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" }
    });
  } catch (error) {
    return new NextResponse(
      htmlError(error instanceof Error ? error.message : "Verification failed."),
      { status: 500, headers: { "content-type": "text/html; charset=utf-8" } }
    );
  }
}
function htmlSuccess() {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Albarque — Forwarding verified</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        background: #fffaf2;
        color: #1a1a1a;
        display: grid;
        place-items: center;
        min-height: 100vh;
        margin: 0;
        padding: 24px;
      }
      main {
        max-width: 480px;
        background: #ffffff;
        border: 1px solid #e7d9c2;
        border-radius: 12px;
        padding: 32px;
        text-align: center;
      }
      h1 { color: #117a4d; margin: 0 0 12px; font-size: 1.4rem; }
      p { color: #4a4a4a; line-height: 1.5; margin: 0 0 20px; }
      a { display: inline-block; padding: 10px 18px; background: #117a4d; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600; }
      a:hover { background: #0e6640; }
    </style>
  </head>
  <body>
    <main>
      <h1>Forwarding verified</h1>
      <p>You're all set. Alba is now watching your email and will start drafting replies for your approval.</p>
      <a href="/">Return to Albarque</a>
    </main>
  </body>
</html>`;
}
function htmlError(message: string) {
  const safe = message.replace(/[<>&"']/g, (ch) => {
    const map: Record<string, string> = {
      "<": "&lt;",
      ">": "&gt;",
      "&": "&amp;",
      "\"": "&quot;",
      "'": "&#39;"
    };
    return map[ch] ?? ch;
  });
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Albarque — Verification failed</title>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      body {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif;
        background: #fffaf2;
        color: #1a1a1a;
        display: grid;
        place-items: center;
        min-height: 100vh;
        margin: 0;
        padding: 24px;
      }
      main {
        max-width: 480px;
        background: #ffffff;
        border: 1px solid #e7d9c2;
        border-radius: 12px;
        padding: 32px;
        text-align: center;
      }
      h1 { color: #b91c1c; margin: 0 0 12px; font-size: 1.4rem; }
      p { color: #4a4a4a; line-height: 1.5; margin: 0 0 20px; }
      a { display: inline-block; padding: 10px 18px; background: #117a4d; color: #fff; text-decoration: none; border-radius: 6px; font-weight: 600; }
    </style>
  </head>
  <body>
    <main>
      <h1>Verification failed</h1>
      <p>${safe}</p>
      <a href="/">Return to Albarque</a>
    </main>
  </body>
</html>`;
}
