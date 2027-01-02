import { useEffect, useState, type ReactNode } from "react";
import { getWebAuthHeaders, setWebAuthToken } from "../lib/webAuth";

export function AuthGate({ children }: { children: ReactNode }) {
  const [checking, setChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [token, setToken] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    void check();
  }, []);

  async function check(candidate?: string) {
    setChecking(true);
    setError("");
    if (candidate !== undefined) setWebAuthToken(candidate);
    try {
      const response = await fetch("/api/auth/check", { headers: getWebAuthHeaders() });
      setAuthenticated(response.ok);
      if (response.status === 429) {
        const retryAfter = Number(response.headers.get("Retry-After"));
        setError(Number.isFinite(retryAfter) && retryAfter > 0
          ? `Too many failed attempts. Try again in ${Math.ceil(retryAfter)} seconds.`
          : "Too many failed attempts. Please wait before trying again.");
      } else if (!response.ok) {
        setError(response.status === 401
          ? "Enter the server access token."
          : response.status === 409
            ? "Another browser session is active. Web mode supports one active browser session at a time."
            : "Could not verify authentication.");
      }
    } catch {
      setAuthenticated(false);
      setError("Could not reach the server.");
    } finally {
      setChecking(false);
    }
  }

  if (typeof window !== "undefined" && window.studio) return <>{children}</>;
  if (authenticated) return <>{children}</>;

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg p-6 text-fg">
      <form
        className="w-full max-w-sm card p-6 shadow-xl"
        onSubmit={(event) => { event.preventDefault(); void check(token); }}
      >
        <h1 className="mb-1 text-lg font-semibold">NoSQL Studio</h1>
        <p className="mb-4 text-sm text-muted">Enter the server access token configured for this deployment.</p>
        <input
          type="password"
          autoComplete="current-password"
          className="mb-3 w-full rounded border border-border px-3 py-2"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          disabled={checking}
        />
        {error && <div className="mb-3 text-sm text-danger">{error}</div>}
        <button type="submit" disabled={checking || !token.trim()} className="w-full rounded bg-accent px-3 py-2 text-on-accent">
          {checking ? "Checking..." : "Unlock"}
        </button>
      </form>
    </div>
  );
}
