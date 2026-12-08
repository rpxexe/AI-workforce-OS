import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse, type NextFetchEvent, type NextRequest } from "next/server";
import { isPublicPath, skipsClerk } from "@/lib/public-paths";

// Every page requires a session unless isPublicPath lists it, so a new route is protected by default.
// Signed-out visitors are sent to the app's own sign-in page. Data is protected separately by the API.
const clerk = clerkMiddleware(
  async (auth, request) => {
    const { pathname } = request.nextUrl;
    // Everyone, signed in or not, sees the landing page at "/"; its header has a Dashboard button for signed-in users.
    if (!isPublicPath(pathname)) await auth.protect();
  },
  { signInUrl: "/sign-in", signUpUrl: "/sign-up" },
);

// A first-time visitor on a marketing page never touches Clerk (no handshake redirects, faster landing page).
export default function proxy(request: NextRequest, event: NextFetchEvent) {
  if (skipsClerk(request.nextUrl.pathname, request.cookies.getAll().map((c) => c.name))) return NextResponse.next();
  return clerk(request, event);
}

export const config = {
  // Everything except Next.js internals and static files.
  matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest|mp3|wav|m4a|ogg)).*)"],
};
