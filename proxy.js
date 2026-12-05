export function proxy() {
  return Response.json({ ok: false, error: "LOGIN_RETIRED" }, { status: 410 });
}

export const config = {
  matcher: ["/api/auth/login", "/api/auth/google/:path*"]
};
