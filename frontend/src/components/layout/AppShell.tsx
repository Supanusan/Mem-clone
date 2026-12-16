import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  BrainCircuit,
  FolderTree,
  Home,
  Moon,
  Network,
  PanelLeft,
  Plus,
  Search,
  Sparkles,
  Sun,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useUiStore } from '@/stores/ui.store';

const navItems = [
  { label: 'Home', to: '/', icon: Home },
  { label: 'Search', to: '/search', icon: Search },
  { label: 'Organize', to: '/organize', icon: FolderTree },
  { label: 'Knowledge Graph', to: '/graph', icon: Network },
  { label: 'Ask AI', to: '/ai', icon: Sparkles },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { theme, sidebarOpen, toggleTheme, setSidebarOpen } = useUiStore();
  const location = useLocation();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background text-foreground">
      {/* Left Sidebar */}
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
          <Button className="w-full justify-start gap-2" size="sm">
            <Plus className="h-4 w-4" />
            Quick Capture
          </Button>
        </div>

        <nav className="flex-1 space-y-1 px-2 py-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.to;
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

        <div className="border-t p-3 text-xs text-muted-foreground">
          Phase 1 · Web Application
        </div>
      </aside>

      {/* Main Content */}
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
            <div className="hidden sm:flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-1.5 text-xs text-muted-foreground w-64">
              <Search className="h-3.5 w-3.5" />
              <span>Search knowledge... (Ctrl+K)</span>
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6">{children}</main>
      </div>
    </div>
  );
}
