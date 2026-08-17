import { useListServers, useListAuditEvents } from '@workspace/api-client-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Activity, Server, AlertCircle, AppWindow, Cpu } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';

export default function Dashboard() {
  const { data: servers, isLoading: isLoadingServers } = useListServers();
  const { data: auditEvents, isLoading: isLoadingAudit } = useListAuditEvents({ limit: 5 });
  
  // Collect all jobs from all servers. 
  // Since we don't have a cross-server list jobs endpoint directly, we can just show "Global Jobs" 
  // or fetch them individually. But wait, `useListJobs` requires `serverId`. 
  // We can skip global active jobs for now and just show audit events and server stats.

  const onlineServers = servers?.filter(s => s.status === 'ONLINE').length || 0;
  const offlineServers = servers?.filter(s => s.status === 'OFFLINE' || s.status === 'ERROR').length || 0;
  
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
        <p className="text-muted-foreground mt-1">Fleet overview and system status.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="bg-card">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Total Servers</CardTitle>
            <Server className="w-4 h-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            {isLoadingServers ? <Skeleton className="h-8 w-16" /> : (
              <div className="text-3xl font-bold">{servers?.length || 0}</div>
            )}
          </CardContent>
        </Card>
        
        <Card className="bg-card">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Online</CardTitle>
            <Activity className="w-4 h-4 text-primary" />
          </CardHeader>
          <CardContent>
            {isLoadingServers ? <Skeleton className="h-8 w-16" /> : (
              <div className="text-3xl font-bold text-primary">{onlineServers}</div>
            )}
          </CardContent>
        </Card>
        
        <Card className="bg-card">
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Issues</CardTitle>
            <AlertCircle className="w-4 h-4 text-destructive" />
          </CardHeader>
          <CardContent>
            {isLoadingServers ? <Skeleton className="h-8 w-16" /> : (
              <div className="text-3xl font-bold text-destructive">{offlineServers}</div>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="bg-card">
          <CardHeader>
            <CardTitle className="text-lg">Recent Audit Events</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoadingAudit ? (
              <div className="space-y-4">
                {[1,2,3].map(i => <Skeleton key={i} className="h-12 w-full" />)}
              </div>
            ) : (
              <div className="space-y-4">
                {auditEvents?.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No recent events.</p>
                ) : (
                  auditEvents?.map(event => (
                    <div key={event.id} className="flex items-center justify-between border-b border-border pb-4 last:pb-0 last:border-0">
                      <div>
                        <p className="text-sm font-medium">{event.action}</p>
                        <p className="text-xs text-muted-foreground">
                          {event.targetType} {event.targetId && `(${event.targetId})`} - {new Date(event.createdAt).toLocaleString()}
                        </p>
                      </div>
                      <div className="text-xs font-mono bg-muted px-2 py-1 rounded">
                        {event.result}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-card">
          <CardHeader>
            <CardTitle className="text-lg">Quick Actions</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-2 gap-4">
            <div className="p-4 border border-border rounded-lg bg-background hover:border-primary transition-colors cursor-pointer group">
              <Server className="w-6 h-6 mb-2 text-muted-foreground group-hover:text-primary transition-colors" />
              <h3 className="font-medium">Add Server</h3>
              <p className="text-xs text-muted-foreground mt-1">Enroll a new node to the fleet.</p>
            </div>
            <div className="p-4 border border-border rounded-lg bg-background hover:border-primary transition-colors cursor-pointer group">
              <AppWindow className="w-6 h-6 mb-2 text-muted-foreground group-hover:text-primary transition-colors" />
              <h3 className="font-medium">Deploy App</h3>
              <p className="text-xs text-muted-foreground mt-1">Push code or image to a node.</p>
            </div>
            <div className="p-4 border border-border rounded-lg bg-background hover:border-primary transition-colors cursor-pointer group">
              <Cpu className="w-6 h-6 mb-2 text-muted-foreground group-hover:text-primary transition-colors" />
              <h3 className="font-medium">Create VM</h3>
              <p className="text-xs text-muted-foreground mt-1">Provision a new virtual machine.</p>
            </div>
            <div className="p-4 border border-border rounded-lg bg-background hover:border-primary transition-colors cursor-pointer group">
              <Activity className="w-6 h-6 mb-2 text-muted-foreground group-hover:text-primary transition-colors" />
              <h3 className="font-medium">View Logs</h3>
              <p className="text-xs text-muted-foreground mt-1">Check system and audit logs.</p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
