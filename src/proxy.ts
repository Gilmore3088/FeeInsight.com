import { NextRequest, NextResponse } from "next/server";
import { REPORT_REQUEST_HREF } from "@/lib/report-request-href";
import { SESSION_COOKIE, verifyAndExtractSessionId } from "@/lib/session-cookie";
import { sanitizeInternalRedirect } from "@/lib/safe-redirect";
import { cityMetroPath, isSignedInVariantPath, signedInVariantPath } from "@/lib/viewer-variant";
import { FEE_FAMILIES } from "@/lib/fee-taxonomy";

const FEE_CATEGORIES = new Set<string>(Object.values(FEE_FAMILIES).flat());
/** The directory's filters; any one of them makes the view per request. */
const DIRECTORY_FILTER_KEYS = ["q", "state", "charter", "page", "fee"];

/** The directory's filtered view stays separate from the public cached directory. */
export function cachedVariantPath(pathname: string, search: URLSearchParams): string | null {
  // `fees` counts only as "1", the one value the page reads, so `?fees=x` stays on the cached page.
  if (pathname === "/institutions" && (DIRECTORY_FILTER_KEYS.some((key) => search.get(key)) || search.get("fees") === "1")) {
    return "/institutions/results";
  }
  return null;
}

function requestHeadersWithPath(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  // Legacy login markers are never client authority, even on rewritten requests.
  requestHeaders.delete("x-bfi-admin-login-route");
  const pathWithSearch = `${request.nextUrl.pathname}${request.nextUrl.search}`;
  requestHeaders.set("x-invoke-path", pathWithSearch);
  requestHeaders.set("x-next-url", pathWithSearch);
  requestHeaders.set("x-pathname", request.nextUrl.pathname);
  return requestHeaders;
}

function isRouteBranch(pathname: string, branch: string) {
  return pathname === branch || pathname.startsWith(`${branch}/`);
}

/** Retired public paths -> their current homes (exact-path, permanent). */
const LEGACY_PATH_REDIRECTS: Record<string, string> = {
  "/consumer": "/for-consumers",
  "/districts": "/research#districts",
  "/waitlist": REPORT_REQUEST_HREF,
  // Typed and drafted often; the site's own links go to /subscribe.
  "/pricing": "/subscribe",
  // Short name for the national index, for use in marketing links.
  "/national": "/research/national-fee-index",
};

/** Domains that carry the Bank Fee Index name and redirect to feeinsight.com. */
const BANK_FEE_INDEX_HOSTS = new Set(["bankfeeindex.com", "thebankfeeindex.com"]);
/** Where the bare Bank Fee Index domain lands: the national index, the data front page. */
export const BANK_FEE_INDEX_LANDING = "/research/national-fee-index";

function bareHost(host: string) {
  return host.toLowerCase().split(":")[0].replace(/^www\./, "");
}

function permanentRedirectStatus(method: string) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

export function proxy(request: NextRequest) {
  const host = request.headers.get("host") || "";
  const { pathname } = request.nextUrl;

  // Domain redirects: the Bank Fee Index domains (and their www names) -> feeinsight.com.
  // The bare domain lands on the national index, the data front page, tagged so its
  // visits are counted; any other path keeps its path on feeinsight.com.
  if (BANK_FEE_INDEX_HOSTS.has(bareHost(host))) {
    const url = new URL(request.url);
    url.hostname = "feeinsight.com";
    url.port = "";
    url.protocol = "https:";
    if (pathname === "/") {
      url.pathname = BANK_FEE_INDEX_LANDING;
      url.searchParams.set("utm_source", "bankfeeindex");
      url.searchParams.set("utm_medium", "domain");
    }
    return NextResponse.redirect(url, permanentRedirectStatus(request.method));
  }

  // Every route name is lowercase; /INSTITUTION/496 rendered a duplicate page with an
  // uppercase canonical. Only the first segment is folded: later ones can be real values
  // such as the state code in /research/state/TX.
  const firstSegment = pathname.split("/")[1] ?? "";
  if (firstSegment !== firstSegment.toLowerCase() && !firstSegment.includes(".")) {
    const url = request.nextUrl.clone();
    url.pathname = `/${firstSegment.toLowerCase()}${pathname.slice(firstSegment.length + 1)}`;
    return NextResponse.redirect(url, permanentRedirectStatus(request.method));
  }

  const legacyTarget = LEGACY_PATH_REDIRECTS[pathname];
  if (legacyTarget) {
    const url = new URL(legacyTarget, request.url);
    return NextResponse.redirect(url, permanentRedirectStatus(request.method));
  }

  // Legacy login goes straight to the shared login, outside the protected layout.
  if (pathname === "/admin/login") {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("from", sanitizeInternalRedirect(request.nextUrl.searchParams.get("from"), "/admin"));
    return NextResponse.redirect(loginUrl);
  }

  // Reject forged cookies early; pages still validate the live session and operator role.
  if (isRouteBranch(pathname, "/admin")) {
    const session = request.cookies.get(SESSION_COOKIE)?.value;
    if (!session || !verifyAndExtractSessionId(session)) {
      const loginUrl = new URL("/admin/login", request.url);
      loginUrl.searchParams.set("from", `${pathname}${request.nextUrl.search}`);
      return NextResponse.redirect(loginUrl);
    }
  }

  // No-session Pro routes should redirect before App Router rendering so
  // institution-specific return paths do not depend on streamed meta redirects.
  if (isRouteBranch(pathname, "/pro")) {
    const session = request.cookies.get("fsh_session");
    if (!session?.value) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("from", `${pathname}${request.nextUrl.search}`);
      return NextResponse.redirect(loginUrl);
    }
  }

  // Retire old full-profile cache keys without dropping existing external links.
  const legacyFee = /^\/institution\/(\d+)\/fee\/([^/]+)$/.exec(pathname);
  if (legacyFee && FEE_CATEGORIES.has(legacyFee[2])) {
    const url = request.nextUrl.clone();
    url.pathname = `/institution/${legacyFee[1]}`;
    url.searchParams.set("fee", legacyFee[2]);
    return NextResponse.redirect(url);
  }

  // Cached pages' per-request and query-string routes (#1811, see viewer-variant.ts).
  if (isSignedInVariantPath(pathname)) {
    return new NextResponse("Not found", { status: 404 });
  }
  const variant =
    cachedVariantPath(pathname, request.nextUrl.searchParams) ??
    signedInVariantPath(pathname, request.cookies.get(SESSION_COOKIE)?.value) ??
    cityMetroPath(pathname, request.nextUrl.searchParams);
  if (variant) {
    const url = request.nextUrl.clone();
    url.pathname = variant;
    return NextResponse.rewrite(url, { request: { headers: requestHeadersWithPath(request) } });
  }

  return NextResponse.next({
    request: { headers: requestHeadersWithPath(request) },
  });
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|sitemap.xml|robots.txt|manifest.webmanifest).*)",
  ],
};
