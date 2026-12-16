import { apiFetch } from './client';

export interface User {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  createdAt: string;
}

export interface AuthResponse {
  user: User;
  accessToken: string;
}

export function register(data: { name: string; email: string; password: string }) {
  return apiFetch<AuthResponse>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function login(data: { email: string; password: string }) {
  return apiFetch<AuthResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export function logout() {
  return apiFetch<{ loggedOut: boolean }>('/auth/logout', { method: 'POST' });
}

export function getMe() {
  return apiFetch<{ user: User }>('/auth/me');
}

export function changePassword(data: { currentPassword: string; newPassword: string }) {
  return apiFetch<{ passwordUpdated: boolean }>('/auth/password', {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}
