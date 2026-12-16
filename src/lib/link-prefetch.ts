/**
 * Pages that render on every request: `force-dynamic`, or reading `searchParams`. A `<Link>` to
 * one of them prefetches by rendering the whole page on the server each time the link scrolls into
 * view, and nothing caches that render. With about a million mostly automated page loads a day,
 * the header's "Sign in", the home page's fee cards and the institution pages' "Send the link"
 * rendered /login, /fees and /submit-fees hundreds of thousands of times a week for visitors who
 * never clicked (findings/2026-12-16-link-prefetch-renders-dynamic-pages.md). Links to these pages
 * load when clicked instead.
 */
export const RENDER_ON_REQUEST_PATHS: readonly string[] = ["/fees", "/login", "/register", "/submit-fees"];

/** The path of an internal href, without its query or fragment. */
function hrefPath(href: string): string {
  return href.split(/[?#]/, 1)[0] ?? "";
}

/** True when `href` goes to a page that renders on every request. */
export function rendersOnRequest(href: string): boolean {
  return RENDER_ON_REQUEST_PATHS.includes(hrefPath(href));
}

/**
 * The `prefetch` prop for a `<Link>` whose href is not a fixed string: `false` for a page that
 * renders on every request, otherwise Next's default.
 */
export function prefetchFor(href: string): false | undefined {
  return rendersOnRequest(href) ? false : undefined;
}
