import { useState } from 'react';
import { useListServers, useCreateServer, getListServersQueryKey } from '@workspace/api-client-react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Server as ServerIcon, Plus, Terminal } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';

export default function Servers() {
  const { data: servers, isLoading } = useListServers();
  const createServer = useCreateServer();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [host, setHost] = useState('');
  const [port, setPort] = useState(22);

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    createServer.mutate({ data: { name, host, port: Number(port) } }, {
      onSuccess: (data) => {
        toast({
          title: 'Server Created',
          description: `Run this command on the server to enroll: \n synthetic enroll ${data.enrollmentCode}`,
        });
        setIsOpen(false);
        setName('');
        setHost('');
        setPort(22);
        queryClient.invalidateQueries({ queryKey: getListServersQueryKey() });
      },
      onError: (err: any) => {
        toast({
          title: 'Error',
          description: err.message,
          variant: 'destructive'
        });
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Servers</h1>
          <p className="text-muted-foreground mt-1">Manage fleet nodes and enroll new servers.</p>
        </div>
        
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
          <DialogTrigger asChild>
            <Button className="shrink-0 gap-2">
              <Plus className="w-4 h-4" />
              Add Server
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Add New Server</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-4 pt-4">
              <div className="space-y-2">
                <Label htmlFor="name">Friendly Name</Label>
                <Input id="name" required value={name} onChange={e => setName(e.target.value)} placeholder="prod-web-01" />
              </div>
              <div className="grid grid-cols-3 gap-4">
                <div className="col-span-2 space-y-2">
                  <Label htmlFor="host">Hostname / IP</Label>
                  <Input id="host" required value={host} onChange={e => setHost(e.target.value)} placeholder="10.0.0.5" />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="port">Port</Label>
                  <Input id="port" type="number" required value={port} onChange={e => setPort(Number(e.target.value))} />
                </div>
              </div>
              <div className="pt-2 flex justify-end">
                <Button type="submit" disabled={createServer.isPending}>
                  {createServer.isPending ? 'Creating...' : 'Create & Generate Token'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="border border-border rounded-lg bg-card overflow-hidden">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Host</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>OS Info</TableHead>
              <TableHead>Last Seen</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">Loading servers...</TableCell>
              </TableRow>
            ) : servers?.length === 0 ? (
              <TableRow>
                <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">No servers enrolled yet.</TableCell>
              </TableRow>
            ) : (
              servers?.map(server => (
                <TableRow key={server.id}>
                  <TableCell className="font-medium">
                    <Link href={`/servers/${server.id}`} className="flex items-center gap-2 hover:text-primary transition-colors">
                      <ServerIcon className="w-4 h-4" />
                      {server.name}
                    </Link>
                  </TableCell>
                  <TableCell className="font-mono text-sm">{server.host}:{server.port}</TableCell>
                  <TableCell>
                    <Badge variant={server.status === 'ONLINE' ? 'default' : server.status === 'PENDING' ? 'secondary' : 'destructive'}>
                      {server.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {server.osInfo || '-'}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {server.lastSeenAt ? new Date(server.lastSeenAt).toLocaleString() : '-'}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="sm" asChild>
                      <Link href={`/servers/${server.id}/terminal`}>
                        <Terminal className="w-4 h-4 mr-2" />
                        Connect
                      </Link>
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
