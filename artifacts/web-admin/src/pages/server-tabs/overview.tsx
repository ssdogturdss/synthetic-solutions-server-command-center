import { Server } from '@workspace/api-client-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';

export default function ServerOverview({ server }: { server: Server }) {
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Identity</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              <p><span className="text-muted-foreground w-20 inline-block">Name:</span> {server.name}</p>
              <p><span className="text-muted-foreground w-20 inline-block">Host:</span> <span className="font-mono text-sm">{server.host}</span></p>
              <p><span className="text-muted-foreground w-20 inline-block">Port:</span> <span className="font-mono text-sm">{server.port}</span></p>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">System Info</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-1">
              <p><span className="text-muted-foreground w-20 inline-block">Status:</span> {server.status}</p>
              <p><span className="text-muted-foreground w-20 inline-block">OS:</span> {server.osInfo || 'N/A'}</p>
              <p><span className="text-muted-foreground w-20 inline-block">Seen:</span> {server.lastSeenAt ? new Date(server.lastSeenAt).toLocaleString() : 'N/A'}</p>
            </div>
          </CardContent>
        </Card>
        
        <Card className="bg-card">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">Capabilities</CardTitle>
          </CardHeader>
          <CardContent>
             <pre className="text-xs font-mono bg-muted p-2 rounded max-h-24 overflow-auto">
               {server.capabilities ? JSON.stringify(server.capabilities, null, 2) : 'No capabilities reported'}
             </pre>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
