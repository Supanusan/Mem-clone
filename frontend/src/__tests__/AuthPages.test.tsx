import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginPage } from '@/pages/LoginPage';
import { RegisterPage } from '@/pages/RegisterPage';
import { useAuthStore } from '@/stores/auth.store';

const mockLogin = vi.fn();
const mockRegister = vi.fn();

vi.mock('@/api/auth', () => ({
  login: (data: unknown) => mockLogin(data),
  register: (data: unknown) => mockRegister(data),
}));

describe('Auth Pages & Auth Store', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAuthStore.setState({ user: null, isInitialized: true });
  });

  afterEach(() => {
    cleanup();
  });

  it('logs in user, updates auth store, and redirects to workspace', async () => {
    mockLogin.mockResolvedValue({
      user: {
        id: 'u1',
        email: 'alex@example.com',
        name: 'Alex',
        avatarUrl: null,
        createdAt: '2026-12-24T00:00:00.000Z',
      },
      accessToken: 'tok',
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<div>Dashboard Home</div>} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'alex@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Password123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Dashboard Home')).toBeInTheDocument();
    expect(useAuthStore.getState().user?.email).toBe('alex@example.com');
  });

  it('displays error message when login fails', async () => {
    mockLogin.mockRejectedValue(new Error('Invalid email or password'));

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<div>Dashboard Home</div>} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'alex@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Wrong!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
    expect(useAuthStore.getState().user).toBeNull();
  });

  it('registers user and displays conflict error on duplicate email', async () => {
    mockRegister.mockRejectedValueOnce(new Error('An account with this email already exists'));

    render(
      <MemoryRouter initialEntries={['/register']}>
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/" element={<div>Dashboard Home</div>} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Alex' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'alex@example.com' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'Password123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    expect(
      await screen.findByText('An account with this email already exists')
    ).toBeInTheDocument();

    mockRegister.mockResolvedValueOnce({
      user: {
        id: 'u2',
        email: 'new@example.com',
        name: 'New User',
        avatarUrl: null,
        createdAt: '2026-12-24T00:00:00.000Z',
      },
      accessToken: 'tok2',
    });

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create account' }));

    await waitFor(() => expect(screen.getByText('Dashboard Home')).toBeInTheDocument());
    expect(useAuthStore.getState().user?.id).toBe('u2');
  });
});
