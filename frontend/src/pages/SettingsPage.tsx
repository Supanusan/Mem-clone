import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { changePassword } from '@/api/auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useAuthStore } from '@/stores/auth.store';

export function SettingsPage() {
  const navigate = useNavigate();
  const { user, setUser } = useAuthStore();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  async function handlePasswordSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    setSaving(true);
    try {
      await changePassword({ currentPassword, newPassword });
      setUser(null);
      navigate('/login', { replace: true });
    } catch (err) {
      setMessage({ type: 'error', text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Account Settings</h1>
        <p className="text-sm text-muted-foreground">Manage your profile and security preferences.</p>
      </div>

      <div className="rounded-lg border bg-card p-5 space-y-2">
        <h2 className="text-sm font-medium">Profile</h2>
        <div className="text-sm">
          <span className="text-muted-foreground">Name:</span> {user?.name}
        </div>
        <div className="text-sm">
          <span className="text-muted-foreground">Email:</span> {user?.email}
        </div>
      </div>

      <form onSubmit={handlePasswordSubmit} className="rounded-lg border bg-card p-5 space-y-4">
        <h2 className="text-sm font-medium">Change Password</h2>
        <p className="text-xs text-muted-foreground">
          Updating your password will sign out active sessions for security.
        </p>

        {message && (
          <div
            className={`rounded-md px-3 py-2 text-sm ${
              message.type === 'error'
                ? 'bg-destructive/10 text-destructive'
                : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
            }`}
          >
            {message.text}
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="current-password">Current Password</Label>
          <Input
            id="current-password"
            type="password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="new-password">New Password</Label>
          <Input
            id="new-password"
            type="password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
          />
        </div>

        <Button type="submit" disabled={saving}>
          {saving ? 'Updating...' : 'Update Password'}
        </Button>
      </form>
    </div>
  );
}
