export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

let refreshPromise: Promise<boolean> | null = null;

async function tryRefresh(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = fetch('/api/v1/auth/refresh', {
      method: 'POST',
      credentials: 'include',
    })
      .then((res) => res.ok)
      .catch(() => false)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit,
  allowRefresh = true
): Promise<T> {
  const isFormData = init?.body instanceof FormData;
  const res = await fetch(`/api/v1${path}`, {
    credentials: 'include',
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  if (res.status === 401 && allowRefresh && !path.startsWith('/auth/')) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      return apiFetch<T>(path, init, false);
    }
  }

  const payload = (await res.json()) as ApiResponse<T>;
  if (!res.ok || !payload.success || payload.data === undefined) {
    throw new Error(payload.error?.message ?? `Request failed (${res.status})`);
  }

  return payload.data;
}
