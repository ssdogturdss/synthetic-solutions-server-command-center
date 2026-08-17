import { useState } from 'react';
import { useListApplications, useCreateApplication, useApplicationAction, useDeleteApplication, getListApplicationsQueryKey } from '@workspace/api-client-react';
import { useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Plus, Play, Square, RotateCw, Trash2, Github } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { ApplicationInputSourceType, ApplicationInputDeploymentType } from '@workspace/api-client-react/src/generated/api.schemas';

export default function ServerApps({ serverId }: { serverId: number }) {
  const { data: apps, isLoading } = useListApplications(serverId, { query: { enabled: !!serverId } });
  const createReq = useCreateApplication();
  const actionReq = useApplicationAction();
  const deleteReq = useDeleteApplication();
  
  const queryClient = useQueryClient();
  const { toast } = useToast();
  
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState('');
  const [sourceType, setSourceType] = useState<ApplicationInputSourceType>('github');
  const [repo, setRepo] = useState('');
  const [deploymentType, setDeploymentType] = useState<ApplicationInputDeploymentType>('docker');
  const [domain, setDomain] = useState('');

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    createReq.mutate({ 
      serverId,
      data: {
        name,
        source: { type: sourceType, repo: sourceType === 'github' ? repo : undefined },
        deploymentType,
        domain: domain || undefined,
      }
    }, {
      onSuccess: () => {
        toast({ title: 'Application Created', description: 'Deployment job queued.' });
        setIsOpen(false);
        queryClient.invalidateQueries({ queryKey: getListApplicationsQueryKey(serverId) });
      },
      onError: (err: any) => toast({ title: 'Error', description: err.message, variant: 'destructive' })
    });
  };

  const doAction = (appId: number, action: 'start' | 'stop' | 'restart' | 'redeploy') => {
    actionReq.mutate({ serverId, applicationId: appId, data: { action } }, {
      onSuccess: () => {
        toast({ title: 'Action Sent', description: `Executing ${action}...` });
        queryClient.invalidateQueries({ queryKey: getListApplicationsQueryKey(serverId) });
      },
      onError: (err: any) => toast({ title: 'Error', description: err.message, variant: 'destructive' })
    });
  };

  const doDelete = (appId: number) => {
    if (!confirm('Are you sure you want to delete this application?')) return;
    deleteReq.mutate({ serverId, applicationId: appId }, {
      onSuccess: () => {
        toast({ title: 'Deleted', description: 'Application removed.' });
        queryClient.invalidateQueries({ queryKey: getListApplicationsQueryKey(serverId) });
      },
      onError: (err: any) => toast({ title: 'Error', description: err.message, variant: 'destructive' })
    });
  };

  return (
    <div className="space-y-4 h-full relative">
      <div className="flex justify-end">
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
          <DialogTrigger asChild>
            <Button size="sm"><Plus className="w-4 h-4 mr-2" /> Deploy App</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Deploy New Application</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="space-y-2">
                <Label>App Name</Label>
                <Input required value={name} onChange={e => setName(e.target.value)} placeholder="my-api" />
              </div>
              
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label>Source Type</Label>
                  <Select value={sourceType} onValueChange={(v: any) => setSourceType(v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="github">GitHub</SelectItem>
                      <SelectItem value="docker">Docker Image</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Deployment</Label>
                  <Select value={deploymentType} onValueChange={(v: any) => setDeploymentType(v)}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="docker">Docker</SelectItem>
                      <SelectItem value="docker-compose">Docker Compose</SelectItem>
                      <SelectItem value="nodejs">Node.js</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {sourceType === 'github' && (
                <div className="space-y-2">
                  <Label>GitHub Repo</Label>
                  <Input required value={repo} onChange={e => setRepo(e.target.value)} placeholder="owner/repo" />
                </div>
              )}

              <div className="space-y-2">
                <Label>Domain (Optional)</Label>
                <Input value={domain} onChange={e => setDomain(e.target.value)} placeholder="api.example.com" />
              </div>

              <div className="flex justify-end pt-2">
                <Button type="submit" disabled={createReq.isPending}>Deploy</Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      <div className="border border-border rounded-lg overflow-hidden bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Type</TableHead>
              <TableHead>Domain</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRow><TableCell colSpan={5} className="text-center py-4">Loading...</TableCell></TableRow>
            ) : apps?.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="text-center py-4 text-muted-foreground">No applications found.</TableCell></TableRow>
            ) : (
              apps?.map(app => (
                <TableRow key={app.id}>
                  <TableCell className="font-medium flex items-center gap-2">
                    <Github className="w-4 h-4 text-muted-foreground" />
                    {app.name}
                  </TableCell>
                  <TableCell>
                    <Badge variant={
                      app.status === 'RUNNING' ? 'default' : 
                      app.status === 'FAILED' ? 'destructive' : 'secondary'
                    }>{app.status}</Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{app.deploymentType}</TableCell>
                  <TableCell className="text-xs">{app.domain || '-'}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-2">
                      {app.status === 'RUNNING' ? (
                        <Button variant="ghost" size="icon" onClick={() => doAction(app.id, 'stop')} title="Stop">
                          <Square className="w-4 h-4 text-muted-foreground hover:text-destructive" />
                        </Button>
                      ) : (
                        <Button variant="ghost" size="icon" onClick={() => doAction(app.id, 'start')} title="Start">
                          <Play className="w-4 h-4 text-primary" />
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" onClick={() => doAction(app.id, 'restart')} title="Restart">
                        <RotateCw className="w-4 h-4" />
                      </Button>
                      <Button variant="ghost" size="icon" onClick={() => doDelete(app.id)} title="Delete">
                        <Trash2 className="w-4 h-4 text-destructive" />
                      </Button>
                    </div>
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
