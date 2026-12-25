import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SettingsPage } from '@/pages/SettingsPage';
import { useAuthStore } from '@/stores/auth.store';
import { useUiStore } from '@/stores/ui.store';

const mocks = vi.hoisted(() => ({
  changePassword: vi.fn(),
  listSessions: vi.fn(),
  revokeSession: vi.fn(),
  updateProfile: vi.fn(),
}));

vi.mock('@/api/auth', () => ({
  changePassword: mocks.changePassword,
  listSessions: mocks.listSessions,
  revokeSession: mocks.revokeSession,
  updateProfile: mocks.updateProfile,
}));

const user = {
  id: 'user-1',
  name: 'Sam Example',
  email: 'sam@example.com',
  avatarUrl: null,
  createdAt: '2026-12-24T00:00:00.000Z',
};

function renderSettings() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/settings']}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/login" element={<div>Login page</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ user, isInitialized: true });
    useUiStore.setState({ theme: 'light' });
    mocks.listSessions.mockResolvedValue({ sessions: [] });
    mocks.updateProfile.mockImplementation(
      async (data: { name?: string; email?: string; currentPassword?: string }) => ({
        user: {
          ...user,
          name: data.name ?? user.name,
          email: data.email ?? user.email,
        },
      })
    );
    mocks.revokeSession.mockResolvedValue({ revoked: true, current: false });
    mocks.changePassword.mockResolvedValue({ passwordUpdated: true });
  });

  afterEach(() => cleanup());

  it('updates the profile and requires the current password for email changes', async () => {
    renderSettings();

    fireEvent.change(screen.getByLabelText('Name'), {
      target: { value: 'Sam Updated' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      expect(mocks.updateProfile).toHaveBeenCalledWith({ name: 'Sam Updated' });
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Profile updated.');

    fireEvent.change(screen.getByLabelText('Email'), {
      target: { value: 'new@example.com' },
    });
    const passwordInput = screen.getByLabelText('Current password (required to change email)');
    fireEvent.change(passwordInput, { target: { value: 'CurrentPassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));

    await waitFor(() => {
      expect(mocks.updateProfile).toHaveBeenLastCalledWith({
        name: 'Sam Updated',
        email: 'new@example.com',
        currentPassword: 'CurrentPassword123!',
      });
    });
  });

  it('changes the theme and can revoke a non-current session', async () => {
    mocks.listSessions.mockResolvedValue({
      sessions: [
        {
          id: 'session-2',
          userAgent: 'Firefox on Windows',
          createdAt: '2026-12-24T00:00:00.000Z',
          expiresAt: '2026-12-31T00:00:00.000Z',
          isCurrent: false,
        },
      ],
    });

    renderSettings();

    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(useUiStore.getState().theme).toBe('dark');

    fireEvent.click(await screen.findByRole('button', { name: 'Revoke session' }));
    await waitFor(() => {
      expect(mocks.revokeSession).toHaveBeenCalledWith('session-2');
    });
  });

  it('signs out when the current session is revoked', async () => {
    mocks.listSessions.mockResolvedValue({
      sessions: [
        {
          id: 'session-current',
          userAgent: 'Chrome on Windows',
          createdAt: '2026-12-24T00:00:00.000Z',
          expiresAt: '2026-12-31T00:00:00.000Z',
          isCurrent: true,
        },
      ],
    });
    mocks.revokeSession.mockResolvedValue({ revoked: true, current: true });

    renderSettings();

    fireEvent.click(await screen.findByRole('button', { name: 'Sign out this device' }));
    expect(await screen.findByText('Login page')).toBeInTheDocument();
    expect(useAuthStore.getState().user).toBeNull();
  });
});
