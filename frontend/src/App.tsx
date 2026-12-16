import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { apiFetch } from '@/api/client';
import { AppShell } from '@/components/layout/AppShell';

const queryClient = new QueryClient();

interface HealthStatus {
  status: string;
  service: string;
  environment: string;
  database: 'connected' | 'disconnected';
  aiProvider: string;
  uptimeSeconds: number;
}

function WorkspaceHome() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['health'],
    queryFn: () => apiFetch<HealthStatus>('/health'),
    retry: false,
  });

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome to Mem.ai</h1>
        <p className="text-sm text-muted-foreground">
          Your personal knowledge management workspace. Capture, connect, and retrieve ideas effortlessly.
        </p>
      </div>

      <div className="rounded-lg border bg-card p-5 shadow-sm space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground">System Status (Milestone 1)</h2>
        {isLoading && <p className="text-sm">Checking backend connection...</p>}
        {error && (
          <p className="text-sm text-destructive">
            Backend unreachable: {(error as Error).message}
          </p>
        )}
        {data && (
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div className="rounded-md bg-muted/50 p-3">
              <div className="text-xs text-muted-foreground">API</div>
              <div className="font-medium capitalize">{data.status}</div>
            </div>
            <div className="rounded-md bg-muted/50 p-3">
              <div className="text-xs text-muted-foreground">Database</div>
              <div className="font-medium capitalize">{data.database}</div>
            </div>
            <div className="rounded-md bg-muted/50 p-3">
              <div className="text-xs text-muted-foreground">AI Provider</div>
              <div className="font-medium capitalize">{data.aiProvider}</div>
            </div>
            <div className="rounded-md bg-muted/50 p-3">
              <div className="text-xs text-muted-foreground">Environment</div>
              <div className="font-medium capitalize">{data.environment}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppShell>
          <Routes>
            <Route path="*" element={<WorkspaceHome />} />
          </Routes>
        </AppShell>
      </BrowserRouter>
    </QueryClientProvider>
  );
}

export default App;
