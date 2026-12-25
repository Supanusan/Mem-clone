import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { changePassword, listSessions, revokeSession, updateProfile } from '@/api/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthStore } from '@/stores/auth.store';
import { useUiStore } from '@/stores/ui.store';

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

export function SettingsPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user, setUser } = useAuthStore();
  const { theme, toggleTheme } = useUiStore();

  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [profilePassword, setProfilePassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  useEffect(() => {
    setName(user?.name ?? '');
    setEmail(user?.email ?? '');
  }, [user?.id, user?.name, user?.email]);

  const profileMutation = useMutation({
    mutationFn: updateProfile,
    onSuccess: ({ user: updatedUser }) => {
      setUser(updatedUser);
      setProfilePassword('');
    },
  });

  const passwordMutation = useMutation({
    mutationFn: changePassword,
    onSuccess: () => {
      setUser(null);
      navigate('/login', { replace: true });
    },
  });

  const sessionsQuery = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: listSessions,
  });

  const revokeMutation = useMutation({
    mutationFn: revokeSession,
    onSuccess: async (result) => {
      if (result.current) {
        setUser(null);
        navigate('/login', { replace: true });
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    },
  });

  const emailChanged = email.trim().toLowerCase() !== user?.email;
  const profileChanged = name.trim() !== user?.name || emailChanged;

  async function handleProfileSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!profileChanged) return;

    profileMutation.mutate({
      name: name.trim(),
      ...(emailChanged
        ? { email: email.trim().toLowerCase(), currentPassword: profilePassword }
        : {}),
    });
  }

  async function handlePasswordSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    passwordMutation.mutate({ currentPassword, newPassword });
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Account Settings</h1>
        <p className="text-sm text-muted-foreground">
          Manage your profile, security, and appearance preferences.
        </p>
      </div>

      <section className="space-y-4 rounded-lg border bg-card p-5">
        <div>
          <h2 className="text-sm font-medium">Profile</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Update the name and email address associated with your account.
          </p>
        </div>

        <form onSubmit={handleProfileSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="profile-name">Name</Label>
            <Input
              id="profile-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              minLength={2}
              maxLength={80}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="profile-email">Email</Label>
            <Input
              id="profile-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              maxLength={254}
              required
            />
            <p className="text-xs text-muted-foreground">
              Email changes take effect immediately. Email verification is not configured in this
              version, so double-check the address before saving.
            </p>
          </div>

          {emailChanged && (
            <div className="space-y-1.5">
              <Label htmlFor="profile-current-password">Current password (required to change email)</Label>
              <Input
                id="profile-current-password"
                type="password"
                value={profilePassword}
                onChange={(event) => setProfilePassword(event.target.value)}
                autoComplete="current-password"
                required
              />
            </div>
          )}

          {profileMutation.isError && (
            <p role="alert" className="text-sm text-destructive">
              {getErrorMessage(profileMutation.error)}
            </p>
          )}
          {profileMutation.isSuccess && (
            <p role="status" className="text-sm text-emerald-600 dark:text-emerald-400">
              Profile updated.
            </p>
          )}

          <Button
            type="submit"
            disabled={
              !profileChanged ||
              profileMutation.isPending ||
              (emailChanged && !profilePassword)
            }
          >
            {profileMutation.isPending ? 'Saving...' : 'Save profile'}
          </Button>
        </form>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-5">
        <div>
          <h2 className="text-sm font-medium">Change Password</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Changing your password revokes active refresh sessions and signs you out.
          </p>
        </div>

        <form onSubmit={handlePasswordSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="current-password">Current Password</Label>
            <Input
              id="current-password"
              type="password"
              autoComplete="current-password"
              required
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-password">New Password</Label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
            />
          </div>

          {passwordMutation.isError && (
            <p role="alert" className="text-sm text-destructive">
              {getErrorMessage(passwordMutation.error)}
            </p>
          )}

          <Button type="submit" disabled={passwordMutation.isPending}>
            {passwordMutation.isPending ? 'Updating...' : 'Update password'}
          </Button>
        </form>
      </section>

      <section className="space-y-3 rounded-lg border bg-card p-5">
        <div>
          <h2 className="text-sm font-medium">Appearance</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Choose how Mem.ai looks on this device.
          </p>
        </div>
        <div role="group" aria-label="Theme" className="flex gap-2">
          <Button
            type="button"
            aria-pressed={theme === 'light'}
            variant={theme === 'light' ? 'default' : 'outline'}
            onClick={() => theme !== 'light' && toggleTheme()}
          >
            Light
          </Button>
          <Button
            type="button"
            aria-pressed={theme === 'dark'}
            variant={theme === 'dark' ? 'default' : 'outline'}
            onClick={() => theme !== 'dark' && toggleTheme()}
          >
            Dark
          </Button>
        </div>
      </section>

      <section className="space-y-4 rounded-lg border bg-card p-5">
        <div>
          <h2 className="text-sm font-medium">Active Sessions</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Review devices signed in to your account and revoke sessions you no longer use.
          </p>
        </div>

        {sessionsQuery.isLoading && (
          <p className="text-sm text-muted-foreground">Loading active sessions...</p>
        )}
        {sessionsQuery.isError && (
          <p role="alert" className="text-sm text-destructive">
            Could not load sessions: {getErrorMessage(sessionsQuery.error)}
          </p>
        )}
        {sessionsQuery.data?.sessions.length === 0 && (
          <p className="text-sm text-muted-foreground">No active sessions found.</p>
        )}

        <div className="space-y-3">
          {sessionsQuery.data?.sessions.map((session) => (
            <div
              key={session.id}
              className="flex flex-col gap-3 rounded-md border p-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium">
                    {session.isCurrent ? 'This device' : 'Other session'}
                  </p>
                  {session.isCurrent && (
                    <span className="rounded bg-primary/10 px-2 py-0.5 text-xs text-primary">
                      Current
                    </span>
                  )}
                </div>
                <p className="break-words text-xs text-muted-foreground">
                  {session.userAgent || 'Unknown device or browser'}
                </p>
                <p className="text-xs text-muted-foreground">
                  Started {new Date(session.createdAt).toLocaleString()} · Expires{' '}
                  {new Date(session.expiresAt).toLocaleString()}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={revokeMutation.isPending}
                onClick={() => revokeMutation.mutate(session.id)}
              >
                {session.isCurrent ? 'Sign out this device' : 'Revoke session'}
              </Button>
            </div>
          ))}
        </div>

        {revokeMutation.isError && (
          <p role="alert" className="text-sm text-destructive">
            Could not revoke session: {getErrorMessage(revokeMutation.error)}
          </p>
        )}

        <p className="text-xs text-muted-foreground">
          Revoking a session prevents it from refreshing. An access token already issued to that
          device can remain valid for up to 15 minutes.
        </p>
      </section>
    </div>
  );
}
