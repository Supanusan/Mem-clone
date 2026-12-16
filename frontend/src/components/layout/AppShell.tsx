import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Archive,
  BrainCircuit,
  FileText,
  FolderTree,
  Home,
  LogOut,
  Moon,
  Network,
  PanelLeft,
  Plus,
  Search,
  Settings,
  Sparkles,
  Star,
  Sun,
  Trash2,
} from 'lucide-react';
import { logout } from '@/api/auth';
import { createNote } from '@/api/notes';
import { CommandPalette } from '@/components/search/CommandPalette';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth.store';
import { useUiStore } from '@/stores/ui.store';

const navItems = [
  { label: 'Home', to: '/', icon: Home },
  { label: 'All Notes', to: '/notes', icon: FileText },
  { label: 'Favorites', to: '/notes?view=favorites', icon: Star },
  { label: 'Archive', to: '/notes?view=archived', icon: Archive },
  { label: 'Trash', to: '/notes?view=trash', icon: Trash2 },
  { label: 'Search', to: '/search', icon: Search },
  { label: 'Organize', to: '/organize', icon: FolderTree },
  { label: 'Knowledge Graph', to: '/graph', icon: Network },
  { label: 'Ask AI', to: '/ai', icon: Sparkles },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { theme, sidebarOpen, toggleTheme, setSidebarOpen } = useUiStore();
  const { user, setUser } = useAuthStore();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const quickCreate = useMutation({
    mutationFn: () => createNote({ title: 'Untitled', contentMarkdown: '' }),
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['notes'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      navigate(`/notes/${created.id}`);
    },
  });

  async function handleLogout() {
    try {
      await logout();
    } finally {
      setUser(null);
      navigate('/login', { replace: true });
    }
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background text-foreground">
      <aside
        className={cn(
          'flex flex-col border-r bg-card/50 transition-all duration-200',
          sidebarOpen ? 'w-60' : 'w-0 overflow-hidden border-r-0'
        )}
      >
        <div className="flex h-14 items-center justify-between px-4 border-b">
          <Link to="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <BrainCircuit className="h-5 w-5 text-primary" />
            <span>Mem.ai</span>
          </Link>
          <Button variant="ghost" size="icon" onClick={toggleTheme} aria-label="Toggle theme">
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>
        </div>

        <div className="p-3">
          <Button
            className="w-full justify-start gap-2"
            size="sm"
            onClick={() => quickCreate.mutate()}
            disabled={quickCreate.isPending}
          >
            <Plus className="h-4 w-4" />
            {quickCreate.isPending ? 'Creating...' : 'New Note'}
          </Button>
        </div>

        <nav className="flex-1 space-y-0.5 px-2 py-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const currentFull = `${location.pathname}${location.search}`;
            const active =
              item.to === '/notes'
                ? location.pathname === '/notes' && !location.search
                : currentFull === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn(
                  'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
                  active
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                )}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t p-2 space-y-1">
          <Link
            to="/settings"
            className={cn(
              'flex items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium transition-colors',
              location.pathname === '/settings'
                ? 'bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
            )}
          >
            <Settings className="h-4 w-4" />
            <span className="truncate">{user?.name ?? 'Settings'}</span>
          </Link>
          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <div className="flex flex-1 flex-col min-w-0">
        <header className="flex h-14 items-center justify-between border-b px-4">
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setSidebarOpen(!sidebarOpen)}
              aria-label="Toggle sidebar"
            >
              <PanelLeft className="h-4 w-4" />
            </Button>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="hidden sm:flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground w-64 hover:bg-muted/70"
            >
              <Search className="h-3.5 w-3.5" />
              <span>Search knowledge... (Ctrl+K)</span>
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6">{children}</main>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
