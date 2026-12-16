export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/v1${path}`, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const payload = (await res.json()) as ApiResponse<T>;
  if (!res.ok || !payload.success || payload.data === undefined) {
    throw new Error(payload.error?.message ?? `Request failed (${res.status})`);
  }

  return payload.data;
}
