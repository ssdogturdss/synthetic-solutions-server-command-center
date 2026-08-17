import { type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import {
  Route,
  Switch,
  useLocation,
  Router as WouterRouter,
} from 'wouter';

import { AuthProvider, useAuth } from '@/hooks/use-auth';
import { Layout } from '@/components/layout';

// Pages
import Dashboard from '@/pages/dashboard';
import Servers from '@/pages/servers';
import ServerDetail from '@/pages/server-detail';
import AuditLog from '@/pages/audit-log';
import Credentials from '@/pages/credentials';
import Settings from '@/pages/settings';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function Router() {
  const { ready } = useAuth();

  // Hold rendering until the auto-login attempt resolves so React Query hooks
  // always fire with a valid token in localStorage rather than getting 401s.
  if (!ready) {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3 text-muted-foreground">
          <span className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          <span className="text-sm">Connecting…</span>
        </div>
      </div>
    );
  }

  return (
    <RoutedErrorBoundary>
      <Layout>
        <Switch>
          <Route path="/" component={Dashboard} />
          <Route path="/servers" component={Servers} />
          <Route path="/servers/:id" component={ServerDetail} />
          <Route path="/servers/:id/:tab" component={ServerDetail} />
          <Route path="/audit" component={AuditLog} />
          <Route path="/credentials" component={Credentials} />
          <Route path="/settings" component={Settings} />
          <Route component={NotFound} />
        </Switch>
      </Layout>
    </RoutedErrorBoundary>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function App() {
  return (
    <AuthProvider>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
            <Router />
          </WouterRouter>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </AuthProvider>
  );
}

export default App;
